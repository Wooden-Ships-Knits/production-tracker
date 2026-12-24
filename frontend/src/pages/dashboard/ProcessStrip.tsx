import type { CSSProperties } from 'react'
import type { WipProcess } from '../../lib/api.ts'
import { panelBody } from '../../components/panel.ts'
import DashboardCard from './DashboardCard.tsx'
import { num } from './format.ts'
import { barShare, pausedText, totalQueue, waitingText } from './queueText.ts'

/** Antrean per proses: each process with its queue, the pieces done at the process before and not taken up here (the
 * user, 2026-12-24), and a bar next to the longest one, which is the bottleneck and turns amber. Rajut (not started
 * yet) and ST5 (left the line) queue for no process of the line: quieter, without a bar. Under it the pieces in work
 * there, the cell's second number (the user, 2026-12-24: "lebih stand out juga"), dark also in the amber cell, whose
 * colour is about the queue. A cell opens its jobs. */
export default function ProcessStrip({ processes, onOpen }: { processes: WipProcess[]; onOpen: (p: WipProcess) => void }) {
  return (
    <DashboardCard
      title="Antrean per proses"
      aside={<span className="text-body-sm text-muted tabular-nums">Total antrean {num(totalQueue(processes))} pcs</span>}
    >
      {processes.length === 0 ? (
        <p className={`${panelBody} text-body text-muted`}>Belum ada stasiun di line ini.</p>
      ) : (
        // One row where the card is wide enough, else two even ones, else two cells to a row; the last cells' lines
        // hide under the card's edge.
        <div className="@container flex flex-1 flex-col">
          <ol
            style={{ '--row': processes.length, '--half': Math.ceil(processes.length / 2) } as CSSProperties}
            className="-mr-px -mb-px grid flex-1 grid-cols-2 @xl:grid-cols-[repeat(var(--half),minmax(0,1fr))] @5xl:grid-cols-[repeat(var(--row),minmax(0,1fr))]"
          >
            {processes.map((p) => {
              const share = barShare(p, processes)
              const amber = p.is_bottleneck
              const quiet = amber ? 'text-sun-ink' : 'text-muted'
              const paused = pausedText(p)
              const cell = (
                <>
                  <span className="flex min-h-6 flex-wrap items-center justify-between gap-x-2 gap-y-1">
                    <span className="text-body font-semibold">{p.word}</span>
                    {amber && (
                      <span className="rounded-md bg-sun/15 px-1.5 py-0.5 text-caption font-bold whitespace-nowrap text-sun-ink">▲ Bottleneck</span>
                    )}
                  </span>
                  <span
                    className={`mt-3 block font-display text-[2rem] leading-none font-bold tabular-nums ${
                      amber ? 'text-sun-ink' : share === null || p.waiting_qty === 0 ? 'text-muted' : ''
                    }`}
                  >
                    {num(p.waiting_qty)}
                  </span>
                  <span className={`mt-1 block text-body-sm ${quiet}`}>
                    {waitingText(p)}
                    {p.waiting_jobs > 0 && `, ${num(p.waiting_jobs)} job`}
                  </span>
                  <span className={`mt-3 block h-1.5 overflow-hidden rounded-full ${share === null ? '' : amber ? 'bg-sun/20' : 'bg-subtle'}`} aria-hidden="true">
                    {share !== null && share > 0 && (
                      <span className={`block h-full rounded-full ${amber ? 'bg-sun' : 'bg-blue'}`} style={{ width: `max(${share * 100}%, 0.375rem)` }} />
                    )}
                  </span>
                  {/* Nobody works on a piece at ST5: it is received or it waits. */}
                  {p.waiting_kind === 'to_st5' ? (
                    <span className={`mt-3 block text-body-sm ${quiet}`}>sudah selesai di line</span>
                  ) : (
                    <span className={`mt-3 flex flex-wrap items-baseline gap-x-1.5 ${p.in_progress_qty === 0 ? 'text-muted' : 'text-ink'}`}>
                      <span className="font-display text-[1.5rem] leading-none font-bold tabular-nums">{num(p.in_progress_qty)}</span>
                      <span className="text-body font-semibold">dikerjakan</span>
                    </span>
                  )}
                  {paused && <span className="mt-1 block text-body-sm font-semibold text-blue tabular-nums">❚❚ {paused}</span>}
                  {p.avg_minutes_today !== null && (
                    <span className={`block text-body-sm tabular-nums ${quiet}`}>rata-rata {num(p.avg_minutes_today)} menit</span>
                  )}
                </>
              )
              return (
                <li key={p.process_code} className={`border-r border-b border-line ${amber ? 'bg-sun-soft' : ''}`}>
                  {p.waiting_qty > 0 ? (
                    <button
                      type="button"
                      onClick={() => onOpen(p)}
                      className={`flex h-full w-full flex-col items-stretch justify-start px-5 py-4 text-left ${amber ? 'hover:bg-sun-soft' : 'hover:bg-blue-soft'}`}
                    >
                      {cell}
                    </button>
                  ) : (
                    <div className="h-full px-5 py-4">{cell}</div>
                  )}
                </li>
              )
            })}
          </ol>
        </div>
      )}
    </DashboardCard>
  )
}
