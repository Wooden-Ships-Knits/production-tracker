import { useEffect, useEffectEvent, useRef, useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import logo from '../../assets/pt-in-fashion-logo.png'
import {
  ApiError,
  readApi,
  type ClientOrderItem,
  type ClientOrderRow,
  type ClientOrders,
  type ClientOrderStage,
  type LineDisplay,
  type St5Hourly,
} from '../../lib/api.ts'
import { useAuth } from '../../lib/auth.ts'
import { dateFormat } from '../../lib/intl.ts'
import { useEventStream } from '../../lib/useEventStream.ts'
import { pcs, pill, pillTone, projectionNote } from '../production/st5Hourly.ts'
import KeyPrompt from '../shared/KeyPrompt.tsx'
import { useReadKey } from '../shared/useReadKey.ts'
import AutoScroll from './AutoScroll.tsx'
import {
  boardRows,
  clientNote,
  itemSo,
  lineLabels,
  styleList,
  percent,
  ratio,
  targetNowNote,
  weekText,
  type BoardRow,
  type HourCell,
} from './tvBoard.ts'

// Layar TV (the user, 2026-12-22): the board for the 50-inch TV on the floor. It covers the window (no
// sidebar) and scales with it: while it is open the root font size follows the window (html.tv-scale in
// index.css, 16px at 1920 x 1080), so the same layout fills a 1080p or a 4K TV and every size here is in
// rem. Sizes are for reading from a few metres: nothing under 18px at 1080p.

const TZ = 'Asia/Makassar'
const RELOAD_MS = 60_000

const text = {
  label: 'text-[1.125rem] font-semibold tracking-wide text-muted uppercase leading-tight',
  small: 'text-[1.125rem] leading-snug',
  body: 'text-[1.375rem] leading-snug',
  cell: 'text-[1.5rem] leading-none tabular-nums',
  strong: 'text-[1.75rem] font-bold leading-none tabular-nums',
  kpi: 'font-display text-[3.25rem] font-bold leading-none tracking-tight tabular-nums',
}

const clockFormat = dateFormat({ hour: '2-digit', minute: '2-digit', timeZone: TZ })
const longDay = dateFormat({ weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })
const timeOnly = dateFormat({ hour: '2-digit', minute: '2-digit', timeZone: TZ })

/** The root font size follows the window while the board is open. */
function useTvScale() {
  useEffect(() => {
    const root = document.documentElement
    root.classList.add('tv-scale')
    return () => root.classList.remove('tv-scale')
  }, [])
}

function useNow(everyMs: number): Date {
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), everyMs)
    return () => clearInterval(timer)
  }, [everyMs])
  return now
}

/** True for a few seconds after the mouse moves: the pointer shows, else it hides on the TV. */
function useAwake(ms: number): [boolean, () => void] {
  const [awake, setAwake] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(() => () => void (timer.current && clearTimeout(timer.current)), [])
  const wake = () => {
    setAwake(true)
    if (timer.current) clearTimeout(timer.current)
    timer.current = setTimeout(() => setAwake(false), ms)
  }
  return [awake, wake]
}

function useFullscreen(): [boolean, () => void] {
  const [full, setFull] = useState(() => Boolean(document.fullscreenElement))
  useEffect(() => {
    const onChange = () => setFull(Boolean(document.fullscreenElement))
    document.addEventListener('fullscreenchange', onChange)
    return () => document.removeEventListener('fullscreenchange', onChange)
  }, [])
  const toggle = () => {
    if (document.fullscreenElement) void document.exitFullscreen()
    else void document.documentElement.requestFullscreen().catch(() => undefined)
  }
  return [full, toggle]
}

