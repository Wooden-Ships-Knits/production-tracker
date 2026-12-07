import type { ReportGroup } from '../../lib/api.ts'
import { num } from '../../lib/format.ts'

/** Received at the warehouse against the kanban qty, one labelled meter per group. */
export default function GroupMeters({
  title,
  rows,
  nameOf = (key) => key,
}: {
  title: string
  rows: ReportGroup[]
  nameOf?: (key: string) => string
}) {
  const id = `${title.replace(/\W+/g, '-').toLowerCase()}-title`
  return (
    <section aria-labelledby={id} className="min-w-0">
      <h2 id={id} className="font-display text-3xl font-semibold">
        {title}
      </h2>
      {rows.length === 0 ? (
        <p className="mt-2 text-muted">Tidak ada data.</p>
      ) : (
        <ul className="mt-2">
          {rows.map((row) => {
            const pct = row.kanban_qty ? Math.min(100, (row.received_qty / row.kanban_qty) * 100) : 0
            return (
              // Phone: name and % on one line, the meter under it. Wider: one row per group.
              <li
                key={row.key}
                className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1 border-t border-line py-2 sm:grid-cols-[minmax(7rem,1.2fr)_minmax(6rem,2fr)_auto_4rem]"
              >
                <span className="font-semibold">{nameOf(row.key)}</span>
                <span className="order-last col-span-2 block h-3 rounded-sm bg-blue-soft sm:order-none sm:col-span-1" aria-hidden="true">
                  <span className="block h-3 rounded-r-[4px] bg-blue" style={{ width: `${pct}%` }} />
                </span>
                <span className="hidden text-right whitespace-nowrap tabular-nums sm:block">
                  {num(row.received_qty)} <span className="text-muted">/ {num(row.kanban_qty)} pcs</span>
                </span>
                <span className="text-right font-semibold tabular-nums">{row.received_pct}%</span>
                <span className="order-last col-span-2 flex flex-wrap items-center gap-x-3 text-sm sm:col-span-4 sm:justify-end">
                  <span className="text-muted tabular-nums sm:hidden">
                    {num(row.received_qty)} dari {num(row.kanban_qty)} pcs
                  </span>
                  {row.partial > 0 && (
                    <span className="rounded-md bg-sun-soft px-2 py-0.5 font-semibold whitespace-nowrap text-navy">
                      ◐ {num(row.partial)} belum lengkap
                    </span>
                  )}
                </span>
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}
