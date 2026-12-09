import type { CollectionRow, CollectionSummary, StageSummary } from '../../lib/api.ts'
import { num } from './format.ts'

function Bar({ value, total }: { value: number; total: number }) {
  const pct = total > 0 ? Math.round((value / total) * 100) : 0
  return (
    <span className="block h-2 w-full rounded-full bg-subtle" aria-hidden="true">
      <span className="block h-2 rounded-full bg-blue" style={{ width: `${pct}%` }} />
    </span>
  )
}

function Row({ row, strong = false }: { row: CollectionRow; strong?: boolean }) {
  const cell = `py-1.5 text-right tabular-nums ${strong ? 'font-bold' : ''}`
  return (
    <tr className="border-t border-line">
      <th scope="row" className={`py-1.5 pr-3 text-left ${strong ? 'font-bold' : 'font-medium'}`}>
        {row.key === 'TOTAL' ? 'Total' : row.key}
      </th>
      <td className={cell}>{num(row.total_qty)}</td>
      <td className={cell}>{num(row.queue_qty)}</td>
      <td className={cell}>{num(row.qc_final_qty)}</td>
      <td className={cell}>{num(row.done_qty)}</td>
      <td className="w-36 py-1.5 pl-4">
        <span className="flex items-center gap-2">
          <Bar value={row.done_qty} total={row.total_qty} />
          <span className="w-12 text-right tabular-nums">{row.completion_pct}%</span>
        </span>
      </td>
    </tr>
  )
}

/** Same numbers as the F27 "Grid to PB" summary, computed from the scans. */
export default function RepSummary({
  season,
  sweaters,
  swatches,
}: {
  season: string
  sweaters: CollectionSummary | null
  swatches: StageSummary | null
}) {
  return (
    <section aria-labelledby="rep-title" className="min-w-0 rounded-xl border border-line bg-paper p-5 shadow-sm">
      <h2 id="rep-title" className="font-display text-3xl font-bold">
        Rep sample {season}
      </h2>
      {sweaters && sweaters.rows.length > 0 ? (
        <table className="mt-3 w-full text-base">
          <caption className="pb-1 text-left text-base text-muted">Sweater per koleksi (pcs)</caption>
          <thead>
            <tr className="text-base text-muted">
              <th scope="col" className="py-1 text-left font-medium">
                Koleksi
              </th>
              <th scope="col" className="py-1 text-right font-medium">
                Total
              </th>
              <th scope="col" className="py-1 text-right font-medium">
                Antre
              </th>
              <th scope="col" className="py-1 text-right font-medium">
                QC Final
              </th>
              <th scope="col" className="py-1 text-right font-medium">
                Selesai
              </th>
              <th scope="col" className="py-1 pl-4 text-left font-medium">
                Selesai %
              </th>
            </tr>
          </thead>
          <tbody>
            {sweaters.rows.map((row) => (
              <Row key={row.key} row={row} />
            ))}
            <Row row={sweaters.total} strong />
          </tbody>
        </table>
      ) : (
        <p className="mt-3 text-lg text-muted">Belum ada sweater rep sample {season}.</p>
      )}
      {swatches && swatches.total.total_qty > 0 && (
        <div className="mt-5">
          <p className="text-base text-muted">Hanging swatch per tahap, dari {num(swatches.total.total_qty)} pcs</p>
          <ol className="mt-2 grid gap-1">
            {swatches.stages.map((stage) => {
              const count = swatches.total.stages[stage.process_code] ?? { done: 0, not_yet: 0 }
              return (
                <li key={stage.process_code} className="grid grid-cols-[9rem_1fr_6.5rem] items-center gap-3 text-base">
                  <span className="truncate">{stage.label}</span>
                  <Bar value={count.done} total={swatches.total.total_qty} />
                  <span className="text-right tabular-nums">
                    {num(count.done)} <span className="text-muted">selesai</span>
                  </span>
                </li>
              )
            })}
          </ol>
        </div>
      )}
    </section>
  )
}
