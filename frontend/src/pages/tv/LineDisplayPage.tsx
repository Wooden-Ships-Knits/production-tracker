import { useEffect, useEffectEvent, useRef, useState, type ReactNode } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import logo from '../../assets/pt-in-fashion-logo.png'
import {
  ApiError,
  readApi,
  type ClientOrderItem,
  type ClientOrderRow,
  type ClientOrders,
  type JobStage,
  type LineDisplay,
  type St5Hourly,
} from '../../lib/api.ts'
import { useAuth } from '../../lib/auth.ts'
import { dateFormat } from '../../lib/intl.ts'
import { useEventStream } from '../../lib/useEventStream.ts'
import { pcs } from '../production/st5Hourly.ts'
import KeyPrompt from '../shared/KeyPrompt.tsx'
import { useReadKey } from '../shared/useReadKey.ts'
import AutoScroll from './AutoScroll.tsx'
import TvQueue from './TvQueue.tsx'
import TvSettingsSheet from './TvSettingsSheet.tsx'
import {
  boardRows,
  clientNote,
  countdown,
  itemSo,
  lineLabels,
  parseTvLines,
  inTvOrder,
  parseTvOff,
  parseTvOrder,
  percent,
  TV_LINES_KEY,
  TV_OFF_KEY,
  TV_ORDER_KEY,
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
  // The lines this TV shows (Pengaturan, the user, 2026-12-23), kept on the device; null = every line.
  const [lines, setLines] = useState<string[] | null>(() => parseTvLines(localStorage.getItem(TV_LINES_KEY)))
  // The processes this TV leaves out of Antrean per proses (Pengaturan, the user, 2026-12-24), kept on the device.
  const [off, setOff] = useState<string[]>(() => parseTvOff(localStorage.getItem(TV_OFF_KEY)))
  // And in which order (the user, 2026-12-24: "urutannya juga"); none = the system's.
  const [order, setOrder] = useState<string[]>(() => parseTvOrder(localStorage.getItem(TV_ORDER_KEY)))
  const [settings, setSettings] = useState(false)
  const reload = useRef<ReturnType<typeof setTimeout> | null>(null)
  // Only the latest read lands: an answer for the lines before a change never overwrites the new one.
  const latest = useRef(0)

  async function load() {
    const mine = ++latest.current
    try {
      const next = await readApi.lineDisplay(lines, apiKey)
      if (mine !== latest.current) return
      setData(next)
      setProblem(null)
    } catch (e) {
      if (mine !== latest.current) return
      if (e instanceof ApiError && e.status === 401) askForKey()
      else setProblem(e instanceof ApiError ? e.message : 'Server tidak bisa dihubungi')
    }
  }
  const loadNow = useEffectEvent(() => void load())
  // On open, when the key or the lines change, and every minute: Target saat ini moves with the clock.
  useEffect(() => {
    const first = setTimeout(loadNow, 0)
    const timer = setInterval(loadNow, RELOAD_MS)
    return () => {
      clearTimeout(first)
      clearInterval(timer)
    }
  }, [apiKey, lines])

  const save = (next: string[] | null, hidden: string[], ordered: string[]) => {
    if (next) localStorage.setItem(TV_LINES_KEY, JSON.stringify(next))
    else localStorage.removeItem(TV_LINES_KEY)
    if (hidden.length) localStorage.setItem(TV_OFF_KEY, JSON.stringify(hidden))
    else localStorage.removeItem(TV_OFF_KEY)
    if (ordered.length) localStorage.setItem(TV_ORDER_KEY, JSON.stringify(ordered))
    else localStorage.removeItem(TV_ORDER_KEY)
    setLines(next)
    setOff(hidden)
    setOrder(ordered)
    setSettings(false)
  }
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
        back={user && <BackButton />}
      >
        {/* Every account and a TV on a read key: the choice is the device's own. */}
        <TitleButton icon={GEAR} label="Pengaturan" onClick={() => setSettings(true)} disabled={!data} />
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
          <TvQueue processes={inTvOrder(data.queue, order)} off={off} />
          {/* No number cards above the board for now (the user, 2026-12-23). */}
          <main className="grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)_31rem] gap-5">
            <div className="flex min-h-0 flex-col gap-5">
              <Deadlines boxClose={data.box_close_at} shipment={data.shipment_at} />
              <LineBoard data={data.hourly} />
            </div>
            <ClientPanel orders={data.clients} today={data.hourly.date} />
          </main>
        </>
      )}
      {settings && data && (
        <TvSettingsSheet
          choices={data.line_choices}
          value={lines}
          processes={data.queue}
          off={off}
          order={order}
          onSave={save}
          onClose={() => setSettings(false)}
        />
      )}
    </div>
  )
}

