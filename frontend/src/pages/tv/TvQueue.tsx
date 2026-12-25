import type { CSSProperties, ReactNode } from 'react'
import type { WipProcess } from '../../lib/api.ts'
import { barParts, hiddenText, totalQueue, waitingText } from '../dashboard/queueText.ts'
import { pcs } from '../production/st5Hourly.ts'
import { queueChars } from './tvBoard.ts'

// Antrean per proses on Layar TV (the user, 2026-12-24; spec 2026-12-24-layar-tv-antrean-design.md, Stitch Opsi A):
// Dashboard line's card (ProcessStrip) for a TV: one row always, each process an arrow into the next, nothing to
// click, sizes in rem like the rest of the board (html.tv-scale), nothing under 1.125rem.

/** How far a cell's point reaches into the next one, whose ground is notched as deep. */
const POINT = '0.875rem'

/** A cell's ground: pointing into the next process (drawn `POINT` past the cell), notched by the one before. */
const ARROW = `polygon(0 0, calc(100% - ${POINT}) 0, 100% 50%, calc(100% - ${POINT}) 100%, 0 100%, var(--notch) 50%)`

/** One size for every number of the card, the widest (`--chars`, at about 0.62em a digit) in half a cell less its
 * padding (5.5rem), between 1.5rem and 3.75rem. */
const FIGURE = 'clamp(1.5rem, calc((100cqi / var(--n) - 5.5rem) / 2 / (var(--chars) * 0.62)), 3.75rem)'

/** From this many processes a half cell is narrower than "dikerjakan" or "belum mulai" (the board is 120rem wide or
 * more, html.tv-scale): each number then has a row of its own with its caption beside it, the cell's width less its
 * padding and the caption (9.75rem), so the card is no taller. */
const STACK_FROM = 7
const FIGURE_STACKED = 'clamp(1.5rem, calc((100cqi / var(--n) - 9.75rem) / (var(--chars) * 0.62)), 3rem)'

function Legend({ colour, children }: { colour: string; children: ReactNode }) {
  return (
    <span className="flex items-center gap-2">
      <span className={`size-4 rounded-sm ${colour}`} aria-hidden="true" />
      {children}
    </span>
  )
}

function Figure({ value, caption, tone, beside }: { value: number; caption: string; tone: string; beside: boolean }) {
  return (
    <span className={beside ? 'flex min-w-0 items-baseline gap-3' : 'block min-w-0'}>
      <span
        className={`block shrink-0 font-display leading-none font-bold tabular-nums ${tone}`}
        style={{ fontSize: beside ? FIGURE_STACKED : FIGURE }}
      >
        {pcs(value)}
      </span>
      <span className={`${beside ? '' : 'mt-1.5'} block truncate text-[1.125rem] leading-tight text-muted`}>{caption}</span>
    </span>
  )
}

/** A process: its name (▲ before it at the bottleneck, as the legend says), what waits there and what is in work, one
 * bar under both on the card's scale. The bottleneck's cell is amber; pieces not started (the first process) and those
 * on their way to ST5 are grey, queueing for no process of the line. ST5, set apart, has one number and no bar.
 * `stacked`: the two numbers one under the other, each with its caption beside it (`STACK_FROM`). */
