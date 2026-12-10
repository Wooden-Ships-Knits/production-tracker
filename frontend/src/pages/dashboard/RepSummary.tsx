import ExportButton from '../../components/ExportButton.tsx'
import type { CollectionRow, CollectionSummary, StageInfo, StageSummary } from '../../lib/api.ts'
import { excelFileName, factoryToday, sheet, type ExcelSheet } from '../../lib/excel.ts'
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

/** The block as a workbook: the sweater table (with its Total row) and the swatch steps, each only
 * when the screen shows it. */
function repSheets(sweaters: CollectionSummary | null, swatches: StageSummary | null): ExcelSheet[] {
  const sheets: ExcelSheet[] = []
  if (sweaters && sweaters.rows.length > 0) {
    sheets.push(
      sheet<CollectionRow>(
        'Sweater per koleksi',
        [
          { header: 'Koleksi', value: (r) => (r.key === 'TOTAL' ? 'Total' : r.key) },
          { header: 'Total', value: (r) => r.total_qty, kind: 'number' },
          { header: 'Antre', value: (r) => r.queue_qty, kind: 'number' },
          { header: 'QC Final', value: (r) => r.qc_final_qty, kind: 'number' },
          { header: 'Selesai', value: (r) => r.done_qty, kind: 'number' },
          { header: 'Selesai %', value: (r) => r.completion_pct, kind: 'number' },
        ],
        [...sweaters.rows, sweaters.total],
      ),
    )
  }
  if (swatches && swatches.total.total_qty > 0) {
    const count = (s: StageInfo) => swatches.total.stages[s.process_code] ?? { done: 0, not_yet: 0 }
    sheets.push(
      sheet<StageInfo>(
        'Swatch per tahap',
        [
          { header: 'Tahap', value: (s) => s.label },
          { header: 'Selesai', value: (s) => count(s).done, kind: 'number' },
          { header: 'Belum selesai', value: (s) => count(s).not_yet, kind: 'number' },
        ],
        swatches.stages,
      ),
    )
  }
  return sheets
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
  const hasSweaters = Boolean(sweaters && sweaters.rows.length > 0)
  const hasSwatches = Boolean(swatches && swatches.total.total_qty > 0)
  // The summaries echo their filters, so the file names the line the TV shows.
  const line = sweaters?.filters.line ?? swatches?.filters.line
  return (
    <section aria-labelledby="rep-title" className="min-w-0 rounded-xl border border-line bg-paper p-5 shadow-md">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <h2 id="rep-title" className="font-display text-3xl font-bold">
          Rep sample {season}
        </h2>
        <ExportButton
          fileName={excelFileName(
            ['Dashboard line', 'Rep sample', line && `Line ${line}`, season && `Season ${season}`],
            factoryToday(),
          )}
          sheets={() => repSheets(sweaters, swatches)}
          disabled={!hasSweaters && !hasSwatches}
        />
      </div>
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