// The title bar's buttons (the user, 2026-12-22: "pindahkan ke title bar"), always shown and quiet: Kembali first,
// left of the logo, its icon alone (named for a screen reader and on hover; the user, 2026-12-22), Pengaturan (the
// user, 2026-12-23: a gear, its icon alone too) and Layar penuh at the end after the clock; a click blurs them so a
// key on the TV's remote never presses one again.
const TITLE_BUTTON =
  'inline-flex h-12 items-center gap-2.5 rounded-lg border border-line-strong bg-paper px-4 text-[1.125rem] font-semibold whitespace-nowrap text-ink hover:bg-subtle'

function TitleIcon({ d }: { d: string }) {
  return (
    <svg viewBox="0 0 24 24" className="size-6 shrink-0" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={d} />
    </svg>
  )
}

/** Back to the page before (the user, 2026-12-23: the menu button became Kembali); the first screen when the board
 * was opened directly (a new tab, the TV's start page). Full screen ends with it: it was for the board. */
function BackButton() {
  const navigate = useNavigate()
  const location = useLocation()
  const back = () => {
    if (document.fullscreenElement) void document.exitFullscreen()
    if (location.key === 'default') void navigate('/')
    else void navigate(-1)
  }
  return (
    <button type="button" onClick={back} aria-label="Kembali" title="Kembali" className={`${TITLE_BUTTON} w-12 justify-center px-0`}>
      <TitleIcon d="M19 12H5M12 19l-7-7 7-7" />
    </button>
  )
}

/** A gear (the cog's outline and its hub). */
const GEAR =
  'M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2zM15 12a3 3 0 1 1-6 0a3 3 0 1 1 6 0z'

/** A title bar button: its icon and words, or with `label` its icon alone (the label named for a screen reader and
 * on hover). */
