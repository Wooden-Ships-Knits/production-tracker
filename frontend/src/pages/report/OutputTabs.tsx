// The OutputFinal Excel reports on /laporan: output per line per day (sheet Manpower), per month
// (sheet Monhtly), the receipt log with its pivot (sheet Report Output), and what each shipment
// date still needs (SOP "Monitoring Ship per day"), and Performa worker of a line (work time, process,
// pieces and Riwayat kerja from the line's own scans, WorkerOutput.tsx).
import {
  Fragment,
  useCallback,
  useDeferredValue,
  useEffect,
  useEffectEvent,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type Ref,
} from 'react'
import ExportButton from '../../components/ExportButton.tsx'
import {
  ApiError,
  readApi,
  type CapacityMonthly,
  type OutputCounts,
  type OutputMonthly,
  type ReceiptLog,
  type ReceiptLogRow,
  type ShipmentBoard,
  type ShipmentGroup,
  type ShipmentOrder,
  type WorkerOutput,
} from '../../lib/api.ts'
import { excelFileName, factoryToday, sheet, type ExcelColumn, type ExcelSheet } from '../../lib/excel.ts'
import { hhmm, num } from '../../lib/format.ts'
import { editMaxQty } from '../../lib/receiving.ts'
import ReceiptEditDialog, { type EditableReceipt } from '../shared/ReceiptEditDialog.tsx'
import { Card, Kpi } from './Card.tsx'
import { cellX, panel, panelBody, panelThead } from '../../components/panel.ts'
import WorkerOutputSection from './WorkerOutput.tsx'
import { SERIES_COLOR } from './series.ts'
import { Loading } from '../../components/ui/loading.tsx'
import { usePagination } from '../../components/usePagination.tsx'
import SearchInput from '../../components/SearchInput.tsx'
import { searchRows, searchWords } from '../../lib/search.ts'
import { toast } from '../../components/ui/toast-manager.ts'
import { dateFormat, numberFormat } from '../../lib/intl.ts'

const EMPTY = '(kosong)'
const lineName = (key: string) => (key === EMPTY ? 'Tanpa line' : key)
const accountName = (key: string) => (key === EMPTY ? 'Tanpa account' : key)

const shortDate = (iso: string) =>
  dateFormat({ weekday: 'short', day: 'numeric', month: 'short' }).format(new Date(`${iso}T00:00:00`))
/** The factory date of a timestamp, as the line writes it. */
const dayOf = (iso: string) =>
  dateFormat({ weekday: 'short', day: 'numeric', month: 'short' }).format(new Date(iso))
const monthName = (ym: string) =>
  dateFormat({ month: 'long', year: 'numeric' }).format(new Date(`${ym}-01T00:00:00`))

/** Load data for a tab; reloads when its inputs (`key`) change or `tick` moves (a new scan arrived). */
function useReport<T>(
  fetch: () => Promise<T>,
  key: string,
  tick: number,
  onAuth: () => void,
  onData?: (data: T) => void,
) {
  const [data, setData] = useState<T | null>(null)
  const [loading, setLoading] = useState(true)
  const [problem, setProblem] = useState<string | null>(null)
  const load = useEffectEvent(async () => {
    setLoading(true)
    try {
      const fresh = await fetch()
      setData(fresh)
      onData?.(fresh)
      setProblem(null)
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) onAuth()
      else
        setProblem(
          e instanceof ApiError ? e.message : 'Server tidak bisa dihubungi. Angka di layar adalah data terakhir.',
        )
    } finally {
      setLoading(false)
    }
  })
  useEffect(() => {
    const first = setTimeout(() => void load(), 0)
    return () => clearTimeout(first)
  }, [key, tick])
  return { data, loading, problem }
}

function State({
  loading,
  problem,
  empty,
  emptyText = 'Belum ada barang diterima di periode ini.',
  children,
}: {
  loading: boolean
  problem: string | null
  empty: boolean
  emptyText?: string
  children: ReactNode
}) {
  return (
    <>
      {problem && (
        <p role="alert" className="rounded-lg bg-red-soft px-4 py-3 font-semibold text-red">
          {problem}
        </p>
      )}
      {empty ? (
        <div className="rounded-xl border border-line bg-paper px-6 py-10 text-center text-body-lg text-muted shadow-md">
          {loading ? <Loading text="Memuat laporan…" className="justify-center" /> : <p>{emptyText}</p>}
        </div>
      ) : (
        <div className={`min-w-0 transition-opacity ${loading ? 'opacity-60' : ''}`}>{children}</div>
      )}
    </>
  )
}

