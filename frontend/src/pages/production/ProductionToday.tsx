import { useEffect, useEffectEvent, useState } from 'react'
import { ApiError, readApi, type ShipmentCounts, type ShipmentToday, type St5Hourly, type WipEstimate } from '../../lib/api.ts'
import ExportButton from '../../components/ExportButton.tsx'
import { cellX, panelBody, panelThead } from '../../components/panel.ts'
import { dateFormat } from '../../lib/intl.ts'
import { excelFileName, factoryToday, sheet } from '../../lib/excel.ts'
import { Card } from '../report/Card.tsx'
import { pcs, pill } from './st5Hourly.ts'
import { gapText, progressRows, type ProgressRow } from './productionToday.ts'

// The two tables under the Output per jam chart (the user, 2026-12-18, from the infashion-v2 dashboard):
// Progress produksi & estimasi WIP, and Shipment hari ini from the factory's Google Sheet.

const clock = dateFormat({ day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Makassar' })
const eyebrow = 'block text-caption font-semibold tracking-wider text-muted uppercase'
const th = `${cellX} py-2 text-caption font-semibold tracking-wide text-muted uppercase`
const td = `${cellX} py-2.5 tabular-nums`

/** Load on mount and whenever `tick` changes; keep the last answer while a new one comes. */
function useLoad<T>(tick: number, key: string, load: () => Promise<T>) {
  const [state, setState] = useState<{ data: T | null; error: string | null }>({ data: null, error: null })
  const run = useEffectEvent(load)
  useEffect(() => {
    let live = true
    run().then(
      (data) => live && setState({ data, error: null }),
      (e: unknown) => live && setState((s) => ({ ...s, error: e instanceof ApiError ? e.message : 'Server tidak bisa dihubungi' })),
    )
    return () => {
      live = false
    }
  }, [tick, key])
  return state
}

function Bar({ row }: { row: ProgressRow }) {
  const width = (v: number | null) => `${Math.min(100, Math.max(0, (v ?? 0) * 100))}%`
  const label = `${row.line}: ${pcs(row.actual)} dari ${pcs(row.daily)} pcs, target saat ini ${pcs(row.now)} pcs`
  return (
    <div className="flex items-center gap-3">
      <div role="img" aria-label={label} className="relative h-2.5 min-w-40 flex-1 overflow-hidden rounded-full bg-subtle">
        <div className="absolute inset-y-0 left-0 rounded-full bg-line-strong" style={{ width: width(row.nowShare) }} />
        <div className="absolute inset-y-0 left-0 rounded-full bg-blue" style={{ width: width(row.actualShare) }} />
      </div>
      <span className="w-12 text-right text-body-sm text-muted">{row.actualShare === null ? '—' : `${Math.round(row.actualShare * 100)}%`}</span>
    </div>
  )
}

function ProgressLine({ row, total = false }: { row: ProgressRow; total?: boolean }) {
  const strong = total ? 'font-bold' : ''
  const gapTone = row.gap === null ? 'text-muted' : row.gap < 0 ? 'text-red' : 'text-kale-ink'
  return (
    <tr className={total ? 'border-t-2 border-line-strong bg-snow' : 'border-t border-line'}>
      <th scope="row" className={`${cellX} py-2.5 text-left font-display font-semibold whitespace-nowrap`}>
        {row.line}
      </th>
      <td className={`${td} text-right ${strong}`}>
        {row.mp === null ? '—' : pcs(row.mp)}
        {!total && row.mp === null && <span className="block text-caption text-muted">belum diisi</span>}
      </td>
      <td className={`${cellX} py-2.5`}>
        <Bar row={row} />
      </td>
      <td className={`${td} text-right font-semibold`}>{pcs(row.actual)}</td>
      <td className={`${td} text-right ${strong}`}>{pcs(row.now)}</td>
      <td className={`${td} text-right ${strong}`}>{pcs(row.daily)}</td>
      <td className={`${td} text-right font-semibold ${gapTone}`}>{gapText(row.gap)}</td>
      <td className={`${td} text-right ${strong}`}>{row.efficiency === null ? '—' : pill(row.efficiency)}</td>
      <td className={`${td} text-right ${strong}`}>{pcs(row.wip)}</td>
      <td className={`${td} text-right ${strong}`}>{pcs(row.faf)}</td>
      <td className={`${td} text-right ${strong}`}>{pcs(row.fah)}</td>
      <td className={`${cellX} py-2.5 text-body-sm ${row.estimate.tone === 'pending' ? 'font-semibold text-sun-ink' : row.estimate.tone === 'none' ? 'text-muted' : 'font-semibold'}`}>
        {row.estimate.text}
      </td>
    </tr>
  )
}

/** Progress produksi & estimasi WIP: the lines of Output per jam with their WIP now. */
export function ProductionProgress({ data, line, tick }: { data: St5Hourly; line: string; tick: number }) {
  const wip = useLoad<WipEstimate | null>(tick, line, () => (data.today ? readApi.performanceWip(line || null) : Promise.resolve(null)))
  const { rows, total } = progressRows(data, data.today ? wip.data : null)
  const heads: [string, string, string?][] = [
    ['Line', 'text-left'],
    ['MP', 'text-right'],
    ['Progress ke target harian', 'text-left'],
    ['Actual', 'text-right', 'Diterima ST5'],
    ['Now', 'text-right', 'Target saat ini'],
    ['Harian', 'text-right', 'Target hari ini (Kapasitas line)'],
    ['Gap', 'text-right', 'Actual − target saat ini'],
    ['Efisiensi', 'text-right', 'Menit produksi ÷ (MP × jam efektif × 60)'],
    ['WIP', 'text-right', 'Pcs sudah mulai, belum diterima ST5'],
    ['FAF', 'text-right', 'WIP yang di-finishing di pabrik (kanban FINISHING / DELIVER)'],
    ['FAH', 'text-right', 'WIP yang di-finishing di rumah (kanban FINISHING / DELIVER)'],
    ['Est. WIP habis', 'text-left', 'Hari WIP selesai dengan MP terakhir dan efisiensi rencana'],
  ]
  return (
    <Card
      title={
        <span>
          <span className={eyebrow}>Produksi {data.today ? 'hari ini' : data.date}</span>
          Progress produksi &amp; estimasi WIP
        </span>
      }
      aside={
        <ul className="flex gap-4 text-body-sm text-muted">
          <li className="flex items-center gap-2">
            <span className="size-3 rounded-sm bg-blue" aria-hidden="true" />
            Actual
          </li>
          <li className="flex items-center gap-2">
            <span className="size-3 rounded-sm bg-line-strong" aria-hidden="true" />
            Target now
          </li>
        </ul>
      }
    >
      {(wip.error || !data.today) && (
        <p className={`${panelBody} border-b border-line text-body-sm ${wip.error ? 'font-semibold text-red' : 'text-muted'}`}>
          {wip.error ? `WIP belum bisa dimuat: ${wip.error}` : 'WIP, FAF, FAH dan estimasi hanya untuk hari ini (WIP saat ini).'}
        </p>
      )}
      <div className="overflow-x-auto">
        <table className="w-full min-w-5xl border-collapse text-body">
          <thead className={panelThead}>
            <tr>
              {heads.map(([label, align, title]) => (
                <th key={label} scope="col" title={title} className={`${th} ${align}`}>
                  {label}
                  {(label === 'Efisiensi') && <span className="block normal-case">%</span>}
                  {(label === 'FAF' || label === 'FAH') && <span className="block normal-case">pcs</span>}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <ProgressLine key={r.line} row={r} />
            ))}
            {rows.length > 1 && <ProgressLine row={total} total />}
          </tbody>
        </table>
      </div>
    </Card>
  )
}

// The shipment grid has 19 columns: narrower cells than the other tables so it fits a laptop screen.
const gridCell = 'px-2 py-2.5 tabular-nums'
const gridHead = 'px-2 py-2 text-caption font-semibold tracking-wide text-muted uppercase'

function Counts({ c, first = false }: { c: ShipmentCounts; first?: boolean }) {
  return (
    <>
      <td className={`${gridCell} text-right font-semibold ${first ? 'border-l border-line' : ''}`}>{pcs(c.target)}</td>
      <td className={`${gridCell} text-right font-semibold text-kale-ink`}>{pcs(c.done)}</td>
      <td className={`${gridCell} text-right font-semibold ${c.left > 0 ? 'text-red' : 'text-muted'}`}>{pcs(c.left)}</td>
    </>
  )
}

const PRIORITY_TONE = ['bg-sun-soft text-sun-ink', 'bg-kale-soft text-kale-ink', 'bg-sun-soft text-sun-ink', 'bg-subtle text-ink']

/** Shipment hari ini: target, selesai and sisa of today's shipment per line and priority. */
export function ShipmentTodayCard({ line, tick }: { line: string; tick: number }) {
  const ship = useLoad<ShipmentToday>(tick, line, () => readApi.shipmentToday(line || null))
  const data = ship.data
  if (data && !data.configured) return null
  const today = factoryToday()
  const sheets = () => {
    if (!data) return []
    type Row = (typeof data.lines)[number]
    const cols = data.priorities.flatMap((p, i) => [
      { header: `${p.label} Target`, value: (l: Row) => l.cells[i]?.target ?? 0, kind: 'number' as const },
      { header: `${p.label} Selesai`, value: (l: Row) => l.cells[i]?.done ?? 0, kind: 'number' as const },
      { header: `${p.label} Sisa`, value: (l: Row) => l.cells[i]?.left ?? 0, kind: 'number' as const },
    ])
    return [
      sheet(
        'Per line',
        [
          { header: 'Line', value: (l) => l.line },
          ...cols,
          { header: 'Total Target', value: (l) => l.total.target, kind: 'number' },
          { header: 'Total Selesai', value: (l) => l.total.done, kind: 'number' },
          { header: 'Total Sisa', value: (l) => l.total.left, kind: 'number' },
        ],
        [...data.lines, { line: 'TOTAL', ...data.total }],
      ),
      sheet(
        'Detail',
        [
          { header: 'Line', value: (r) => r.line },
          { header: 'Prioritas', value: (r) => r.priority },
          { header: 'Acuan tanggal', value: (r) => (r.basis === 'actual' ? 'Actual Shipment' : 'Target Complete') },
          { header: 'SO', value: (r) => r.so },
          { header: 'Style', value: (r) => r.style },
          { header: 'Color', value: (r) => r.color },
          { header: 'Size', value: (r) => r.size },
          { header: 'Target', value: (r) => r.target, kind: 'number' },
          { header: 'Selesai', value: (r) => r.done, kind: 'number' },
          { header: 'Sisa', value: (r) => r.left, kind: 'number' },
          { header: 'Review', value: (r) => r.review },
        ],
        data.rows,
      ),
    ]
  }
  return (
    <Card
      title={
        <span>
          <span className={eyebrow}>Shipment hari ini</span>
          Target, diterima ST5, dan sisa hari ini
        </span>
      }
      aside={
        <ExportButton
          fileName={excelFileName(['Laporan produksi', 'Shipment hari ini', line && `Line ${line}`], today)}
          sheets={sheets}
          disabled={!data || data.rows.length === 0}
        />
      }
    >
      {!data ? (
        <p className={`${panelBody} text-body-sm ${ship.error ? 'font-semibold text-red' : 'text-muted'}`}>
          {ship.error ? `Shipment belum bisa dimuat: ${ship.error}` : 'Memuat shipment…'}
        </p>
      ) : (
        <>
          <div className={`${panelBody} grid gap-3`}>
            <table className="w-fit border-collapse text-body">
              <thead>
                <tr className="text-left">
                  <th scope="col" className={`${th} pl-0`}>
                    Acuan tanggal
                  </th>
                  {['Target', 'Selesai', 'Sisa'].map((h) => (
                    <th key={h} scope="col" className={`${th} text-right`}>
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {data.bases.map((b) => (
                  <tr key={b.key}>
                    <th scope="row" className="py-1.5 pr-6 text-left font-semibold">
                      {b.label}
                    </th>
                    <Counts c={b} />
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="text-body-sm text-muted">
              Actual Shipment dipakai lebih dulu; jika kosong, Target Complete. Selesai = log ST5 / AP complete di sheet.
            </p>
            <p className={`rounded-lg px-3 py-2 text-body-sm ${data.error ? 'bg-sun-soft font-semibold text-sun-ink' : 'bg-snow text-muted'}`}>
              {data.error ? `! Belum diperbarui · ${data.error} · ` : ''}
              {data.read_at ? `Dibaca ${clock.format(new Date(data.read_at))} WITA dari Google Sheet (ST5 Live Feed)` : 'Belum pernah terbaca'}
            </p>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-body">
              <thead className={panelThead}>
                <tr>
                  <th scope="col" rowSpan={2} className={`${th} text-left`}>
                    Line
                  </th>
                  {[...data.priorities.map((p) => p.label), 'Total'].map((label, i) => (
                    <th key={label} scope="colgroup" colSpan={3} className={`${cellX} border-l border-line pt-2 text-center`}>
                      <span
                        className={`inline-block rounded-md px-2 py-0.5 text-body-sm font-semibold ${
                          label === 'Total' ? 'text-muted uppercase' : (PRIORITY_TONE[i] ?? 'bg-kale-soft text-kale-ink')
                        }`}
                      >
                        {label}
                      </span>
                    </th>
                  ))}
                </tr>
                <tr>
                  {[...data.priorities, { key: 'total' }].flatMap((p) =>
                    ['Target', 'Selesai', 'Sisa'].map((h, j) => (
                      <th key={`${p.key}-${h}`} scope="col" className={`${gridHead} text-right ${j === 0 ? 'border-l border-line' : ''}`}>
                        {h}
                      </th>
                    )),
                  )}
                </tr>
              </thead>
              <tbody>
                {data.lines.map((l) => (
                  <tr key={l.line} className="border-t border-line">
                    <th scope="row" className={`${cellX} py-2.5 text-left font-display font-semibold whitespace-nowrap`}>
                      {l.line}
                    </th>
                    {l.cells.map((c, i) => (
                      <Counts key={data.priorities[i]?.key ?? i} c={c} first />
                    ))}
                    <Counts c={l.total} first />
                  </tr>
                ))}
                <tr className="border-t-2 border-line-strong bg-snow">
                  <th scope="row" className={`${cellX} py-2.5 text-left font-display font-bold`}>
                    TOTAL
                  </th>
                  {data.total.cells.map((c, i) => (
                    <Counts key={data.priorities[i]?.key ?? i} c={c} first />
                  ))}
                  <Counts c={data.total.total} first />
                </tr>
              </tbody>
            </table>
          </div>
        </>
      )}
    </Card>
  )
}
