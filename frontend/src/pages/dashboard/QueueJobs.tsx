import { useMemo } from 'react'
import type { WipProcess } from '../../lib/api.ts'
import { panelBody } from '../../components/panel.ts'
import { Loading } from '../../components/ui/loading.tsx'
import DashboardCard from './DashboardCard.tsx'
import { num } from './format.ts'
import { lineName, longestFirst, queueSum, waitedLong, waitedText } from './queueText.ts'
import { useQueueJobs } from './useQueueJobs.ts'

const SHOWN = 6

interface Props {
  line: string | null
  apiKey?: string
  asOf: string
  now: Date
  onOpen: (p: WipProcess) => void
}

/** Barang di antrean: what waits at the bottleneck, the longest wait on top; the rest is one press away. */
export default function QueueJobs({ process, ...props }: Props & { process: WipProcess | undefined }) {
  if (process) return <Jobs process={process} {...props} />
  return (
    <DashboardCard title="Barang di antrean">
      <p className={`${panelBody} text-body text-muted`}>Tidak ada antrean di antara proses.</p>
    </DashboardCard>
  )
}

function Jobs({ process, line, apiKey, asOf, now, onOpen }: Props & { process: WipProcess }) {
  const { rows, problem } = useQueueJobs({ code: process.process_code, line, apiKey, asOf })
  const sorted = useMemo(() => longestFirst(rows ?? []), [rows])
  return (
    <DashboardCard
      title={`Barang di antrean ${process.word === process.word.toUpperCase() ? process.word : process.word.toLowerCase()}`}
      aside={rows && <span className="text-body-sm font-semibold text-sun-ink tabular-nums">{num(queueSum(rows))} pcs</span>}
    >
      {problem && <p className={`${panelBody} text-body font-semibold text-red`}>✕ {problem}</p>}
      {!rows ? (
        !problem && <Loading text="Memuat barang…" className={panelBody} />
      ) : (
        <>
          <ul className="flex-1 divide-y divide-line">
            {sorted.slice(0, SHOWN).map((r) => (
              <li key={r.barcode} className="flex items-center justify-between gap-3 px-5 py-2">
                <span className="min-w-0">
                  <span className="block truncate text-body font-semibold">{r.style ?? r.barcode}</span>
                  <span className="block truncate text-body-sm text-muted">{[r.color, r.size, lineName(r.line)].filter(Boolean).join(' · ')}</span>
                </span>
                <span className="shrink-0 text-right">
                  <span className="block text-body font-semibold tabular-nums">{num(r.waiting_qty)} pcs</span>
                  <span className={`block text-body-sm ${waitedLong(r.waiting_since, now) ? 'font-semibold text-sun-ink' : 'text-muted'}`}>
                    {waitedText(r.waiting_since, now)}
                  </span>
                </span>
              </li>
            ))}
          </ul>
          {sorted.length > SHOWN && (
            <div className="border-t border-line bg-snow px-5 py-1">
              <button type="button" onClick={() => onOpen(process)} className="h-8 text-body font-semibold text-blue hover:text-blue-hover">
                Lihat semua ({num(sorted.length)} job)
              </button>
            </div>
          )}
        </>
      )}
    </DashboardCard>
  )
}