const th = `${cellX} py-2 text-left text-caption font-semibold uppercase tracking-wide text-muted`
const thNum = `${th} text-right`
const td = `${cellX} py-2`
const tdNum = `${td} text-right tabular-nums`

/** A table inside a card, edge to edge. `tall`: long lists scroll inside (header stays on top), not the page. */
function Table({
  label,
  children,
  tall = false,
  narrow = false,
  top,
}: {
  label: string
  children: ReactNode
  /** The scrolling box, for a pager (usePagination's `top`): a new page starts at its first row. */
  top?: Ref<HTMLDivElement>
  tall?: boolean
  /** A few columns: fits a half-width card without scrolling sideways. */
  narrow?: boolean
}) {
  return (
    <div ref={top} className={`scroll-mt-24 overflow-auto ${tall ? 'max-h-[70vh]' : ''}`}>
      <table
        aria-label={label}
        className={`w-full ${narrow ? 'min-w-[22rem]' : 'min-w-[40rem]'} border-collapse text-body [&_thead]:sticky [&_thead]:top-0 [&_thead]:z-10`}
      >
        {children}
      </table>
    </div>
  )
}

const COLS: { key: keyof OutputCounts; label: string }[] = [
  { key: 'sy', label: 'SY' },
  { key: 'wh0', label: 'WH0' },
  { key: 'sample', label: 'Sample' },
  { key: 'swatch', label: 'Swatch' },
  { key: 'total', label: 'Total' },
]

const CATEGORY_LABEL = { sy: 'SY', wh0: 'WH0', sample: 'Sample', swatch: 'Swatch' } as const

// ---- Excel: each tab's tables as sheets, with the total rows the screen shows (line "Total").

/** SY, WH0, Sample, Swatch, Total as number columns. */
const countColumns = <T extends OutputCounts>(): ExcelColumn<T>[] =>
  COLS.map((c) => ({ header: c.label, value: (r: T) => r[c.key], kind: 'number' }))

const reportFile = (parts: (string | null)[]) => excelFileName(['Laporan gudang', ...parts], factoryToday())
const lineFilter = (line: string) => (line ? `line ${line}` : null)

/** A moment in factory time (WITA, no daylight saving), for the log's day and hour columns. */
const factoryIso = (iso: string) => new Date(Date.parse(iso) + 8 * 3_600_000).toISOString()

type LineCounts = OutputCounts & { line: string }
type MonthCounts = LineCounts & { bulan: string }

function monthlySheets(data: OutputMonthly): ExcelSheet[] {
  const rows: MonthCounts[] = [
    ...data.by_month.flatMap((m) => [
      ...data.rows.filter((r) => r.month === m.month).map((r) => ({ ...r, bulan: monthName(r.month) })),
      { ...m, bulan: monthName(m.month), line: 'Total' },
    ]),
    { ...data.total, bulan: String(data.year), line: 'Total' },
  ]
  return [
    sheet<MonthCounts>(
      `Rekap bulanan ${data.year}`,
      [
        { header: 'Bulan', value: (r) => r.bulan },
        { header: 'Line', value: (r) => lineName(r.line) },
        ...countColumns<MonthCounts>(),
      ],
      rows,
    ),
  ]
}

const LOG_COLUMNS: ExcelColumn<ReceiptLogRow>[] = [
  { header: 'Code', value: (r) => r.barcode },
  { header: 'Tanggal', value: (r) => factoryIso(r.at).slice(0, 10), kind: 'date' },
  { header: 'Jam', value: (r) => factoryIso(r.at).slice(11, 16) },
  { header: 'SO', value: (r) => r.so_number },
  { header: 'Style', value: (r) => r.style },
  { header: 'Color', value: (r) => r.color },
  { header: 'Size', value: (r) => r.size },
  { header: 'Qty', value: (r) => r.qty, kind: 'number' },
  { header: 'Account', value: (r) => r.account },
  { header: 'Kategori', value: (r) => CATEGORY_LABEL[r.category] },
  { header: 'Line', value: (r) => lineName(r.line) },
  { header: 'Jenis', value: (r) => (r.kind === 'KOREKSI' ? 'Koreksi' : 'Scan') },
  { header: 'Status', value: (r) => (r.kind === 'SCAN' && r.editable_qty === 0 ? 'Dibatalkan' : null) },
  { header: 'Catatan', value: (r) => r.note },
]

