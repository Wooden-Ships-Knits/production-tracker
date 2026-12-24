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
import CardGrid from './CardGrid.tsx'
import HourlyBoard from './HourlyBoard.tsx'
import {
  CARD_NAMES,
  DEFAULT_LAYOUT,
  LAYOUT_KEY,
  hiddenProcesses,
  parseLayout,
  showCard,
  storedLayout,
  switchProcess,
  type CardId,
  type CardPlace,
} from './layout.ts'
import LineQueues from './LineQueues.tsx'
import PartialList from './PartialList.tsx'
import ProcessStrip from './ProcessStrip.tsx'
import QueueJobs from './QueueJobs.tsx'
import QueueSheet from './QueueSheet.tsx'
import RepSummary from './RepSummary.tsx'
import ScanFeed from './ScanFeed.tsx'
import StationList from './StationList.tsx'
import { Loading } from '../../components/ui/loading.tsx'
import { pageBleed, pageX, titleRow } from '../../components/page.ts'
import { dateFormat } from '../../lib/intl.ts'

const FEED_SIZE = 7
const PARTIAL_SIZE = 6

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
    <p className="flex items-baseline gap-2 border-l border-line pl-3 whitespace-nowrap max-sm:hidden">
      <span className="text-body-sm text-muted max-lg:hidden">
        {dateFormat({ weekday: 'long', day: 'numeric', month: 'short' }).format(now)}
      </span>
      <span className="font-display text-h3 font-bold tabular-nums">{dateFormat({ hour: '2-digit', minute: '2-digit' }).format(now)}</span>
    </p>
  )
}

function readLayout(): CardPlace[] {
  try {
    return parseLayout(localStorage.getItem(LAYOUT_KEY))
  } catch {
    return parseLayout(null)
  }
}

const button = 'h-10 rounded-lg border px-4 text-body font-semibold whitespace-nowrap'
const outline = `${button} border-line bg-paper text-ink hover:border-blue hover:text-blue`

