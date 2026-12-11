import ExportButton from '../../components/ExportButton.tsx'
import { cellX, panel, panelBody, panelHeader, panelThead } from '../../components/panel.ts'
import type { OutputHourly, OutputProcess } from '../../lib/api.ts'
import { excelFileName, factoryToday, sheet } from '../../lib/excel.ts'
import { hourLabel, num } from './format.ts'

/** The board as a sheet: per process the target, the pieces of each hour (blank for hours still to
 * come, as on screen) and the day's total. */
function hourlySheet(output: OutputHourly, currentHour: number) {
  return sheet<OutputProcess>(
    'Output per jam',
    [
      { header: 'Proses', value: (p) => p.name },
      { header: 'Target per jam', value: (p) => p.target_per_hour, kind: 'number' },
      ...output.hours.map((h) => ({
        header: `${hourLabel(h)}:00`,
        value: (p: OutputProcess) => {
          const qty = p.by_hour[String(h)] ?? 0
          return h > currentHour && qty === 0 ? null : qty
        },
        kind: 'number' as const,
      })),
      { header: 'Total', value: (p) => p.total_qty, kind: 'number' },
    ],
    output.processes,
  )
}

/** Hour-by-hour production board: SELESAI per process per hour against the hourly target. */
export default function HourlyBoard({ output, currentHour }: { output: OutputHourly; currentHour: number }) {
  // Hours before the line's first scan today are not "below target": the line had not started.
  const active = output.processes.flatMap((p) => Object.keys(p.by_hour).map(Number))
  const firstActiveHour = active.length ? Math.min(...active) : currentHour
  return (
    <section aria-labelledby="hourly-title" className={panel}>
      <header className={panelHeader}>
        <h2 id="hourly-title" className="font-display text-3xl font-bold">
          Output per jam hari ini
        </h2>
        <ExportButton
          fileName={excelFileName(['Dashboard line', 'Output per jam', output.line && `Line ${output.line}`], factoryToday())}
          sheets={() => [hourlySheet(output, currentHour)]}
          disabled={output.processes.length === 0}
        />
      </header>
      <div className="overflow-x-auto">
        <table className="w-full border-separate border-spacing-0 text-lg tabular-nums">
          <thead className={panelThead}>
            <tr className="text-left text-base text-muted">
              <th scope="col" className={`${cellX} py-2 font-medium`}>
                Proses
              </th>
              <th scope="col" className={`${cellX} py-2 font-medium`}>
                Target
              </th>
              {output.hours.map((h) => (
                <th
                  key={h}
                  scope="col"
                  className={`${cellX} py-2 text-right font-medium ${h === currentHour ? 'rounded-t-lg bg-blue text-paper' : ''}`}
                >
                  {hourLabel(h)}
                </th>
              ))}
              <th scope="col" className={`${cellX} py-2 text-right font-medium`}>
                Total
              </th>
            </tr>
          </thead>
          <tbody>
            {output.processes.map((p) => (
              <tr key={p.process_code} className="border-t border-line">
                <th scope="row" className={`border-t border-line ${cellX} py-2 text-left font-display text-2xl font-semibold`}>
                  {p.name}
                </th>
                <td className={`border-t border-line ${cellX} py-2 text-muted`}>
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
                      className={`border-t border-line ${cellX} py-2 text-right ${h === currentHour ? 'bg-blue-soft font-bold' : ''} ${
                        below ? 'text-sun-ink' : future ? 'text-line-strong' : ''
                      }`}
                    >
                      {future && qty === 0 ? '·' : below ? `▼${num(qty)}` : num(qty)}
                    </td>
                  )
                })}
                <td className={`border-t border-line ${cellX} py-2 text-right font-bold`}>{num(p.total_qty)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className={`${panelBody} border-t border-line text-base text-muted`}>
        <span className="font-semibold text-sun-ink">▼</span> di bawah target jam itu (dihitung sejak scan pertama hari
        ini). Kolom terang adalah jam sekarang.
      </p>
    </section>
  )
}