const PIVOT_COLUMNS: ExcelColumn<ReceiptLog['pivot'][number]>[] = [
  { header: 'SO', value: (p) => p.so_number },
  { header: 'Style', value: (p) => p.style },
  { header: 'Color', value: (p) => p.color },
  { header: 'Size', value: (p) => p.size },
  { header: 'Qty', value: (p) => p.qty, kind: 'number' },
]

const remainingGroupSheet = (name: string, header: string, rows: ShipmentGroup[], nameOf: (key: string) => string) =>
  sheet<ShipmentGroup>(
    name,
    [
      { header, value: (r) => nameOf(r.key) },
      { header: 'Order', value: (r) => r.orders, kind: 'number' },
      { header: 'Qty order', value: (r) => r.order_qty, kind: 'number' },
      { header: 'Diterima', value: (r) => r.received, kind: 'number' },
      { header: 'Sisa', value: (r) => r.wip, kind: 'number' },
    ],
    rows,
  )

const REMAINING_ITEM_COLUMNS: ExcelColumn<ShipmentOrder>[] = [
  { header: 'SO', value: (o) => o.so_number },
  { header: 'Style', value: (o) => o.style },
  { header: 'Color', value: (o) => o.color },
  { header: 'Size', value: (o) => o.size },
  { header: 'Line', value: (o) => o.line_name },
  { header: 'Account', value: (o) => o.channel },
  { header: 'Qty order', value: (o) => o.order_qty, kind: 'number' },
  { header: 'Diterima', value: (o) => o.received, kind: 'number' },
  { header: 'Sisa', value: (o) => o.wip, kind: 'number' },
]

function CountCells({ row, strong = false }: { row: OutputCounts; strong?: boolean }) {
  return (
    <>
      {COLS.map((c) => (
        <td
          key={c.key}
          className={`${tdNum} ${c.key === 'total' || strong ? 'font-semibold' : ''} ${row[c.key] < 0 ? 'text-red' : ''}`}
        >
          {row[c.key] === 0 && c.key !== 'total' ? <span className="text-muted">–</span> : num(row[c.key])}
        </td>
      ))}
    </>
  )
}

/** The headline numbers of a period: total, then SY, WH0, Sample, Swatch with their chart colour. */
function OutputKpis({ total, hint }: { total: OutputCounts; hint: string }) {
  return (
    <div className="grid grid-cols-2 gap-[15px] md:grid-cols-3 xl:grid-cols-5">
      <Kpi label="Total diterima" value={num(total.total)} unit="pcs" hint={hint} />
      {COLS.filter((c) => c.key !== 'total').map((c) => (
        <Kpi key={c.key} label={c.label} value={num(total[c.key])} unit="pcs" swatch={SERIES_COLOR[c.key]} />
      ))}
    </div>
  )
}

const note = (
  <p className="text-body-sm text-muted">
    Pcs diterima ST5 menurut line di kanban, dikurangi koreksi penerimaan. Sample = akun selain SY dan WH0 (rep sample),
    Swatch = produk tipe swatch.
  </p>
)

export interface PeriodProps {
  from: string
  to: string
  line: string
  apiKey?: string
  tick: number
  onAuth: () => void
  /** The lines that appear in the data, for the line filter. */
  onLines: (lines: string[]) => void
}

/** Performa worker (its own screen, /performa-worker; the user, 2026-12-12): each worker's work time and
 * processes, opened for the Riwayat kerja, exported to Excel. */
