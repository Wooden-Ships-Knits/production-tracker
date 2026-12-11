import { useCallback, useEffect, useEffectEvent, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { ApiError, readApi, type Report } from '../../lib/api.ts'
import { num } from '../../lib/format.ts'
import { useEventStream } from '../../lib/useEventStream.ts'
import KeyPrompt from '../shared/KeyPrompt.tsx'
import AppMenu from '../shared/AppMenu.tsx'
import { useReadKey } from '../shared/useReadKey.ts'
import ProductTable from './ProductTable.tsx'
import SeasonFilter from './SeasonFilter.tsx'
import { Kpi } from './Card.tsx'
import { OutputDailyTab, OutputMonthlyTab, ReceiptLogTab, RemainingShipmentTab } from './OutputTabs.tsx'
import { Loading } from '../../components/ui/loading.tsx'
import { toast } from '../../components/ui/toast-manager.ts'

/** Tabs of /laporan: the warehouse summary, then the OutputFinal Excel reports. */
const TABS = [
  { key: 'ringkasan', label: 'Ringkasan' },
  { key: 'output', label: 'Output per line' },
  { key: 'bulanan', label: 'Rekap bulanan' },
  { key: 'log', label: 'Log scan ST5' },
  { key: 'sisa', label: 'Sisa shipment' },
] as const
type Tab = (typeof TABS)[number]['key']

// Periods ending today, in days; 1 is "Hari ini", the default.
const PRESETS = [1, 7, 14, 30] as const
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
      {/* The browser's own arrow sits against the edge; this one matches the Season button's
          (px-3 inside the 1px border: 13px from the edge). */}
      <span className="relative">
        <select
          className="w-full appearance-none rounded-lg border border-line bg-paper py-2 pr-10 pl-3 text-body font-normal text-ink hover:border-blue"
          value={value}
          onChange={(e) => onChange(e.target.value)}
        >
          {options.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
        <svg
          viewBox="0 0 16 16"
          aria-hidden="true"
          className="pointer-events-none absolute top-1/2 right-[13px] size-4 -translate-y-1/2 text-muted"
        >
          <path d="m4 6 4 4 4-4" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </span>
    </label>
  )
}

/** Warehouse report: what reached ST5 against the kanban, per channel, line, collection, day. */
export default function ReportPage() {
  const [params, setParams] = useSearchParams()
  const { apiKey, needKey, askForKey, acceptKey } = useReadKey()
  const to = params.get('to') ?? daysAgo(0)
  const from = params.get('from') ?? daysAgo(0)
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
  // a moment later. The page still updates by itself; it just shows no "Update otomatis" badge.
  function scheduleLoad() {
    if (reload.current) clearTimeout(reload.current)
    reload.current = setTimeout(() => {
      void load()
      setTick((n) => n + 1)
    }, 1500)
  }
  useEventStream(needKey ? null : readApi.streamUrl(line || null, apiKey), {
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

  // Export Excel of Produk di gudang: the page's filters, every product.
  async function exportProducts() {
    try {
      await readApi.reportProductsExcel(
        { from, to, channel: channel || null, line: line || null, season: season || null },
        apiKey,
      )
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) askForKey()
      else toast.add({ title: 'Export gagal', description: e instanceof Error ? e.message : undefined, type: 'error' })
    }
  }

  const span = Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000) + 1
  const preset = to === daysAgo(0) ? PRESETS.find((n) => n === span) : undefined
  const total = report?.total
  // Ringkasan and Output per line fit the browser window: the page does not scroll, the last table
  // (Produk di gudang, Output per worker) takes the height left and scrolls inside (on a very short
  // window it keeps a minimum and the main area scrolls).
  const fit = tab === 'ringkasan' || tab === 'output'

  return (
    <div className={`bg-snow text-ink ${fit ? 'flex h-dvh flex-col' : 'min-h-full'}`}>
      <header
        ref={measureHeader}
        className="sticky top-0 z-30 shrink-0 border-b border-line bg-paper px-4 pt-5 text-ink shadow-sm sm:px-6 lg:px-10"
      >
        <div className="flex items-center gap-4">
          <AppMenu />
          <h1 className="font-display text-h2">Laporan gudang</h1>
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

      <main
        className={`min-w-0 gap-6 px-4 py-6 sm:px-6 lg:px-10 ${fit ? 'flex min-h-0 flex-1 flex-col overflow-y-auto' : 'grid'}`}
      >
        {/* The filters stay in view while long tables scroll, 12px under the pinned title bar (in
            Ringkasan the main area is what scrolls, so 12px from its top). */}
        <div
          style={{ top: fit ? 12 : headerHeight + 12 }}
          className="sticky z-20 flex shrink-0 flex-wrap items-end gap-4 rounded-xl border border-line bg-paper/95 px-5 py-4 shadow-md backdrop-blur"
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
            // A group with a plain title, not fieldset + legend: a legend is laid out outside the grid
            // and sat lower than the Account / Line / Season labels.
            <div role="group" aria-labelledby="report-period" className="grid gap-1">
              <span id="report-period" className="text-body-sm font-semibold text-muted">
                Periode
              </span>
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
                    {n === 1 ? 'Hari ini' : `${n} hari`}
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
            </div>
          )}
          {tab === 'ringkasan' && (
            <Select
              label="Account"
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
            // Several seasons travel comma-separated in the link and to the API (season=F27,S27).
            <SeasonFilter
              seasons={report?.seasons ?? []}
              value={season ? season.split(',') : []}
              onChange={(picked) => set({ season: picked.join(',') })}
            />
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
          <div className={`flex min-h-0 min-w-0 flex-1 flex-col gap-6 transition-opacity ${loading ? 'opacity-60' : ''}`}>
            <section aria-label="Ringkasan" className="grid shrink-0 gap-4 sm:grid-cols-3">
              <Kpi
                label="Sudah diterima"
                value={num(report.received_in_period)}
                unit="pcs"
                hint={`${num(report.received_products)} produk · ${
                  report.from === report.to ? longDate(report.from) : `${longDate(report.from)} sampai ${longDate(report.to)}`
                }`}
              />
              <Kpi label="Produk lengkap" value={num(total.complete)} tone="kale" hint="semua pcs sudah di gudang" />
              <Kpi
                label="Produk belum lengkap"
                value={total.partial > 0 ? `◐ ${num(total.partial)}` : num(total.partial)}
                tone={total.partial > 0 ? 'sun' : 'ink'}
                hint="sebagian sudah diterima, mis. 4/8"
              />
            </section>

            {/* The products behind the numbers: every product at the warehouse, newest receipt first. */}
            <section className="flex min-h-80 min-w-0 flex-1 flex-col rounded-xl border border-line bg-paper p-5 shadow-md sm:p-6">
              <ProductTable items={report.products} total={report.products_total} onExport={exportProducts} />
            </section>

            <p className="shrink-0 text-body-sm text-muted">
              Produk lengkap dan belum lengkap dihitung sampai saat ini; periode hanya mengatur sudah diterima.
              Data per{' '}
              {new Date(report.as_of).toLocaleString('id-ID', { dateStyle: 'medium', timeStyle: 'short' })}.
            </p>
          </div>
        )}
      </main>
    </div>
  )
}
