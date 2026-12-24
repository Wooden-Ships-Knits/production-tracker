import { useEffect, useMemo, useRef } from 'react'
import { useSearchParams } from 'react-router-dom'
import FilterSelect from '../../components/FilterSelect.tsx'
import { pageX, titleRow } from '../../components/page.ts'
import { cellX, panelBody, panelThead } from '../../components/panel.ts'
import { usePagination } from '../../components/usePagination.tsx'
import { factoryToday } from '../../lib/excel.ts'
import { readApi, type FeedItem, type ShipmentPivotRow } from '../../lib/api.ts'
import { shortSo } from '../../lib/format.ts'
import { dateFormat, idNumber } from '../../lib/intl.ts'
import { useEventStream } from '../../lib/useEventStream.ts'
import { useLoad } from '../admin/helpers.ts'
import { Card, Kpi } from '../report/Card.tsx'
import {
  addDays,
  clampRange,
  dateGroups,
  filterRows,
  grandTotal,
  heatStep,
  lineCounts,
  lineTotals,
  rowTotal,
  share,
  soCount,
  statuses,
  statusTone,
  total,
  validDate,
  type Counts,
} from './shipmentPivot.ts'

// Shipment (the user, 2026-12-22): the shipment pivot reworked as mockup A (number cards, a progress bar per line, the
// SO x line table grouped by ship date). WH0 from wholesale-dashboard, Shopify from the Drive xlsx, complete and
// WIP from ST5 receipts (app/shipment_pivot.py). What ships today by default, and the table has the pivot's
// numbers: per line Complete and WIP, then Total complete, Total WIP and Grand total (the user, 2026-12-23).

const FACTORY_TZ = 'Asia/Makassar'
const shipDate = (iso: string) => dateFormat({ day: '2-digit', month: '2-digit', year: '2-digit' }).format(new Date(`${iso}T00:00:00`))
const readTime = (iso: string) =>
  dateFormat({ timeZone: FACTORY_TZ, day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(iso))
/** YYYY-MM-DD of the factory's today plus `days`. */
const factoryDay = (days: number) => addDays(factoryToday(), days)

/** The options plus the value in use, so the select shows what filters even when the loaded data has no such choice. */
const withCurrent = (options: { value: string; label: string }[], current: string) =>
  current && !options.some((o) => o.value === current) ? [...options, { value: current, label: current }] : options

const HEAT = ['', 'bg-sun-soft', 'bg-sun/25', 'bg-sun/40'] as const
const TONE = { blue: 'bg-blue-soft text-blue', red: 'bg-red-soft text-red', sun: 'bg-sun-soft text-sun-ink', grey: 'border border-line bg-snow text-muted' } as const
const dateBox = 'h-10 rounded-lg border border-line bg-paper px-3 text-body font-normal text-ink hover:border-blue'
// The first three columns stay while the table scrolls sideways: fixed widths, so each knows where to stick.
const STICKY = ['sticky left-0 w-[6.5rem] min-w-[6.5rem]', 'sticky left-[6.5rem] w-[6rem] min-w-[6rem]', 'sticky left-[12.5rem] w-[8.5rem] min-w-[8.5rem]'] as const
// A line's pair of columns starts with a rule, so Complete and WIP read as one line's.
const GROUP = 'border-l border-line'

/** A line's progress (the user, 2026-12-23: a bar filled with orange WIP looked in progress when nothing was
 * done): the track is the line's pieces, only the part received at ST5 is filled, so 0 complete is an empty bar. */
function Progress({ line, counts }: { line: string; counts: Counts }) {
  const pct = share(counts)
  const label = `${line}: ${idNumber(counts.complete)} dari ${idNumber(total(counts))} pcs complete (${pct}%)`
  return (
    <div className="h-3 overflow-hidden rounded-full bg-line" role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct} title={label}>
      {counts.complete > 0 && <div className="h-full min-w-1 rounded-full bg-kale" style={{ width: `${(counts.complete / total(counts)) * 100}%` }} />}
    </div>
  )
}

/** Per line's WIP is the empty track (grey), Per SO's the orange tint of its cells. */
function Legend({ wip = 'bg-sun/60' }: { wip?: string }) {
  return (
    <span className="flex gap-4 text-body-sm text-muted">
      <span className="flex items-center gap-1.5">
        <span className="size-2.5 rounded-sm bg-kale" aria-hidden="true" />
        Complete
      </span>
      <span className="flex items-center gap-1.5">
        <span className={`size-2.5 rounded-sm ${wip}`} aria-hidden="true" />
        WIP
      </span>
    </span>
  )
}