export function WorkerPerformanceTab({ from, to, line, apiKey, tick, onAuth, onLines }: PeriodProps) {
  // The workers of the line in the period; the line filter offers the lines they worked at.
  const workers = useReport<WorkerOutput>(
    () => readApi.workers({ from, to, line: line || null }, apiKey),
    `${from}|${to}|${line}|${apiKey ?? ''}`,
    tick,
    onAuth,
    (d) => onLines([...new Set(d.workers.flatMap((w) => w.lines))].filter((l) => l !== EMPTY)),
  )
  // A worker's Riwayat kerja, loaded when the worker is opened; again when the filters change or a scan
  // arrives (`reload`).
  // onAuth is a new function on every render of the page: read through a ref so an open log does not reload.
  const auth = useRef(onAuth)
  useEffect(() => {
    auth.current = onAuth
  })
  const loadLog = useCallback(
    async (badge: string) => {
      try {
        return await readApi.workerLog(badge, { from, to, line: line || null }, apiKey)
      } catch (e) {
        if (e instanceof ApiError && e.status === 401) auth.current()
        throw e
      }
    },
    [from, to, line, apiKey],
  )
  const exporting = async (run: () => Promise<void>) => {
    try {
      await run()
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) onAuth()
      else
        toast.add({
          title: 'Export gagal',
          description: e instanceof Error ? e.message : undefined,
          type: 'error',
        })
    }
  }
  return (
    // Fills the window's height (ReportPage `fit`); the table scrolls inside.
    <section aria-label="Performa worker" className={`${panel} flex min-h-80 min-w-0 flex-1 flex-col`}>
      {workers.problem && (
        <div className={`${panelBody} shrink-0`}>
          <p role="alert" className="rounded-lg bg-red-soft px-4 py-3 font-semibold text-red">
            {workers.problem}
          </p>
        </div>
      )}
      {workers.data ? (
        <div className={`flex min-h-0 flex-1 flex-col transition-opacity ${workers.loading ? 'opacity-60' : ''}`}>
          <WorkerOutputSection
            rows={workers.data.rows}
            workers={workers.data.workers}
            onExport={() => exporting(() => readApi.workersExcel({ from, to, line: line || null }, apiKey))}
            loadLog={loadLog}
            reload={tick}
            onExportLog={(badge) =>
              exporting(() => readApi.workerLogExcel(badge, { from, to, line: line || null }, apiKey))
            }
          />
        </div>
      ) : (
        <Loading text="Memuat performa worker…" className={panelBody} />
      )}
    </section>
  )
}