export default function LineDisplayPage() {
  useTvScale()
  const { user } = useAuth()
  const { apiKey, needKey, askForKey, acceptKey } = useReadKey()
  const [data, setData] = useState<LineDisplay | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [awake, wake] = useAwake(4000)
  const [full, toggleFull] = useFullscreen()
  const reload = useRef<ReturnType<typeof setTimeout> | null>(null)

  async function load() {
    try {
      setData(await readApi.lineDisplay(apiKey))
      setProblem(null)
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) askForKey()
      else setProblem(e instanceof ApiError ? e.message : 'Server tidak bisa dihubungi')
    }
  }
  const loadNow = useEffectEvent(() => void load())
  // On open, when the key changes, and every minute: Target saat ini moves with the clock.
  useEffect(() => {
    const first = setTimeout(loadNow, 0)
    const timer = setInterval(loadNow, RELOAD_MS)
    return () => {
      clearTimeout(first)
      clearInterval(timer)
    }
  }, [apiKey])
  useEffect(() => () => void (reload.current && clearTimeout(reload.current)), [])

  // A receipt at ST5, an edit, a Kapasitas line cell or a kanban import: read again, once for a burst.
  const schedule = () => {
    if (reload.current) clearTimeout(reload.current)
    reload.current = setTimeout(() => void load(), 1500)
  }
  const stream = useEventStream(needKey ? null : readApi.streamUrl(null, apiKey), {
    scan: schedule,
    change: schedule,
    reconnect: schedule,
  })

  if (needKey) return <KeyPrompt title="Layar TV" onKey={acceptKey} />

  return (
    <div
      onMouseMove={wake}
      className={`fixed inset-x-0 bottom-0 top-page z-50 flex flex-col gap-[1.125rem] overflow-hidden bg-snow px-6 pt-4 pb-5 text-ink ${
        awake ? '' : 'cursor-none'
      }`}
    >
      <Header
        data={data}
        stream={stream}
        problem={problem}
        menu={
          user && (
            <Link to="/" aria-label="Ke menu" title="Ke menu" className={`${TITLE_BUTTON} w-12 justify-center px-0`}>
              <TitleIcon d="M4 6h16M4 12h16M4 18h16" />
            </Link>
          )
        }
      >
        <TitleButton
          icon={full ? 'M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5' : 'M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5'}
          onClick={toggleFull}
        >
          {full ? 'Keluar layar penuh' : 'Layar penuh'}
        </TitleButton>
      </Header>
      {!data ? (
        <p className={`m-auto ${text.body} text-muted`}>{problem ? `Belum bisa dimuat: ${problem}` : 'Memuat data produksi…'}</p>
      ) : (
        <>
          <Kpis data={data.hourly} />
          <main className="grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)_31rem] gap-5">
            <LineBoard data={data.hourly} />
            <ClientPanel orders={data.clients} today={data.hourly.date} />
          </main>
        </>
      )}
    </div>
  )
}

// The title bar's buttons (the user, 2026-12-22: "pindahkan ke title bar"), always shown and quiet: Ke menu first,
// left of the logo, its icon alone (named for a screen reader and on hover; the user, 2026-12-22), Layar penuh at the
// end after the clock; a click blurs Layar penuh so a key
// on the TV's remote never presses it again.
const TITLE_BUTTON =
  'inline-flex h-12 items-center gap-2.5 rounded-lg border border-line-strong bg-paper px-4 text-[1.125rem] font-semibold whitespace-nowrap text-ink hover:bg-subtle'

function TitleIcon({ d }: { d: string }) {
  return (
    <svg viewBox="0 0 24 24" className="size-6 shrink-0" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={d} />
    </svg>
  )
}

function TitleButton({ icon, onClick, children }: { icon: string; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      onClick={(e) => {
        e.currentTarget.blur()
        onClick()
      }}
      className={TITLE_BUTTON}
    >
      <TitleIcon d={icon} />
      {children}
    </button>
  )
}