function StatusChip({ status }: { status: string }) {
  return <span className={`inline-block rounded-full px-2 py-0.5 text-body-sm font-semibold whitespace-nowrap ${TONE[statusTone(status)]}`}>{status}</span>
}

const num = `text-right font-mono tabular-nums whitespace-nowrap ${cellX}`

/** Total complete, Total WIP and Grand total of a row, as the pivot's last three columns. */
function Totals({ c }: { c: Counts }) {
  return (
    <>
      <td className={`py-2 ${num} ${GROUP}`}>{idNumber(c.complete)}</td>
      <td className={`py-2 ${num}`}>{idNumber(c.wip)}</td>
      <td className={`py-2 font-semibold ${num}`}>{idNumber(total(c))}</td>
    </>
  )
}

function SoRow({ row, first, lines }: { row: ShipmentPivotRow; first: boolean; lines: string[] }) {
  const sum = rowTotal(row)
  const maxWip = Math.max(0, ...Object.values(row.cells).map((c) => c.wip))
  return (
    <tr className="border-b border-line">
      <td className={`${STICKY[0]} bg-paper py-2 ${cellX}`}>
        {first ? shipDate(row.ship_date) : <span className="sr-only">{shipDate(row.ship_date)}</span>}
      </td>
      <td className={`${STICKY[1]} bg-paper py-2 ${cellX}`} title={row.so || undefined}>
        {row.so ? shortSo(row.so) : <span className="text-muted">Shopify</span>}
      </td>
      <td className={`${STICKY[2]} bg-paper py-2 ${cellX}`}>
        <StatusChip status={row.status} />
      </td>
      {lines.map((line) => {
        const cell = row.cells[line]
        // A line without pieces stays empty, as in the pivot; WIP 0 next to pieces done reads in kale.
        const done = !!cell && cell.wip === 0 && cell.complete > 0
        return [
          <td key={`${line}|c`} className={`py-2 text-body-sm ${num} ${GROUP}`}>
            {cell ? idNumber(cell.complete) : ''}
          </td>,
          <td key={`${line}|w`} className={`py-2 text-body-sm ${num} ${HEAT[heatStep(cell?.wip ?? 0, maxWip)]} ${done ? 'font-semibold text-kale-ink' : ''}`}>
            {cell ? idNumber(cell.wip) : ''}
          </td>,
        ]
      })}
      <Totals c={sum} />
    </tr>
  )
}

function TotalRow({ label, rows, lines, grand = false }: { label: string; rows: ShipmentPivotRow[]; lines: string[]; grand?: boolean }) {
  const sum = grandTotal(rows)
  const tone = grand ? 'bg-snow font-bold' : 'bg-snow font-semibold'
  return (
    <tr className={`border-b border-line ${tone}`}>
      <th scope="row" colSpan={3} className={`sticky left-0 py-2 text-left ${cellX} ${tone}`}>
        {label}
      </th>
      {lines.map((line) => {
        const c = lineCounts(rows, line)
        const has = total(c) > 0
        return [
          <td key={`${line}|c`} className={`py-2 text-body-sm ${num} ${GROUP}`}>
            {has ? idNumber(c.complete) : ''}
          </td>,
          <td key={`${line}|w`} className={`py-2 text-body-sm ${num}`}>
            {has ? idNumber(c.wip) : ''}
          </td>,
        ]
      })}
      <Totals c={sum} />
    </tr>
  )
}