/** Sheet Monhtly without manpower: per month, one row per line and the month's total. */
export function OutputMonthlyTab({
  year,
  line,
  apiKey,
  tick,
  onAuth,
  onLines,
}: {
  year: number
  line: string
  apiKey?: string
  tick: number
  onAuth: () => void
  onLines: (lines: string[]) => void
}) {
  const { data, loading, problem } = useReport<OutputMonthly>(
    () => readApi.outputMonthly({ year, line: line || null }, apiKey),
    `${year}|${line}|${apiKey ?? ''}`,
    tick,
    onAuth,
    (d) => onLines(d.rows.map((r) => r.line)),
  )
  return (
    <section aria-label="Rekap bulanan" className="grid gap-[15px]">
      <State loading={loading} problem={problem} empty={!data || data.rows.length === 0}>
        {data && (
          <div className="grid gap-[15px]">
            <OutputKpis total={data.total} hint={`Tahun ${data.year}`} />
            <Card
              title={`Rekap bulanan ${data.year}`}
              aside={
                <ExportButton
                  fileName={reportFile(['Rekap bulanan', lineFilter(line), String(data.year)])}
                  sheets={() => monthlySheets(data)}
                />
              }
            >
              <Table label="Rekap bulanan per line">
                <thead className={panelThead}>
                  <tr>
                    <th className={th}>Bulan</th>
                    <th className={th}>Line</th>
                    {COLS.map((c) => (
                      <th key={c.key} className={thNum}>
                        {c.label}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {data.by_month.map((m) => {
                    const rows = data.rows.filter((r) => r.month === m.month)
                    return (
                      <Fragment key={m.month}>
                        {rows.map((r, i) => (
                          <tr key={r.line} className="border-t border-line">
                            <td className={`${td} whitespace-nowrap text-muted`}>
                              {i === 0 ? monthName(m.month) : ''}
                            </td>
                            <td className={`${td} font-semibold`}>{lineName(r.line)}</td>
                            <CountCells row={r} />
                          </tr>
                        ))}
                        <tr className="border-t border-line bg-snow">
                          <td className={td} />
                          <td className={`${td} font-semibold`}>Total {monthName(m.month)}</td>
                          <CountCells row={m} strong />
                        </tr>
                      </Fragment>
                    )
                  })}
                  <tr className="border-t-2 border-line-strong bg-subtle">
                    <td className={`${td} font-semibold`} colSpan={2}>
                      Total {data.year}
                    </td>
                    <CountCells row={data.total} strong />
                  </tr>
                </tbody>
              </Table>
            </Card>
            {note}
          </div>
        )}
      </State>
      <CapacityMonthlyCard year={year} line={line} apiKey={apiKey} tick={tick} onAuth={onAuth} />
    </section>
  )
}

const decimal = (n: number | null) => (n === null ? '–' : numberFormat({ maximumFractionDigits: 1 }).format(n))

type CapacityMonthRow = CapacityMonthly['rows'][number]

function capacitySheets(data: CapacityMonthly): ExcelSheet[] {
  return [
    sheet<CapacityMonthRow>(
      `Kapasitas ${data.year}`,
      [
        { header: 'Bulan', value: (r) => monthName(r.month) },
        { header: 'Line', value: (r) => r.line },
        { header: 'Hari diisi', value: (r) => r.days, kind: 'number' },
        { header: 'Actual', value: (r) => r.actual, kind: 'number' },
        { header: 'Actual hari diisi', value: (r) => r.actual_filled, kind: 'number' },
        { header: 'Kapasitas', value: (r) => r.capacity, kind: 'number' },
        { header: 'Variance', value: (r) => r.variance, kind: 'number' },
      ],
      [...data.rows, ...data.by_month.map((m) => ({ ...m, line: 'Total' }))].sort((a, b) =>
        a.month === b.month ? Number(a.line === 'Total') - Number(b.line === 'Total') : a.month.localeCompare(b.month),
      ),
    ),
  ]
}

/** Kapasitas line per month (sheet Monhtly): pieces received, the capacity of the days a line was
 * filled in (without debt: the debt only moves a shortfall to the next day) and the variance over
 * those days. */
function CapacityMonthlyCard({
  year,
  line,
  apiKey,
  tick,
  onAuth,
}: {
  year: number
  line: string
  apiKey?: string
  tick: number
  onAuth: () => void
}) {
  const { data, loading, problem } = useReport<CapacityMonthly>(
    () => readApi.capacityMonthly(year, apiKey),
    `${year}|${apiKey ?? ''}`,
    tick,
    onAuth,
  )
  const rows = (data?.rows ?? []).filter((r) => !line || r.line === line)
  return (
    <State
      loading={loading}
      problem={problem}
      empty={!data || rows.length === 0}
      emptyText="Belum ada kapasitas line tahun ini (isi manpower di halaman Kanban)."
    >
      {data && (
        <Card
          title={`Kapasitas line ${data.year}`}
          aside={<ExportButton fileName={reportFile(['Kapasitas line', String(data.year)])} sheets={() => capacitySheets(data)} />}
        >
          <Table label="Kapasitas per line per bulan">
            <thead className={panelThead}>
              <tr>
                <th className={th}>Bulan</th>
                <th className={th}>Line</th>
                <th className={thNum}>Hari diisi</th>
                <th className={thNum}>Actual</th>
                <th className={thNum}>Kapasitas</th>
                <th className={thNum}>Variance</th>
              </tr>
            </thead>
            <tbody>
              {data.by_month.map((m) => {
                const inMonth = rows.filter((r) => r.month === m.month)
                if (!inMonth.length) return null
                return (
                  <Fragment key={m.month}>
                    {inMonth.map((r, i) => (
                      <tr key={r.line} className="border-t border-line">
                        <td className={`${td} whitespace-nowrap text-muted`}>{i === 0 ? monthName(m.month) : ''}</td>
                        <td className={`${td} font-semibold`}>{r.line}</td>
                        <td className={tdNum}>{num(r.days)}</td>
                        <td className={tdNum}>{decimal(r.actual)}</td>
                        <td className={tdNum}>{r.days ? decimal(r.capacity) : <span className="text-muted">belum diisi</span>}</td>
                        <td className={`${tdNum} font-semibold`}>
                          {r.variance === null ? '–' : `${r.variance > 0 ? '+' : ''}${decimal(r.variance)}`}
                        </td>
                      </tr>
                    ))}
                    {!line && (
                      <tr className="border-t border-line bg-snow font-semibold">
                        <td className={td} />
                        <td className={td}>Total {monthName(m.month)}</td>
                        <td className={tdNum}>{num(m.days)}</td>
                        <td className={tdNum}>{decimal(m.actual)}</td>
                        <td className={tdNum}>{decimal(m.capacity)}</td>
                        <td className={tdNum}>
                          {m.variance === null ? '–' : `${m.variance > 0 ? '+' : ''}${decimal(m.variance)}`}
                        </td>
                      </tr>
                    )}
                  </Fragment>
                )
              })}
            </tbody>
          </Table>
          <p className={`${panelBody} border-t border-line text-body-sm text-muted`}>
            Actual = pcs diterima ST5 sebulan menurut LINE di kanban. Kapasitas = jumlah kapasitas hari yang diisi,
            tanpa debt. Variance = pcs hari yang diisi dikurangi kapasitas itu.
          </p>
        </Card>
      )}
    </State>
  )
}

/** Sheet Report Output: every receipt and correction, and pieces per SO + style + color + size. */
export function ReceiptLogTab({ from, to, line, apiKey, tick, onAuth, onLines }: PeriodProps) {
  // Edits (cancel, qty, other barcode) reload the log; they need a logged-in admin or leader.
  const [edits, setEdits] = useState(0)
  const [editing, setEditing] = useState<EditableReceipt | null>(null)
  const [search, setSearch] = useState('')
  const { data, loading, problem } = useReport<ReceiptLog>(
    () => readApi.outputLog({ from, to, line: line || null }, apiKey),
    `${from}|${to}|${line}|${apiKey ?? ''}|${edits}`,
    tick,
    onAuth,
    (d) => onLines(d.rows.map((r) => r.line)),
  )
  const words = searchWords(search)
  const rows = searchRows(data?.rows ?? [], search, (r) => [r.barcode, r.so_number, r.style, r.color, r.size, r.account, r.line])
  // The server sends every row of the period; the tables draw a page (Export takes them all).
  const logPage = usePagination(rows, `${from}|${to}|${line}|${search}`)
  const pivotPage = usePagination(data?.pivot ?? [], `${from}|${to}|${line}`)
  return (
    <section aria-label="Log scan ST5" className="grid gap-[15px]">
      <State loading={loading} problem={problem} empty={!data || data.rows.length === 0}>
        {data && (
          <div className="grid gap-[15px] 2xl:grid-cols-[minmax(0,1.7fr)_minmax(0,1fr)]">
            <Card
              title={
                <>
                  Semua scan ST5 <span className="text-muted tabular-nums">({num(data.total)} pcs)</span>
                </>
              }
              aside={
                <div className="flex w-full max-w-lg items-center justify-end gap-2">
                  <SearchInput label="Cari di log" placeholder="Cari barcode, SO, style…" value={search} onChange={setSearch} />
                  <ExportButton
                    fileName={reportFile([
                      'Log scan ST5',
                      lineFilter(line),
                      `${data.from} ${data.to}`,
                      words.length ? `cari ${words.join(' ')}` : null,
                    ])}
                    sheets={() => [
                      sheet('Log scan ST5', LOG_COLUMNS, rows),
                      sheet('Qty per SO, style, color, size', PIVOT_COLUMNS, data.pivot),
                    ]}
                  />
                </div>
              }
            >
              {data.truncated && (
                <p className={`${panelBody} border-b border-line text-body-sm text-sun-ink`}>
                  Menampilkan {num(data.rows.length)} baris terbaru; persempit periode untuk melihat semua.
                </p>
              )}
              <Table label="Log scan ST5" tall top={logPage.top}>
                <thead className={panelThead}>
                  <tr>
                    <th className={th}>Code</th>
                    <th className={th}>Tanggal</th>
                    <th className={th}>Jam</th>
                    <th className={th}>SO</th>
                    <th className={th}>Style</th>
                    <th className={th}>Color</th>
                    <th className={th}>Size</th>
                    <th className={thNum}>Qty</th>
                    <th className={th}>Account</th>
                    <th className={th}>Line</th>
                    <th className={th}>Aksi</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.length === 0 && (
                    <tr>
                      <td colSpan={11} className={`${td} text-muted`}>
                        Tidak ada yang cocok dengan “{search}”.
                      </td>
                    </tr>
                  )}
                  {logPage.rows.map((r, i) => (
                    <tr
                      key={`${r.barcode}-${r.at}-${i}`}
                      className={`border-t border-line ${r.kind === 'KOREKSI' ? 'bg-red-soft' : ''}`}
                    >
                      <td className={`${td} tabular-nums`}>{r.barcode}</td>
                      <td className={`${td} whitespace-nowrap`}>{dayOf(r.at)}</td>
                      <td className={`${td} tabular-nums`}>{hhmm(r.at)}</td>
                      <td className={`${td} whitespace-nowrap`}>{r.so_number ?? '–'}</td>
                      <td className={td}>{r.style ?? '–'}</td>
                      <td className={td}>{r.color ?? '–'}</td>
                      <td className={td}>{r.size ?? '–'}</td>
                      <td className={`${tdNum} font-semibold ${r.qty < 0 ? 'text-red' : ''}`}>{num(r.qty)}</td>
                      <td className={td}>
                        {r.kind === 'KOREKSI' ? (
                          <span className="font-semibold text-red">Koreksi</span>
                        ) : (
                          <>
                            {r.account ?? '–'}{' '}
                            <span className="text-body-sm text-muted">({CATEGORY_LABEL[r.category]})</span>
                          </>
                        )}
                        {r.note && <span className="block text-caption text-muted">{r.note}</span>}
                      </td>
                      <td className={td}>{lineName(r.line)}</td>
                      <td className={td}>
                        {r.kind === 'SCAN' && r.scan_id && r.editable_qty > 0 && (
                          <button
                            type="button"
                            onClick={() =>
                              setEditing({
                                scan_id: r.scan_id!,
                                barcode: r.barcode,
                                qty: r.editable_qty,
                                max_qty: editMaxQty(r.editable_qty, r.scanned_qty),
                                at: r.at,
                                product: [r.style, r.color, r.size].filter(Boolean).join(' '),
                              })
                            }
                            className="h-9 rounded-lg border border-line bg-paper px-3 text-body-sm font-semibold text-blue hover:border-blue hover:bg-blue-soft"
                          >
                            Edit
                          </button>
                        )}
                        {r.kind === 'SCAN' && r.editable_qty === 0 && (
                          <span className="text-body-sm text-muted">Dibatalkan</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </Table>
              {logPage.pager}
            </Card>
            <Card title="Qty per SO, style, color, size">
              <Table label="Qty per SO, style, color, size" tall top={pivotPage.top}>
                <thead className={panelThead}>
                  <tr>
                    <th className={th}>SO</th>
                    <th className={th}>Style</th>
                    <th className={th}>Color</th>
                    <th className={th}>Size</th>
                    <th className={thNum}>Qty</th>
                  </tr>
                </thead>
                <tbody>
                  {pivotPage.rows.map((p) => (
                    <tr key={`${p.so_number}|${p.style}|${p.color}|${p.size}`} className="border-t border-line">
                      <td className={`${td} whitespace-nowrap`}>{p.so_number || '–'}</td>
                      <td className={td}>{p.style || '–'}</td>
                      <td className={td}>{p.color || '–'}</td>
                      <td className={td}>{p.size || '–'}</td>
                      <td className={`${tdNum} font-semibold`}>{num(p.qty)}</td>
                    </tr>
                  ))}
                </tbody>
              </Table>
              {pivotPage.pager}
            </Card>
          </div>
        )}
      </State>
      {editing && (
        <ReceiptEditDialog
          receipt={editing}
          onClose={() => setEditing(null)}
          onDone={() => {
            setEditing(null)
            setEdits((n) => n + 1)
          }}
        />
      )}
    </section>
  )
}

function RemainingGroups({
  title,
  rows,
  nameOf,
}: {
  title: string
  rows: ShipmentGroup[]
  nameOf: (key: string) => string
}) {
  return (
    <Card title={title}>
      <Table label={title}>
        <thead className={panelThead}>
          <tr>
            <th className={th}>{title.replace('Per ', '')}</th>
            <th className={thNum}>Order</th>
            <th className={thNum}>Qty order</th>
            <th className={thNum}>Diterima</th>
            <th className={thNum}>Sisa</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.key} className="border-t border-line">
              <td className={`${td} font-semibold`}>{nameOf(r.key)}</td>
              <td className={tdNum}>{num(r.orders)}</td>
              <td className={tdNum}>{num(r.order_qty)}</td>
              <td className={tdNum}>{num(r.received)}</td>
              <td className={`${tdNum} font-semibold ${r.wip > 0 ? 'text-sun-ink' : 'text-kale-ink'}`}>
                {r.wip > 0 ? num(r.wip) : '✓ 0'}
              </td>
            </tr>
          ))}
        </tbody>
      </Table>
    </Card>
  )
}

/** SOP "Monitoring Ship per day": what one shipment date still needs, per account, line and item. */
export function RemainingShipmentTab({
  date,
  apiKey,
  tick,
  onAuth,
}: {
  date: string
  apiKey?: string
  tick: number
  onAuth: () => void
}) {
  const { data, loading, problem } = useReport<ShipmentBoard>(
    () => readApi.shipment(date, apiKey),
    `${date}|${apiKey ?? ''}`,
    tick,
    onAuth,
  )
  const open = useMemo(() => (data?.orders ?? []).filter((o) => o.wip > 0), [data])
  // Cari in Per item: SO, style, color, size, line or account (deferred: quick typing).
  const [search, setSearch] = useState('')
  const query = useDeferredValue(search)
  const shown = useMemo(
    () => searchRows(open, query, (o) => [o.so_number, o.style, o.color, o.size, o.line_name, o.channel]),
    [open, query],
  )
  const openPage = usePagination(shown, `${date}|${query}`, 'item')
  return (
    <section aria-label="Sisa shipment" className="grid gap-[15px]">
      <State
        loading={loading}
        problem={problem}
        empty={!data || data.orders.length === 0}
        emptyText="Tidak ada order di rencana shipment untuk tanggal ini."
      >
        {data && (
          <div className="grid gap-[15px]">
            <div className="grid grid-cols-2 gap-[15px] md:grid-cols-4">
              <Kpi label="Order" value={num(data.totals.orders)} hint={`Shipment ${shortDate(data.date)}`} />
              <Kpi label="Qty order" value={num(data.totals.order_qty)} unit="pcs" />
              <Kpi label="Sudah diterima" value={num(data.totals.received)} unit="pcs" tone="kale" />
              <Kpi
                label="Sisa"
                value={num(data.totals.wip)}
                unit="pcs"
                tone={data.totals.wip > 0 ? 'sun' : 'kale'}
              />
            </div>
            <div className="grid gap-[15px] xl:grid-cols-2">
              <RemainingGroups title="Per account" rows={data.by_channel} nameOf={accountName} />
              <RemainingGroups title="Per line" rows={data.by_line} nameOf={lineName} />
            </div>
            <Card
              title={
                <>
                  Per item yang belum lengkap{' '}
                  <span className="text-muted tabular-nums">
                    ({shown === open ? num(open.length) : `${num(shown.length)} dari ${num(open.length)}`})
                  </span>
                </>
              }
              aside={
                <div className="flex w-full max-w-lg items-center justify-end gap-2 sm:w-auto">
                  <SearchInput label="Cari di sisa per item" value={search} onChange={setSearch} />
                  <ExportButton
                    fileName={reportFile([
                      'Sisa shipment',
                      `tanggal ${data.date}`,
                      searchWords(query).length ? `cari ${searchWords(query).join(' ')}` : null,
                    ])}
                    sheets={() => [
                      remainingGroupSheet('Per account', 'Account', data.by_channel, accountName),
                      remainingGroupSheet('Per line', 'Line', data.by_line, lineName),
                      sheet('Per item belum lengkap', REMAINING_ITEM_COLUMNS, shown),
                    ]}
                  />
                </div>
              }
            >
              {open.length === 0 ? (
                <p className={`${panelBody} text-body-lg text-kale-ink`}>✓ Semua order untuk tanggal ini sudah diterima gudang.</p>
              ) : (
                <>
                <Table label="Sisa per item" top={openPage.top}>
                  <thead className={panelThead}>
                    <tr>
                      <th className={th}>SO</th>
                      <th className={th}>Style</th>
                      <th className={th}>Color</th>
                      <th className={th}>Size</th>
                      <th className={th}>Line</th>
                      <th className={th}>Account</th>
                      <th className={thNum}>Qty order</th>
                      <th className={thNum}>Diterima</th>
                      <th className={thNum}>Sisa</th>
                    </tr>
                  </thead>
                  <tbody>
                    {shown.length === 0 && (
                      <tr className="border-t border-line">
                        <td colSpan={9} className={`${td} text-muted`}>
                          Tidak ada item yang cocok dengan “{query.trim()}”.
                        </td>
                      </tr>
                    )}
                    {openPage.rows.map((o) => (
                      <tr key={o.order_key} className="border-t border-line">
                        <td className={`${td} whitespace-nowrap`}>{o.so_number}</td>
                        <td className={td}>{o.style}</td>
                        <td className={td}>{o.color ?? '–'}</td>
                        <td className={td}>{o.size ?? '–'}</td>
                        <td className={td}>{o.line_name ?? '–'}</td>
                        <td className={td}>{o.channel ?? '–'}</td>
                        <td className={tdNum}>{num(o.order_qty)}</td>
                        <td className={tdNum}>{num(o.received)}</td>
                        <td className={`${tdNum} font-semibold text-sun-ink`}>{num(o.wip)}</td>
                      </tr>
                    ))}
                  </tbody>
                </Table>
                {openPage.pager}
                </>
              )}
            </Card>
          </div>
        )}
      </State>
    </section>
  )
}
