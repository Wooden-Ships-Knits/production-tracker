import { useCallback, useEffect, useEffectEvent, useRef, useState } from 'react'
import { Navigate, useSearchParams } from 'react-router-dom'
import { ApiError, readApi, type Report } from '../../lib/api.ts'
import { num } from '../../lib/format.ts'
import { useEventStream } from '../../lib/useEventStream.ts'
import KeyPrompt from '../shared/KeyPrompt.tsx'
import { useReadKey } from '../shared/useReadKey.ts'
import ProductTable from './ProductTable.tsx'
import SeasonFilter from './SeasonFilter.tsx'
import { Kpi } from './Card.tsx'
import { panel } from '../../components/panel.ts'
import { OutputMonthlyTab, ReceiptLogTab, RemainingShipmentTab, WorkerPerformanceTab } from './OutputTabs.tsx'
import PeriodFilter, { daysAgo } from './PeriodFilter.tsx'
import { performaWorkerLink } from './performaWorkerLink.ts'
import { capacityLink } from './capacityLink.ts'
import { Loading } from '../../components/ui/loading.tsx'
import { toast } from '../../components/ui/toast-manager.ts'
import FilterSelect from '../../components/FilterSelect.tsx'
import { useAuth } from '../../lib/auth.ts'
import CapacityTab from './capacity/CapacityTab.tsx'
import DayFilter from './DayFilter.tsx'
import ExportButton from '../../components/ExportButton.tsx'
import LaporanNav from './LaporanNav.tsx'
import { GUDANG_TABS, type GudangTab } from './laporanTabs.ts'
import { pageX } from '../../components/page.ts'

/** The tabs of Laporan gudang (/laporan-gudang; Laporan produksi is ProductionReportPage). */
const TABS = GUDANG_TABS
// 'workers' is /performa-worker, its own screen in the menu (the user, 2026-12-12), not a tab of Laporan gudang.
// 'kapasitas' is /kapasitas-line, also its own screen (the user, 2026-12-14).
type Tab = (typeof TABS)[number]['key'] | 'workers' | 'kapasitas'

const EMPTY = '(kosong)'

const longDate = (iso: string) =>
  new Date(`${iso}T00:00:00`).toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric' })

/** Warehouse report: what reached ST5 against the kanban, per channel, line, collection, day. With `workers`
 * it is /performa-worker: the same period and line filters over Performa worker alone. */