export default function ShipmentPage() {
  const [params, setParams] = useSearchParams()
  const dari = params.get('dari')
  const sampai = params.get('sampai')
  // What ships today unless a range is chosen (the user, 2026-12-23).
  const today = factoryDay(0)
  const from = dari && validDate(dari) ? dari : today
  const to = sampai && validDate(sampai) ? sampai : today
  const status = params.get('status') ?? ''
  const line = params.get('line') ?? ''
  const set = (patch: Record<string, string>) =>
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev)
        for (const [k, v] of Object.entries(patch)) {
          if (v) next.set(k, v)
          else next.delete(k)
        }
        return next
      },
      { replace: true },
    )

  // A date box gives partial values while a year is typed; only a whole date is kept, and the range stays one the API reads.
  const setRange = (value: string, moved: 'from' | 'to') => {
    if (!validDate(value)) return
    const next = clampRange(moved === 'from' ? value : from, moved === 'to' ? value : to, moved)
    set({ dari: next.from, sampai: next.to })
  }

  const load = useLoad(() => readApi.shipmentPivot({ from, to }), `${from}|${to}`)
  // A confirmed scan, a receipt or a new read of a source: load again a second later (like Kanban).
  const reload = useRef<ReturnType<typeof setTimeout> | null>(null)
  const reloadNow = load.reload
  const scheduleLoad = () => {
    if (reload.current) clearTimeout(reload.current)
    reload.current = setTimeout(reloadNow, 1000)
  }
  useEffect(
    () => () => {
      if (reload.current) clearTimeout(reload.current)
    },
    [],
  )
  // Only an accepted scan moves a number; a refused one changes nothing here.
  const onScan = (item: FeedItem) => {
    if (item.status === 'ACCEPTED') scheduleLoad()
  }
  useEventStream(readApi.streamUrl(null), { scan: onScan, change: scheduleLoad, reconnect: scheduleLoad })

  const data = load.data
  const view = useMemo(() => (data ? filterRows(data.rows, data.lines, { status, line }) : null), [data, status, line])
  const groups = useMemo(() => (view ? dateGroups(view.rows) : []), [view])
  const perLine = useMemo(() => (view ? lineTotals(view.rows, view.lines) : []), [view])
  const grand = useMemo(() => (view ? grandTotal(view.rows) : { complete: 0, wip: 0 }), [view])
  const page = usePagination(groups, `${from}|${to}|${status}|${line}`, 'tanggal')
  const failing = data?.sources.filter((s) => s.error) ?? []

  return (
    <div className="min-h-full bg-snow text-ink">
      <header className={`sticky top-page z-30 border-b border-line bg-paper pt-2 pb-[7px] shadow-sm ${pageX}`}>
        <div className={titleRow}>
          <h1 className="font-display text-h2">Shipment</h1>
          {data && data.sources.length > 0 && (
            <span className="text-body text-muted">
              {data.sources.map((s) => `${s.label} ${s.read_at ? readTime(s.read_at) : 'belum terbaca'}`).join(' · ')}
            </span>
          )}
        </div>
      </header>

      <main className={`grid min-w-0 gap-[0.9375rem] py-6 ${pageX}`}>
        {data && data.sources.length === 0 && (
          <p role="status" className="rounded-xl border border-sun/40 bg-sun-soft px-5 py-3 text-body text-sun-ink">
            Sumber data shipment belum disetel.
          </p>
        )}
        {failing.map((s) => (
          <p key={s.key} role="status" className="rounded-xl border border-sun/40 bg-sun-soft px-5 py-3 text-body text-sun-ink">
            <strong>Data {s.label} belum diperbarui:</strong> {s.error}
          </p>
        ))}

        <div role="group" className="flex flex-wrap items-end gap-4 rounded-xl border border-line bg-paper px-5 py-4 shadow-md" aria-label="Filter shipment">
          <label className="grid gap-1 text-body-sm font-semibold text-muted">
            Tanggal ship dari
            <input type="date" className={dateBox} value={from} max={to} onChange={(e) => setRange(e.target.value, 'from')} />
          </label>
          <label className="grid gap-1 text-body-sm font-semibold text-muted">
            Sampai
            <input type="date" className={dateBox} value={to} min={from} onChange={(e) => setRange(e.target.value, 'to')} />
          </label>
          {(from !== today || to !== today) && (
            <button
              type="button"
              onClick={() => set({ dari: '', sampai: '' })}
              className="h-10 rounded-lg px-2 text-body-sm font-semibold text-blue hover:underline"
            >
              Hari ini
            </button>
          )}
          <FilterSelect
            label="Status"
            value={status}
            onChange={(v) => set({ status: v })}
            options={withCurrent([{ value: '', label: 'Semua' }, ...statuses(data?.rows ?? []).map((s) => ({ value: s, label: s }))], status)}
          />
          <FilterSelect
            label="Line"
            value={line}
            onChange={(v) => set({ line: v })}
            options={withCurrent([{ value: '', label: 'Semua line' }, ...(data?.lines ?? []).map((l) => ({ value: l, label: l }))], line)}
          />
        </div>

        {load.error && <p className="rounded-xl border border-red/40 bg-red-soft px-5 py-3 text-body text-red">{load.error}</p>}
        {!data && !load.error && <p className="text-body text-muted">Memuat…</p>}

        {view && (
          <>
            <div className="grid grid-cols-2 gap-[0.9375rem] lg:grid-cols-4">
              <Kpi label="Total pcs" value={idNumber(total(grand))} />
              <Kpi label="Complete" value={idNumber(grand.complete)} unit={`· ${share(grand)}%`} tone="kale" />
              <Kpi label="WIP" value={idNumber(grand.wip)} tone="sun" />
              <Kpi label="SO" value={idNumber(soCount(view.rows))} />
            </div>

            <Card title="Per line" aside={<Legend wip="bg-line" />}>
              {perLine.length === 0 ? (
                <p className={`${panelBody} text-body text-muted`}>Tidak ada shipment untuk filter ini.</p>
              ) : (
                <div className={`${panelBody} grid grid-cols-[7.5rem_1fr_auto_auto_auto_auto] items-center gap-x-4 gap-y-2`}>
                  <span className="col-span-2 text-body-sm font-semibold text-muted">Line</span>
                  <span className="text-right text-body-sm font-semibold text-muted">% complete</span>
                  <span className="text-right text-body-sm font-semibold text-muted">Complete</span>
                  <span className="text-right text-body-sm font-semibold text-muted">WIP</span>
                  <span className="text-right text-body-sm font-semibold text-muted">Total</span>
                  {perLine.map((l) => (
                    <div key={l.line} className="contents">
                      <span className="font-semibold">{l.line}</span>
                      <Progress line={l.line} counts={l.counts} />
                      <span className="text-right font-mono text-body-sm font-semibold tabular-nums">{share(l.counts)}%</span>
                      <span className="text-right font-mono text-body-sm tabular-nums text-kale-ink">{idNumber(l.counts.complete)}</span>
                      <span className="text-right font-mono text-body-sm tabular-nums text-sun-ink">{idNumber(l.counts.wip)}</span>
                      <span className="text-right font-mono text-body-sm font-semibold tabular-nums">{idNumber(total(l.counts))}</span>
                    </div>
                  ))}
                </div>
              )}
            </Card>

            <Card title="Per SO" note={<span className="text-body-sm text-muted">{idNumber(view.rows.length)} baris</span>} aside={<Legend />}>
              {groups.length === 0 ? (
                <p className={`${panelBody} text-body text-muted`}>Tidak ada shipment untuk filter ini.</p>
              ) : (
                <>
                  <div ref={page.top} className="overflow-x-auto">
                    <table className="w-full border-collapse text-body">
                      <thead className={panelThead}>
                        <tr className="text-left text-body-sm font-semibold text-muted">
                          <th scope="col" rowSpan={2} className={`${STICKY[0]} bg-snow py-2 ${cellX}`}>Actual ship</th>
                          <th scope="col" rowSpan={2} className={`${STICKY[1]} bg-snow py-2 ${cellX}`}>SO</th>
                          <th scope="col" rowSpan={2} className={`${STICKY[2]} bg-snow py-2 ${cellX}`}>Status</th>
                          {view.lines.map((l) => (
                            <th key={l} scope="colgroup" colSpan={2} className={`pt-2 text-center whitespace-nowrap text-ink ${cellX} ${GROUP}`}>
                              {l}
                            </th>
                          ))}
                          <th scope="col" rowSpan={2} className={`py-2 text-right ${cellX} ${GROUP}`}>Total complete</th>
                          <th scope="col" rowSpan={2} className={`py-2 text-right ${cellX}`}>Total WIP</th>
                          <th scope="col" rowSpan={2} className={`py-2 text-right ${cellX}`}>Grand total</th>
                        </tr>
                        <tr className="text-left text-caption font-semibold text-muted">
                          {view.lines.map((l) => [
                            <th key={`${l}|c`} scope="col" className={`pb-2 text-right whitespace-nowrap ${cellX} ${GROUP}`}>
                              Complete
                            </th>,
                            <th key={`${l}|w`} scope="col" className={`pb-2 text-right whitespace-nowrap ${cellX}`}>
                              WIP
                            </th>,
                          ])}
                        </tr>
                      </thead>
                      <tbody>
                        {page.rows.map((g) => [
                          ...g.rows.map((r, i) => <SoRow key={`${g.date}|${r.so ?? ''}|${r.status}|${i}`} row={r} first={i === 0} lines={view.lines} />),
                          <TotalRow key={`${g.date}|total`} label={`${shipDate(g.date)} Total`} rows={g.rows} lines={view.lines} />,
                        ])}
                      </tbody>
                      <tfoot>
                        <TotalRow label="Grand total" rows={view.rows} lines={view.lines} grand />
                      </tfoot>
                    </table>
                  </div>
                  {page.pager}
                </>
              )}
            </Card>
          </>
        )}
      </main>
    </div>
  )
}
