import type { WipJob } from '../../lib/api.ts'
import { partChips, partName, type PartChip, type PartTotal } from '../../lib/parts.ts'
import { num } from './format.ts'

const CHIP: Record<PartChip['state'], { glyph: string; tone: string }> = {
  done: { glyph: '✓ ', tone: 'border-transparent bg-kale-soft text-kale-ink' },
  behind: { glyph: '▲ ', tone: 'border-transparent bg-sun-soft font-semibold text-sun-ink' },
  open: { glyph: '', tone: 'border-line text-ink' },
}

/** One job's parts at the process under its row: "✓ Badan depan 5/5", "▲ Lengan 0/5" (the others wait for it). */
export function PartChips({ job }: { job: WipJob }) {
  return (
    <ul aria-label="Per bagian" className="flex flex-wrap gap-1.5">
      {partChips(job.by_part, job.qty).map((c) => (
        <li key={c.part} className={`rounded-md border px-2 py-0.5 text-body-sm whitespace-nowrap tabular-nums ${CHIP[c.state].tone}`}>
          {CHIP[c.state].glyph}
          {c.text}
        </li>
      ))}
    </ul>
  )
}

const Count = ({ value, label }: { value: number; label: string }) => (
  <span className={value === 0 ? 'text-muted' : ''}>
    <span className="font-semibold">{num(value)}</span> {label}
  </span>
)

/** Every part of the process added up over its jobs, over their list (the user, 2026-12-24: "aku ingin semua proses2
 * sub part itu muncul semua as detailed data dari mainnya"). */
export default function PartSummary({ totals }: { totals: readonly PartTotal[] }) {
  return (
    <section aria-label="Per bagian" className="sticky left-0 border-b border-line px-5 pt-3 pb-4">
      <h3 className="flex flex-wrap items-baseline gap-x-3 font-display text-h4">
        Per bagian
        <span className="font-sans text-body-sm font-normal text-muted">▲ ditunggu: bagian lain sudah selesai, bagian ini belum</span>
      </h3>
      <ul className="mt-2 grid grid-cols-[repeat(auto-fill,minmax(16rem,1fr))] gap-2">
        {totals.map((t) => {
          const all = t.waiting + t.working + t.done
          return (
            <li key={t.part} className="rounded-lg border border-line px-3 py-2 tabular-nums">
              <span className="flex flex-wrap items-baseline justify-between gap-x-2">
                <span className="text-body-lg font-semibold">{partName(t.part)}</span>
                {t.behind > 0 && <span className="text-body-sm font-semibold whitespace-nowrap text-sun-ink">▲ {num(t.behind)} ditunggu</span>}
              </span>
              <span className="mt-1.5 flex h-1.5 overflow-hidden rounded-full bg-subtle" aria-hidden="true">
                <span className="bg-kale" style={{ width: `${(t.done / all) * 100}%` }} />
                <span className="bg-ink/80" style={{ width: `${(t.working / all) * 100}%` }} />
              </span>
              <span className="mt-1.5 flex flex-wrap gap-x-3 text-body-sm">
                {t.part && <Count value={t.waiting} label="belum mulai" />}
                <Count value={t.working} label="dikerjakan" />
                <Count value={t.done} label="selesai" />
              </span>
            </li>
          )
        })}
      </ul>
    </section>
  )
}
