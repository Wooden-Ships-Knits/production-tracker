import type { ReactNode } from 'react'
import { panelThead } from '../../components/panel.ts'
import type { WipJob, WipProcess } from '../../lib/api.ts'
import { shortSo } from '../../lib/format.ts'
import { partCells, partName, type PartCell, type PartTotal } from '../../lib/parts.ts'
import { containerDay } from '../../lib/shipping.ts'
import { StockText } from '../scan/ShipInfo.tsx'
import { num } from './format.ts'
import { hariText, lineName, waitedLong, waitedText } from './queueText.ts'

// Padding per cell, not by first / last child: the second header row starts at the first part.
const x = 'px-2.5'
const first = 'sticky left-0 pl-5 pr-2.5'
const last = 'pl-2.5 pr-5 text-right'
const th = 'border-b border-line py-2.5 align-bottom text-body-sm font-semibold whitespace-nowrap'
// The line on top of a row: under it, the next row's pinned cell covered it on some rows.
const wrapTd = 'border-t border-line py-2.5'
const td = `${wrapTd} whitespace-nowrap`

const Pieces = ({ qty }: { qty: number }) =>
  qty > 0 ? <span className="font-semibold">{num(qty)}</span> : <span className="text-muted">–</span>

/** Account, Stock? and FCL / AIR in one line, as on /st5: "WH0 · ASAP · FCL", an FCL order's container under it. */
function JobInfo({ job }: { job: WipJob }) {
  const container = containerDay(job.shipping, job.est_shipment)
  const facts: ReactNode[] = []
  if (job.account) facts.push(<span key="account">{job.account}</span>)
  if (job.stock) facts.push(<StockText key="stock" stock={job.stock} />)
  if (job.shipping) facts.push(<span key="shipping">{job.shipping}</span>)
  if (facts.length === 0) return <>–</>
  return (
    <>
      <span className="block">{facts.flatMap((fact, i) => (i > 0 ? [' · ', fact] : [fact]))}</span>
      {container && (
        <span className="block text-body-sm" title={`Est. Shipment di Salesforce: ${job.est_shipment}`}>
          Container {container}
        </span>
      )}
    </>
  )
}

/** How far a job's part is: "✓ 8/8", "▲ 0/8" on amber (its other parts wait for this one), "–" when the style has no
 * such part. */
function PartTd({ cell, qty }: { cell: PartCell | undefined; qty: number }) {
  const base = `${td} px-1.5 text-center tabular-nums`
  if (!cell) return <td className={`${base} text-muted`}>–</td>
  const count = `${num(cell.done)}/${num(qty)}`
  if (cell.state === 'done') {
    return (
      <td className={`${base} text-kale-ink`}>
        <span aria-hidden="true">✓</span> {count}
        <span className="sr-only"> selesai</span>
      </td>
    )
  }
  const held = cell.state === 'held'
  const begun = cell.done > 0 || cell.working > 0
  return (
    <td className={`${base} ${held ? 'bg-sun-soft text-sun-ink' : begun ? '' : 'text-muted'}`}>
      <span className={`block ${held || begun ? 'font-semibold' : ''}`}>
        {held && <span aria-hidden="true">▲ </span>}
        {count}
        {held && <span className="sr-only"> ditunggu</span>}
      </span>
      {cell.working > 0 && <span className={`block text-body-sm ${held ? '' : 'text-muted'}`}>{num(cell.working)} dikerjakan</span>}
    </td>
  )
}

/** A part's column title: its pieces done of all the jobs in the list, as a bar too. */
function PartTh({ total, marks }: { total: PartTotal; marks: boolean }) {
  const { done, mostHeld } = total
  return (
    <th scope="col" className={`w-30 min-w-30 border-b border-line px-1.5 py-2.5 align-bottom text-center text-body-sm font-semibold ${mostHeld ? 'text-sun-ink' : ''}`}>
      <span className="block">{partName(total.part)}</span>
      <span className={`block tabular-nums ${mostHeld ? '' : 'text-muted'}`}>
        {num(done)}/{num(total.total)}
      </span>
      <span className="mt-1.5 block h-1 overflow-hidden rounded-full bg-line" aria-hidden="true">
        <span className={`block h-full ${mostHeld ? 'bg-sun' : 'bg-blue'}`} style={{ width: `${(done / total.total) * 100}%` }} />
      </span>
      {/* Kept on every column while one has it, so the bars stay level. */}
      {marks && <span className={`mt-1 block whitespace-nowrap ${mostHeld ? '' : 'invisible'}`}>▲ paling ditunggu</span>}
    </th>
  )
}

/** The jobs at a process, one per row (Stitch's "Pilihan A", the user, 2026-12-24: the parts under each row were "berantakan"):
 * what it is, its account, Stock? and shipping, line and HARI. Where the process's cards name parts (Rajut: badan depan,
 * lengan, …) a column per part and the pieces with every part ("Jadi"); else its waiting and working pieces. */