function Header({
  data,
  stream,
  problem,
  menu,
  children,
}: {
  data: LineDisplay | null
  stream: 'live' | 'connecting' | 'down'
  problem: string | null
  /** Left of the logo: Ke menu, for a logged-in account. */
  menu: ReactNode
  /** After the clock: Layar penuh. */
  children: ReactNode
}) {
  const now = useNow(1000)
  const live = stream === 'live' && !problem
  const status = problem ? 'Terputus' : { live: 'Live', connecting: 'Menyambung…', down: 'Terputus' }[stream]
  const last = data?.hourly.last_receipt_at
  return (
    <header className="flex items-center justify-between gap-8 border-b border-line pb-4">
      <div className="flex min-w-0 items-center gap-6">
        {menu}
        <img src={logo} alt="PT In Fashion" width={960} height={241} className="h-auto w-[11rem] shrink-0" />
        <div className="min-w-0 border-l border-line pl-6">
          <h1 className="font-display text-[2.125rem] leading-tight font-bold tracking-tight">Produksi hari ini</h1>
          <p className={`${text.small} text-muted`}>{data ? longDay.format(new Date(`${data.hourly.date}T00:00:00Z`)) : ' '}</p>
        </div>
      </div>
      <div className="flex items-center gap-8">
        <div className={`text-right ${text.small}`}>
          <p className={`flex items-center justify-end gap-2 font-semibold ${live ? 'text-kale-ink' : 'text-sun-ink'}`}>
            <span className={`size-3.5 rounded-full ${live ? 'bg-kale' : 'bg-sun'}`} aria-hidden="true" />
            {status}
            {problem && data && <span className="font-normal">· data {timeOnly.format(new Date(data.as_of))}</span>}
          </p>
          {/* No line while nothing came in today (the user, 2026-12-22: remove "Belum ada penerimaan ST5 hari ini"). */}
          {last && <p className="text-muted">Penerimaan ST5 terakhir {timeOnly.format(new Date(last))}</p>}
        </div>
        <p className="font-display text-[3rem] leading-none font-bold tabular-nums">{clockFormat.format(now)}</p>
        <div className="flex items-center gap-3 border-l border-line pl-8">{children}</div>
      </div>
    </header>
  )
}

function Kpi({ label, value, aside, foot }: { label: string; value: string; aside?: ReactNode; foot: string }) {
  return (
    <div className="flex min-w-0 flex-col gap-2 rounded-xl border border-line bg-paper px-5 py-4 shadow-sm">
      <span className={text.label}>{label}</span>
      <span className="flex items-baseline gap-3">
        <span className={text.kpi}>{value}</span>
        {aside}
      </span>
      <span className={`${text.small} truncate text-muted`}>{foot}</span>
    </div>
  )
}

const TONE_TEXT = { good: 'bg-kale-soft text-kale-ink', short: 'bg-sun-soft text-sun-ink', plain: 'bg-subtle text-ink' } as const

function Pill({ value }: { value: number | null }) {
  const { glyph, tone } = pillTone(value)
  return (
    <span className={`rounded-lg px-2.5 py-1 text-[1.375rem] font-bold tabular-nums ${TONE_TEXT[tone]}`}>
      {glyph}
      {pill(value)}
    </span>
  )
}

function Kpis({ data }: { data: St5Hourly }) {
  const filled = data.lines.filter((l) => l.capacity !== null).length
  const achievement = ratio(data.received_capacity_lines, data.target_now)
  const projected = ratio(data.projection, data.target_day)
  return (
    <section aria-label="Ringkasan hari ini" className="grid grid-cols-5 gap-5">
      <Kpi
        label="Target hari ini"
        value={pcs(data.target_day)}
        foot={data.target_day === null ? 'Kapasitas line belum diisi' : `Kapasitas line, ${filled} line`}
      />
      <Kpi label="Target saat ini" value={pcs(data.target_now)} foot={targetNowNote(data)} />
      <Kpi
        label="Diterima ST5"
        value={pcs(data.received)}
        aside={achievement !== null && <Pill value={achievement} />}
        foot="Capaian dari target saat ini"
      />
      <Kpi label="Efisiensi" value={data.efficiency === null ? '—' : pill(data.efficiency)} foot="Menit produksi ÷ menit tersedia" />
      <Kpi
        label="Proyeksi akhir hari"
        value={pcs(data.projection)}
        aside={projected !== null && <Pill value={projected} />}
        foot={projectionNote(data)}
      />
    </section>
  )
}

const CELL_TONE: Record<HourCell['tone'], string> = {
  future: 'text-line-strong',
  running: 'bg-blue-soft font-bold',
  short: 'font-semibold text-sun-ink',
  met: '',
  plain: '',
  idle: 'text-muted',
}

function Progress({ row }: { row: BoardRow }) {
  if (row.progress === null) return null
  const width = (v: number | null) => `${Math.min(100, Math.max(0, (v ?? 0) * 100))}%`
  return (
    <span className="relative mt-2 block h-2.5 overflow-hidden rounded-full bg-subtle" aria-hidden="true">
      <span className="absolute inset-y-0 left-0 rounded-full bg-blue" style={{ width: width(row.progress) }} />
      {row.nowShare !== null && <span className="absolute inset-y-0 w-1 bg-ink" style={{ left: width(row.nowShare) }} />}
    </span>
  )
}

