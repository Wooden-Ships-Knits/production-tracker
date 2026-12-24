import { useCallback, useDeferredValue, useEffect, useEffectEvent, useMemo, useRef, useState, type ReactNode } from 'react'
import { useSearchParams } from 'react-router-dom'
import {
  ApiError,
  readApi,
  type PerfCell,
  type PerfHourRow,
  type PerformanceReport,
  type PerfRow,
  type ShipmentBalance,
  type TransfersHourly,
  type WipEstimate,
  type WipLine,
} from '../../lib/api.ts'
import ExportButton from '../../components/ExportButton.tsx'
import SearchInput from '../../components/SearchInput.tsx'
import { searchRows } from '../../lib/search.ts'
import { useCardSearch } from '../../components/useCardSearch.tsx'
import FilterPanel from '../../components/FilterPanel.tsx'
import FilterSelect from '../../components/FilterSelect.tsx'
import { filterSummary, rangeText } from '../../components/filterText.ts'
import PageTabs from '../../components/PageTabs.tsx'
import { cellX, panelBody, panelThead } from '../../components/panel.ts'
import { pageX } from '../../components/page.ts'
import { usePagination } from '../../components/usePagination.tsx'
import { dateFormat } from '../../lib/intl.ts'
import { useEventStream } from '../../lib/useEventStream.ts'
import { Loading } from '../../components/ui/loading.tsx'
import { excelFileName, factoryToday, sheet, type ExcelColumn, type ExcelSheet } from '../../lib/excel.ts'
import { Card, Kpi } from '../report/Card.tsx'
import { PRODUKSI_TABS, produksiTabChange, type ProduksiTab } from '../report/laporanTabs.ts'
import {
  BY_OPTIONS,
  PERFORMANCE_TABS,
  PERIOD_OPTIONS,
  byKind,
  dec,
  defaultRange,
  hourLabel,
  int,
  monthRange,
  pct,
  periodKind,
  periodLabel,
  shownHours,
  wholePcs,
  type PerformanceTab,
} from './perfFormat.ts'

/** Load whenever `key` (the filters) changes, and again on `refresh()` (new scans) with the same
 * filters. `stale`: the numbers on screen belong to other filters than the ones chosen (dimmed
 * until the new ones are in); `busy`: an answer is on its way, for either reason. */
function useLoad<T>(load: () => Promise<T>, key: string) {
  const [state, setState] = useState<{ data: T | null; error: string | null; done: string; dataKey: string; at: number }>({
    data: null,
    error: null,
    done: '',
    dataKey: '',
    at: 0,
  })
  const [round, setRound] = useState(0)
  const run = useEffectEvent(load)
  const current = `${key}#${round}`
  useEffect(() => {
    let live = true
    run().then(
      (data) => live && setState({ data, error: null, done: current, dataKey: key, at: Date.now() }),
      (e: unknown) => {
        if (!live) return
        const text = e instanceof ApiError ? e.message : 'Server tidak bisa dihubungi'
        setState((s) => ({ ...s, error: text, done: current }))
      },
    )
    return () => {
      live = false
    }
  }, [current, key])
  return {
    data: state.data,
    error: state.error,
    at: state.at,
    busy: state.done !== current,
    stale: state.data !== null && state.dataKey !== key,
    refresh: () => setRound((n) => n + 1),
  }
}

function Status({ state, children }: { state: { data: unknown; error: string | null }; children: ReactNode }) {
  if (state.error)
    return <p role="alert" className="rounded-lg bg-red-soft px-4 py-3 font-semibold text-red">{state.error}</p>
  if (!state.data) return null
  return <>{children}</>
}

type Column<T> = { header: string; numeric?: boolean; cell: (row: T) => ReactNode }

/** A plain table edge to edge in a Card, a page at a time, with an optional totals row. With `groupOf`,
 * the first column (a line) is one cell for the rows of its group on a page, its name kept in view while
 * they scroll (the user, 2026-12-18: Beban per section, each line's sections under it, line and section
 * in their own columns, sections in one straight column). */