export default function QueueTable({
  process,
  rows,
  totals,
  now,
}: {
  process: WipProcess
  rows: readonly WipJob[]
  /** The part columns; none for a process without parts. */
  totals: readonly PartTotal[]
  now: Date
}) {
  const parts = totals.length > 0
  const works = process.waiting_kind !== 'to_st5' // nobody works on a piece at ST5
  const queue = process.waiting_kind === 'queue'
  const rowSpan = parts ? 2 : undefined
  const marks = totals.some((t) => t.mostHeld)
  const waited = (r: WipJob) => (waitedLong(r.waiting_since, now) ? 'font-semibold text-sun-ink' : '')
  return (
    <table className="w-full border-separate border-spacing-0 text-body">
      <thead className={`${panelThead} sticky top-0 z-20`}>
        <tr className="text-left text-muted">
          <th scope="col" rowSpan={rowSpan} className={`${th} ${first} z-10 bg-snow`}>
            Barang
          </th>
          <th scope="col" rowSpan={rowSpan} className={`${th} ${x}`}>
            Info
          </th>
          <th scope="col" rowSpan={rowSpan} className={`${th} ${x}`}>
            Line
          </th>
          <th scope="col" rowSpan={rowSpan} className={`${th} ${x}`}>
            HARI
          </th>
          {parts ? (
            <>
              {queue && (
                <th scope="col" rowSpan={2} className={`${th} ${x} text-right`}>
                  Menunggu
                </th>
              )}
              <th scope="colgroup" colSpan={totals.length} className={`${th} ${x} text-center text-ink`}>
                Bagian
              </th>
              <th scope="col" rowSpan={2} className={`${th} ${last}`}>
                Jadi
              </th>
            </>
          ) : (
            <>
              <th scope="col" className={`${th} ${x}`}>
                Lama menunggu
              </th>
              <th scope="col" className={`${th} ${x} text-right`}>
                {process.waiting_kind === 'not_started' ? 'Belum mulai' : 'Menunggu'}
              </th>
              {works && (
                <th scope="col" className={`${th} ${x} text-right`}>
                  Dikerjakan
                </th>
              )}
              <th scope="col" className={`${th} ${last}`}>
                Qty
              </th>
            </>
          )}
        </tr>
        {parts && (
          <tr>
            {totals.map((t) => (
              <PartTh key={t.part} total={t} marks={marks} />
            ))}
          </tr>
        )}
      </thead>
      <tbody className="[&>tr:first-child>*]:border-t-0">
        {rows.map((r) => {
          const cells = parts ? partCells(r.by_part, r.qty) : null
          return (
            <tr key={r.barcode}>
              <th scope="row" className={`${td} ${first} z-10 bg-paper text-left font-normal max-sm:max-w-36 max-sm:min-w-36 max-sm:whitespace-normal`}>
                <span className="block font-semibold">{r.style ?? r.barcode}</span>
                <span className="block text-body-sm text-muted" title={r.so_number ?? undefined}>
                  {[r.color, r.size, r.so_number && `SO ${shortSo(r.so_number)}`].filter(Boolean).join(' · ')}
                </span>
              </th>
              <td className={`${wrapTd} ${x} min-w-36 text-muted`}>
                <JobInfo job={r} />
              </td>
              <td className={`${td} ${x}`}>{lineName(r.line)}</td>
              <td className={`${td} ${x} text-muted`}>{hariText(r.target_date, now)}</td>
              {cells ? (
                <>
                  {queue && (
                    <td className={`${td} ${x} text-right tabular-nums`}>
                      <Pieces qty={r.waiting_qty} />
                      {r.waiting_since && <span className={`block text-body-sm ${waited(r) || 'text-muted'}`}>{waitedText(r.waiting_since, now)}</span>}
                    </td>
                  )}
                  {cells.size > 0 ? (
                    totals.map((t) => <PartTd key={t.part} cell={cells.get(t.part)} qty={r.qty} />)
                  ) : (
                    <td colSpan={totals.length} className={`${td} ${x} text-center text-muted`}>
                      Tanpa rincian bagian{r.in_progress_qty > 0 && `, ${num(r.in_progress_qty)} dikerjakan`}
                    </td>
                  )}
                  <td className={`${td} ${last} font-semibold tabular-nums`}>
                    {num(r.done_qty)}/{num(r.qty)}
                  </td>
                </>
              ) : (
                <>
                  <td className={`${td} ${x} ${waited(r)}`}>{waitedText(r.waiting_since, now)}</td>
                  <td className={`${td} ${x} text-right tabular-nums`}>
                    <Pieces qty={r.waiting_qty} />
                  </td>
                  {works && (
                    <td className={`${td} ${x} text-right tabular-nums`}>
                      <Pieces qty={r.in_progress_qty} />
                    </td>
                  )}
                  <td className={`${td} ${last} text-muted tabular-nums`}>{num(r.qty)}</td>
                </>
              )}
            </tr>
          )
        })}
      </tbody>
    </table>
  )
}

/** What the part cells say, in the grey band under the rows. */
export const PartLegend = () => (
  <p className="flex shrink-0 flex-wrap gap-x-6 gap-y-1 border-t border-line bg-snow px-5 py-2.5 text-body-sm text-muted">
    <span>
      <span className="text-kale-ink">✓</span> selesai
    </span>
    <span>
      <span className="font-semibold text-sun-ink">▲ ditunggu</span>: bagian lain sudah lebih jauh, bagian ini belum
    </span>
    <span>
      <span className="font-semibold text-ink">Jadi</span>: semua bagiannya selesai
    </span>
  </p>
)