function BoardLine({ row, hours }: { row: BoardRow; hours: St5Hourly['hours'] }) {
  const total = row.kind === 'total'
  const { glyph, tone } = pillTone(row.achievement)
  const achieveTone = tone === 'good' ? 'text-kale-ink' : tone === 'short' ? 'text-sun-ink' : ''
  const rowTone = total ? 'border-t-2 border-line-strong bg-snow' : 'border-t border-line'
  return (
    <tr className={rowTone}>
      <th scope="row" className="px-4 text-left align-middle">
        <span className="block truncate font-display text-[1.625rem] leading-tight font-bold">{row.line}</span>
        <span className={`block ${text.small} text-muted`}>
          {row.kind === 'others' ? 'Line di luar Kapasitas line' : row.mp !== null ? `${pcs(row.mp)} MP` : total ? ' ' : 'Belum diisi'}
        </span>
      </th>
      {row.cells.map((c, i) => (
        <td
          key={c.hour}
          className={`px-1 text-center align-middle ${text.cell} ${total ? 'font-bold' : ''} ${CELL_TONE[c.tone]} ${
            hours[i]?.running && c.tone !== 'running' ? 'bg-blue-soft' : ''
          }`}
        >
          {c.text}
        </td>
      ))}
      <td className={`px-3 text-right align-middle ${text.strong}`}>{pcs(row.actual)}</td>
      <td className="px-3 text-right align-middle">
        <span className={`block ${text.strong} ${total ? '' : 'font-semibold'}`}>{pcs(row.targetNow)}</span>
        <span className={`block ${text.small} text-muted`}>
          {row.targetDay === null ? ' ' : row.targetDay <= 0 ? 'target ≤ 0' : `dari ${pcs(row.targetDay)}`}
        </span>
      </td>
      <td className="px-3 text-right align-middle">
        <span className={`block ${text.strong} ${achieveTone}`}>
          {row.achievement === null ? '—' : `${glyph}${percent(row.achievement)}`}
        </span>
        <Progress row={row} />
      </td>
      <td className={`px-4 text-right align-middle ${text.strong} ${total ? '' : 'font-semibold'}`}>
        {row.efficiency === null ? '—' : percent(row.efficiency)}
      </td>
    </tr>
  )
}

function LineBoard({ data }: { data: St5Hourly }) {
  const { rows, total } = boardRows(data)
  const th = `${text.label} py-3 align-bottom`
  return (
    <section aria-labelledby="board-title" className="flex min-h-0 flex-col overflow-hidden rounded-xl border border-line bg-paper shadow-sm">
      <header className="flex items-baseline justify-between gap-4 border-b border-line px-5 py-3">
        <h2 id="board-title" className="font-display text-[1.625rem] font-bold">
          Output per jam &amp; progress per line
        </h2>
        <p className={`${text.small} text-muted`}>Diterima ST5 per jam, pcs</p>
      </header>
      <div className="min-h-0 flex-1">
        <table className="h-full w-full table-fixed border-collapse">
          <colgroup>
            <col className="w-[10rem]" />
            {data.hours.map((h) => (
              <col key={h.hour} />
            ))}
            <col className="w-[6.5rem]" />
            <col className="w-[7.5rem]" />
            <col className="w-[8.5rem]" />
            <col className="w-[7.5rem]" />
          </colgroup>
          <thead className="bg-subtle">
            <tr>
              <th scope="col" className={`${th} px-4 text-left`}>
                Line
              </th>
              {data.hours.map((h) => (
                <th
                  key={h.hour}
                  scope="col"
                  className={`${th} px-1 text-center ${h.running ? 'bg-blue text-paper' : ''}`}
                  aria-label={h.running ? `Jam ${h.hour}, berjalan` : `Jam ${h.hour}`}
                >
                  {h.running && <span aria-hidden="true">● </span>}
                  {String(h.hour).padStart(2, '0')}
                </th>
              ))}
              <th scope="col" className={`${th} px-3 text-right`}>
                Actual
              </th>
              <th scope="col" className={`${th} px-3 text-right`}>
                Target
              </th>
              <th scope="col" className={`${th} px-3 text-right`}>
                Capaian
              </th>
              <th scope="col" className={`${th} px-4 text-right`}>
                Efisiensi
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <BoardLine key={r.key} row={r} hours={data.hours} />
            ))}
            <BoardLine row={total} hours={data.hours} />
          </tbody>
        </table>
      </div>
      <p className={`border-t border-line px-5 py-2.5 ${text.small} text-muted`}>
        <span className="font-semibold text-sun-ink">▼</span> di bawah target jam itu, sejak penerimaan pertama ·{' '}
        <span aria-hidden="true">●</span> jam berjalan · – istirahat / di luar jam kerja · Target saat ini, dari harian
      </p>
    </section>
  )
}

