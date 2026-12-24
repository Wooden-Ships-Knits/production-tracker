import ExportButton from '../../components/ExportButton.tsx'
import { panelThead } from '../../components/panel.ts'
import type { OutputHourly, OutputProcess } from '../../lib/api.ts'
import { excelFileName, factoryToday, sheet } from '../../lib/excel.ts'
import DashboardCard from './DashboardCard.tsx'
import { hourLabel, num } from './format.ts'

// Closer than other tables' cells: fifteen columns in half the page.
const cell = 'px-1.5 py-2'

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
export default function HourlyBoard({
  output,
  currentHour,
  words,
}: {
  output: OutputHourly
  currentHour: number
  /** A process's word of the floor (Rajut), per code. */
  words: Record<string, string>
}) {
  // Hours before the line's first scan today are not "below target": the line had not started.
  const active = output.processes.flatMap((p) => Object.keys(p.by_hour).map(Number))
  const firstActiveHour = active.length ? Math.min(...active) : currentHour
  return (
    <DashboardCard
      title="Output per jam hari ini"
      aside={
        <ExportButton
          fileName={excelFileName(['Dashboard line', 'Output per jam', output.line && `Line ${output.line}`], factoryToday())}
          sheets={() => [hourlySheet(output, currentHour)]}
          disabled={output.processes.length === 0}
        />
      }
    >
      <div className="flex-1 overflow-x-auto">
        <table className="w-full border-collapse text-body tabular-nums">
          <thead className={panelThead}>
            <tr className="text-body-sm text-muted">
              <th scope="col" className={`${cell} text-left font-semibold`}>
                Proses
              </th>
              <th scope="col" className={`${cell} text-right font-semibold whitespace-nowrap`}>
                Target/jam
              </th>
              {output.hours.map((h) => (
                <th
                  key={h}
                  scope="col"
                  aria-current={h === currentHour ? 'time' : undefined}
                  className={`${cell} text-right font-semibold ${h === currentHour ? 'bg-blue text-paper' : ''}`}
                >
                  {hourLabel(h)}
                </th>
              ))}
              <th scope="col" className={`${cell} text-right font-semibold`}>
                Total
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {output.processes.map((p) => (
              <tr key={p.process_code}>
                <th scope="row" className={`${cell} text-left font-semibold whitespace-nowrap`}>
                  {words[p.process_code] ?? p.name}
                </th>
                <td className={`${cell} text-right text-muted`}>{p.target_per_hour !== null ? num(p.target_per_hour) : '–'}</td>
                {output.hours.map((h) => {
                  const qty = p.by_hour[String(h)] ?? 0
                  const past = h < currentHour
                  const future = h > currentHour
                  const below = past && h >= firstActiveHour && p.target_per_hour !== null && qty < p.target_per_hour
                  return (
                    <td
                      key={h}
                      className={`${cell} text-right ${h === currentHour ? 'bg-blue-soft font-bold' : ''} ${
                        below ? 'font-semibold text-sun-ink' : future ? 'text-line-strong' : qty === 0 ? 'text-muted' : ''
                      }`}
                    >
                      {future && qty === 0 ? '·' : below ? `▼${num(qty)}` : num(qty)}
                    </td>
                  )
                })}
                <td className={`${cell} text-right font-bold`}>{num(p.total_qty)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="border-t border-line px-5 py-2 text-body-sm text-muted">
        <span className="font-semibold text-sun-ink">▼</span> di bawah target jam itu, dihitung sejak scan pertama hari ini.
      </p>
    </DashboardCard>
  )
}