/** The cards taken off the dashboard, under it while it is being arranged. */
function HiddenCards({ cards, onShow }: { cards: CardPlace[]; onShow: (id: CardId) => void }) {
  return (
    <section
      aria-labelledby="hidden-cards"
      className="mt-[0.9375rem] flex flex-wrap items-center gap-3 rounded-xl border border-line bg-paper px-5 py-3 shadow-md"
    >
      <h2 id="hidden-cards" className="text-body font-semibold">
        Kartu tersembunyi
      </h2>
      {cards.length === 0 && <p className="text-body text-muted">Tidak ada, semua kartu tampil.</p>}
      {cards.map(({ id }) => (
        <span key={id} className="flex h-10 items-center gap-1 rounded-lg border border-line bg-snow pl-3 text-body">
          {CARD_NAMES[id]}
          <button
            type="button"
            onClick={() => onShow(id)}
            aria-label={`Tampilkan ${CARD_NAMES[id]}`}
            className="h-full rounded-lg px-3 font-semibold text-blue hover:text-blue-hover"
          >
            Tampilkan
          </button>
        </span>
      ))}
    </section>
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
  // The process whose queue is open as a list, and of which line (Bottleneck per line; undefined = the filter's).
  const [queue, setQueue] = useState<{ process: WipProcess; line?: string | null } | null>(null)
  const [layout, setLayout] = useState(readLayout)
  // The layout being arranged (Atur tampilan); null = the dashboard as kept.
  const [draft, setDraft] = useState<CardPlace[] | null>(null)
  const reload = useRef<ReturnType<typeof setTimeout> | null>(null)
  const now = useNow(30_000)

  // Rep sample and Belum lengkap di gudang read a whole season: only while they are on the screen.
  const shows = (id: CardId) => (draft ?? layout).some((c) => c.id === id && !c.hidden)
  const showsRep = shows('rep')
  const showsPartial = shows('partial')

  async function load() {
    try {
      const dashboard = await readApi.dashboard(line, apiKey)
      const season = seasonParam ?? dashboard.season
      const [sweaterSummary, swatchSummary, report] = await Promise.all([
        showsRep ? readApi.collections({ product_type: 'SWEATER', season, line }, apiKey) : null,
        showsRep ? readApi.stages({ product_type: 'SWATCH', season, line }, apiKey) : null,
        showsPartial ? readApi.report({ season, line }, apiKey) : null,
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

  // Load on open, when line/season/key or the cards change, and every 30 s (keeps online flags honest).
  const loadNow = useEffectEvent(() => void load())
  useEffect(() => {
    const first = setTimeout(loadNow, 0)
    const timer = setInterval(loadNow, 30_000)
    return () => {
      clearTimeout(first)
      clearInterval(timer)
    }
  }, [line, seasonParam, apiKey, showsRep, showsPartial])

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

  const save = () => {
    if (!draft) return
    setLayout(draft)
    setDraft(null)
    try {
      const kept = storedLayout(draft)
      if (kept) localStorage.setItem(LAYOUT_KEY, kept)
      else localStorage.removeItem(LAYOUT_KEY)
    } catch {
      // storage blocked: the layout lasts until the page closes
    }
  }

  const streamLabel = { live: 'Live', connecting: 'Menyambung…', down: 'Terputus' }[stream]
  const live = stream === 'live'

  const card = (id: CardId, d: Dashboard) => {
    const { processes, lines } = d.wip
    switch (id) {
      case 'queue':
        return (
          <ProcessStrip
            processes={processes}
            off={hiddenProcesses(draft ?? layout)}
            onSwitch={(code) => setDraft((d) => d && switchProcess(d, code))}
            onOpen={(process) => setQueue({ process })}
          />
        )
      case 'lines':
        return <LineQueues lines={lines} processes={processes} onOpen={(process, of) => setQueue({ process, line: of })} />
      case 'jobs':
        return (
          <QueueJobs
            process={processes.find((p) => p.is_bottleneck)}
            line={line}
            apiKey={apiKey}
            asOf={d.wip.as_of}
            now={now}
            onOpen={(process) => setQueue({ process })}
          />
        )
      case 'output':
        return (
          <HourlyBoard
            output={d.output}
            currentHour={now.getHours()}
            words={Object.fromEntries(processes.map((p) => [p.process_code, p.word]))}
          />
        )
      case 'feed':
        return <ScanFeed items={feed} fresh={fresh} />
      case 'stations':
        return <StationList stations={d.stations} byLine={!line} />
      case 'rep':
        return <RepSummary season={seasonParam ?? d.season} sweaters={sweaters} swatches={swatches} />
      case 'partial':
        return <PartialList items={received?.partial.slice(0, PARTIAL_SIZE) ?? []} total={received?.total.partial ?? 0} />
    }
  }

  return (
    <div className={`min-h-full bg-snow pb-5 text-ink ${pageX}`}>
      {/* The title bar of every screen, pinned while the page scrolls: Line, Live and the clock stay in view. */}
      <header
        className={`sticky top-page z-30 flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-b border-line bg-paper pt-2 pb-[0.4375rem] shadow-sm ${pageBleed} ${pageX}`}
      >
        {draft ? (
          <>
            <div className="flex min-h-12 flex-col justify-center">
              <h1 className="font-display text-h2">Atur tampilan</h1>
              <p className="text-body-sm text-muted">Geser kartu untuk memindahkannya. Tersimpan di perangkat ini.</p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setDraft(DEFAULT_LAYOUT.map((c) => ({ ...c })))}
                className={`${button} border-transparent text-muted hover:text-blue`}
              >
                Kembalikan ke awal
              </button>
              <button type="button" onClick={() => setDraft(null)} className={outline}>
                Batal
              </button>
              <button type="button" onClick={save} className={`${button} border-blue bg-blue text-paper hover:bg-blue-hover`}>
                Simpan
              </button>
            </div>
          </>
        ) : (
          <>
            <div className={titleRow}>
              <h1 className="font-display text-h2">Dashboard line</h1>
              <span
                className={`flex items-center gap-1.5 rounded-full px-2.5 py-1 text-body-sm font-semibold ${
                  live ? 'bg-kale-soft text-kale-ink' : 'bg-sun-soft text-sun-ink'
                }`}
              >
                <span className={`size-2 rounded-full ${live ? 'bg-kale' : 'bg-sun'}`} aria-hidden="true" />
                {streamLabel}
              </span>
              {problem && <p className="text-body-sm font-semibold text-sun-ink">{problem}</p>}
            </div>
            <div className="flex flex-wrap items-center gap-3">
              {data && (
                <>
                  <select
                    aria-label="Line"
                    value={line ?? ''}
                    onChange={(e) => pickLine(e.target.value)}
                    className="h-10 rounded-lg border border-line bg-paper py-2 pl-3 text-body text-ink hover:border-blue"
                  >
                    <option value="">Semua line</option>
                    {data.lines.map((code) => (
                      <option key={code} value={code}>
                        Line {code}
                      </option>
                    ))}
                  </select>
                  <button type="button" onClick={() => setDraft(layout)} className={`${button} border-line bg-paper text-blue hover:border-blue`}>
                    Atur tampilan
                  </button>
                </>
              )}
              <Clock />
            </div>
          </>
        )}
      </header>

      {!data ? (
        <Loading text="Memuat data line…" className="mt-16" />
      ) : (
        <div className="mt-[0.9375rem]">
          <CardGrid layout={draft ?? layout} editing={draft !== null} onChange={setDraft} render={(id) => card(id, data)} />
          {draft && <HiddenCards cards={draft.filter((c) => c.hidden)} onShow={(id) => setDraft(showCard(draft, id))} />}
          {!draft && layout.every((c) => c.hidden) && (
            <p className="mt-16 text-center text-body text-muted">Semua kartu disembunyikan. Tampilkan lagi lewat Atur tampilan.</p>
          )}
        </div>
      )}
      {queue && data && (
        <QueueSheet
          process={queue.process}
          line={line}
          ofLine={queue.line}
          apiKey={apiKey}
          asOf={data.wip.as_of}
          now={now}
          onClose={() => setQueue(null)}
        />
      )}
    </div>
  )
}
