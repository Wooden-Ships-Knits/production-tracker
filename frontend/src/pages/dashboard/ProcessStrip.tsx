import { panel, panelHeader } from '../../components/panel.ts'
import type { WipProcess } from '../../lib/api.ts'
import { num } from './format.ts'
import { waitingText } from './queueText.ts'

/** The route drawn as one thread through every process, each with its queue: the pieces done at the process
 * before and not taken up here (the user, 2026-12-24). The longest queue is the bottleneck and turns amber. A
 * number opens the jobs behind it. */
export default function ProcessStrip({ processes, onOpen }: { processes: WipProcess[]; onOpen: (p: WipProcess) => void }) {
  if (processes.length === 0) return <p className="text-xl text-muted">Belum ada stasiun di line ini.</p>
  const inset = `calc(100% / ${processes.length * 2})`
  return (
    <section aria-labelledby="flow-title" className={panel}>
      <header className={panelHeader}>
        <h2 id="flow-title" className="font-display text-3xl font-bold">
          Antrean per proses
        </h2>
        <p className="text-base text-muted">
          Pcs yang selesai di proses sebelumnya dan belum dikerjakan. Klik angkanya untuk melihat barangnya.
        </p>
      </header>
      {/* Narrow screens scroll sideways instead of squeezing the nodes. */}
      <div className="overflow-x-auto px-5 pt-5 pb-4">
        <ol className="relative grid" style={{ gridTemplateColumns: `repeat(${processes.length}, minmax(9.5rem, 1fr))` }}>
          <span className="absolute top-[0.5625rem] h-0.5 bg-line-strong" style={{ left: inset, right: inset }} aria-hidden="true" />
          {processes.map((p) => {
            const busy = p.waiting_qty + p.in_progress_qty > 0
            const extraLabels = [...new Set(Object.values(p.labels))].filter((l) => l.toLowerCase() !== p.name.toLowerCase())
            const queue = (
              <>
                <span className="block font-display text-5xl leading-none font-bold tabular-nums">{num(p.waiting_qty)}</span>
                <span className="mt-1 block text-base">
                  {waitingText(p)}
                  {p.waiting_jobs > 0 && `, ${num(p.waiting_jobs)} job`}
                </span>
              </>
            )
            return (
              <li key={p.process_code} className="relative flex flex-col items-center px-2 text-center">
                <span
                  className={`relative z-10 size-5 rounded-full border-2 ${
                    p.is_bottleneck ? 'border-sun bg-sun' : busy ? 'border-blue bg-blue' : 'border-line-strong bg-paper'
                  }`}
                  aria-hidden="true"
                />
                {/* Two lines for every name, so the numbers stay level (ATTACH HEADER). */}
                <h3 className="mt-2 flex min-h-[3.75rem] flex-col justify-center font-display text-3xl leading-none font-bold">
                  {p.name}
                  {extraLabels.length > 0 && <span className="mt-1 font-sans text-sm font-normal text-muted">{extraLabels.join(' / ')}</span>}
                </h3>
                {p.waiting_qty > 0 ? (
                  <button
                    type="button"
                    onClick={() => onOpen(p)}
                    className={`mt-1 cursor-pointer rounded-lg px-3 py-1.5 ${
                      p.is_bottleneck ? 'bg-sun-soft text-sun-ink hover:ring-2 hover:ring-sun' : 'text-ink hover:bg-blue-soft hover:text-blue'
                    }`}
                  >
                    {queue}
                    {p.is_bottleneck && <span className="mt-1 block text-base font-bold">▲ Bottleneck</span>}
                  </button>
                ) : (
                  <p className="mt-1 px-3 py-1.5 text-muted">{queue}</p>
                )}
                {/* Nobody works on a piece at ST5: it is received or it waits. */}
                {p.waiting_kind !== 'to_st5' && (
                  <p className="mt-1.5 text-base text-muted tabular-nums">{num(p.in_progress_qty)} sedang dikerjakan</p>
                )}
                {p.paused_qty > 0 && (
                  <p className="text-base font-semibold text-blue tabular-nums">❚❚ {num(p.paused_qty)} dijeda dari kemarin</p>
                )}
                {p.avg_minutes_today !== null && (
                  <p className="text-base text-muted tabular-nums">rata-rata {num(p.avg_minutes_today)} menit</p>
                )}
              </li>
            )
          })}
        </ol>
      </div>
    </section>
  )
}
