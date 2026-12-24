import type { CSSProperties, ReactNode } from 'react'
import type { WipProcess } from '../../lib/api.ts'
import { panelBody } from '../../components/panel.ts'
import DashboardCard from './DashboardCard.tsx'
import { num } from './format.ts'
import { barParts, hiddenText, pausedText, totalQueue, waitingText } from './queueText.ts'

/** The cells share their five rows (name, numbers, bar, jobs, notes) by subgrid, so numbers and bars line up. */
const ROWS = 'row-span-5 grid grid-rows-subgrid'

/** A cell's ground, pointing to the next process and notched by the one before; flat where a row of cells begins. */
const ARROW =
  'polygon(0 0, calc(100% - 0.5rem) 0, calc(100% - 0.5rem + var(--point)) 50%, calc(100% - 0.5rem) 100%, 0 100%, var(--notch) 50%)'

const Legend = ({ colour, children }: { colour: string; children: ReactNode }) => (
  <span className="flex items-center gap-1.5">
    <span className={`size-2.5 rounded-xs ${colour}`} aria-hidden="true" />
    {children}
  </span>
)

function Figure({ value, caption, colour }: { value: number; caption: string; colour: string }) {
  return (
    <span className="block min-w-0">
      <span className={`block font-display text-[1.875rem] leading-none font-bold tabular-nums ${colour}`}>{num(value)}</span>
      <span className="mt-1 block text-caption text-muted">{caption}</span>
    </span>
  )
}

/** Antrean per proses (Stitch, "Pilihan A", the user, 2026-12-24): the line as a flow, each process an arrow to the
 * next. Side by side its queue, the pieces done at the process before and not taken up here, and the pieces in work
 * there; under them both as one bar, on one scale for the line. The longest queue is the bottleneck, in amber. Rajut's
 * pieces not started yet are no queue (grey, not in the bar); ST5 is the warehouse, set apart: its pieces left the
 * line. A cell with pieces, waiting or in work, opens its jobs.
 *
 * Not every process is in use all the time (the user, 2026-12-24): in Atur tampilan each can be switched `off`. Pieces
 * still at one of those are named under the strip, and stay in the total. */