function Bar({ value, done }: { value: number; done: boolean }) {
  return (
    <span className="relative block h-3 overflow-hidden rounded-full bg-subtle" aria-hidden="true">
      <span
        className={`absolute inset-y-0 left-0 rounded-full ${done ? 'bg-kale' : 'bg-blue'}`}
        style={{ width: `${Math.min(100, Math.max(0, value * 100))}%` }}
      />
    </span>
  )
}

const NOTE_TONE = { done: 'text-kale-ink font-semibold', late: 'text-red font-semibold', due: 'text-muted' } as const

// Where an order's pieces are: the word says it (status is never colour alone), the tone only helps.
const STAGE_TONE: Record<ClientOrderStage['kind'], string> = {
  work: 'bg-blue-soft text-blue-hover',
  queue: 'bg-sun-soft text-sun-ink',
  not_started: 'bg-subtle text-ink',
  to_st5: 'bg-kale-soft text-kale-ink',
}

const CHIP = 'rounded-md px-2 py-0.5 text-[1.125rem] leading-snug font-semibold whitespace-nowrap'

const PCT = 'w-[3.75rem] shrink-0 text-right text-[1.375rem] font-bold tabular-nums'

/** Where the pieces are ("Sedang rajut 4", "Antri linking 6", …, the furthest first) and what ST5 received. */
function Stages({ stages, received }: { stages: ClientOrderStage[]; received: number }) {
  if (stages.length === 0 && received === 0) return null
  return (
    <span className="flex flex-wrap gap-1.5" aria-label="Posisi di line">
      {stages.map((s) => (
        <span key={s.key} className={`${CHIP} ${STAGE_TONE[s.kind]}`}>
          {s.label} <span className="tabular-nums">{pcs(s.pcs)}</span>
        </span>
      ))}
      {received > 0 && (
        <span className={`${CHIP} bg-kale-soft text-kale-ink`}>
          {stages.length === 0 ? '✓ ' : ''}Diterima <span className="tabular-nums">{pcs(received)}</span>
        </span>
      )}
    </span>
  )
}

/** A style of an SO (the user, 2026-12-22: "tampilkan per style nya saja"): the style and how far; the line working on
 * it (outlined; a move in the warning tone with the word: "Pindah line IMA → PARWATI") and its SO; what it is doing
 * now. */
function StyleLine({ item, client }: { item: ClientOrderItem; client: string }) {
  const { chips, more } = lineLabels(item.lines)
  const so = itemSo(item, client)
  return (
    <li className="grid grid-cols-[minmax(0,1fr)] gap-1.5">
      <span className="flex items-baseline gap-3">
        <span className="min-w-0 flex-1 truncate text-[1.25rem] font-bold" title={item.style}>
          {item.style}
        </span>
        <span className={`${PCT} ${item.done ? 'text-kale-ink' : ''}`}>{percent(item.pct)}</span>
      </span>
      <span className={`flex items-center gap-2 ${text.small}`}>
        {chips.map((c) => (
          <span
            key={c.key}
            title={c.text}
            className={`${CHIP} min-w-0 shrink truncate border ${c.moved ? 'border-sun bg-sun-soft text-sun-ink' : 'border-line-strong bg-paper text-ink'}`}
          >
            {c.text}
          </span>
        ))}
        {more > 0 && <span className="shrink-0 font-semibold text-muted">+{more} line</span>}
        {so && <span className="min-w-0 truncate text-muted">{so}</span>}
        <span className="ml-auto shrink-0 text-muted tabular-nums">
          {pcs(item.received)}/{pcs(item.qty)}
        </span>
      </span>
      <Stages stages={item.stages} received={item.received} />
    </li>
  )
}

