import { useCallback, useEffect, useEffectEvent, useMemo, useRef, useState } from 'react'
import { Navigate, useSearchParams } from 'react-router-dom'
import { ApiError, readApi, type Report } from '../../lib/api.ts'
import { useEventStream } from '../../lib/useEventStream.ts'
import KeyPrompt from '../shared/KeyPrompt.tsx'
import { useReadKey } from '../shared/useReadKey.ts'
import ProductTable from './ProductTable.tsx'
import SeasonFilter from './SeasonFilter.tsx'
import StageCards from './StageCards.tsx'
import { STAGES, stageOf, stageRows } from './reportStages.ts'
import { panel } from '../../components/panel.ts'
import { OutputMonthlyTab, ReceiptLogTab, RemainingShipmentTab, WorkerPerformanceTab } from './OutputTabs.tsx'
import PeriodFilter, { daysAgo } from './PeriodFilter.tsx'
import { chosenMonth, monthLabel, monthOptions } from './monthFilter.ts'
import { performaWorkerLink } from './performaWorkerLink.ts'
import { capacityLink } from './capacityLink.ts'
import { Loading } from '../../components/ui/loading.tsx'
import { toast } from '../../components/ui/toast-manager.ts'
import FilterPanel from '../../components/FilterPanel.tsx'
import FilterSelect from '../../components/FilterSelect.tsx'
import { filterSummary, rangeText } from '../../components/filterText.ts'
import PageTabs from '../../components/PageTabs.tsx'
import { GUDANG_TABS, type GudangTab } from './laporanTabs.ts'
import { pageX } from '../../components/page.ts'
import { dateFormat } from '../../lib/intl.ts'

/** The tabs of Laporan gudang (/laporan-gudang; Laporan produksi is ProductionReportPage). */
const TABS = GUDANG_TABS
// 'workers' is /performa-worker, its own screen in the menu (the user, 2026-12-12), not a tab of Laporan gudang.
type Tab = (typeof TABS)[number]['key'] | 'workers'

const EMPTY = '(kosong)'

/** Warehouse report: what reached ST5 against the kanban, per channel, line, collection, day. With `workers`
 * it is /performa-worker: the same period and line filters over Performa worker alone. */