function Process({
  p,
  processes,
  first,
  point,
  stacked,
}: {
  p: WipProcess
  processes: WipProcess[]
  first: boolean
  point: boolean
  stacked: boolean
}) {
  const st5 = p.waiting_kind === 'to_st5'
  const amber = p.is_bottleneck
  const bar = barParts(p, processes)
  const beside = stacked && !st5
  const waitTone = amber ? 'text-sun-ink' : p.waiting_kind !== 'queue' || p.waiting_qty === 0 ? 'text-muted' : 'text-blue'
  return (
    <li
      className={`relative isolate row-span-3 grid grid-rows-subgrid gap-y-2.5 py-3 pr-4 ${
        st5 ? 'ml-3 rounded-r-lg border-l-[0.375rem] border-line-strong bg-subtle pl-5' : first ? 'pl-5' : 'pl-7'
      }`}
    >
      {!st5 && (
        <span
          aria-hidden="true"
          style={{ clipPath: ARROW, '--notch': first ? '0rem' : POINT, right: point ? `-${POINT}` : 0 } as CSSProperties}
          className={`absolute inset-y-0 left-0 -z-10 ${amber ? 'bg-sun-soft' : 'bg-blue-soft'}`}
        />
      )}
      {/* One line always: "▲ Bottleneck" beside the name did not fit six cells (the legend names the ▲). */}
      <span
        className={`truncate font-display leading-tight font-bold ${stacked ? 'text-[1.5rem]' : 'text-[1.625rem]'}`}
        title={amber ? `${p.word}: bottleneck` : p.word}
      >
        {amber && <span className="text-sun-ink">▲ </span>}
        {p.word}
        {amber && <span className="sr-only">, bottleneck</span>}
      </span>
      <span className={`grid items-start ${beside ? 'gap-y-1.5' : st5 ? '' : 'grid-cols-2 gap-x-4'}`}>
        <Figure value={p.waiting_qty} caption={waitingText(p)} tone={waitTone} beside={beside} />
        {/* Nobody works on a piece at ST5: it is received or it waits. */}
        {!st5 && (
          <span className={beside ? '' : `border-l-2 pl-4 ${amber ? 'border-sun/30' : 'border-line'}`}>
            <Figure value={p.in_progress_qty} caption="dikerjakan" tone={p.in_progress_qty === 0 ? 'text-muted' : ''} beside={beside} />
          </span>
        )}
      </span>
      {bar ? (
        <span className={`flex h-[0.625rem] self-end overflow-hidden rounded-full ${amber ? 'bg-sun/15' : 'bg-paper'}`} aria-hidden="true">
          {bar.waiting > 0 && <span className={amber ? 'bg-sun' : 'bg-blue'} style={{ width: `max(${bar.waiting * 100}%, 0.375rem)` }} />}
          {bar.working > 0 && <span className="bg-ink/80" style={{ width: `max(${bar.working * 100}%, 0.375rem)` }} />}
        </span>
      ) : (
        <span aria-hidden="true" />
      )}
    </li>
  )
}

/** The card across the top of the board: the processes the TV shows (`off`: those switched off in Pengaturan) in
 * route order, Total antrean over every process, and the pieces still at a hidden process named in the title row (a
 * line of its own under the strip pushed the last line of Output per line out of view). None without processes (no
 * stations). */
export default function TvQueue({ processes: all, off }: { processes: WipProcess[]; off: readonly string[] }) {
  if (all.length === 0) return null
  const processes = all.filter((p) => !off.includes(p.process_code))
  const left = hiddenText(all.filter((p) => off.includes(p.process_code)))
  return (
    <section aria-labelledby="queue-title" className="shrink-0 overflow-hidden rounded-xl border border-line bg-paper shadow-md">
      <header className="flex items-baseline gap-6 px-5 pt-3 pb-2">
        <h2 id="queue-title" className="shrink-0 font-display text-[1.625rem] font-bold">
          Antrean per proses
        </h2>
        <p className="min-w-0 flex-1 truncate text-[1.125rem] text-muted">
          {left && processes.length > 0 && (
            <>
              Disembunyikan, masih ada barang: <span className="font-semibold text-ink">{left}</span>
            </>
          )}
        </p>
        <p className="flex shrink-0 items-center gap-6 text-[1.125rem] text-muted">
          <Legend colour="bg-blue">Menunggu</Legend>
          <Legend colour="bg-ink/80">Dikerjakan</Legend>
          <span className="flex items-center gap-2">
            <span className="font-bold text-sun-ink" aria-hidden="true">
              ▲
            </span>
            Bottleneck
          </span>
          <span className="border-l border-line-strong pl-6 font-semibold text-ink tabular-nums">Total antrean {pcs(totalQueue(all))} pcs</span>
        </p>
      </header>
      {processes.length === 0 ? (
        <div className="grid gap-1 px-5 pb-4">
          <p className="text-[1.375rem] text-muted">Semua proses disembunyikan. Tampilkan lagi lewat Pengaturan.</p>
          {left && (
            <p className="text-[1.125rem] text-muted">
              Masih ada barang: <span className="font-semibold text-ink">{left}</span>
            </p>
          )}
        </div>
      ) : (
        <div className="@container px-5 pb-4">
          <ol
            style={{ '--n': processes.length, '--chars': queueChars(processes) } as CSSProperties}
            className="grid grid-cols-[repeat(var(--n),minmax(0,1fr))] grid-rows-[auto_auto_auto] gap-x-1.5"
          >
            {processes.map((p, i) => {
              const next = processes[i + 1]
              return (
                <Process
                  key={p.process_code}
                  p={p}
                  processes={processes}
                  first={i === 0}
                  point={next !== undefined && next.waiting_kind !== 'to_st5'}
                  stacked={processes.length >= STACK_FROM}
                />
              )
            })}
          </ol>
        </div>
      )}
    </section>
  )
}