/** A client: its share received, what is late or due, then its styles. */
function ClientBlock({ row, today }: { row: ClientOrderRow; today: string }) {
  const note = clientNote(row, today)
  const { shown, rest } = styleList(row.items)
  return (
    <li className="grid grid-cols-[minmax(0,1fr)] gap-2 border-b border-line px-5 py-3">
      <span className="flex items-baseline justify-between gap-4">
        <span className={`min-w-0 truncate font-semibold ${text.body}`} title={row.client}>
          {row.client}
        </span>
        <span className={`${text.strong} ${row.done ? 'text-kale-ink' : ''}`}>{percent(row.pct)}</span>
      </span>
      <Bar value={row.pct} done={row.done} />
      <span className={`flex justify-between gap-4 ${text.small}`}>
        <span className={`truncate ${NOTE_TONE[note.tone]}`}>{note.text}</span>
        <span className="shrink-0 text-muted tabular-nums">
          {pcs(row.received)} / {pcs(row.qty)} pcs
        </span>
      </span>
      <ul className="mt-1 grid grid-cols-[minmax(0,1fr)] gap-3 border-l-4 border-line pl-3" aria-label="Per style">
        {shown.map((i) => (
          <StyleLine key={`${i.so ?? ''}|${i.style}|${i.lines.map((l) => l.path.join('>')).join(',')}`} item={i} client={row.client} />
        ))}
        {rest && (
          <li className="grid grid-cols-[minmax(0,1fr)] gap-1.5">
            <span className={`flex items-baseline gap-3 ${text.small}`}>
              <span className="min-w-0 flex-1 truncate text-[1.25rem] font-bold text-muted">+{rest.count} style lain</span>
              <span className="shrink-0 text-muted tabular-nums">
                {pcs(rest.received)}/{pcs(rest.qty)}
              </span>
            </span>
            <Stages stages={rest.stages} received={rest.received} />
          </li>
        )}
      </ul>
    </li>
  )
}

function ClientPanel({ orders, today }: { orders: ClientOrders; today: string }) {
  const t = orders.total
  const sf = orders.salesforce
  return (
    <section aria-labelledby="clients-title" className="flex min-h-0 flex-col overflow-hidden rounded-xl border border-line bg-paper shadow-sm">
      <header className="flex items-baseline justify-between gap-4 border-b border-line px-5 py-3">
        <h2 id="clients-title" className="font-display text-[1.625rem] font-bold">
          Order klien minggu ini
        </h2>
        <p className={`${text.small} text-muted tabular-nums`}>HARI {weekText(orders.week_from, orders.week_to)}</p>
      </header>
      <div className="grid grid-cols-[minmax(0,1fr)] gap-2 border-b border-line bg-snow px-5 py-3.5">
        <span className="flex items-baseline justify-between gap-4">
          <span className={`${text.body} font-semibold`}>
            {t.done_clients} dari {t.clients} klien selesai
          </span>
          <span className={`font-display text-[2.25rem] leading-none font-bold tabular-nums ${t.qty > 0 && t.left === 0 ? 'text-kale-ink' : ''}`}>
            {t.qty ? percent(t.pct) : '—'}
          </span>
        </span>
        <Bar value={t.pct} done={t.qty > 0 && t.left === 0} />
        <span className={`flex justify-between gap-4 ${text.small}`}>
          <span className={t.late > 0 ? 'font-semibold text-red' : 'text-muted'}>
            {t.late > 0 ? `! Terlambat ${pcs(t.late)} pcs` : 'Tidak ada yang terlambat'}
          </span>
          <span className="text-muted tabular-nums">
            {pcs(t.received)} / {pcs(t.qty)} pcs
          </span>
        </span>
      </div>
      {orders.rows.length === 0 ? (
        <p className={`m-auto px-6 text-center ${text.body} text-muted`}>Tidak ada job dengan HARI minggu ini.</p>
      ) : (
        <AutoScroll>
          <ul>
            {orders.rows.map((r) => (
              <ClientBlock key={r.client} row={r} today={today} />
            ))}
          </ul>
        </AutoScroll>
      )}
      <p className={`flex justify-between gap-4 border-t border-line px-5 py-2.5 ${text.small} text-muted`}>
        <span className="truncate">
          {!sf.configured
            ? 'Salesforce belum tersambung: per SO'
            : sf.error
              ? `! ${sf.error}`
              : `Nama klien dari Salesforce${sf.read_at ? ` · ${timeOnly.format(new Date(sf.read_at))}` : ''}`}
        </span>
        <span className="shrink-0 tabular-nums">
          {orders.rows.length} klien · {t.jobs} job
        </span>
      </p>
    </section>
  )
}
