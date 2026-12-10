// The OutputFinal Excel reports on /laporan: output per line per day (sheet Manpower), per month
// (sheet Monhtly), the receipt log with its pivot (sheet Report Output), and what each shipment
// date still needs (SOP "Monitoring Ship per day"). Manpower, capacity and minutes are left out.
import { Fragment, useEffect, useEffectEvent, useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import ExportButton from '../../components/ExportButton.tsx'
import {
  ApiError,
  readApi,
  type OutputCounts,
  type OutputDaily,
  type OutputMonthly,
  type ReceiptLog,
  type ReceiptLogRow,
  type ShipmentBoard,
  type ShipmentGroup,
  type ShipmentOrder,
} from '../../lib/api.ts'
import { excelFileName, factoryToday, sheet, type ExcelColumn, type ExcelSheet } from '../../lib/excel.ts'
import { hhmm, num } from '../../lib/format.ts'
import ReceiptEditDialog, { type EditableReceipt } from '../shared/ReceiptEditDialog.tsx'
import { Card, Kpi } from './Card.tsx'
import LineOutputChart from './LineOutputChart.tsx'
import { SERIES_COLOR } from './series.ts'
import { Loading } from '../../components/ui/loading.tsx'

const EMPTY = '(kosong)'
const lineName = (key: string) => (key === EMPTY ? 'Tanpa line' : key)
const accountName = (key: string) => (key === EMPTY ? 'Tanpa account' : key)

const shortDate = (iso: string) =>
  new Date(`${iso}T00:00:00`).toLocaleDateString('id-ID', { weekday: 'short', day: 'numeric', month: 'short' })
/** The factory date of a timestamp, as the line writes it. */
const dayOf = (iso: string) =>
  new Date(iso).toLocaleDateString('id-ID', { weekday: 'short', day: 'numeric', month: 'short' })
const monthName = (ym: string) =>
  new Date(`${ym}-01T00:00:00`).toLocaleDateString('id-ID', { month: 'long', year: 'numeric' })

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

const th = 'px-3 py-2 text-left text-caption font-semibold uppercase tracking-wide text-muted'
const thNum = `${th} text-right`
const td = 'px-3 py-2'
const tdNum = 'px-3 py-2 text-right tabular-nums'

/** A table inside a card. `tall`: long lists scroll inside (header stays on top), not the page. */
function Table({
  label,
  children,
  tall = false,
  narrow = false,
}: {
  label: string
  children: ReactNode
  tall?: boolean
  /** A few columns: fits a half-width card without scrolling sideways. */
  narrow?: boolean
}) {
  return (
    <div className={`overflow-auto rounded-lg border border-line ${tall ? 'max-h-[70vh]' : ''}`}>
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

function sumCounts(rows: OutputCounts[]): OutputCounts {
  return rows.reduce<OutputCounts>(
    (acc, r) => ({
      sy: acc.sy + r.sy,
      wh0: acc.wh0 + r.wh0,
      sample: acc.sample + r.sample,
      swatch: acc.swatch + r.swatch,
      total: acc.total + r.total,
    }),
    { sy: 0, wh0: 0, sample: 0, swatch: 0, total: 0 },
  )
}

// ---- Excel: each tab's tables as sheets, with the total rows the screen shows (line "Total").

/** SY, WH0, Sample, Swatch, Total as number columns. */
const countColumns = <T extends OutputCounts>(): ExcelColumn<T>[] =>
  COLS.map((c) => ({ header: c.label, value: (r: T) => r[c.key], kind: 'number' }))

const reportFile = (parts: (string | null)[]) => excelFileName(['Laporan gudang', ...parts], factoryToday())
const lineFilter = (line: string) => (line ? `line ${line}` : null)

/** A moment in factory time (WITA, no daylight saving), for the log's day and hour columns. */
const factoryIso = (iso: string) => new Date(Date.parse(iso) + 8 * 3_600_000).toISOString()

type LineCounts = OutputCounts & { line: string }
type DayCounts = LineCounts & { date: string }
type MonthCounts = LineCounts & { bulan: string }

const daysOf = (rows: DayCounts[]) => [...new Set(rows.map((r) => r.date))].reverse()

function dailySheets(data: OutputDaily): ExcelSheet[] {
  const perDay = daysOf(data.rows).flatMap((date) => {
    const rows = data.rows.filter((r) => r.date === date)
    return rows.length > 1 ? [...rows, { ...sumCounts(rows), date, line: 'Total' }] : rows
  })
  return [
    sheet<LineCounts>(
      'Total per line',
      [{ header: 'Line', value: (r) => lineName(r.line) }, ...countColumns<LineCounts>()],
      [...data.by_line, { ...data.total, line: 'Total' }],
    ),
    sheet<DayCounts>(
      'Per tanggal',
      [
        { header: 'Tanggal', value: (r) => r.date, kind: 'date' },
        { header: 'Line', value: (r) => lineName(r.line) },
        ...countColumns<DayCounts>(),
      ],
      perDay,
    ),
  ]
}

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
    <div className="grid grid-cols-2 gap-4 md:grid-cols-3 xl:grid-cols-5">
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

/** Sheet Manpower without manpower: per date, one row per line and a total row. */
export function OutputDailyTab({ from, to, line, apiKey, tick, onAuth, onLines }: PeriodProps) {
  const { data, loading, problem } = useReport<OutputDaily>(
    () => readApi.outputDaily({ from, to, line: line || null }, apiKey),
    `${from}|${to}|${line}|${apiKey ?? ''}`,
    tick,
    onAuth,
    (d) => onLines(d.by_line.map((r) => r.line)),
  )
  const days = daysOf(data?.rows ?? [])
  return (
    <section aria-label="Output per line" className="grid gap-6">
      <State loading={loading} problem={problem} empty={!data || data.rows.length === 0}>
        {data && (
          <div className="grid gap-6">
            <OutputKpis total={data.total} hint={`${shortDate(data.from)} sampai ${shortDate(data.to)}`} />
            <div className="grid gap-6 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
              <Card title="ST 5: output per line">
                <LineOutputChart rows={data.by_line} label={`Output ST5 per line, ${from} sampai ${to}`} />
              </Card>
              <Card
                title="Total periode per line"
                aside={
                  <ExportButton
                    fileName={reportFile(['Output per line', lineFilter(line), `${data.from} ${data.to}`])}
                    sheets={() => dailySheets(data)}
                  />
                }
              >
                <Table label="Total per line" narrow>
                  <thead className="bg-subtle">
                    <tr>
                      <th className={th}>Line</th>
                      {COLS.map((c) => (
                        <th key={c.key} className={thNum}>
                          {c.label}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {data.by_line.map((r) => (
                      <tr key={r.line} className="border-t border-line">
                        <td className={`${td} font-semibold`}>{lineName(r.line)}</td>
                        <CountCells row={r} />
                      </tr>
                    ))}
                    <tr className="border-t-2 border-line-strong bg-snow">
                      <td className={`${td} font-semibold`}>Total</td>
                      <CountCells row={data.total} strong />
                    </tr>
                  </tbody>
                </Table>
              </Card>
            </div>
            <Card title="Per tanggal">
              <Table label="Output per tanggal dan line" tall>
                <thead className="bg-subtle">
                  <tr>
                    <th className={th}>Tanggal</th>
                    <th className={th}>Line</th>
                    {COLS.map((c) => (
                      <th key={c.key} className={thNum}>
                        {c.label}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {days.map((day) => {
                    const rows = data.rows.filter((r) => r.date === day)
                    const sum = sumCounts(rows)
                    return (
                      <Fragment key={day}>
                        {rows.map((r, i) => (
                          <tr key={r.line} className="border-t border-line">
                            <td className={`${td} whitespace-nowrap text-muted`}>{i === 0 ? shortDate(day) : ''}</td>
                            <td className={`${td} font-semibold`}>{lineName(r.line)}</td>
                            <CountCells row={r} />
                          </tr>
                        ))}
                        {rows.length > 1 && (
                          <tr className="border-t border-line bg-snow">
                            <td className={td} />
                            <td className={`${td} font-semibold`}>Total {shortDate(day)}</td>
                            <CountCells row={sum} strong />
                          </tr>
                        )}
                      </Fragment>
                    )
                  })}
                </tbody>
              </Table>
            </Card>
            {note}
          </div>
        )}
      </State>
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
    <section aria-label="Rekap bulanan" className="grid gap-6">
      <State loading={loading} problem={problem} empty={!data || data.rows.length === 0}>
        {data && (
          <div className="grid gap-6">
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
                <thead className="bg-subtle">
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
    </section>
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
  const words = search.trim().toUpperCase().split(/\s+/).filter(Boolean)
  const rows = (data?.rows ?? []).filter((r) => {
    if (!words.length) return true
    const text = [r.barcode, r.so_number, r.style, r.color, r.size, r.account, r.line].join(' ').toUpperCase()
    return words.every((w) => text.includes(w))
  })
  return (
    <section aria-label="Log scan ST5" className="grid gap-6">
      <State loading={loading} problem={problem} empty={!data || data.rows.length === 0}>
        {data && (
          <div className="grid gap-6 2xl:grid-cols-[minmax(0,1.7fr)_minmax(0,1fr)]">
            <Card
              title={
                <>
                  Semua scan ST5 <span className="text-muted tabular-nums">({num(data.total)} pcs)</span>
                </>
              }
              aside={
                <div className="flex w-full max-w-lg items-center justify-end gap-2">
                  <input
                    type="search"
                    aria-label="Cari di log"
                    placeholder="Cari barcode, SO, style…"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    className="h-10 w-full max-w-xs min-w-0 rounded-lg border border-line bg-paper px-3 text-body"
                  />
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
                <p className="text-body-sm text-sun-ink">
                  Menampilkan {num(data.rows.length)} baris terbaru; persempit periode untuk melihat semua.
                </p>
              )}
              <Table label="Log scan ST5" tall>
                <thead className="bg-subtle">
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
                  {rows.map((r, i) => (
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
            </Card>
            <Card title="Qty per SO, style, color, size">
              <Table label="Qty per SO, style, color, size" tall>
                <thead className="bg-subtle">
                  <tr>
                    <th className={th}>SO</th>
                    <th className={th}>Style</th>
                    <th className={th}>Color</th>
                    <th className={th}>Size</th>
                    <th className={thNum}>Qty</th>
                  </tr>
                </thead>
                <tbody>
                  {data.pivot.map((p) => (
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
        <thead className="bg-subtle">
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
  const open = (data?.orders ?? []).filter((o) => o.wip > 0)
  return (
    <section aria-label="Sisa shipment" className="grid gap-6">
      <State
        loading={loading}
        problem={problem}
        empty={!data || data.orders.length === 0}
        emptyText="Tidak ada order di rencana shipment untuk tanggal ini."
      >
        {data && (
          <div className="grid gap-6">
            <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
              <Kpi label="Order" value={num(data.totals.orders)} hint={`Shipment ${shortDate(data.date)}`} />
              <Kpi label="Qty order" value={num(data.totals.order_qty)} unit="pcs" />
              <Kpi label="Sudah diterima" value={num(data.totals.received)} unit="pcs" tone="kale" />
              <Kpi
                label="Sisa"
                value={num(data.totals.wip)}
                unit="pcs"
                tone={data.totals.wip > 0 ? 'sun' : 'kale'}
                hint={
                  <Link className="font-semibold text-blue hover:underline" to={`/shipment?date=${data.date}`}>
                    Detail di Shipment
                  </Link>
                }
              />
            </div>
            <div className="grid gap-6 xl:grid-cols-2">
              <RemainingGroups title="Per account" rows={data.by_channel} nameOf={accountName} />
              <RemainingGroups title="Per line" rows={data.by_line} nameOf={lineName} />
            </div>
            <Card
              title={
                <>
                  Per item yang belum lengkap <span className="text-muted tabular-nums">({num(open.length)})</span>
                </>
              }
              aside={
                <ExportButton
                  fileName={reportFile(['Sisa shipment', `tanggal ${data.date}`])}
                  sheets={() => [
                    remainingGroupSheet('Per account', 'Account', data.by_channel, accountName),
                    remainingGroupSheet('Per line', 'Line', data.by_line, lineName),
                    sheet('Per item belum lengkap', REMAINING_ITEM_COLUMNS, open),
                  ]}
                />
              }
            >
              {open.length === 0 ? (
                <p className="text-body-lg text-kale-ink">✓ Semua order untuk tanggal ini sudah diterima gudang.</p>
              ) : (
                <Table label="Sisa per item">
                  <thead className="bg-subtle">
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
                    {open.map((o) => (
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
              )}
            </Card>
          </div>
        )}
      </State>
    </section>
  )
}