function Table<T>({
  columns,
  rows,
  rowKey,
  foot,
  empty = 'Tidak ada data untuk filter ini.',
  resetKey = '',
  groupOf,
}: {
  columns: Column<T>[]
  rows: T[]
  rowKey: (row: T) => string
  foot?: ReactNode[]
  empty?: string
  resetKey?: string
  groupOf?: (row: T) => string
}) {
  const paged = usePagination(rows, resetKey)
  // The header row's height: where a group's sticky name stops under it.
  const [headHeight, setHeadHeight] = useState(0)
  const measureHead = useCallback((el: HTMLTableSectionElement | null) => {
    if (el) setHeadHeight(el.offsetHeight)
  }, [])
  if (rows.length === 0) return <p className={`${panelBody} text-muted`}>{empty}</p>
  return (
    <>
      <div ref={paged.top} className="max-h-[40rem] scroll-mt-24 overflow-auto">
        <table className="w-full border-collapse text-body-sm">
          <thead ref={measureHead} className={`sticky top-0 z-10 ${panelThead}`}>
            <tr className="text-left text-muted">
              {columns.map((c) => (
                <th key={c.header} className={`${cellX} py-2 font-semibold whitespace-nowrap ${c.numeric ? 'text-right' : ''}`}>
                  {c.header}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className={foot ? undefined : '[&>tr:last-child>td]:border-b-0'}>
            {paged.rows.map((row, n) => {
              // Grouped: the first column (the line) is one cell spanning its group's rows on the page, and
              // the name inside it sticks under the header while those rows scroll by (the user,
              // 2026-12-18: SELMA stays in view until its sections end).
              const group = groupOf?.(row)
              const before = n > 0 ? paged.rows[n - 1] : undefined
              const first = group === undefined || before === undefined || groupOf?.(before) !== group
              let span = 1
              if (group !== undefined && first) {
                while (n + span < paged.rows.length && groupOf?.(paged.rows[n + span] as T) === group) span += 1
              }
              return (
                <tr key={rowKey(row)} className="hover:bg-snow">
                  {columns.map((c, i) => {
                    if (i === 0 && group !== undefined && !first) return null
                    // In a row under a spanning cell this is the row's first cell, which the panel would push
                    // 20px in: keep it at the column's own padding, in line with the rows above.
                    const shifted = i === 1 && group !== undefined && !first
                    return (
                      <td
                        key={c.header}
                        rowSpan={i === 0 && group !== undefined ? span : undefined}
                        className={`border-b border-line ${cellX} py-2 ${shifted ? 'pl-2.5!' : ''} ${c.numeric ? 'text-right tabular-nums whitespace-nowrap' : ''} ${i === 0 ? 'font-semibold whitespace-nowrap' : ''} ${i === 0 && group !== undefined ? 'align-top' : ''}`}
                      >
                        {i === 0 && group !== undefined ? (
                          <div className="sticky" style={{ top: headHeight }}>
                            {c.cell(row)}
                          </div>
                        ) : (
                          c.cell(row)
                        )}
                      </td>
                    )
                  })}
                </tr>
              )
            })}
          </tbody>
          {foot && (
            <tfoot className="bg-snow">
              <tr className="font-semibold">
                {foot.map((cell, i) => (
                  <td key={columns[i]?.header ?? i} className={`${cellX} py-2 ${columns[i]?.numeric ? 'text-right tabular-nums whitespace-nowrap' : ''}`}>
                    {cell}
                  </td>
                ))}
              </tr>
            </tfoot>
          )}
        </table>
      </div>
      {paged.pager}
    </>
  )
}

const muted = (text: ReactNode) => <span className="text-muted">{text}</span>
const orDash = (s: string | null | undefined) => s || '–'
const dayText = (day: string | null) => (day ? day.split('-').reverse().join('/') : '–')

/** Shown above a tab when MINUTE PRODUCE was never imported: every earned minute is 0. */
function MinutesMissing() {
  return (
    <p role="status" className="rounded-lg bg-yellow-soft px-4 py-3 text-body-sm text-yellow-ink">
      <strong>Menit standar belum ada.</strong> Sheet MINUTE PRODUCE belum diimport (Kanban › Kapasitas line, bagian
      admin), jadi menit standar, efisiensi, kapasitas dan estimasi WIP belum bisa dihitung. Output dan WIP (pcs) tetap
      tampil.
    </p>
  )
}

// ---- Output and Efisiensi ------------------------------------------------------------------

const BY_NOTE = {
  factory: 'Output pabrik = good garment diterima ST5 (line kanban job, dikurangi koreksi).',
  line: 'Output line = good garment diterima ST5 per line kanban job (dikurangi koreksi).',
  section:
    'Output section = pcs garmen selesai di proses utamanya (Rajut: KNIT, Linking: LINKING, Finishing: FIN, QC: QC), di line stasiun yang men-scan.',
  operator: 'Output operator = pcs yang ia SELESAI-kan di proses utama section (setiap bagian dihitung, repair tidak).',
} as const

function identityColumns(report: PerformanceReport): Column<PerfRow>[] {
  const first: Column<PerfRow> = {
    header: report.by === 'operator' ? 'Operator' : report.by === 'section' ? 'Section' : 'Line',
    cell: (r) =>
      report.by === 'operator' ? (
        <>
          {r.label}
          {r.badge && r.badge !== r.label && <span className="block text-caption font-normal text-muted">{r.badge}</span>}
        </>
      ) : (
        r.label
      ),
  }
  if (report.by !== 'operator') return [first]
  return [first, { header: 'Line', cell: (r) => orDash(r.line) }, { header: 'Section', cell: (r) => orDash(r.section_label) }]
}

function identityExcel(report: PerformanceReport): ExcelColumn<PerfRow>[] {
  const first: ExcelColumn<PerfRow> = {
    header: report.by === 'operator' ? 'Operator' : report.by === 'section' ? 'Section' : 'Line',
    value: (r) => r.label,
  }
  if (report.by !== 'operator') return [first]
  return [
    first,
    { header: 'NIK', value: (r) => r.badge },
    { header: 'Line', value: (r) => r.line },
    { header: 'Section', value: (r) => r.section_label },
  ]
}

function OutputTab({ report, fileName }: { report: PerformanceReport; fileName: string }) {
  const labels = report.periods.map((p) => periodLabel(p, report.period))
  const rows = report.rows
  // The factory row of the per-line view is already the total: shown as the foot.
  const total = report.by === 'line' ? rows.find((r) => r.key === 'PABRIK') : undefined
  const body = total ? rows.filter((r) => r !== total) : rows
  const ident = identityColumns(report)
  const columns: Column<PerfRow>[] = [
    ...ident,
    ...labels.map((label, i) => ({
      header: label,
      numeric: true,
      cell: (r: PerfRow) => (r.cells[i]?.pcs ? int(r.cells[i].pcs) : muted('0')),
    })),
    { header: 'Total', numeric: true, cell: (r) => <strong>{int(r.total.pcs)}</strong> },
  ]
  const sheets = (): ExcelSheet[] => [
    sheet<PerfRow>(
      'Output',
      [
        ...identityExcel(report),
        ...labels.map((label, i) => ({ header: label, value: (r: PerfRow) => r.cells[i]?.pcs ?? 0, kind: 'number' as const })),
        { header: 'Total', value: (r) => r.total.pcs, kind: 'number' },
      ],
      rows,
    ),
  ]
  return (
    <Card
      title={`Output per ${BY_OPTIONS.find((o) => o.value === report.by)?.label.toLowerCase()}`}
      note={muted(`${PERIOD_OPTIONS.find((o) => o.value === report.period)?.label} · pcs`)}
      aside={<ExportButton fileName={fileName} sheets={sheets} />}
    >
      <p className={`${panelBody} text-body-sm text-muted`}>{BY_NOTE[report.by]}</p>
      <Table
        columns={columns}
        rows={body}
        rowKey={(r) => r.key}
        resetKey={`${report.by}|${report.period}`}
        foot={
          total
            ? ['Pabrik', ...total.cells.map((c) => int(c.pcs)), int(total.total.pcs)]
            : undefined
        }
      />
    </Card>
  )
}

const withMp = (report: PerformanceReport) => report.by === 'factory' || report.by === 'line'

function totalColumns(report: PerformanceReport): Column<PerfRow>[] {
  const t = (f: (c: PerfCell) => ReactNode, header: string): Column<PerfRow> => ({
    header,
    numeric: true,
    cell: (r) => f(r.total),
  })
  return [
    t((c) => int(c.pcs), 'Output (pcs)'),
    t((c) => int(c.earned_minutes), 'Menit standar'),
    t((c) => int(c.actual_minutes), 'Menit kerja'),
    t((c) => <strong>{pct(c.efficiency)}</strong>, 'Efisiensi'),
    ...(withMp(report)
      ? [
          t((c) => dec(c.person_hours), 'Jam-orang'),
          t((c) => (c.productivity === null ? '–' : c.productivity.toFixed(3).replace('.', ',')), 'Pcs / jam-orang'),
          t((c) => dec(c.per_operator), 'Pcs / operator'),
          t((c) => (c.days_without_mp ? <span className="text-sun-ink">{int(c.days_without_mp)} hari</span> : muted('0')), 'Tanpa MP'),
        ]
      : []),
    t((c) => (c.no_minutes_qty ? <span className="text-sun-ink">{int(c.no_minutes_qty)}</span> : muted('0')), 'Pcs tanpa menit'),
  ]
}

// The factory's row (app/performance_report.py FACTORY): the total, kept on screen while searching.
const FACTORY_KEY = 'PABRIK'
const perfRowText = (r: PerfRow) => [r.label, r.badge, r.line, r.section_label]
const SEARCH_LABEL = { factory: 'Cari', line: 'Cari line', section: 'Cari section', operator: 'Cari operator, NIK, line' } as const

function EfficiencyTab({ report, fileName }: { report: PerformanceReport; fileName: string }) {
  // One search for both tables, which list the same rows (the user, 2026-12-18); deferred for low-spec PCs.
  const [search, setSearch] = useState('')
  const query = useDeferredValue(search)
  const searching = query.trim() !== ''
  const rows = useMemo(() => {
    if (!searching) return report.rows
    const found = new Set(searchRows(report.rows, query, perfRowText))
    return report.rows.filter((r) => found.has(r) || r.key === FACTORY_KEY)
  }, [report.rows, query, searching])
  const matched = rows.filter((r) => r.key !== FACTORY_KEY).length
  const of = report.rows.filter((r) => r.key !== FACTORY_KEY).length
  const count = searching ? `${matched} dari ${of}` : null
  const resetKey = `${report.by}|${report.period}|${query}`
  const empty = searching ? 'Tidak ada yang cocok.' : undefined
  const labels = report.periods.map((p) => periodLabel(p, report.period))
  const columns: Column<PerfRow>[] = [
    ...identityColumns(report),
    ...labels.map((label, i) => ({
      header: label,
      numeric: true,
      cell: (r: PerfRow) => pct(r.cells[i]?.efficiency),
    })),
  ]
  const cellExcel = (header: string, value: (c: PerfCell) => number | null): ExcelColumn<PerfRow> => ({
    header,
    value: (r) => value(r.total),
    kind: 'number',
  })
  const sheets = (): ExcelSheet[] => [
    sheet<PerfRow>(
      'Efisiensi',
      [
        ...identityExcel(report),
        ...labels.map((label, i) => ({
          header: `${label} efisiensi`,
          value: (r: PerfRow) => r.cells[i]?.efficiency ?? null,
          kind: 'number' as const,
        })),
        cellExcel('Output (pcs)', (c) => c.pcs),
        cellExcel('Menit standar', (c) => c.earned_minutes),
        cellExcel('Menit kerja', (c) => c.actual_minutes),
        cellExcel('Efisiensi', (c) => c.efficiency),
        ...(withMp(report)
          ? [
              cellExcel('Jam-orang', (c) => c.person_hours),
              cellExcel('Pcs per jam-orang', (c) => c.productivity),
              cellExcel('Pcs per operator', (c) => c.per_operator),
              cellExcel('Hari tanpa MP', (c) => c.days_without_mp),
            ]
          : []),
        cellExcel('Pcs tanpa menit', (c) => c.no_minutes_qty),
      ],
      report.rows,
    ),
  ]
  return (
    <div className="grid gap-[0.9375rem]">
      {!report.minutes_loaded && <MinutesMissing />}
      <Card
        title={`Efisiensi per ${BY_OPTIONS.find((o) => o.value === report.by)?.label.toLowerCase()}`}
        note={muted([PERIOD_OPTIONS.find((o) => o.value === report.period)?.label, count].filter(Boolean).join(' · '))}
        aside={
          <div className="flex w-full max-w-lg items-center justify-end gap-2 sm:w-auto">
            {report.by !== 'factory' && (
              <SearchInput label={SEARCH_LABEL[report.by]} placeholder={`${SEARCH_LABEL[report.by]}…`} value={search} onChange={setSearch} />
            )}
            <ExportButton fileName={fileName} sheets={sheets} />
          </div>
        }
      >
        <Table columns={columns} rows={rows} rowKey={(r) => r.key} resetKey={resetKey} empty={empty} />
      </Card>
      <Card
        title="Total periode"
        note={muted([withMp(report) ? 'efisiensi dan produktivitas' : 'efisiensi', count].filter(Boolean).join(' · '))}
      >
        <Table
          columns={[...identityColumns(report), ...totalColumns(report)]}
          rows={rows}
          rowKey={(r) => r.key}
          resetKey={resetKey}
          empty={empty}
        />
      </Card>
      <Card title="Dasar perhitungan">
        <div className={`${panelBody} grid gap-2 text-body-sm`}>
          <p>
            <strong>Menit standar diperoleh</strong> = Σ (pcs selesai tiap style × menit standar per pcs di section itu,
            sheet MINUTE PRODUCE). <strong>Efisiensi</strong> = menit standar diperoleh ÷ menit kerja aktual × 100%,
            dijumlah dulu, bukan rata-rata persen.
          </p>
          <p>
            Line dan section: menit kerja = MP × jam kerja × 60 dari Kapasitas line, hanya hari yang diisi; hari tanpa MP
            tidak dihitung (kolom Tanpa MP). Efisiensi line = menit standar semua section di stasiun line itu ÷ menit
            kerja semua operator line. Operator: menit kerja = menit lot MULAI–SELESAI miliknya; satu bagian (badan
            depan) mendapat bagiannya dari menit garmen; repair memakai menit tanpa menambah pcs.
          </p>
          <p>
            <strong>Produktivitas</strong> = pcs good garment diterima ST5 ÷ jam-orang (MP × jam); per operator = pcs ÷
            MP per hari kerja.
          </p>
          {report.minute_columns.length > 0 && (
            <p className="text-muted">
              Kolom MINUTE PRODUCE → section:{' '}
              {report.minute_columns.map((c) => `${c.column} → ${c.section_label}`).join(' · ')}
            </p>
          )}
        </div>
      </Card>
    </div>
  )
}

// ---- Transfer per jam ----------------------------------------------------------------------

type HourCounts = Pick<PerfHourRow, 'sent' | 'received' | 'sent_total' | 'received_total'>

function HourTable<R extends HourCounts>({
  rows,
  hours,
  kind,
  first,
  label,
  rowKey,
}: {
  rows: R[]
  hours: number[]
  kind: 'sent' | 'received'
  first: string
  label: (row: R) => string
  rowKey: (row: R) => string
}) {
  const total = kind === 'sent' ? 'sent_total' : 'received_total'
  return (
    <Table<R>
      columns={[
        { header: first, cell: (r) => label(r) },
        ...hours.map((h) => ({
          header: hourLabel(h),
          numeric: true,
          cell: (r: R) => (r[kind][h] ? int(r[kind][h]) : muted('0')),
        })),
        { header: 'Total', numeric: true, cell: (r) => <strong>{int(r[total])}</strong> },
      ]}
      rows={rows}
      rowKey={rowKey}
    />
  )
}

function TransferTab({ data, fileName }: { data: TransfersHourly; fileName: string }) {
  const hours = shownHours(data.rows)
  const lines = data.rows
  const hourExcel = <R extends { sent: number[]; received: number[] }>(kind: 'sent' | 'received'): ExcelColumn<R>[] =>
    hours.map((h) => ({ header: hourLabel(h), value: (r: R) => r[kind][h] ?? 0, kind: 'number' as const }))
  const sheets = (): ExcelSheet[] => [
    sheet<PerfHourRow>('Kirim ke ST5', [{ header: 'Line', value: (r) => r.label }, ...hourExcel('sent'), { header: 'Total', value: (r) => r.sent_total, kind: 'number' }], lines),
    sheet<PerfHourRow>('Diterima ST5', [{ header: 'Line', value: (r) => r.label }, ...hourExcel('received'), { header: 'Total', value: (r) => r.received_total, kind: 'number' }], lines),
    sheet<TransfersHourly['by_day'][number]>(
      'Per hari',
      [{ header: 'Tanggal', value: (r) => r.date, kind: 'date' }, ...hourExcel('received'), { header: 'Diterima', value: (r) => r.received_total, kind: 'number' }, { header: 'Dikirim', value: (r) => r.sent_total, kind: 'number' }],
      data.by_day,
    ),
  ]
  return (
    <div className="grid gap-[0.9375rem]">
      <div className="grid gap-[0.9375rem] sm:grid-cols-3">
        <Kpi label="Dikirim ke ST5" value={int(data.total.sent)} unit="pcs" hint="Kirim ke ST5 dari line" />
        <Kpi label="Diterima ST5" value={int(data.total.received)} unit="pcs" hint="Scan tag di ST5, dikurangi koreksi" />
        <Kpi label="Rata-rata per hari" value={dec(data.total.received / Math.max(1, data.days))} unit="pcs" hint={`${data.days} hari kalender`} />
      </div>
      <Card title="Diterima ST5 per jam" note={muted('line kanban job')} aside={<ExportButton fileName={fileName} sheets={sheets} />}>
        <HourTable rows={lines} hours={hours} kind="received" first="Line" label={(r) => r.label} rowKey={(r) => r.key} />
      </Card>
      <Card title="Dikirim ke ST5 per jam" note={muted('Kirim ke ST5, line pengirim')}>
        <HourTable rows={lines} hours={hours} kind="sent" first="Line" label={(r) => r.label} rowKey={(r) => r.key} />
      </Card>
      {data.by_day.length > 1 && (
        <Card title="Diterima ST5 per hari per jam" note={muted('pabrik')}>
          <HourTable
            rows={data.by_day}
            hours={hours}
            kind="received"
            first="Tanggal"
            label={(r) => dayText(r.date)}
            rowKey={(r) => r.date}
          />
        </Card>
      )}
      <p className="text-body-sm text-muted">
        Jam = jam scan (WITA). 0 berarti tidak ada catatan pada jam itu, bukan bukti produksi berhenti.
      </p>
    </div>
  )
}

// ---- WIP & estimasi ------------------------------------------------------------------------

const hoursText = (h: number | null | undefined) => (h === null || h === undefined ? '–' : `${dec(h)} jam`)

type WipDetail = WipLine['sections'][number] & { line: string; key: string; hours: number | null }
// What each WIP card's search looks in (the user, 2026-12-18).
const wipLineText = (l: WipLine) => [l.line]
const wipDetailText = (d: WipDetail) => [d.line, d.label, d.section]
const withNote = (...parts: (string | null | undefined)[]) => muted(parts.filter(Boolean).join(' · '))

function WipTab({ data, fileName }: { data: WipEstimate; fileName: string }) {
  const sections = data.factory.sections
  const afterQc = (l: WipLine) => Math.max(0, l.wip - (l.sections.find((s) => s.section === 'QC')?.remaining ?? 0))
  type Detail = WipDetail
  const details = useMemo<Detail[]>(
    () =>
      data.lines.flatMap((l) =>
        l.sections
          .filter((s) => s.remaining > 0)
          .map((s) => ({ ...s, line: l.line, key: `${l.line}|${s.section}`, hours: l.hours_per_day })),
      ),
    [data.lines],
  )
  const sectionLabel = (code: string | null) => sections.find((s) => s.section === code)?.label ?? '–'
  // A search per card: the line, the bottleneck's section, a section of the line.
  const wipLines = useCardSearch(data.lines, wipLineText, 'Cari line', 'line')
  const estimateText = useMemo(
    () => (l: WipLine) => [l.line, l.bottleneck, sections.find((s) => s.section === l.bottleneck)?.label],
    [sections],
  )
  const estimates = useCardSearch(data.lines, estimateText, 'Cari line, bottleneck', 'line')
  const loads = useCardSearch(details, wipDetailText, 'Cari line, section', 'baris')
  const noMatch = 'Tidak ada yang cocok.'
  const sheets = (): ExcelSheet[] => [
    sheet<WipLine>(
      'WIP per line',
      [
        { header: 'Line', value: (l) => l.line },
        { header: 'Job', value: (l) => l.jobs, kind: 'number' },
        { header: 'WIP (pcs)', value: (l) => l.wip, kind: 'number' },
        ...sections.map((s) => ({
          header: s.label,
          value: (l: WipLine) => l.sections.find((x) => x.section === s.section)?.in_section ?? 0,
          kind: 'number' as const,
        })),
        { header: 'Setelah QC', value: (l) => afterQc(l), kind: 'number' },
        { header: 'MP', value: (l) => l.mp_total, kind: 'number' },
        { header: 'Jam / hari', value: (l) => l.hours_per_day, kind: 'number' },
        { header: 'Jam dibutuhkan', value: (l) => l.hours_needed, kind: 'number' },
        { header: 'Hari kerja', value: (l) => l.workdays, kind: 'number' },
        { header: 'Perkiraan selesai', value: (l) => l.finish_date, kind: 'date' },
        { header: 'Bottleneck', value: (l) => l.bottleneck },
        { header: 'Kapasitas / hari', value: (l) => (l.capacity_per_day === null ? null : Math.floor(l.capacity_per_day)), kind: 'number' },
      ],
      data.lines,
    ),
    sheet<Detail>(
      'Beban per section',
      [
        { header: 'Line', value: (d) => d.line },
        { header: 'Section', value: (d) => d.label },
        { header: 'Sisa WIP (pcs)', value: (d) => d.remaining, kind: 'number' },
        { header: 'Pcs tanpa menit', value: (d) => d.no_minutes_qty, kind: 'number' },
        { header: 'Menit / pcs', value: (d) => d.avg_minutes ?? null, kind: 'number' },
        { header: 'Beban (menit)', value: (d) => d.workload_minutes, kind: 'number' },
        { header: 'MP', value: (d) => d.mp ?? null, kind: 'number' },
        { header: 'Jam dibutuhkan', value: (d) => d.hours_needed ?? null, kind: 'number' },
        { header: 'Kapasitas / hari', value: (d) => (d.capacity_per_day == null ? null : Math.floor(d.capacity_per_day)), kind: 'number' },
      ],
      details,
    ),
  ]
  return (
    <div className="grid gap-[0.9375rem]">
      {!data.minutes_loaded && <MinutesMissing />}
      {/* No "Perkiraan WIP selesai" card (the user, 2026-12-18): each line's estimate is in Estimasi WIP selesai. */}
      <div className="grid gap-[0.9375rem] sm:grid-cols-3">
        <Kpi label="WIP pabrik" value={int(data.factory.wip)} unit="pcs" hint={`${int(data.factory.jobs)} job sudah mulai, belum diterima ST5`} />
        {sections.slice(0, 2).map((s) => (
          <Kpi key={s.section} label={`Sisa ${s.label}`} value={int(s.remaining)} unit="pcs" hint="WIP yang belum lewat section ini" />
        ))}
      </div>
      <Card
        title="WIP per line"
        note={withNote('pcs sekarang', wipLines.count)}
        aside={
          <div className="flex w-full max-w-lg items-center justify-end gap-2 sm:w-auto">
            {wipLines.box}
            <ExportButton fileName={fileName} sheets={sheets} />
          </div>
        }
      >
        <Table<WipLine>
          columns={[
            { header: 'Line', cell: (l) => l.line },
            { header: 'Job', numeric: true, cell: (l) => int(l.jobs) },
            { header: 'WIP', numeric: true, cell: (l) => <strong>{int(l.wip)}</strong> },
            ...sections.map((s) => ({
              header: s.label,
              numeric: true,
              cell: (l: WipLine) => int(l.sections.find((x) => x.section === s.section)?.in_section ?? 0),
            })),
            { header: 'Setelah QC', numeric: true, cell: (l) => int(afterQc(l)) },
          ]}
          rows={wipLines.rows}
          rowKey={(l) => l.line}
          resetKey={wipLines.resetKey}
          empty={wipLines.searching ? noMatch : undefined}
          foot={[
            'Pabrik',
            int(data.factory.jobs),
            int(data.factory.wip),
            ...sections.map((s) => int(s.in_section)),
            int(data.lines.reduce((n, l) => n + afterQc(l), 0)),
          ]}
        />
      </Card>
      <Card title="Estimasi WIP selesai" note={withNote(estimates.count)} aside={estimates.box}>
        <Table<WipLine>
          columns={[
            { header: 'Line', cell: (l) => l.line },
            { header: 'MP', numeric: true, cell: (l) => dec(l.mp_total) },
            { header: 'Jam / hari', numeric: true, cell: (l) => dec(l.hours_per_day) },
            ...sections.map((s) => ({
              header: s.label,
              numeric: true,
              cell: (l: WipLine) => hoursText(l.sections.find((x) => x.section === s.section)?.hours_needed),
            })),
            { header: 'Bottleneck', cell: (l) => sectionLabel(l.bottleneck) },
            { header: 'Hari kerja', numeric: true, cell: (l) => dec(l.workdays) },
            {
              header: 'Perkiraan selesai',
              numeric: true,
              cell: (l) => (
                <>
                  <strong>{dayText(l.finish_date)}</strong>
                  {!l.complete && <span className="block text-caption font-normal text-sun-ink">belum lengkap</span>}
                </>
              ),
            },
            { header: 'Kapasitas / hari', numeric: true, cell: (l) => wholePcs(l.capacity_per_day) },
            { header: 'MP dari', cell: (l) => muted(dayText(l.mp_day)) },
          ]}
          rows={estimates.rows}
          rowKey={(l) => l.line}
          resetKey={estimates.resetKey}
          empty={estimates.searching ? noMatch : undefined}
        />
        <p className={`${panelBody} text-body-sm text-muted`}>
          Beban section = Σ (WIP pcs yang belum lewat section × menit standar section). Jam dibutuhkan = beban ÷ (MP
          section × {pct(data.planning_efficiency)} × 60). Hari kerja = jam section terlama ÷ jam kerja line; tanggal
          dihitung dari hari ini, Minggu dilewati. MP dan jam dari Kapasitas line terakhir yang diisi. Kapasitas = MP ×
          jam × 60 × efisiensi planning ÷ rata-rata menit/pcs WIP line (pcs utuh), section terlemah. &quot;Belum
          lengkap&quot;: ada section dengan WIP tanpa menit standar atau MP.
        </p>
      </Card>
      <Card title="Beban per section" note={withNote(loads.count)} aside={loads.box}>
        <Table<Detail>
          columns={[
            { header: 'Line', cell: (d) => d.line },
            { header: 'Section', cell: (d) => d.label },
            { header: 'Sisa WIP', numeric: true, cell: (d) => int(d.remaining) },
            { header: 'Tanpa menit', numeric: true, cell: (d) => (d.no_minutes_qty ? <span className="text-sun-ink">{int(d.no_minutes_qty)}</span> : muted('0')) },
            { header: 'Menit / pcs', numeric: true, cell: (d) => dec(d.avg_minutes) },
            { header: 'Beban (menit)', numeric: true, cell: (d) => int(d.workload_minutes) },
            { header: 'MP', numeric: true, cell: (d) => dec(d.mp) },
            { header: 'Jam dibutuhkan', numeric: true, cell: (d) => hoursText(d.hours_needed) },
            { header: 'Kapasitas / hari', numeric: true, cell: (d) => wholePcs(d.capacity_per_day) },
          ]}
          rows={loads.rows}
          rowKey={(d) => d.key}
          groupOf={(d) => d.line}
          resetKey={loads.resetKey}
          empty={loads.searching ? noMatch : undefined}
        />
      </Card>
    </div>
  )
}

// ---- Balance shipment ----------------------------------------------------------------------

function ShipmentTab({ data, fileName, searching }: { data: ShipmentBalance; fileName: string; searching: boolean }) {
  const noMatch = 'Tidak ada order yang cocok dengan pencarian di periode ini.'
  type Row = ShipmentBalance['by_line'][number] | ShipmentBalance['by_date'][number]
  const counts: Column<Row>[] = [
    { header: 'Order', numeric: true, cell: (r) => int(r.orders) },
    { header: 'Qty order', numeric: true, cell: (r) => int(r.order_qty) },
    { header: 'Diterima ST5', numeric: true, cell: (r) => int(r.received) },
    { header: 'Balance', numeric: true, cell: (r) => <strong>{int(r.balance)}</strong> },
    { header: 'Terlambat', numeric: true, cell: (r) => (r.overdue ? <span className="text-red">{int(r.overdue)}</span> : muted('0')) },
    { header: 'Packed', numeric: true, cell: (r) => int(r.packed) },
    { header: '% diterima', numeric: true, cell: (r) => pct(r.order_qty ? r.received / r.order_qty : null) },
  ]
  const t = data.total
  const foot = ['Pabrik', int(t.orders), int(t.order_qty), int(t.received), int(t.balance), int(t.overdue), int(t.packed), pct(t.order_qty ? t.received / t.order_qty : null)]
  const countExcel: ExcelColumn<Row>[] = [
    { header: 'Order', value: (r) => r.orders, kind: 'number' },
    { header: 'Qty order', value: (r) => r.order_qty, kind: 'number' },
    { header: 'Diterima ST5', value: (r) => r.received, kind: 'number' },
    { header: 'Balance', value: (r) => r.balance, kind: 'number' },
    { header: 'Terlambat', value: (r) => r.overdue, kind: 'number' },
    { header: 'Packed', value: (r) => r.packed, kind: 'number' },
  ]
  const sheets = (): ExcelSheet[] => [
    sheet<Row>('Per line', [{ header: 'Line', value: (r) => ('line' in r ? r.line : '') }, ...countExcel], data.by_line),
    sheet<Row>('Per tanggal', [{ header: 'Tanggal kirim', value: (r) => ('date' in r ? r.date : ''), kind: 'date' }, ...countExcel], data.by_date),
  ]
  return (
    <div className="grid gap-[0.9375rem]">
      <div className="grid gap-[0.9375rem] sm:grid-cols-2 lg:grid-cols-4">
        <Kpi label="Qty order" value={int(t.order_qty)} unit="pcs" hint={`${int(t.orders)} order dengan tanggal kirim di periode`} />
        <Kpi label="Diterima ST5" value={int(t.received)} unit="pcs" hint={`${pct(t.order_qty ? t.received / t.order_qty : null)} dari qty order`} />
        <Kpi label="Balance" value={int(t.balance)} unit="pcs" hint="Qty order belum diterima" />
        <Kpi label="Terlambat" value={int(t.overdue)} unit="pcs" hint="Balance dengan tanggal kirim sebelum hari ini" tone={t.overdue ? 'sun' : 'ink'} />
      </div>
      <Card title="Balance per line" note={muted('line di plan shipment')} aside={<ExportButton fileName={fileName} sheets={sheets} />}>
        <Table<Row>
          columns={[{ header: 'Line', cell: (r) => ('line' in r ? r.line : '') }, ...counts]}
          rows={data.by_line}
          rowKey={(r) => ('line' in r ? r.line : '')}
          foot={foot}
          empty={searching ? noMatch : 'Tidak ada order dengan tanggal kirim di periode ini. Plan shipment (RAW Master Updated) diimport di Pengaturan › Shipment.'}
        />
      </Card>
      <Card title="Balance per tanggal kirim" note={muted('T, atau K bila T kosong')}>
        <Table<Row>
          columns={[{ header: 'Tanggal kirim', cell: (r) => ('date' in r ? dayText(r.date) : '') }, ...counts]}
          rows={data.by_date}
          rowKey={(r) => ('date' in r ? r.date : '')}
          foot={foot}
          empty={searching ? noMatch : 'Tidak ada order dengan tanggal kirim di periode ini.'}
        />
      </Card>
    </div>
  )
}

// ---- the page ------------------------------------------------------------------------------

const clock = dateFormat({ hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Makassar' })

const dateInput = 'rounded-lg border border-line bg-paper px-3 py-2 text-body hover:border-blue'

function DateRange({ from, to, onChange }: { from: string; to: string; onChange: (from: string, to: string) => void }) {
  return (
    <div role="group" aria-labelledby="perf-range" className="grid gap-1">
      <span id="perf-range" className="text-body-sm font-semibold text-muted">
        Tanggal
      </span>
      <div className="flex flex-wrap items-center gap-2">
        <input type="date" aria-label="Dari tanggal" value={from} max={to} onChange={(e) => e.target.value && onChange(e.target.value, to)} className={dateInput} />
        <span className="text-muted">–</span>
        <input type="date" aria-label="Sampai tanggal" value={to} min={from} onChange={(e) => e.target.value && onChange(from, e.target.value)} className={dateInput} />
      </div>
    </div>
  )
}

/** Performa produksi (the user, 2026-12-18): output, efficiency, hourly transfers, WIP with its finish
 * estimate and the shipment balance, for the factory, a line, a section, an operator. Its tabs are tabs of
 * Laporan produksi (/laporan-produksi?tab=output …; the user, 2026-12-18), next to Realtime and Analisis. */
export default function PerformancePage({ tab }: { tab: PerformanceTab }) {
  const [params, setParams] = useSearchParams()
  const kind = periodKind(params.get('periode'))
  const by = byKind(params.get('per'))
  const line = params.get('line') ?? ''
  // Balance shipment's one search (the user, 2026-12-18), worked out on the server over the orders, so
  // the cards and both tables follow it; in the link as `cari`, sent once typing stops.
  const cari = params.get('cari') ?? ''
  const [typed, setTyped] = useState(cari)
  const today = factoryToday()
  const range = tab === 'transfer' ? { from: today, to: today } : tab === 'shipment' ? monthRange(today) : defaultRange(kind, today)
  const from = params.get('dari') || range.from
  const to = params.get('sampai') || range.to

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

  const applySearch = useEffectEvent((value: string) => {
    if (value !== cari) set({ cari: value })
  })
  useEffect(() => {
    const wait = setTimeout(() => applySearch(typed.trim()), 400)
    return () => clearTimeout(wait)
  }, [typed])

  const [lines, setLines] = useState<string[]>([])
  useEffect(() => {
    readApi.analysisOptions().then(
      (o) => setLines(o.lines),
      () => setLines([]),
    )
  }, [])

  const perfKey = `${tab}|${from}|${to}|${kind}|${by}|${line}|${tab === 'shipment' ? cari : ''}`
  const report = useLoad<unknown>(() => {
    if (tab === 'output' || tab === 'efisiensi')
      return readApi.performance({ from, to, period: kind, by, line: line || null })
    if (tab === 'transfer') return readApi.performanceTransfers({ from, to, line: line || null })
    if (tab === 'wip') return readApi.performanceWip(line || null)
    return readApi.performanceShipment({ from, to, q: cari || null })
  }, perfKey)

  // New scans, receipts and sends change every tab: load again once they settle (5 s after the last
  // one), at most every 30 s, since a report takes a few seconds to work out on the server.
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const lastLive = useRef(0)
  const scheduleRefresh = () => {
    if (timer.current) clearTimeout(timer.current)
    const wait = Math.max(5_000, 30_000 - (Date.now() - lastLive.current))
    timer.current = setTimeout(() => {
      timer.current = null
      lastLive.current = Date.now()
      report.refresh()
    }, wait)
  }
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current)
    },
    [],
  )
  const stream = useEventStream(readApi.streamUrl(null), {
    scan: scheduleRefresh,
    change: scheduleRefresh,
    reconnect: scheduleRefresh,
  })

  const fileName = excelFileName(
    [
      'Performa produksi',
      PERFORMANCE_TABS.find((t) => t.key === tab)?.label,
      tab === 'output' || tab === 'efisiensi' ? `per ${BY_OPTIONS.find((o) => o.value === by)?.label}` : null,
      tab === 'output' || tab === 'efisiensi' ? PERIOD_OPTIONS.find((o) => o.value === kind)?.label : null,
      line && tab !== 'shipment' ? `Line ${line}` : null,
      cari && tab === 'shipment' ? `cari ${cari}` : null,
      tab !== 'wip' ? `${from} ${to}` : null,
    ],
    today,
  )

  const selectTab = (next: ProduksiTab) => set(produksiTabChange(tab, next))
  // A new period kind opens on its own default range.
  const selectKind = (next: string) => set({ periode: next === 'day' ? '' : next, dari: '', sampai: '' })

  const data = report.data
  return (
    <div className="min-h-full bg-snow text-ink">
      <header className={`sticky top-page z-30 border-b border-line bg-paper pt-2 pb-[0.4375rem] shadow-sm ${pageX}`}>
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex min-h-12 items-center gap-4">
            <h1 className="font-display text-h2">Laporan produksi</h1>
          </div>
          <p className="flex items-center gap-2 rounded-full bg-snow px-3 py-1 text-body-sm font-semibold">
            <span className={`size-2.5 rounded-full ${stream === 'live' ? 'bg-kale' : 'bg-sun'}`} aria-hidden="true" />
            {stream === 'live' ? 'Live' : 'Menyambung…'}
          </p>
        </div>
        <div className="-mb-[0.4375rem]">
          <PageTabs label="Laporan produksi" tabs={PRODUKSI_TABS} current={tab} onSelect={selectTab} />
        </div>
      </header>

      <main className={`grid min-w-0 grid-cols-1 gap-[0.9375rem] py-6 ${pageX}`}>
        <FilterPanel
          label="Filter"
          summary={filterSummary([
            (tab === 'output' || tab === 'efisiensi') && `Per ${BY_OPTIONS.find((o) => o.value === by)?.label.toLowerCase()}`,
            tab !== 'wip' && rangeText(from, to, today),
            tab === 'shipment' ? cari && `cari “${cari}”` : line ? `Line ${line}` : 'Semua line',
          ])}
        >
          {(tab === 'output' || tab === 'efisiensi') && (
            <>
              <FilterSelect label="Per" value={by} options={BY_OPTIONS} onChange={(v) => set({ per: v === 'line' ? '' : v })} />
              <FilterSelect label="Periode" value={kind} options={PERIOD_OPTIONS} onChange={selectKind} />
            </>
          )}
          {tab !== 'wip' && <DateRange from={from} to={to} onChange={(a, b) => set({ dari: a, sampai: b })} />}
          {tab === 'shipment' && (
            <label className="grid gap-1">
              <span className="text-body-sm font-semibold text-muted">Cari</span>
              <SearchInput label="Cari SO, style, warna, line" placeholder="SO, style, warna, size, line…" value={typed} onChange={setTyped} />
            </label>
          )}
          {tab !== 'shipment' && (
            <FilterSelect
              label="Line"
              value={line}
              options={[{ value: '', label: 'Semua line' }, ...lines.map((l) => ({ value: l, label: l }))]}
              onChange={(v) => set({ line: v })}
            />
          )}
        </FilterPanel>

        {report.busy ? (
          <Loading size="sm" text={report.stale || !data ? 'Memuat data…' : 'Memperbarui data…'} />
        ) : (
          report.at > 0 && (
            <p className="text-body-sm text-muted">
              Diperbarui {clock.format(report.at)} WITA · otomatis saat ada scan baru
            </p>
          )
        )}

        <div className={report.stale ? 'pointer-events-none opacity-50 transition-opacity' : 'transition-opacity'} aria-busy={report.busy}>
        <Status state={report}>
          {data !== null && (tab === 'output' || tab === 'efisiensi') && 'periods' in (data as object) && (
            tab === 'output' ? (
              <OutputTab report={data as PerformanceReport} fileName={fileName} />
            ) : (
              <EfficiencyTab report={data as PerformanceReport} fileName={fileName} />
            )
          )}
          {data !== null && tab === 'transfer' && 'by_day' in (data as object) && (
            <TransferTab data={data as TransfersHourly} fileName={fileName} />
          )}
          {data !== null && tab === 'wip' && 'factory' in (data as object) && <WipTab data={data as WipEstimate} fileName={fileName} />}
          {data !== null && tab === 'shipment' && 'by_date' in (data as object) && (
            <ShipmentTab data={data as ShipmentBalance} fileName={fileName} searching={cari !== ''} />
          )}
        </Status>
        </div>
      </main>
    </div>
  )
}