export default function ReportPage({ workers = false }: { workers?: boolean }) {
  const [params, setParams] = useSearchParams()
  const { apiKey, needKey, askForKey, acceptKey } = useReadKey()

  const to = params.get('to') ?? daysAgo(0)
  const from = params.get('from') ?? daysAgo(0)
  const channel = params.get('channel') ?? ''
  const line = params.get('line') ?? ''
  const season = params.get('season') ?? ''
  const tab: Tab = workers ? 'workers' : (TABS.find((t) => t.key === params.get('tab'))?.key ?? 'ringkasan')
  // The card whose products the list shows (`status=wip`); none = Produk di gudang.
  const stage = stageOf(params.get('status'))
  const own = workers
  const screenTitle = workers ? 'Performa worker' : 'Laporan gudang'
  // A tab keeps the period and line.
  const selectTab = (next: GudangTab) => set({ tab: next })
  // Rekap bulanan's month (`bulan=YYYY-MM`; an older link's `year` opens that year's last month).
  const month = chosenMonth(params.get('bulan'), params.get('year'), daysAgo(0))
  // `date`: the shipment date of Sisa shipment.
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
  // One array while the data is the same: the list filters and sorts only when it changes.
  const products = useMemo(() => (report ? stageRows(report, stage) : []), [report, stage])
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
        // all: every product at the warehouse, not only the newest 200 (Produk di gudang pages them).
        { from, to, channel: channel || null, line: line || null, season: season || null, all: '1' },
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

  // Output per line held only the worker report, which is Performa worker now (its own screen, the
  // user, 2026-12-12): an old link opens it there with its period and line.
  if (!own && params.get('tab') === 'output') return <Navigate to={performaWorkerLink(params)} replace />
  // Kapasitas line is its own screen (the user, 2026-12-22; Laporan Line joined it on 2026-12-14).
  if (!own && params.get('tab') === 'kapasitas') return <Navigate to={capacityLink(params)} replace />
  if (needKey) return <KeyPrompt title={screenTitle} onKey={acceptKey} />

  const addLines = (seen: string[]) =>
    setLines((current) => {
      const next = [...new Set([...current, ...seen])].filter((k) => k !== EMPTY).sort()
      return next.length === current.length ? current : next
    })
  const periodProps = { from, to, line, apiKey, tick, onAuth: askForKey, onLines: addLines }

  // Export Excel of the list on screen: the page's filters and the chosen card, every product.
  async function exportProducts() {
    try {
      await readApi.reportProductsExcel(
        { from, to, channel: channel || null, line: line || null, season: season || null, stage },
        apiKey,
      )
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) askForKey()
      else toast.add({ title: 'Export gagal', description: e instanceof Error ? e.message : undefined, type: 'error' })
    }
  }

  // Ringkasan and Performa worker fit the browser window: the page does not scroll, the last table
  // (the products, Performa worker) takes the height left and scrolls inside (on a very short
  // window it keeps a minimum and the main area scrolls).
  const fit = tab === 'ringkasan' || tab === 'workers'

  return (
    <div className={`bg-snow text-ink ${fit ? 'flex h-page flex-col' : 'min-h-full'}`}>
      <header
        ref={measureHeader}
        className={`sticky top-page z-30 shrink-0 border-b border-line bg-paper pt-2 text-ink shadow-sm ${pageX}`}
      >
        <div className="flex min-h-12 items-center gap-4">
          <h1 className="font-display text-h2">{screenTitle}</h1>
        </div>
        {own ? (
          <div className="mt-4" />
        ) : (
          <PageTabs label="Laporan gudang" tabs={GUDANG_TABS} current={tab as GudangTab} onSelect={selectTab} />
        )}
      </header>

      <main
        className={`min-w-0 gap-[0.9375rem] py-6 ${fit ? 'flex min-h-0 flex-1 flex-col overflow-y-auto' : 'grid'} ${pageX}`}
      >
        {/* The filters stay in view while long tables scroll, 12px under the pinned title bar. In
            Ringkasan the main area is what scrolls and its own 24px padding already keeps them in
            place: an extra offset there pushed the bar 36px under the title (24px elsewhere, as on
            Penerimaan ST5). The `before` strip closes the 12px between the two bars, where the cards
            scrolling by showed through. */}
        <FilterPanel
          label="Filter laporan"
          summary={filterSummary([
            tab === 'bulanan' ? monthLabel(month) : tab === 'sisa' ? rangeText(shipDate, shipDate, daysAgo(0)) : rangeText(from, to, daysAgo(0)),
            tab === 'ringkasan' && channel,
            tab !== 'sisa' && (line ? `Line ${line}` : 'Semua line'),
            tab === 'ringkasan' && season.replaceAll(',', ', '),
          ])}
          style={{ top: fit ? 0 : `calc(var(--demo-bar-h) + ${headerHeight}px + 0.75rem)` }}
          className={`sticky z-20 bg-paper/95 shadow-md backdrop-blur ${
            !fit ? "before:absolute before:-inset-x-3 before:-top-[0.8125rem] before:h-3 before:bg-snow before:content-['']" : ''
          }`}
        >
          {tab === 'bulanan' && (
            <FilterSelect
              label="Bulan"
              value={month}
              onChange={(v) => set({ bulan: v, year: '' })}
              options={monthOptions(daysAgo(0)).map((m) => ({ value: m, label: monthLabel(m) }))}
            />
          )}
          {tab === 'sisa' && (
            <label className="grid gap-1 text-body-sm font-semibold text-muted">
              Tanggal shipment
              <input
                type="date"
                className="h-10 rounded-lg border border-line bg-paper px-3 text-body font-normal text-ink"
                value={shipDate}
                onChange={(e) => e.target.value && set({ date: e.target.value })}
              />
            </label>
          )}
          {(tab === 'ringkasan' || tab === 'log' || tab === 'workers') && <PeriodFilter from={from} to={to} onChange={set} />}
          {tab === 'ringkasan' && (
            <FilterSelect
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
            <FilterSelect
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
        </FilterPanel>

        {tab === 'workers' && <WorkerPerformanceTab {...periodProps} />}
        {tab === 'bulanan' && <OutputMonthlyTab month={month} {...periodProps} />}
        {tab === 'log' && <ReceiptLogTab {...periodProps} />}
        {tab === 'sisa' && <RemainingShipmentTab date={shipDate} apiKey={apiKey} tick={tick} onAuth={askForKey} />}

        {tab === 'ringkasan' && problem && (
          <p role="alert" className="rounded-lg bg-red-soft px-4 py-3 font-semibold text-red">
            {problem}
          </p>
        )}

        {tab !== 'ringkasan' ? null : !report ? (
          loading ? (
            <Loading text="Memuat laporan…" />
          ) : (
            <p className="text-body-lg text-muted">Belum ada data.</p>
          )
        ) : (
          // While a new slice loads, the previous numbers stay on screen, dimmed.
          <div className={`flex min-h-0 min-w-0 flex-1 flex-col gap-[0.9375rem] transition-opacity ${loading ? 'opacity-60' : ''}`}>
            <StageCards
              stages={report.stages}
              current={stage}
              onSelect={(next) => set({ status: next ? STAGES[next].slug : '' })}
            />

            {/* The products behind the numbers: the chosen card's, else every product at the warehouse. */}
            <div className="flex min-h-[27.5rem] flex-1 sm:min-h-96 flex-col gap-[0.9375rem]">
              {/* As tall as its rows, at most the height left (then the rows scroll inside). */}
              <section className={`${panel} flex min-h-0 flex-col`}>
                <ProductTable key={stage ?? ''} items={products} stage={stage} onExport={exportProducts} />
              </section>

              <p className="shrink-0 text-body-sm text-muted">
                Angka di atas dihitung sampai saat ini, tidak mengikuti Periode. Satu produk bisa masuk ke lebih dari
                satu kotak kalau pcs-nya ada di tahap yang berbeda. Data per{' '}
                {dateFormat({ dateStyle: 'medium', timeStyle: 'short' }).format(new Date(report.as_of))}.
              </p>
            </div>
          </div>
        )}
      </main>
    </div>
  )
}