export default function ReportPage({ workers = false, capacity = false }: { workers?: boolean; capacity?: boolean }) {
  const [params, setParams] = useSearchParams()
  const { apiKey, needKey, askForKey, acceptKey } = useReadKey()
  const { user } = useAuth()
  // Kapasitas line is filled in by the warehouse account and admins (as the ST5 admin types the
  // manpower into the Excel), on the Kanban page: they get the button there.
  const canEditCapacity = user?.role === 'admin' || user?.role === 'warehouse'

  const to = params.get('to') ?? daysAgo(0)
  const from = params.get('from') ?? daysAgo(0)
  const channel = params.get('channel') ?? ''
  const line = params.get('line') ?? ''
  const season = params.get('season') ?? ''
  const tab: Tab = workers
    ? 'workers'
    : capacity
      ? 'kapasitas'
      : (TABS.find((t) => t.key === params.get('tab'))?.key ?? 'ringkasan')
  const own = workers || capacity
  const screenTitle = workers ? 'Performa worker' : capacity ? 'Laporan Line' : 'Laporan gudang'
  // A tab keeps the period and line.
  const selectTab = (next: GudangTab) => set({ tab: next })
  const thisYear = Number(daysAgo(0).slice(0, 4))
  const year = Number(params.get('year')) || thisYear
  // `date`: the shipment date of Sisa shipment, the factory date of Kapasitas line.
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

  // Output per line held only the worker report, which is Performa worker now (its own screen, the
  // user, 2026-12-12): an old link opens it there with its period and line.
  if (!own && params.get('tab') === 'output') return <Navigate to={performaWorkerLink(params)} replace />
  if (!own && params.get('tab') === 'kapasitas') return <Navigate to={capacityLink(params)} replace />
  if (needKey) return <KeyPrompt title={screenTitle} onKey={acceptKey} />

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

  const total = report?.total
  // Ringkasan and Performa worker fit the browser window: the page does not scroll, the last table
  // (Produk di gudang, Performa worker) takes the height left and scrolls inside (on a very short
  // window it keeps a minimum and the main area scrolls).
  const fit = tab === 'ringkasan' || tab === 'workers'
  const pinned = tab !== 'kapasitas'

  return (
    <div className={`bg-snow text-ink ${fit ? 'flex h-dvh flex-col' : 'min-h-full'}`}>
      <header
        ref={measureHeader}
        className={`sticky top-0 z-30 shrink-0 border-b border-line bg-paper pt-5 text-ink shadow-sm ${pageX}`}
      >
        <div className="flex min-h-12 items-center gap-4">
          <h1 className="font-display text-h2">{screenTitle}</h1>
        </div>
        {own ? (
          <div className="mt-4" />
        ) : (
          <LaporanNav label="Laporan gudang" tabs={GUDANG_TABS} current={tab as GudangTab} onSelect={selectTab} />
        )}
      </header>

      <main
        className={`min-w-0 ${capacity ? 'gap-[15px]' : 'gap-6'} py-6 ${fit ? 'flex min-h-0 flex-1 flex-col overflow-y-auto' : 'grid'} ${pageX}`}
      >
        {/* The filters stay in view while long tables scroll, 12px under the pinned title bar. In
            Ringkasan the main area is what scrolls and its own 24px padding already keeps them in
            place: an extra offset there pushed the bar 36px under the title (24px elsewhere, as on
            Penerimaan ST5). The `before` strip closes the 12px between the two bars, where the cards
            scrolling by showed through. Kapasitas line's date scrolls away with the page (the user,
            2026-12-14): its tables are long and are read after the day is chosen. */}
        <div
          style={pinned ? { top: fit ? 0 : headerHeight + 12 } : undefined}
          className={`${pinned ? 'sticky' : ''} z-20 flex shrink-0 flex-wrap items-end gap-4 rounded-xl border border-line bg-paper/95 px-5 py-4 shadow-md backdrop-blur ${
            pinned && !fit ? "before:absolute before:-inset-x-3 before:-top-[13px] before:h-3 before:bg-snow before:content-['']" : ''
          }`}
          aria-label="Filter laporan"
        >
          {tab === 'bulanan' && (
            <FilterSelect
              label="Tahun"
              value={String(year)}
              onChange={(v) => set({ year: v })}
              options={[0, 1, 2].map((n) => {
                const y = String(thisYear - n)
                return { value: y, label: y }
              })}
            />
          )}
          {tab === 'kapasitas' && <DayFilter day={shipDate} onChange={(day) => set({ date: day })} />}
          {tab === 'kapasitas' && (
            // The day's workbook as on the OutputFinal file (sheets Menu, Manpower and Data HR), also on the
            // Kanban page beside Salin (the user, 2026-12-14).
            <div className="ml-auto">
              <ExportButton download={() => readApi.capacityExcel(shipDate, shipDate, apiKey)} />
            </div>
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
          {tab !== 'sisa' && tab !== 'kapasitas' && (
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
        </div>

        {tab === 'workers' && <WorkerPerformanceTab {...periodProps} />}
        {tab === 'bulanan' && <OutputMonthlyTab year={year} {...periodProps} />}
        {tab === 'log' && <ReceiptLogTab {...periodProps} />}
        {tab === 'sisa' && <RemainingShipmentTab date={shipDate} apiKey={apiKey} tick={tick} onAuth={askForKey} />}
        {tab === 'kapasitas' && (
          <CapacityTab
            date={shipDate}
            apiKey={apiKey}
            tick={tick}
            onAuth={askForKey}
            canEdit={canEditCapacity}
            isAdmin={user?.role === 'admin'}
          />
        )}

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
                value={num(total.partial)}
                tone={total.partial > 0 ? 'sun' : 'ink'}
                hint="sebagian sudah diterima, mis. 4/8"
              />
            </section>

            {/* The products behind the numbers: every product at the warehouse, newest receipt first. */}
            <section className={`${panel} flex min-h-80 flex-1 flex-col`}>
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
