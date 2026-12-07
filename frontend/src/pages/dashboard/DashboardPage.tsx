import { useEffect, useEffectEvent, useRef, useState, type FormEvent } from 'react'
import { useSearchParams } from 'react-router-dom'
import {
  ApiError,
  readApi,
  type CollectionSummary,
  type Dashboard,
  type FeedItem,
  type StageSummary,
} from '../../lib/api.ts'
import { useEventStream } from '../../lib/useEventStream.ts'
import HourlyBoard from './HourlyBoard.tsx'
import ProcessStrip from './ProcessStrip.tsx'
import RepSummary from './RepSummary.tsx'
import ScanFeed from './ScanFeed.tsx'
import StationList from './StationList.tsx'

const KEY_STORAGE = 'pt.readKey.v1'
const FEED_SIZE = 6

function storedKey(): string | null {
  try {
    return localStorage.getItem(KEY_STORAGE)
  } catch {
    return null
  }
}

function saveKey(key: string): void {
  try {
    localStorage.setItem(KEY_STORAGE, key)
  } catch {
    // no storage: the key stays in the URL instead
  }
}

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
        {now.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })}
      </span>
      <span className="text-lg text-navy-4">
        {now.toLocaleDateString('id-ID', { weekday: 'long', day: 'numeric', month: 'long' })}
      </span>
    </p>
  )
}

function KeyPrompt({ onKey }: { onKey: (key: string) => void }) {
  const [value, setValue] = useState('')
  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (value.trim()) onKey(value.trim())
  }
  return (
    <main className="flex min-h-full items-center justify-center bg-navy px-6 text-snow">
      <form onSubmit={submit} className="w-full max-w-lg">
        <h1 className="font-display text-5xl font-bold">Dashboard line</h1>
        <p className="mt-3 text-xl text-navy-4">
          Masukkan API key dashboard. Key dibuat di Admin, menu API key, dan disimpan di perangkat ini.
        </p>
        <label className="mt-6 block text-lg font-semibold" htmlFor="api-key">
          API key
        </label>
        <input
          id="api-key"
          className="mt-2 w-full rounded-lg border-2 border-navy-3 bg-navy-2 px-4 py-3 text-lg text-snow"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          autoComplete="off"
          placeholder="ptk_…"
        />
        <button type="submit" className="mt-4 rounded-lg bg-snow px-5 py-3 text-lg font-bold text-navy">
          Simpan dan buka dashboard
        </button>
      </form>
    </main>
  )
}

export default function DashboardPage() {
  const [params, setParams] = useSearchParams()
  const line = params.get('line')
  const seasonParam = params.get('season')
  const [key, setKey] = useState<string | null>(() => params.get('key') ?? storedKey())
  const [needKey, setNeedKey] = useState(false)
  const [data, setData] = useState<Dashboard | null>(null)
  const [sweaters, setSweaters] = useState<CollectionSummary | null>(null)
  const [swatches, setSwatches] = useState<StageSummary | null>(null)
  const [feed, setFeed] = useState<FeedItem[]>([])
  const [fresh, setFresh] = useState<Set<string>>(new Set())
  const [problem, setProblem] = useState<string | null>(null)
  const reload = useRef<ReturnType<typeof setTimeout> | null>(null)
  const now = useNow(30_000)
  const apiKey = key ?? undefined

  // A key passed in the URL is remembered, then removed from the address bar.
  useEffect(() => {
    const fromUrl = params.get('key')
    if (fromUrl) {
      saveKey(fromUrl)
      params.delete('key')
      setParams(params, { replace: true })
    }
  }, [params, setParams])

  async function load() {
    try {
      const dashboard = await readApi.dashboard(line, apiKey)
      const season = seasonParam ?? dashboard.season
      const [sweaterSummary, swatchSummary] = await Promise.all([
        readApi.collections({ product_type: 'SWEATER', season, line }, apiKey),
        readApi.stages({ product_type: 'SWATCH', season, line }, apiKey),
      ])
      setData(dashboard)
      setFeed(dashboard.recent.slice(0, FEED_SIZE))
      setSweaters(sweaterSummary)
      setSwatches(swatchSummary)
      setProblem(null)
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) setNeedKey(true)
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
  }, [line, seasonParam, key])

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
    reconnect: scheduleLoad,
  })

  if (needKey) {
    return (
      <KeyPrompt
        onKey={(value) => {
          saveKey(value)
          setKey(value)
          setNeedKey(false)
        }}
      />
    )
  }

  const currentHour = now.getHours()
  const streamLabel = { live: 'Live', connecting: 'Menyambung…', down: 'Terputus' }[stream]
  const lineName = data?.stations.find((s) => s.line_code === line)?.line_code ?? line

  return (
    <div className="min-h-full bg-navy px-6 py-5 text-snow lg:px-10">
      <header className="flex flex-wrap items-start justify-between gap-6">
        <div>
          <h1 className="font-display text-5xl font-bold leading-none">{lineName ? `Line ${lineName}` : 'Semua line'}</h1>
          <p className="mt-2 flex items-center gap-2 text-lg">
            <span
              className={`size-3 rounded-full ${stream === 'live' ? 'bg-ok-on-dark' : 'bg-sun'}`}
              aria-hidden="true"
            />
            <span className={stream === 'live' ? 'text-ok-on-dark' : 'text-sun'}>{streamLabel}</span>
            {problem && <span className="text-sun">{problem}</span>}
          </p>
        </div>
        <Clock />
      </header>

      {!data ? (
        <p className="mt-16 text-2xl text-navy-4">Memuat data line…</p>
      ) : (
        // One 1080p screen at TV width: flow on top, then board, rep summary, feed and stations.
        <div className="mt-6 grid gap-8">
          <ProcessStrip processes={data.wip.processes} />
          <div className="grid gap-8 xl:grid-cols-2 2xl:grid-cols-[minmax(0,1.75fr)_minmax(0,1.2fr)_minmax(0,1fr)]">
            <HourlyBoard output={data.output} currentHour={currentHour} />
            <RepSummary season={seasonParam ?? data.season} sweaters={sweaters} swatches={swatches} />
            <div className="grid content-start gap-8 xl:col-span-2 xl:grid-cols-2 2xl:col-span-1 2xl:grid-cols-1">
              <ScanFeed items={feed} fresh={fresh} />
              <StationList stations={data.stations} />
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
