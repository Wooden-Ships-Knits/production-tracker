import { forwardRef, useState } from 'react'
import type { ProductionProblem } from '../../lib/api.ts'
import { dayTime, shortSo } from '../../lib/format.ts'
import { idNumber } from '../../lib/intl.ts'
import { cellX, panelThead } from '../../components/panel.ts'
import { usePagination } from '../../components/usePagination.tsx'
import { Card } from '../report/Card.tsx'
import ItemDetailSheet, { type DetailSubject } from '../log/ItemDetailSheet.tsx'
import { PROBLEM_LABEL, subjectOf } from './format.ts'

const th = `${cellX} py-2 font-semibold whitespace-nowrap`
const td = `border-b border-line ${cellX} py-2`

/** Realtime's problems (the user, 2026-12-21: the Masalah card said 3 and showed none; "saat di klik mengarah
 * ke masalah tersebut"): the Masalah card scrolls here, and Detail on a row opens the job with its transactions
 * (log/ItemDetailSheet.tsx), where the receipt without a send or the held tag is. `detail` = a session that may
 * read /api/log (not a TV on a read key). */
const ProblemList = forwardRef<HTMLElement, { problems: ProductionProblem[]; detail: boolean; resetKey: string }>(
  function ProblemList({ problems, detail, resetKey }, ref) {
    const [open, setOpen] = useState<DetailSubject | null>(null)
    const paged = usePagination(problems, resetKey)
    return (
      <section ref={ref} id="masalah" tabIndex={-1} className="scroll-mt-4 outline-none">
        <Card title="Masalah" note={<span className="text-body-sm text-muted">{idNumber(problems.length)} job</span>}>
          <div ref={paged.top} className="overflow-auto">
            <table className="w-full border-collapse text-body-sm">
              <thead className={panelThead}>
                <tr className="text-left text-muted">
                  <th className={th}>Jenis</th>
                  <th className={th}>SO</th>
                  <th className={th}>Line</th>
                  <th className={th}>Produk</th>
                  <th className={th}>Barcode</th>
                  <th className={`${th} text-right`}>Qty</th>
                  <th className={th}>Keterangan</th>
                  <th className={th}>Sejak</th>
                  {detail && <th className={th} />}
                </tr>
              </thead>
              <tbody>
                {paged.rows.map((p) => (
                  <tr key={`${p.kind}|${p.barcode}|${p.so_number ?? ''}`} className="align-middle">
                    <td className={`${td} font-semibold whitespace-nowrap text-sun-ink`}>
                      <span aria-hidden="true">! </span>
                      {PROBLEM_LABEL[p.kind]}
                    </td>
                    <td className={`${td} whitespace-nowrap`} title={p.so_number ?? undefined}>
                      {shortSo(p.so_number) ?? '–'}
                    </td>
                    <td className={`${td} whitespace-nowrap`}>{p.line ?? '–'}</td>
                    <td className={td}>{p.product}</td>
                    <td className={`${td} tabular-nums whitespace-nowrap`}>{p.barcode}</td>
                    <td className={`${td} text-right tabular-nums`}>{idNumber(p.qty)}</td>
                    <td className={td}>{p.text}</td>
                    <td className={`${td} whitespace-nowrap text-muted`}>{p.since ? dayTime(p.since) : '–'}</td>
                    {detail && (
                      <td className={`${td} text-right`}>
                        <button
                          type="button"
                          className="h-8 rounded-lg border border-line bg-paper px-3 text-body-sm font-semibold text-blue hover:border-blue"
                          onClick={() => setOpen(subjectOf(p))}
                        >
                          Detail
                        </button>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {paged.pager}
        </Card>
        {open && <ItemDetailSheet subject={open} onClose={() => setOpen(null)} />}
      </section>
    )
  },
)

export default ProblemList
