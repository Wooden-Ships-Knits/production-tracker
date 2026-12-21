import { useState } from 'react'
import type { ProblemKind, ProductionProblem } from '../../lib/api.ts'
import { dayTime } from '../../lib/format.ts'
import { idNumber } from '../../lib/intl.ts'
import ItemDetailSheet, { type DetailSubject } from '../log/ItemDetailSheet.tsx'
import { PROBLEM_LABEL, subjectOf } from './format.ts'

/** How many lines show before "Tampilkan semua". */
const FIRST = 8

/** The headline's count per kind, in PROBLEM_LABEL's order: "2 selisih kirim, 1 ditahan di ST5". */
function kindsText(problems: ProductionProblem[]): string {
  const count = new Map<ProblemKind, number>()
  for (const p of problems) count.set(p.kind, (count.get(p.kind) ?? 0) + 1)
  return (Object.keys(PROBLEM_LABEL) as ProblemKind[])
    .filter((k) => count.has(k))
    .map((k) => `${idNumber(count.get(k) ?? 0)} ${PROBLEM_LABEL[k].charAt(0).toLowerCase()}${PROBLEM_LABEL[k].slice(1)}`)
    .join(', ')
}

/** Realtime's problems as an alert under the title (the user, 2026-12-21: like the wholesale dashboard's
 * overdue orders; it was a table under Per SO): a headline in red, then one line per job, its SO (or barcode)
 * a link that opens the job with its transactions (log/ItemDetailSheet.tsx), where the receipt without a send
 * or the held tag is. `detail` = a session that may read /api/log (not a TV on a read key): without it the SO
 * is plain text. Nothing to show = no alert. */
export default function ProblemList({ problems, detail }: { problems: ProductionProblem[]; detail: boolean }) {
  const [open, setOpen] = useState<DetailSubject | null>(null)
  const [all, setAll] = useState(false)
  if (problems.length === 0) return null
  const shown = all ? problems : problems.slice(0, FIRST)
  return (
    <section id="masalah" aria-label="Masalah" className="rounded-xl border border-red/30 bg-red-soft px-5 py-4">
      <p className="font-semibold text-red">
        <span aria-hidden="true">! </span>
        {idNumber(problems.length)} job perlu diperhatikan: {kindsText(problems)}.{detail ? ' Klik SO untuk lihat transaksinya.' : ''}
      </p>
      <ul className="mt-2 grid gap-1.5 text-body">
        {shown.map((p) => {
          const name = p.so_number ?? p.barcode
          return (
            <li key={`${p.kind}|${p.barcode}|${p.so_number ?? ''}`} className="text-ink">
              {detail ? (
                <button
                  type="button"
                  className="font-semibold text-blue hover:underline"
                  title={`Detail ${p.barcode}`}
                  onClick={() => setOpen(subjectOf(p))}
                >
                  {name}
                </button>
              ) : (
                <span className="font-semibold">{name}</span>
              )}
              {' · '}
              {p.product}
              {p.line ? ` · ${p.line}` : ''}
              {' · '}
              <span className="font-semibold">{PROBLEM_LABEL[p.kind]}</span>, {p.text}
              {p.since && <span className="text-muted"> · sejak {dayTime(p.since)}</span>}
            </li>
          )
        })}
      </ul>
      {problems.length > FIRST && (
        <button type="button" className="mt-2 text-body font-semibold text-blue hover:underline" onClick={() => setAll(!all)}>
          {all ? 'Tampilkan lebih sedikit' : `Tampilkan semua (${idNumber(problems.length)})`}
        </button>
      )}
      {open && <ItemDetailSheet subject={open} onClose={() => setOpen(null)} />}
    </section>
  )
}
