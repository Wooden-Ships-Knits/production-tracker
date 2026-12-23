import { useEffect, useEffectEvent, useRef, useState, type ReactNode } from 'react'
import { useSearchParams } from 'react-router-dom'
import { ApiError, readApi, type St5Hourly } from '../../lib/api.ts'
import ExportButton from '../../components/ExportButton.tsx'
import FilterPanel from '../../components/FilterPanel.tsx'
import FilterSelect from '../../components/FilterSelect.tsx'
import { filterSummary, rangeText } from '../../components/filterText.ts'
import PageTabs from '../../components/PageTabs.tsx'
import { panelBody } from '../../components/panel.ts'
import { pageX } from '../../components/page.ts'
import { Loading } from '../../components/ui/loading.tsx'
import { dateFormat } from '../../lib/intl.ts'
import { useEventStream } from '../../lib/useEventStream.ts'
import { excelFileName, factoryToday, sheet } from '../../lib/excel.ts'
import { Card } from '../report/Card.tsx'
import { PRODUKSI_TABS, produksiTabChange, type ProduksiTab } from '../report/laporanTabs.ts'
import St5HourlyChart from './St5HourlyChart.tsx'
import { ProductionProgress, ShipmentTodayCard } from './ProductionToday.tsx'
import { SERIES_COLORS, dayProgress, hourText, pcs, pill, pillTone, projectionNote, targetNowFoot } from './st5Hourly.ts'

// Output per jam ST5 (the user, 2026-12-18: the infashion-v2 dashboard's cards and chart, from this app's
// data; spec 2026-12-18-st5-hourly-design.md). A tab of Laporan produksi, admin like the page.