export default function ProcessStrip({
  processes: all,
  off,
  onSwitch,
  onOpen,
}: {
  processes: WipProcess[]
  off: readonly string[]
  onSwitch: (code: string) => void
  onOpen: (p: WipProcess) => void
}) {
  const processes = all.filter((p) => !off.includes(p.process_code))
  const left = hiddenText(all.filter((p) => off.includes(p.process_code)))
  const half = Math.ceil(processes.length / 2)
  // Up to five processes fit in one row of a narrower card. Literal classes: Tailwind only sees whole names.
  const few = processes.length <= 5
  return (
    <DashboardCard
      title="Antrean per proses"
      aside={
        // The line before the total stands in the gap: cut off where the total wraps to a row of its own.
        <span className="flex flex-wrap items-center gap-x-4 gap-y-1 overflow-hidden text-body-sm text-muted">
          <Legend colour="bg-blue">Menunggu</Legend>
          <Legend colour="bg-ink/80">Dikerjakan</Legend>
          <span className="relative text-ink tabular-nums before:absolute before:inset-y-0 before:-left-2 before:w-px before:bg-line-strong">Total antrean {num(totalQueue(all))} pcs</span>
        </span>
      }
      settings={
        all.length > 0 && (
          <div
            role="group"
            aria-label="Proses yang tampil"
            className="flex flex-wrap items-center gap-x-5 gap-y-1.5 border-b border-line bg-blue-soft px-5 py-2 text-body-sm"
          >
            <span className="text-muted">Proses yang tampil</span>
            {all.map((p) => (
              <label key={p.process_code} className="flex h-7 cursor-pointer items-center gap-1.5 font-semibold hover:text-blue">
                <input type="checkbox" checked={!off.includes(p.process_code)} onChange={() => onSwitch(p.process_code)} className="size-4" />
                {p.word}
              </label>
            ))}
          </div>
        )
      }
    >
      {processes.length === 0 ? (
        <p className={`${panelBody} text-body text-muted`}>
          {all.length === 0 ? 'Belum ada stasiun di line ini.' : 'Semua proses disembunyikan. Tampilkan lagi lewat Atur tampilan.'}
        </p>
      ) : (
        // One row where the card is wide enough, else two even ones, else two cells to a row, the last cell as wide as
        // its row has left; the last cells' lines hide under the card's edge. A taller card gives its room to the last
        // of the five rows.
        <div className="@container flex flex-1 flex-col overflow-hidden">
          <ol
            style={
              {
                '--row': processes.length,
                '--half': half,
                '--rest2': 1 + (processes.length % 2),
                '--rest': 1 + 2 * half - processes.length,
              } as CSSProperties
            }
            className={`-mb-px grid flex-1 auto-rows-[auto_auto_auto_auto_1fr] grid-cols-2 @xl:grid-cols-[repeat(var(--half),minmax(0,1fr))] ${
              few ? '@3xl:grid-cols-[repeat(var(--row),minmax(0,1fr))]' : '@5xl:grid-cols-[repeat(var(--row),minmax(0,1fr))]'
            }`}
          >
            {processes.map((p, i) => {
              const bar = barParts(p, processes)
              const amber = p.is_bottleneck
              const paused = pausedText(p)
              const st5 = p.waiting_kind === 'to_st5'
              const last = i === processes.length - 1
              const flat = last || processes[i + 1]!.waiting_kind === 'to_st5'
              const notch = [
                i % 2 === 0 ? '[--notch:0rem]' : '[--notch:0.5rem]',
                i % half === 0 ? '@xl:[--notch:0rem]' : '@xl:[--notch:0.5rem]',
                few
                  ? i === 0 ? '@3xl:[--notch:0rem]' : '@3xl:[--notch:0.5rem]'
                  : i === 0 ? '@5xl:[--notch:0rem]' : '@5xl:[--notch:0.5rem]',
              ].join(' ')
              const rest = last
                ? `[grid-column:span_var(--rest2)] @xl:[grid-column:span_var(--rest)] ${few ? '@3xl:[grid-column:auto]' : '@5xl:[grid-column:auto]'}`
                : ''
              const cell = (
                <>
                  {!st5 && (
                    <span
                      aria-hidden="true"
                      style={{ clipPath: ARROW }}
                      className={`absolute inset-y-0 -right-2 left-0 -z-10 ${amber ? 'bg-sun-soft group-hover:bg-sun/20' : 'group-hover:bg-blue-soft'}`}
                    />
                  )}
                  <span className="flex flex-wrap content-start items-center justify-between gap-x-2 gap-y-1">
                    <span className="text-body-lg font-semibold">{p.word}</span>
                    {amber && (
                      <span className="rounded-md bg-sun/15 px-1.5 py-0.5 text-caption font-bold whitespace-nowrap text-sun-ink">▲ Bottleneck</span>
                    )}
                  </span>
                  <span className={`mt-2.5 grid ${st5 ? '' : 'grid-cols-2'}`}>
                    <Figure
                      value={p.waiting_qty}
                      caption={waitingText(p)}
                      colour={amber ? 'text-sun-ink' : p.waiting_kind !== 'queue' || p.waiting_qty === 0 ? 'text-muted' : ''}
                    />
                    {/* Nobody works on a piece at ST5: it is received or it waits. */}
                    {!st5 && (
                      <span className={`border-l pl-2.5 ${amber ? 'border-sun/30' : 'border-line'}`}>
                        <Figure value={p.in_progress_qty} caption="dikerjakan" colour={p.in_progress_qty === 0 ? 'text-muted' : ''} />
                      </span>
                    )}
                  </span>
                  <span className={`mt-3 flex h-2 overflow-hidden rounded-full ${bar ? (amber ? 'bg-sun/15' : 'bg-subtle') : ''}`} aria-hidden="true">
                    {bar && bar.waiting > 0 && (
                      <span className={amber ? 'bg-sun' : 'bg-blue'} style={{ width: `max(${bar.waiting * 100}%, 0.25rem)` }} />
                    )}
                    {bar && bar.working > 0 && <span className="bg-ink/80" style={{ width: `max(${bar.working * 100}%, 0.25rem)` }} />}
                  </span>
                  <span className="mt-2 block min-h-[1.45em] text-body-sm text-muted tabular-nums">
                    {p.waiting_jobs > 0 && `${num(p.waiting_jobs)} job`}
                  </span>
                  <span className="mt-0.5 block text-caption tabular-nums">
                    {paused && (
                      <span className="flex gap-1.5 font-semibold text-blue">
                        <svg viewBox="0 0 6 9" className="mt-[0.2em] h-[0.95em] w-auto shrink-0" fill="currentColor" aria-hidden="true">
                          <path d="M0 0h2v9H0zM4 0h2v9H4z" />
                        </svg>
                        {paused}
                      </span>
                    )}
                    {p.avg_minutes_today !== null && <span className="block text-muted">rata-rata {num(p.avg_minutes_today)} menit</span>}
                  </span>
                </>
              )
              const box = `relative isolate px-3.5 pt-4 pb-3.5 ${ROWS}`
              return (
                <li
                  key={p.process_code}
                  style={{ '--point': flat ? '0rem' : '0.5rem' } as CSSProperties}
                  className={`relative border-b border-line ${ROWS} ${notch} ${rest} ${st5 ? 'border-l-line-strong bg-snow [border-left-width:calc(var(--notch)/3)]' : ''}`}
                >
                  {p.waiting_qty > 0 || (p.in_progress_qty > 0 && !st5) ? (
                    <button type="button" onClick={() => onOpen(p)} className={`group ${box} text-left ${st5 ? 'hover:bg-blue-soft' : ''}`}>
                      {cell}
                    </button>
                  ) : (
                    <div className={box}>{cell}</div>
                  )}
                  {!flat && !st5 && (
                    <svg
                      viewBox="0 0 8 100"
                      preserveAspectRatio="none"
                      aria-hidden="true"
                      className="pointer-events-none absolute inset-y-0 -right-2 z-1 h-full w-2 overflow-visible text-line"
                      fill="none"
                      stroke="currentColor"
                    >
                      <path d="M0 0 8 50 0 100" vectorEffect="non-scaling-stroke" />
                    </svg>
                  )}
                </li>
              )
            })}
          </ol>
        </div>
      )}
      {left && (
        <p className="border-t border-line bg-snow px-5 py-2.5 text-body-sm text-muted">
          Disembunyikan, tapi masih ada barang: <span className="font-semibold text-ink">{left}</span>
        </p>
      )}
    </DashboardCard>
  )
}
