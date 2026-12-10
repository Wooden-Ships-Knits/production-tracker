import { useCallback, useEffect, useEffectEvent, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import ExportButton from '../../components/ExportButton.tsx'
import { ApiError, readApi, type PartialItem, type Report, type ReportGroup } from '../../lib/api.ts'
import { excelFileName, factoryToday, sheet, type ExcelColumn, type ExcelSheet } from '../../lib/excel.ts'
import { num } from '../../lib/format.ts'
import { useEventStream } from '../../lib/useEventStream.ts'
import KeyPrompt from '../shared/KeyPrompt.tsx'
import AppMenu from '../shared/AppMenu.tsx'
import { useReadKey } from '../shared/useReadKey.ts'
import DailyColumns from './DailyColumns.tsx'
import GroupMeters from './GroupMeters.tsx'
import PartialTable from './PartialTable.tsx'
import { Card, Kpi } from './Card.tsx'
import { OutputDailyTab, OutputMonthlyTab, ReceiptLogTab, RemainingShipmentTab } from './OutputTabs.tsx'
import { Loading } from '../../components/ui/loading.tsx'

/** Tabs of /laporan: the warehouse summary, then the OutputFinal Excel reports. */
const TABS = [
  { key: 'ringkasan', label: 'Ringkasan' },
  { key: 'output', label: 'Output per line' },
  { key: 'bulanan', label: 'Rekap bulanan' },
  { key: 'log', label: 'Log scan ST5' },
  { key: 'sisa', label: 'Sisa shipment' },
] as const
type Tab = (typeof TABS)[number]['key']

const PRESETS = [7, 14, 30] as const
const EMPTY = '(kosong)'

function isoDay(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

function daysAgo(n: number): string {
  const d = new Date()
  d.setDate(d.getDate() - n)
  return isoDay(d)
}

const longDate = (iso: string) =>
  new Date(`${iso}T00:00:00`).toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric' })

const channelName = (key: string) => (key === EMPTY ? 'Tanpa kanal' : key)
const lineName = (key: string) => (key === EMPTY ? 'Tanpa line' : key)

/** SY first, then Wholesale, then anything else the kanban ACCOUNT column holds. */
function channelOrder(rows: ReportGroup[]): ReportGroup[] {
  const rank = (key: string) => (key === 'SY' ? 0 : key === 'Wholesale' ? 1 : key === EMPTY ? 3 : 2)
  return [...rows].sort((a, b) => rank(a.key) - rank(b.key) || a.key.localeCompare(b.key))
}

/** One meter list of the Ringkasan as a sheet: the group, its pieces against the kanban, barcodes. */
function groupSheet(name: string, header: string, rows: ReportGroup[], nameOf: (key: string) => string = (k) => k) {
  return sheet<ReportGroup>(
    name,
    [
      { header, value: (r) => nameOf(r.key) },
      { header: 'Diterima', value: (r) => r.received_qty, kind: 'number' },
      { header: 'Qty kanban', value: (r) => r.kanban_qty, kind: 'number' },
      { header: 'Terpenuhi (%)', value: (r) => r.received_pct, kind: 'number' },
      { header: 'Barcode lengkap', value: (r) => r.complete, kind: 'number' },
      { header: 'Barcode belum lengkap', value: (r) => r.partial, kind: 'number' },
    ],
    rows,
  )
}

const PARTIAL_COLUMNS: ExcelColumn<PartialItem>[] = [
  { header: 'Diterima', value: (r) => r.received_qty, kind: 'number' },
  { header: 'Qty kanban', value: (r) => r.qty, kind: 'number' },
  { header: 'SO', value: (r) => r.so_number },
  { header: 'Style', value: (r) => r.style },
  { header: 'Barcode', value: (r) => r.barcode },
  { header: 'Warna', value: (r) => r.color },
  { header: 'Ukuran', value: (r) => r.size },
  { header: 'Line', value: (r) => r.line_code },
  { header: 'Kanal', value: (r) => r.channel },
  { header: 'Terakhir diterima', value: (r) => r.last_received_at, kind: 'datetime' },
]

interface SummaryRow {
  label: string
  value?: number
  note?: string
}

/** Tab Ringkasan as a workbook: the headline numbers with the filters, then every list on screen. */
function ringkasanSheets(report: Report, filters: { channel: string; line: string; season: string }): ExcelSheet[] {
  const t = report.total
  const summary: SummaryRow[] = [
    { label: 'Periode diterima', note: `${longDate(report.from)} sampai ${longDate(report.to)}` },
    { label: 'Kanal', note: filters.channel || 'SY dan Wholesale' },
    { label: 'Line', note: filters.line || 'Semua line' },
    { label: 'Season', note: filters.season || 'Semua' },
    { label: 'Diterima gudang (pcs)', value: report.received_in_period },
    { label: 'Qty kanban (pcs)', value: t.kanban_qty },
    { label: 'Diterima dari kanban (pcs)', value: t.received_qty },
    { label: 'Terpenuhi dari kanban (%)', value: t.received_pct },
    { label: 'Barcode lengkap', value: t.complete, note: 'semua pcs sudah di gudang' },
    { label: 'Barcode belum lengkap', value: t.partial, note: 'sebagian sudah diterima, mis. 4/8' },
    {
      label: 'Data per',
      note: new Date(report.as_of).toLocaleString('id-ID', { dateStyle: 'medium', timeStyle: 'short' }),
    },
  ]
  return [
    sheet<SummaryRow>(
      'Ringkasan',
      [
        { header: 'Keterangan', value: (r) => r.label },
        { header: 'Nilai', value: (r) => r.value, kind: 'number' },
        { header: 'Catatan', value: (r) => r.note },
      ],
      summary,
    ),
    groupSheet('SY dan Wholesale', 'Kanal', channelOrder(report.by_channel), channelName),
    sheet<Report['by_day'][number]>(
      'Diterima per hari',
      [
        { header: 'Tanggal', value: (d) => d.date, kind: 'date' },
        { header: 'Diterima', value: (d) => d.received_qty, kind: 'number' },
      ],
      report.by_day,
    ),
    groupSheet('Per line', 'Line', report.by_line, lineName),
    groupSheet('Per koleksi', 'Koleksi', report.by_collection),
    sheet('Belum lengkap', PARTIAL_COLUMNS, report.partial),
  ]
}

function Select({
  label,
  value,
  options,
  onChange,
}: {
  label: string
  value: string
  options: { value: string; label: string }[]
  onChange: (value: string) => void
}) {
  return (
    <label className="grid gap-1 text-body-sm font-semibold text-muted">
      {label}
      <select
        className="rounded-lg border border-line bg-paper px-3 py-2 text-body font-normal text-ink"
        value={value}
        onChange={(e) => onChange(e.target.value)}
      >
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </label>
  )
}

/** Warehouse report: what reached ST5 against the kanban, per channel, line, collection, day. */
export default function ReportPage() {
  const [params, setParams] = useSearchParams()
  const { apiKey, needKey, askForKey, acceptKey } = useReadKey()
  const to = params.get('to') ?? daysAgo(0)
  const from = params.get('from') ?? daysAgo(13)
  const channel = params.get('channel') ?? ''
  const line = params.get('line') ?? ''
  const season = params.get('season') ?? ''
  const tab: Tab = TABS.find((t) => t.key === params.get('tab'))?.key ?? 'ringkasan'
  const thisYear = Number(daysAgo(0).slice(0, 4))
  const year = Number(params.get('year')) || thisYear
  const shipDate = params.get('date') || daysAgo(0)
  // Moves on every new scan, so the open tab reloads.
  const [tick, setTick] = useState(0)
  const [report, setReport] = useState<Report | null>(null)
  const [loading, setLoading] = useState(true)
  const [problem, setProblem] = useState<string | null>(null)
  const [lines, setLines] = useState<string[]>([])
  // The title bar (title + tabs) is pinned to the top; the filter bar sticks just under it, so it
  // needs the bar's real height (it wraps onto more lines on narrow screens).
  const [headerHeight, setHeaderHeight] = useState(0)
  const measureHeader = useCallback((el: HTMLElement | null) => {
    if (!el) return
    const observer = new ResizeObserver(() => setHeaderHeight(el.offsetHeight))
    observer.observe(el)
    return () => observer.disconnect()
  }, [])
  const reload = useRef<ReturnType<typeof setTimeout> | null>(null)

  const set = (changes: Record<string, string>) => {
    const next = new URLSearchParams(params)
    for (const [k, v] of Object.entries(changes)) {
      if (v) next.set(k, v)
      else next.delete(k)
    }
    setParams(next, { replace: true })
  }

  async function load() {
    if (tab !== 'ringkasan') return
    setLoading(true)
    try {
      const data = await readApi.report(
        { from, to, channel: channel || null, line: line || null, season: season || null },
        apiKey,
      )
      setReport(data)
      setLines((seen) => [...new Set([...seen, ...data.by_line.map((r) => r.key)])].filter((k) => k !== EMPTY).sort())
      setProblem(null)
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) askForKey()
      else
        setProblem(
          e instanceof ApiError ? e.message : 'Server tidak bisa dihubungi. Angka di layar adalah data terakhir.',
        )
    } finally {
      setLoading(false)
    }
  }
  const loadNow = useEffectEvent(() => void load())
  useEffect(() => {
    const first = setTimeout(() => loadNow(), 0)
    return () => clearTimeout(first)
  }, [from, to, channel, line, season, apiKey, tab])

  // New warehouse scans and other changes (corrections, imports) arrive over the stream: refresh
  // a moment later.
  function scheduleLoad() {
    if (reload.current) clearTimeout(reload.current)
    reload.current = setTimeout(() => {
      void load()
      setTick((n) => n + 1)
    }, 1500)
  }
  const stream = useEventStream(needKey ? null : readApi.streamUrl(line || null, apiKey), {
    scan: scheduleLoad,
    change: scheduleLoad,
    reconnect: scheduleLoad,
  })

  if (needKey) return <KeyPrompt title="Laporan gudang" onKey={acceptKey} />

  const addLines = (seen: string[]) =>
    setLines((current) => {
      const next = [...new Set([...current, ...seen])].filter((k) => k !== EMPTY).sort()
      return next.length === current.length ? current : next
    })
  const periodProps = { from, to, line, apiKey, tick, onAuth: askForKey, onLines: addLines }

  const span = Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000) + 1
  const preset = to === daysAgo(0) ? PRESETS.find((n) => n === span) : undefined
  const total = report?.total

  return (
    <div className="min-h-full bg-snow text-ink">
      <header
        ref={measureHeader}
        className="sticky top-0 z-30 border-b border-line bg-paper px-4 pt-5 text-ink shadow-sm sm:px-6 lg:px-10"
      >
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-4">
            <AppMenu />
            <div>
              <h1 className="font-display text-h2">Laporan gudang</h1>
              <p className="text-body text-muted">Penerimaan ST5: kanban, output per line, log scan, sisa shipment</p>
            </div>
          </div>
          <p className="flex items-center gap-2 rounded-full bg-snow px-3 py-1 text-body-sm font-semibold">
            <span className={`size-2.5 rounded-full ${stream === 'live' ? 'bg-kale' : 'bg-sun'}`} aria-hidden="true" />
            {stream === 'live' ? 'Update otomatis' : 'Menyambung…'}
          </p>
        </div>
        <nav aria-label="Jenis laporan" className="mt-4 flex gap-1 overflow-x-auto">
          {TABS.map((t) => (
            <button
              key={t.key}
              type="button"
              aria-current={tab === t.key ? 'page' : undefined}
              onClick={() => set({ tab: t.key === 'ringkasan' ? '' : t.key })}
              className={`shrink-0 rounded-t-lg border-b-2 px-4 py-3 text-body-lg font-semibold whitespace-nowrap ${
                tab === t.key
                  ? 'border-blue bg-blue-soft text-blue'
                  : 'border-transparent text-muted hover:bg-snow hover:text-ink'
              }`}
            >
              {t.label}
            </button>
          ))}
        </nav>
      </header>

      <main className="grid min-w-0 gap-6 px-4 py-6 sm:px-6 lg:px-10">
        {/* The filters stay in view while long tables scroll, 12px under the pinned title bar. */}
        <div
          style={{ top: headerHeight + 12 }}
          className="sticky z-20 flex flex-wrap items-end gap-4 rounded-xl border border-line bg-paper/95 px-5 py-4 shadow-md backdrop-blur"
          aria-label="Filter laporan"
        >
          {tab === 'bulanan' && (
            <Select
              label="Tahun"
              value={String(year)}
              onChange={(v) => set({ year: v })}
              options={[0, 1, 2].map((n) => {
                const y = String(thisYear - n)
                return { value: y, label: y }
              })}
            />
          )}
          {tab === 'sisa' && (
            <label className="grid gap-1 text-body-sm font-semibold text-muted">
              Tanggal shipment
              <input
                type="date"
                className="rounded-lg border border-line bg-paper px-3 py-2 text-body font-normal text-ink"
                value={shipDate}
                onChange={(e) => e.target.value && set({ date: e.target.value })}
              />
            </label>
          )}
          {(tab === 'ringkasan' || tab === 'output' || tab === 'log') && (
            <fieldset className="grid gap-1">
              <legend className="text-body-sm font-semibold text-muted">Periode diterima</legend>
              <div className="flex flex-wrap items-center gap-2">
                {PRESETS.map((n) => (
                  <button
                    key={n}
                    type="button"
                    aria-pressed={preset === n}
                    onClick={() => set({ from: daysAgo(n - 1), to: '' })}
                    className={`rounded-lg border px-3 py-2 font-semibold ${
                      preset === n
                        ? 'border-blue bg-blue text-paper shadow-sm'
                        : 'border-line bg-paper hover:border-blue'
                    }`}
                  >
                    {n} hari
                  </button>
                ))}
                <label className="sr-only" htmlFor="report-from">
                  Dari tanggal
                </label>
                <input
                  id="report-from"
                  type="date"
                  className="rounded-lg border border-line bg-paper px-3 py-2"
                  value={from}
                  max={to}
                  onChange={(e) => e.target.value && set({ from: e.target.value })}
                />
                <span className="text-muted">sampai</span>
                <label className="sr-only" htmlFor="report-to">
                  Sampai tanggal
                </label>
                <input
                  id="report-to"
                  type="date"
                  className="rounded-lg border border-line bg-paper px-3 py-2"
                  value={to}
                  min={from}
                  onChange={(e) => e.target.value && set({ to: e.target.value })}
                />
              </div>
            </fieldset>
          )}
          {tab === 'ringkasan' && (
            <Select
              label="Kanal"
              value={channel}
              onChange={(v) => set({ channel: v })}
              options={[
                { value: '', label: 'SY dan Wholesale' },
                { value: 'SY', label: 'SY' },
                { value: 'Wholesale', label: 'Wholesale' },
              ]}
            />
          )}
          {tab !== 'sisa' && (
            <Select
              label="Line"
              value={line}
              onChange={(v) => set({ line: v })}
              options={[{ value: '', label: 'Semua line' }, ...lines.map((l) => ({ value: l, label: l }))]}
            />
          )}
          {tab === 'ringkasan' && (
            <label className="grid gap-1 text-body-sm font-semibold text-muted">
              Season
              <input
                className="w-28 rounded-lg border border-line bg-paper px-3 py-2 text-body font-normal text-ink"
                defaultValue={season}
                placeholder="Semua"
                onBlur={(e) => set({ season: e.target.value.trim().toUpperCase() })}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') set({ season: e.currentTarget.value.trim().toUpperCase() })
                }}
              />
            </label>
          )}
          {tab === 'ringkasan' && (
            <div className="ml-auto">
              <ExportButton
                fileName={excelFileName(
                  [
                    'Laporan gudang',
                    'Ringkasan',
                    channel,
                    line && `line ${line}`,
                    season && `season ${season}`,
                    `${report?.from ?? from} ${report?.to ?? to}`,
                  ],
                  factoryToday(),
                )}
                sheets={() => (report ? ringkasanSheets(report, { channel, line, season }) : [])}
                disabled={!report || !total}
              />
            </div>
          )}
        </div>

        {tab === 'output' && <OutputDailyTab {...periodProps} />}
        {tab === 'bulanan' && <OutputMonthlyTab year={year} {...periodProps} />}
        {tab === 'log' && <ReceiptLogTab {...periodProps} />}
        {tab === 'sisa' && <RemainingShipmentTab date={shipDate} apiKey={apiKey} tick={tick} onAuth={askForKey} />}

        {tab === 'ringkasan' && problem && (
          <p role="alert" className="rounded-lg bg-red-soft px-4 py-3 font-semibold text-red">
            {problem}
          </p>
        )}

        {tab !== 'ringkasan' ? null : !report || !total ? (
          loading ? (
            <Loading text="Memuat laporan…" />
          ) : (
            <p className="text-body-lg text-muted">Belum ada data.</p>
          )
        ) : (
          // While a new slice loads, the previous numbers stay on screen, dimmed.
          <div className={`grid min-w-0 gap-6 transition-opacity ${loading ? 'opacity-60' : ''}`}>
            <section aria-label="Ringkasan" className="grid grid-cols-2 gap-4 xl:grid-cols-4">
              <Kpi
                label="Diterima gudang"
                value={num(report.received_in_period)}
                unit="pcs"
                hint={`${longDate(report.from)} sampai ${longDate(report.to)}`}
              />
              <Kpi
                label="Terpenuhi dari kanban"
                value={`${total.received_pct}%`}
                hint={`${num(total.received_qty)} dari ${num(total.kanban_qty)} pcs`}
              />
              <Kpi label="Barcode lengkap" value={num(total.complete)} tone="kale" hint="semua pcs sudah di gudang" />
              <Kpi
                label="Barcode belum lengkap"
                value={total.partial > 0 ? `◐ ${num(total.partial)}` : num(total.partial)}
                tone={total.partial > 0 ? 'sun' : 'ink'}
                hint="sebagian sudah diterima, mis. 4/8"
              />
            </section>

            <div className="grid min-w-0 gap-6 xl:grid-cols-2">
              <Card>
                <GroupMeters
                  title="SY dan Wholesale"
                  rows={channelOrder(report.by_channel)}
                  nameOf={channelName}
                />
              </Card>
              <Card title="Diterima per hari (pcs)">
                <DailyColumns days={report.by_day} />
              </Card>
              <Card>
                <GroupMeters title="Per line" rows={report.by_line} nameOf={lineName} />
              </Card>
              <Card>
                <GroupMeters title="Per koleksi" rows={report.by_collection} />
              </Card>
            </div>

            <Card>
              <PartialTable items={report.partial} total={total.partial} />
            </Card>
            <p className="text-body-sm text-muted">
              Angka kanban (terpenuhi, lengkap, belum lengkap) dihitung sampai saat ini; periode hanya mengatur diterima
              gudang dan grafik per hari. Data per{' '}
              {new Date(report.as_of).toLocaleString('id-ID', { dateStyle: 'medium', timeStyle: 'short' })}.
            </p>
          </div>
        )}
      </main>
    </div>
  )
}
