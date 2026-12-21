import type { WipProcess } from '../../lib/api.ts'
import { num } from './format.ts'

/** The route drawn as one thread through every process; the bottleneck node turns amber. */
export default function ProcessStrip({ processes }: { processes: WipProcess[] }) {
  if (processes.length === 0) return <p className="text-xl text-muted">Belum ada stasiun di line ini.</p>
  const inset = `calc(100% / ${processes.length * 2})`
  return (
    <section aria-labelledby="flow-title" className="rounded-xl border border-line bg-paper px-5 pt-5 pb-3 shadow-md">
      <h2 id="flow-title" className="sr-only">
        Barang di tiap proses
      </h2>
      {/* Narrow screens scroll sideways instead of squeezing the nodes. */}
      <div className="overflow-x-auto pb-2">
        <ol className="relative grid" style={{ gridTemplateColumns: `repeat(${processes.length}, minmax(9.5rem, 1fr))` }}>
          <span className="absolute top-[0.5625rem] h-0.5 bg-line-strong" style={{ left: inset, right: inset }} aria-hidden="true" />
          {processes.map((p) => {
            const total = p.waiting_qty + p.in_progress_qty
            const extraLabels = [...new Set(Object.values(p.labels))].filter((l) => l.toLowerCase() !== p.name.toLowerCase())
            return (
              <li key={p.process_code} className="relative flex flex-col items-center px-2 text-center">
                <span
                  className={`relative z-10 size-5 rounded-full border-2 ${
                    p.is_bottleneck ? 'border-sun bg-sun' : total > 0 ? 'border-blue bg-blue' : 'border-line-strong bg-paper'
                  }`}
                  aria-hidden="true"
                />
                <h3 className="mt-2 font-display text-3xl leading-none font-bold">{p.name}</h3>
                {extraLabels.length > 0 && <p className="mt-1 text-sm text-muted">{extraLabels.join(' / ')}</p>}
                <p
                  className={`mt-1 font-display text-5xl font-bold leading-none tabular-nums ${
                    p.is_bottleneck ? 'text-sun-ink' : total > 0 ? 'text-ink' : 'text-muted'
                  }`}
                >
                  {num(total)}
                </p>
                <p className="mt-1.5 text-base text-muted tabular-nums">
                  {num(p.waiting_qty)} antre, {num(p.in_progress_qty)} dikerjakan
                </p>
                {p.paused_qty > 0 && (
                  <p className="text-base font-semibold text-blue tabular-nums">
                    ❚❚ {num(p.paused_qty)} dijeda dari kemarin
                  </p>
                )}
                {p.is_bottleneck ? (
                  <p className="mt-1 rounded-sm bg-sun-soft px-3 py-1 text-base font-bold text-sun-ink">▲ Bottleneck</p>
                ) : (
                  <p className="text-base text-muted tabular-nums">
                    {p.avg_minutes_today !== null ? `rata-rata ${num(p.avg_minutes_today)} menit` : 'belum ada durasi'}
                  </p>
                )}
              </li>
            )
          })}
        </ol>
      </div>
    </section>
  )
}
