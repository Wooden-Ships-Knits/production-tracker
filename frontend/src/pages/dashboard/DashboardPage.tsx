import { useEffect, useEffectEvent, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import {
  ApiError,
  readApi,
  type CollectionSummary,
  type Dashboard,
  type FeedItem,
  type Report,
  type StageSummary,
  type WipProcess,
} from '../../lib/api.ts'
import { useEventStream } from '../../lib/useEventStream.ts'
import KeyPrompt from '../shared/KeyPrompt.tsx'
import { useReadKey } from '../shared/useReadKey.ts'
import HourlyBoard from './HourlyBoard.tsx'
import PartialList from './PartialList.tsx'
import ProcessStrip from './ProcessStrip.tsx'
import QueueSheet from './QueueSheet.tsx'
import RepSummary from './RepSummary.tsx'
import ScanFeed from './ScanFeed.tsx'
import StationList from './StationList.tsx'
import FilterSelect from '../../components/FilterSelect.tsx'
import { Loading } from '../../components/ui/loading.tsx'
import { pageBleed, pageX, titleRow } from '../../components/page.ts'
import { dateFormat } from '../../lib/intl.ts'

const FEED_SIZE = 5

/** The current time, refreshed every `everyMs`. */
function useNow(everyMs: number): Date {
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), everyMs)
    return () => clearInterval(timer)
  }, [everyMs])
  return now
}

function Clock() {
  const now = useNow(1000)
  return (
    <p className="text-right">
      <span className="block font-display text-5xl font-bold leading-none tabular-nums">
        {dateFormat({ hour: '2-digit', minute: '2-digit' }).format(now)}
      </span>
      <span className="text-lg text-muted">
        {dateFormat({ weekday: 'long', day: 'numeric', month: 'long' }).format(now)}
      </span>
    </p>
  )
}

