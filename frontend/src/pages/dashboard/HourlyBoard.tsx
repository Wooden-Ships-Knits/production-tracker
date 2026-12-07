import type { OutputHourly } from '../../lib/api.ts'
import { hourLabel, num } from './format.ts'

/** Hour-by-hour production board: SELESAI per process per hour against the hourly target. */
export default function HourlyBoard({ output, currentHour }: { output: OutputHourly; currentHour: number }) {
  // Hours before the line's first scan today are not "below target": the line had not started.
  const active = output.processes.flatMap((p) => Object.keys(p.by_hour).map(Number))
  const firstActiveHour = active.length ? Math.min(...active) : currentHour
  return (
    <section aria-labelledby="hourly-title" className="min-w-0">
      <h2 id="hourly-title" className="font-display text-3xl font-semibold">
        Output per jam hari ini
      </h2>
      <div className="mt-3 overflow-x-auto">
        <table className="w-full border-separate border-spacing-0 text-lg tabular-nums">
          <thead>
            <tr className="text-left text-base text-navy-4">
              <th scope="col" className="py-2 pr-4 font-medium">
                Proses
              </th>
              <th scope="col" className="py-2 pr-4 font-medium">
                Target
              </th>
              {output.hours.map((h) => (
                <th
                  key={h}
                  scope="col"
                  className={`px-2 py-2 text-right font-medium ${h === currentHour ? 'rounded-t-md bg-navy-2 text-snow' : ''}`}
                >
                  {hourLabel(h)}
                </th>
              ))}
              <th scope="col" className="py-2 pl-4 text-right font-medium">
                Total
              </th>
            </tr>
          </thead>
          <tbody>
            {output.processes.map((p) => (
              <tr key={p.process_code} className="border-t border-navy-3">
                <th scope="row" className="border-t border-navy-3 py-2 pr-4 text-left font-display text-2xl font-semibold">
                  {p.name}
                </th>
                <td className="border-t border-navy-3 py-2 pr-4 text-navy-4">
                  {p.target_per_hour !== null ? `${num(p.target_per_hour)}/jam` : '–'}
                </td>
                {output.hours.map((h) => {
                  const qty = p.by_hour[String(h)] ?? 0
                  const past = h < currentHour
                  const future = h > currentHour
                  const below =
                    past && h >= firstActiveHour && p.target_per_hour !== null && qty < p.target_per_hour
                  return (
                    <td
                      key={h}
                      className={`border-t border-navy-3 px-2 py-2 text-right ${h === currentHour ? 'bg-navy-2 font-bold' : ''} ${
                        below ? 'text-sun' : future ? 'text-navy-3' : ''
                      }`}
                    >
                      {future && qty === 0 ? '·' : below ? `▼${num(qty)}` : num(qty)}
                    </td>
                  )
                })}
                <td className="border-t border-navy-3 py-2 pl-4 text-right font-bold">{num(p.total_qty)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="mt-2 text-base text-navy-4">
        <span className="font-semibold text-sun">▼</span> di bawah target jam itu (dihitung sejak scan pertama hari
        ini). Kolom terang adalah jam sekarang.
      </p>
    </section>
  )
}