function TitleButton({
  icon,
  onClick,
  disabled = false,
  label,
  children,
}: {
  icon: string
  onClick: () => void
  disabled?: boolean
  label?: string
  children?: ReactNode
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      aria-label={label}
      title={label}
      onClick={(e) => {
        e.currentTarget.blur()
        onClick()
      }}
      className={`${TITLE_BUTTON} ${label ? 'w-12 justify-center px-0' : ''} disabled:cursor-not-allowed disabled:opacity-50`}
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
  back,
  children,
}: {
  data: LineDisplay | null
  stream: 'live' | 'connecting' | 'down'
  problem: string | null
  /** Left of the logo: Kembali, for a logged-in account. */
  back: ReactNode
  /** After the clock: Pengaturan, Layar penuh. */
  children: ReactNode
}) {
  const now = useNow(1000)
  const live = stream === 'live' && !problem
  const status = problem ? 'Terputus' : { live: 'Live', connecting: 'Menyambung…', down: 'Terputus' }[stream]
  const last = data?.hourly.last_receipt_at
  return (
    <header className="flex items-center justify-between gap-8 border-b border-line pb-4">
      <div className="flex min-w-0 items-center gap-6">
        {back}
        <img src={logo} alt="PT In Fashion" width={960} height={241} className="h-auto w-[11rem] shrink-0" />
        <div className="min-w-0 border-l border-line pl-6">
          <h1 className="font-display text-[2.125rem] leading-tight font-bold tracking-tight">Produksi hari ini</h1>
          <p className={`${text.small} text-muted`}>
            {data ? longDay.format(new Date(`${data.hourly.date}T00:00:00Z`)) : ' '}
            {data?.lines && <span className="font-semibold text-ink"> · Line {data.lines.join(', ')}</span>}
          </p>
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

const CELL_TONE: Record<HourCell['tone'], string> = {
  future: 'text-line-strong',
  running: 'bg-blue-soft font-bold',
  short: 'font-semibold text-sun-ink',
  met: '',
  plain: '',
  idle: 'text-muted',
}

function BoardLine({ row, hours, fill }: { row: BoardRow; hours: St5Hourly['hours']; fill: boolean }) {
  const total = row.kind === 'total'
  // MP beside the name, so a row holds one line of text and every line fits under Antrean per proses.
  const mp = row.kind !== 'others' && row.mp !== null ? `${pcs(row.mp)} MP` : null
  // The lines between rows are shadows on the cells (the table's borders are separate: collapsed ones spill 2px
  // past the scroll box): a line under each line row but the last before TOTAL, two pixels above TOTAL.
  const line = total
    ? 'shadow-[inset_0_2px_0_var(--color-line-strong)]'
    : 'shadow-[inset_0_-1px_0_var(--color-line)] [tr:last-child>&]:shadow-none'
  // Rows as short as 2.75rem once the table fills the panel, TOTAL 3.5rem; a few lines keep 4.5rem.
  const height = fill ? (total ? 'h-[3.5rem]' : 'h-[2.75rem]') : 'h-[4.5rem]'
  return (
    <tr className={`${height} ${total ? 'bg-snow' : ''}`}>
      <th scope="row" className={`px-4 text-left align-middle ${line}`}>
        <span className="flex min-w-0 items-baseline gap-2.5">
          <span className="truncate font-display text-[1.625rem] leading-tight font-bold">{row.line}</span>
          {/* No "Belum diisi" beside a line not filled in (the user, 2026-12-23): its name alone. */}
          {mp && <span className={`shrink-0 ${text.small} text-muted tabular-nums`}>{mp}</span>}
        </span>
        {row.kind === 'others' && <span className={`block ${text.small} text-muted`}>Line di luar Kapasitas line</span>}
      </th>
      {row.cells.map((c, i) => (
        <td
          key={c.hour}
          className={`px-1 text-center align-middle ${line} ${text.cell} ${total ? 'font-bold' : ''} ${CELL_TONE[c.tone]} ${
            hours[i]?.running && c.tone !== 'running' ? 'bg-blue-soft' : ''
          }`}
        >
          {c.text}
        </td>
      ))}
      <td className={`px-4 text-right align-middle ${line} ${text.strong}`}>{pcs(row.actual)}</td>
    </tr>
  )
}

// Rows the table stretches to fill the panel from: fewer (a TV showing a few lines, Pengaturan) keep a row's
// height (4.5rem), instead of rows a quarter of the screen tall, and an empty row under the lines takes the rest,
// so TOTAL always sits at the bottom of the panel (the user, 2026-12-23). From there the rows share the panel, at
// least 2.75rem each, as Antrean per proses above takes its share of the screen (the user, 2026-12-24). More lines
// than the panel holds scroll inside it, the hours pinned on top and TOTAL at the bottom (the user, 2026-12-23).
const FILL_FROM_ROWS = 8

// The day's two deadlines on top of Output per line (the user, 2026-12-23), the settings of Pengaturan › Layar TV,
// written the way the floor writes a time: 15.00, with the time left counting down under the label.
function Deadlines({ boxClose, shipment }: { boxClose: string; shipment: string }) {
  const now = useNow(1000)
  return (
    <section aria-label="Target jam hari ini" className="grid shrink-0 grid-cols-2 gap-5">
      {(
        [
          ['Target tutup box', boxClose],
          ['Target DHL/shipment', shipment],
        ] as const
      ).map(([label, at]) => {
        const left = countdown(at, now)
        return (
          <div
            key={label}
            className="flex items-center justify-between gap-4 rounded-xl border border-line bg-paper px-5 py-3 shadow-md"
          >
            <span className="flex min-w-0 flex-col gap-1.5">
              <span className={text.label}>{label}</span>
              {/* Gone: red, and the word says so too. */}
              <span className={`${text.strong} ${left.passed ? 'text-red' : ''}`}>{left.text}</span>
            </span>
            <span className="font-display text-[2.5rem] leading-none font-bold tabular-nums">{at.replace(':', '.')}</span>
          </div>
        )
      })}
    </section>
  )
}

function LineBoard({ data }: { data: St5Hourly }) {
  const { rows, total } = boardRows(data)
  // The line under the hours is a shadow too: the header stays pinned while the lines scroll.
  const th = `${text.label} py-3 align-bottom shadow-[inset_0_-1px_0_var(--color-line)]`
  const fill = rows.length + 1 >= FILL_FROM_ROWS
  return (
    <section
      aria-labelledby="board-title"
      className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl border border-line bg-paper shadow-md"
    >
      <header className="flex items-baseline justify-between gap-4 border-b border-line px-5 py-3">
        <h2 id="board-title" className="font-display text-[1.625rem] font-bold">
          Output per line
        </h2>
        <p className={`${text.small} text-muted`}>Diterima ST5 per jam, pcs</p>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <table className="h-full w-full table-fixed border-separate border-spacing-0">
          <colgroup>
            <col className="w-[13.5rem]" />
            {data.hours.map((h) => (
              <col key={h.hour} />
            ))}
            <col className="w-[7.5rem]" />
          </colgroup>
          <thead className="sticky top-0 z-10 bg-subtle">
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
              {/* No Target, Capaian or Efisiensi columns (the user, 2026-12-23): the cards above have the day's. */}
              {/* Selesai: the day's pieces received at ST5 ("Actual" until the user's 2026-12-23 ask). */}
              <th scope="col" className={`${th} px-4 text-right`}>
                Selesai
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <BoardLine key={r.key} row={r} hours={data.hours} fill={fill} />
            ))}
            {!fill && (
              // The spare height, the running hour's column still marked through it.
              <tr aria-hidden="true" className="h-full">
                <td />
                {data.hours.map((h) => (
                  <td key={h.hour} className={h.running ? 'bg-blue-soft' : ''} />
                ))}
                <td />
              </tr>
            )}
          </tbody>
          <tfoot className="sticky bottom-0 z-10">
            <BoardLine row={total} hours={data.hours} fill={fill} />
          </tfoot>
        </table>
      </div>
      {/* No legend under the table (the user, 2026-12-23). */}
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
const STAGE_TONE: Record<JobStage['kind'], string> = {
  work: 'bg-blue-soft text-blue-hover',
  queue: 'bg-sun-soft text-sun-ink',
  not_started: 'bg-subtle text-ink',
  to_st5: 'bg-kale-soft text-kale-ink',
}

const CHIP = 'rounded-md px-2 py-0.5 text-[1.125rem] leading-snug font-semibold whitespace-nowrap'

const PCT = 'w-[3.75rem] shrink-0 text-right text-[1.375rem] font-bold tabular-nums'

/** Where the pieces are ("Sedang rajut 4", "Antri linking 6", …, the furthest first) and what ST5 received. */
function Stages({ stages, received }: { stages: JobStage[]; received: number }) {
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
        {row.items.map((i) => (
          <StyleLine key={`${i.so ?? ''}|${i.style}|${i.lines.map((l) => l.path.join('>')).join(',')}`} item={i} client={row.client} />
        ))}
      </ul>
    </li>
  )
}

function ClientPanel({ orders, today }: { orders: ClientOrders; today: string }) {
  const sf = orders.salesforce
  return (
    <section aria-labelledby="clients-title" className="flex min-h-0 flex-col overflow-hidden rounded-xl border border-line bg-paper shadow-md">
      <header className="flex items-baseline justify-between gap-4 border-b border-line px-5 py-3">
        <h2 id="clients-title" className="font-display text-[1.625rem] font-bold">
          Progress order minggu ini
        </h2>
        <p className={`${text.small} text-muted tabular-nums`}>{weekText(orders.week_from, orders.week_to)}</p>
      </header>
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
      {/* Centred, its words breathing and not the line above them (the user, 2026-12-23). */}
      <p className={`border-t border-line px-5 py-2.5 text-center ${text.small} text-muted`}>
        <span className="tv-breathe block truncate">
          {!sf.configured
            ? 'Salesforce belum tersambung: per SO'
            : sf.error
              ? `! ${sf.error}`
              : `Nama klien dari Salesforce${sf.read_at ? ` · ${timeOnly.format(new Date(sf.read_at))}` : ''}`}
        </span>
      </p>
    </section>
  )
}