const clock = dateFormat({ hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Makassar' })
const dayMonth = dateFormat({ day: 'numeric', month: 'short', timeZone: 'UTC' })
const dayText = (iso: string) => dayMonth.format(new Date(`${iso}T00:00:00Z`))
const dateInput = 'rounded-lg border border-line bg-paper px-3 py-2 text-body hover:border-blue'

const ACCENT = { gray: 'border-t-line-strong', blue: 'border-t-blue', green: 'border-t-kale', amber: 'border-t-sun' } as const
const PILL = { good: 'bg-kale-soft text-kale-ink', short: 'bg-sun-soft text-sun-ink', plain: 'bg-snow text-ink' } as const

/** One headline card (look from the Stitch mock-up, the user, 2026-12-18): a coloured line on top, the
 * label, the number in pcs with a pill (a ratio, with an arrow when it is off), and its notes at the bottom. */
function Stat({
  label,
  value,
  accent,
  ratio,
  ratioTitle,
  children,
}: {
  label: string
  value: string
  accent: keyof typeof ACCENT
  ratio?: number | null
  ratioTitle?: string
  children: ReactNode
}) {
  const tone = pillTone(ratio ?? null)
  return (
    <div className={`grid grid-rows-[auto_auto_1fr] gap-1 rounded-xl border border-t-4 border-line bg-paper px-5 py-4 shadow-md ${ACCENT[accent]}`}>
      <p className="text-body font-semibold text-muted">{label}</p>
      <p className="flex flex-wrap items-center gap-x-2 font-display text-display tabular-nums">
        {value}
        <span className="text-body-lg font-medium text-muted">pcs</span>
        {ratio !== undefined && (
          <span title={ratioTitle} className={`rounded-full px-2.5 py-0.5 font-sans text-body-sm font-semibold ${PILL[tone.tone]}`}>
            {tone.glyph && <span aria-hidden="true">{tone.glyph} </span>}
            {pill(ratio)}
          </span>
        )}
      </p>
      <div className="grid content-end gap-1 pt-2">{children}</div>
    </div>
  )
}

function Cards({ data }: { data: St5Hourly }) {
  const progress = dayProgress(data)
  const short = data.projection !== null && data.target_day !== null && data.projection < data.target_day
  return (
    <div className="grid gap-[15px] sm:grid-cols-2 xl:grid-cols-4">
      <Stat label="Target hari ini" value={pcs(data.target_day)} accent="gray">
        <p className="text-body-sm text-muted">{data.target_day === null ? 'Kapasitas line belum diisi' : 'Kapasitas line hari ini'}</p>
      </Stat>
      <Stat label="Target saat ini" value={pcs(data.target_now)} accent="blue">
        <p className="text-body-sm text-muted">{targetNowFoot(data)}</p>
        {progress !== null && (
          <div
            role="progressbar"
            aria-label="Jam kerja yang sudah lewat"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(progress * 100)}
            className="h-1.5 overflow-hidden rounded-full bg-subtle"
          >
            <div className="h-full rounded-full bg-blue" style={{ width: `${progress * 100}%` }} />
          </div>
        )}
      </Stat>
      <Stat label="Diterima ST5" value={pcs(data.received)} accent="green" ratio={data.achievement} ratioTitle="Diterima ST5 line yang punya kapasitas ÷ target saat ini">
        <p className="text-body-sm text-muted">Good garment diterima {data.today ? 'hari ini' : dayText(data.date)}</p>
        <p className="text-body-sm font-semibold text-kale-ink" title="Menit produksi (MINUTE PRODUCE) ÷ menit tersedia (MP × jam efektif × 60)">
          Efisiensi produksi {data.efficiency === null ? '—' : pill(data.efficiency)}
        </p>
      </Stat>
      <Stat label="Proyeksi output" value={pcs(data.projection)} accent="amber" ratio={data.projection_ratio} ratioTitle="Proyeksi output ÷ target hari ini">
        <p className={`text-body-sm ${short ? 'font-semibold text-sun-ink' : data.projection !== null ? 'font-semibold text-kale-ink' : 'text-muted'}`}>
          {short ? '↓ ' : data.projection !== null && data.target_day !== null ? '✓ ' : ''}
          {projectionNote(data)}
        </p>
      </Stat>
    </div>
  )
}

function hourSheet(data: St5Hourly) {
  return sheet(
    'Output per jam',
    [
      { header: 'Jam', value: (h) => hourText(h) },
      { header: 'Diterima ST5', value: (h) => h.actual, kind: 'number' },
      { header: `Hari kerja sebelumnya${data.previous_day ? ` (${data.previous_day})` : ''}`, value: (h) => h.previous, kind: 'number' },
      { header: 'Selisih', value: (h) => h.change, kind: 'number' },
      { header: `Rata-rata ${data.week_from} – ${data.week_to}`, value: (h) => h.average, kind: 'number' },
    ],
    data.hours,
  )
}

/** Load whenever `key` changes and again on `refresh()`; keep the last numbers while a new answer comes. */
function useReport(key: string, date: string, line: string) {
  const [state, setState] = useState<{ data: St5Hourly | null; error: string | null; key: string; at: number }>({
    data: null,
    error: null,
    key: '',
    at: 0,
  })
  const [round, setRound] = useState(0)
  const load = useEffectEvent(() => readApi.st5Hourly({ date, line: line || null }))
  useEffect(() => {
    let live = true
    load().then(
      (data) => live && setState({ data, error: null, key, at: Date.now() }),
      (e: unknown) => live && setState((s) => ({ ...s, error: e instanceof ApiError ? e.message : 'Server tidak bisa dihubungi', key })),
    )
    return () => {
      live = false
    }
  }, [key, round])
  return { ...state, busy: state.key !== key, refresh: () => setRound((n) => n + 1) }
}

export default function St5HourlyPage() {
  const [params, setParams] = useSearchParams()
  const today = factoryToday()
  const date = params.get('tanggal') || today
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
  const selectTab = (next: ProduksiTab) => set(produksiTabChange('per-jam', next))

  const [lines, setLines] = useState<string[]>([])
  useEffect(() => {
    readApi.analysisOptions().then(
      (o) => setLines(o.lines),
      () => setLines([]),
    )
  }, [])

  const report = useReport(`${date}|${line}`, date, line)

  // Receipts and their edits change the numbers: load again once they settle (3 s after the last one);
  // today Target saat ini moves with the clock, so every minute too.
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const scheduleRefresh = () => {
    if (timer.current) clearTimeout(timer.current)
    timer.current = setTimeout(() => {
      timer.current = null
      report.refresh()
    }, 3_000)
  }
  const tick = useEffectEvent(() => report.refresh())
  useEffect(() => {
    if (date !== today) return
    const every = setInterval(() => tick(), 60_000)
    return () => clearInterval(every)
  }, [date, today])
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

  const data = report.data
  const fileName = excelFileName(['Laporan produksi', 'Output per jam ST5', line && `Line ${line}`, date], today)
  const breaks = data?.work_breaks.map(([a, b]) => `${a}–${b}`).join(', ')

  return (
    <div className="min-h-full bg-snow text-ink">
      <header className={`sticky top-0 z-30 border-b border-line bg-paper pt-2 pb-[7px] shadow-sm ${pageX}`}>
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex min-h-12 items-center gap-4">
            <h1 className="font-display text-h2">Laporan produksi</h1>
          </div>
          <p className="flex items-center gap-2 rounded-full bg-snow px-3 py-1 text-body-sm font-semibold">
            <span className={`size-2.5 rounded-full ${stream === 'live' ? 'bg-kale' : 'bg-sun'}`} aria-hidden="true" />
            {stream === 'live' ? 'Live' : 'Menyambung…'}
          </p>
        </div>
        <div className="-mb-[7px]">
          <PageTabs label="Laporan produksi" tabs={PRODUKSI_TABS} current="per-jam" onSelect={selectTab} />
        </div>
      </header>

      <main className={`grid min-w-0 gap-[15px] py-6 ${pageX}`}>
        <FilterPanel label="Filter" summary={filterSummary([rangeText(date, date, today), line ? `Line ${line}` : 'Semua line'])}>
          <label className="grid gap-1">
            <span className="text-body-sm font-semibold text-muted">Tanggal</span>
            <input
              type="date"
              value={date}
              max={today}
              onChange={(e) => set({ tanggal: e.target.value && e.target.value !== today ? e.target.value : '' })}
              className={dateInput}
            />
          </label>
          <FilterSelect
            label="Line"
            value={line}
            options={[{ value: '', label: 'Semua line' }, ...lines.map((l) => ({ value: l, label: l }))]}
            onChange={(v) => set({ line: v })}
          />
        </FilterPanel>

        {report.error ? (
          <p role="alert" className="rounded-lg bg-red-soft px-4 py-3 font-semibold text-red">
            {report.error}
          </p>
        ) : !data ? (
          <Loading size="sm" text="Memuat data…" />
        ) : (
          <div className={report.busy ? 'pointer-events-none grid gap-[15px] opacity-50 transition-opacity' : 'grid gap-[15px] transition-opacity'} aria-busy={report.busy}>
            <Cards data={data} />
            {data.no_capacity.length > 0 && (
              <p className="text-body-sm text-muted">
                Tanpa Kapasitas line (hanya dihitung di Diterima ST5):{' '}
                {data.no_capacity.map((l) => `${l.line} ${pcs(l.received)} pcs`).join(' · ')}
              </p>
            )}
            <Card
              title="Output per jam"
              note={<span className="text-body-sm text-muted">{line ? `Penerimaan ST5 line ${line}` : 'Seluruh penerimaan ST5'} · otomatis saat ada scan baru</span>}
              aside={<ExportButton fileName={fileName} sheets={() => [hourSheet(data)]} disabled={data.hours.length === 0} />}
            >
              <div className={`${panelBody} grid gap-3`}>
                <p className="text-body-sm text-muted">
                  Penerimaan terakhir {data.last_receipt_at ? `${clock.format(new Date(data.last_receipt_at))} WITA` : '—'} · diperbarui{' '}
                  {clock.format(report.at)} WITA · jam kerja mulai {data.work_start}
                  {breaks ? `, istirahat ${breaks}` : ''}
                </p>
                <St5HourlyChart hours={data.hours} breaks={data.work_breaks} label={`Output per jam ST5 ${dayText(data.date)}`} />
                <ul className="flex flex-wrap gap-x-6 gap-y-1 text-body-sm text-muted">
                  <li className="flex items-center gap-2">
                    <span className="size-3 rounded-sm" style={{ background: SERIES_COLORS.actual }} aria-hidden="true" />
                    Actual · angka dalam pcs{data.today ? ' · * jam berjalan' : ''}
                  </li>
                  <li>
                    <b className="text-kale-ink">↑</b> naik / <b className="text-red">↓</b> turun / = sama · selisih pcs vs{' '}
                    {data.previous_day ? `hari kerja sebelumnya (${dayText(data.previous_day)})` : 'hari kerja sebelumnya belum ada'}
                  </li>
                  <li className="flex items-center gap-2">
                    <span className="w-5 border-t-2 border-dashed" style={{ borderColor: SERIES_COLORS.average }} aria-hidden="true" />
                    Rata-rata {dayText(data.week_from)} – {dayText(data.week_to)} ({data.week_days} hari kerja) · angka cokelat dibulatkan
                    ke atas{data.hours.some((h) => h.average !== null) ? '' : ' · belum ada'}
                  </li>
                </ul>
              </div>
            </Card>
            {/* The infashion-v2 dashboard's tables under the chart (the user, 2026-12-18). */}
            <ProductionProgress data={data} line={line} tick={report.at} />
            {data.today && <ShipmentTodayCard line={line} tick={report.at} />}
          </div>
        )}
      </main>
    </div>
  )
}
