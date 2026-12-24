import type { WipLineQueue, WipProcess } from '../../lib/api.ts'
import { cellX, panelThead } from '../../components/panel.ts'
import DashboardCard from './DashboardCard.tsx'
import { num } from './format.ts'
import { heldText, lineColumns, lineName } from './queueText.ts'

const th = `${cellX} py-2.5 text-body-sm font-semibold text-muted whitespace-nowrap`

/** Bottleneck per line (the user, 2026-12-24: "aku juga ingin tau line2 mana aja yg bottleneck"): every line with
 * what waits at each process, its longest queue amber and in words, the worst line on top. A number opens its jobs. In a narrow
 * card the words stand under the line's name, so they are read without scrolling. */
export default function LineQueues({
  lines,
  processes,
  onOpen,
}: {
  lines: WipLineQueue[]
  processes: WipProcess[]
  onOpen: (p: WipProcess, line: string | null) => void
}) {
  const columns = lineColumns(processes)
  return (
    <DashboardCard title="Bottleneck per line" aside={<span className="text-body-sm text-muted">Antrean terpanjang di atas</span>}>
      <div className="@container">
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-body">
            <thead className={panelThead}>
              <tr>
                <th scope="col" className={`${th} text-left`}>
                  Line
                </th>
                {columns.map((p) => (
                  <th key={p.process_code} scope="col" className={`${th} text-right`}>
                    {p.waiting_kind === 'to_st5' ? 'Menunggu ST5' : p.word}
                  </th>
                ))}
                <th scope="col" className={`${th} pl-6 text-left @max-xl:hidden`}>
                  Tertahan di
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {lines.map((row) => (
                <tr key={row.line ?? ''}>
                  <th scope="row" className={`${cellX} py-1 text-left font-semibold whitespace-nowrap`}>
                    {lineName(row.line)}
                    <span className={`block text-body-sm @xl:hidden ${row.bottleneck ? 'text-sun-ink' : 'font-normal text-muted'}`}>
                      {heldText(row, processes)}
                    </span>
                  </th>
                  {columns.map((p) => {
                    const pcs = row.waiting[p.process_code] ?? 0
                    const worst = row.bottleneck === p.process_code
                    return (
                      <td key={p.process_code} className={`py-1 text-right tabular-nums ${worst ? 'bg-sun-soft' : ''}`}>
                        {pcs > 0 ? (
                          <button
                            type="button"
                            onClick={() => onOpen(p, row.line)}
                            aria-label={`${lineName(row.line)}, ${p.word}: ${num(pcs)} pcs, lihat barangnya`}
                            className={`h-8 min-w-10 rounded-md px-2.5 text-right hover:bg-blue-soft hover:text-blue ${worst ? 'font-bold text-sun-ink' : ''}`}
                          >
                            {num(pcs)}
                          </button>
                        ) : (
                          <span className="inline-block h-8 px-2.5 leading-8 text-muted">0</span>
                        )}
                      </td>
                    )
                  })}
                  <td className={`${cellX} pl-6 whitespace-nowrap @max-xl:hidden ${row.bottleneck ? 'font-semibold text-sun-ink' : 'text-muted'}`}>
                    {heldText(row, processes)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </DashboardCard>
  )
}