export default function DashboardPage() {
  const [params, setParams] = useSearchParams()
  const line = params.get('line')
  const seasonParam = params.get('season')
  const { apiKey, needKey, askForKey, acceptKey } = useReadKey()
  const [data, setData] = useState<Dashboard | null>(null)
  const [sweaters, setSweaters] = useState<CollectionSummary | null>(null)
  const [swatches, setSwatches] = useState<StageSummary | null>(null)
  const [received, setReceived] = useState<Report | null>(null)
  const [feed, setFeed] = useState<FeedItem[]>([])
  const [fresh, setFresh] = useState<Set<string>>(new Set())
  const [problem, setProblem] = useState<string | null>(null)
  // The process whose queue is open as a list.
  const [queue, setQueue] = useState<WipProcess | null>(null)
  const reload = useRef<ReturnType<typeof setTimeout> | null>(null)
  const now = useNow(30_000)

  async function load() {
    try {
      const dashboard = await readApi.dashboard(line, apiKey)
      const season = seasonParam ?? dashboard.season
      const [sweaterSummary, swatchSummary, report] = await Promise.all([
        readApi.collections({ product_type: 'SWEATER', season, line }, apiKey),
        readApi.stages({ product_type: 'SWATCH', season, line }, apiKey),
        readApi.report({ season, line }, apiKey),
      ])
      setData(dashboard)
      setFeed(dashboard.recent.slice(0, FEED_SIZE))
      setSweaters(sweaterSummary)
      setSwatches(swatchSummary)
      setReceived(report)
      setProblem(null)
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) askForKey()
      else setProblem('Server tidak bisa dihubungi. Angka di layar adalah data terakhir.')
    }
  }

  function scheduleLoad() {
    if (reload.current) clearTimeout(reload.current)
    reload.current = setTimeout(() => void load(), 400)
  }

  // Load on open, when line/season/key change, and every 30 s (keeps online flags honest).
  const loadNow = useEffectEvent(() => void load())
  useEffect(() => {
    const first = setTimeout(loadNow, 0)
    const timer = setInterval(loadNow, 30_000)
    return () => {
      clearTimeout(first)
      clearInterval(timer)
    }
  }, [line, seasonParam, apiKey])

  const stream = useEventStream(needKey ? null : readApi.streamUrl(line, apiKey), {
    scan: (item) => {
      setFeed((current) => [item, ...current.filter((x) => x.scan_id !== item.scan_id)].slice(0, FEED_SIZE))
      setFresh((current) => new Set(current).add(item.scan_id))
      scheduleLoad()
    },
    station: (station) =>
      setData((current) =>
        current
          ? { ...current, stations: current.stations.map((s) => (s.id === station.id ? station : s)) }
          : current,
      ),
    // Corrections, imports, targets and other master data change the numbers too.
    change: scheduleLoad,
    reconnect: scheduleLoad,
  })

  if (needKey) return <KeyPrompt title="Dashboard line" onKey={acceptKey} />

  const pickLine = (code: string) => {
    const next = new URLSearchParams(params)
    if (code) next.set('line', code)
    else next.delete('line')
    setParams(next, { replace: true })
  }

  const currentHour = now.getHours()
  const streamLabel = { live: 'Live', connecting: 'Menyambung…', down: 'Terputus' }[stream]
  const lineName = data?.stations.find((s) => s.line_code === line)?.line_code ?? line

  return (
    <div className={`min-h-full bg-snow py-5 text-ink ${pageX}`}>
      {/* Pinned while the page scrolls: the line, Live and the clock stay in view. */}
      <header className={`sticky top-page z-30 -mt-5 flex flex-wrap items-start justify-between gap-6 border-b border-line bg-snow pt-2 pb-4 ${pageBleed} ${pageX}`}>
        <div className="flex items-start gap-4">
          <div>
            <div className={titleRow}>
              <h1 className="font-display text-h2">{lineName ? `Line ${lineName}` : 'Semua line'}</h1>
            </div>
            <p className="flex items-center gap-2 text-lg">
              <span
                className={`size-3 rounded-full ${stream === 'live' ? 'bg-kale' : 'bg-sun'}`}
                aria-hidden="true"
              />
              <span className={stream === 'live' ? 'text-kale-ink' : 'text-sun-ink'}>{streamLabel}</span>
              {problem && <span className="text-sun-ink">{problem}</span>}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-start gap-6">
          {data && (
            <FilterSelect
              label="Line"
              value={line ?? ''}
              onChange={pickLine}
              options={[{ value: '', label: 'Semua line' }, ...data.lines.map((l) => ({ value: l, label: l }))]}
            />
          )}
          <Clock />
        </div>
      </header>

      {!data ? (
        <Loading text="Memuat data line…" className="mt-16" />
      ) : (
        // One 1080p screen at TV width: flow on top, then board, rep summary, feed and stations.
        <div className="mt-6 grid gap-8">
          <ProcessStrip processes={data.wip.processes} onOpen={setQueue} />
          <div className="grid gap-8 xl:grid-cols-2 2xl:grid-cols-[minmax(0,1.75fr)_minmax(0,1.2fr)_minmax(0,1fr)]">
            <div className="grid min-w-0 content-start gap-8">
              <HourlyBoard output={data.output} currentHour={currentHour} />
              {received && <PartialList items={received.partial.slice(0, 4)} total={received.total.partial} />}
            </div>
            <RepSummary season={seasonParam ?? data.season} sweaters={sweaters} swatches={swatches} />
            <div className="grid content-start gap-8 xl:col-span-2 xl:grid-cols-2 2xl:col-span-1 2xl:grid-cols-1">
              <ScanFeed items={feed} fresh={fresh} />
              <StationList stations={data.stations} />
            </div>
          </div>
        </div>
      )}
      {queue && data && (
        <QueueSheet process={queue} line={line} apiKey={apiKey} asOf={data.wip.as_of} onClose={() => setQueue(null)} />
      )}
    </div>
  )
}
