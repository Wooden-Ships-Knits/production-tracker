import { useState } from 'react'
import type { FlagDecision, FlagOut } from '../../lib/api.ts'
import { dayTime, num } from '../../lib/format.ts'
import JobStages from '../../components/JobStages.tsx'
import { panel, panelBody, panelHeader, panelTitle } from '../../components/panel.ts'

interface FlagsSectionProps {
  flags: FlagOut[]
  /** Who the decision is recorded for (the operator, or the station on /st5); null = nobody yet. */
  decidedBy: string | null
  /** Sends the decision; resolves to an error text, or null when it was recorded. */
  onResolve: (flag: FlagOut, decision: FlagDecision) => Promise<string | null>
}

/** Its own section under the scan at ST5: receipts held because the barcode was already received
 * (a tag on the wrong garment, or a piece scanned twice). The ST5 operator accepts the pieces or
 * discards the scan. */
export default function FlagsSection({ flags, decidedBy, onResolve }: FlagsSectionProps) {
  const [busy, setBusy] = useState<string | null>(null)
  const [errors, setErrors] = useState<Record<string, string>>({})

  async function decide(flag: FlagOut, decision: FlagDecision) {
    setBusy(flag.scan_id)
    const error = await onResolve(flag, decision)
    setBusy(null)
    setErrors((current) => {
      const next = { ...current }
      if (error) next[flag.scan_id] = error
      else delete next[flag.scan_id]
      return next
    })
  }

  const open = flags.length > 0
  return (
    <section
      aria-labelledby="flags-title"
      className={open ? panel.replace('border-line', 'border-sun') : panel}
    >
      <header className={panelHeader}>
        <h2 id="flags-title" className={panelTitle}>
          Perlu dicek{' '}
          <span className={`tabular-nums ${open ? 'text-sun-ink' : 'text-muted'}`}>({num(flags.length)})</span>
        </h2>
        <p className="text-body text-muted">
          {decidedBy ? `Diputuskan oleh ${decidedBy}` : 'Scan kartu ID Karyawan operator ST5 untuk memutuskan'}
        </p>
      </header>
      {open ? (
        <>
          <p className={`${panelBody} text-body text-muted`}>
            Barcode ini sudah pernah diterima. Terima kalau barangnya memang qty lain dari job ini, buang kalau tag salah
            tempel atau ter-scan dua kali.
          </p>
          <ol className="divide-y divide-line border-t border-line">
            {flags.map((flag) => {
              const p = flag.product
              const receipts = flag.receipts
                .map((r) => `${num(r.qty)} pcs ${dayTime(r.scanned_at)}${r.operator_name ? ` (${r.operator_name})` : ''}`)
                .join(', ')
              const error = errors[flag.scan_id]
              return (
                <li
                  key={flag.scan_id}
                  className="grid items-center gap-x-6 gap-y-2 px-5 py-4 md:grid-cols-[6rem_minmax(0,1fr)_auto]"
                >
                  <div className="flex flex-col items-start gap-1.5">
                    <span className="text-body tabular-nums text-muted">{dayTime(flag.scanned_at)}</span>
                    <span className="rounded-full bg-sun-soft px-3 py-0.5 text-body-sm font-medium text-sun-ink">
                      ! Ditahan
                    </span>
                  </div>
                  <div className="min-w-0">
                    <p className="truncate text-body-lg">
                      <span className="font-semibold tabular-nums">{flag.barcode}</span>{' '}
                      {[p.style, p.color, p.size].filter(Boolean).join(', ')}
                      <span className="text-muted"> ({num(p.qty)} pcs)</span>
                    </p>
                    <p className="text-body">
                      <strong className="tabular-nums">{num(flag.qty)} pcs</strong> di-scan oleh{' '}
                      {flag.operator_name ?? `ID Karyawan ${flag.operator_badge ?? '-'}`}
                    </p>
                    <p className="text-body text-muted">Sudah diterima: {receipts || 'belum ada'}.</p>
                    {/* Where the job's pieces are, as the Produk box says it (the user, 2026-12-23). */}
                    <div className="mt-1">
                      <JobStages
                        stages={p.stages}
                        received={p.steps.at(-1)?.done_qty ?? 0}
                        align="start"
                        fallback={<p className="text-body text-muted">Status {p.status_text}.</p>}
                      />
                    </div>
                    {error && <p className="text-body font-semibold text-red">✕ {error}</p>}
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      disabled={!decidedBy || busy !== null}
                      onClick={() => void decide(flag, 'ACCEPT')}
                      className="h-12 rounded-lg bg-blue px-6 text-body-lg font-semibold text-paper shadow-sm enabled:hover:bg-blue-hover disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      Terima {num(flag.qty)} pcs
                    </button>
                    <button
                      type="button"
                      disabled={!decidedBy || busy !== null}
                      onClick={() => void decide(flag, 'DISCARD')}
                      className="h-12 rounded-lg px-6 text-body-lg font-semibold text-red enabled:hover:bg-red-soft disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      Buang
                    </button>
                  </div>
                </li>
              )
            })}
          </ol>
        </>
      ) : (
        <p className={`${panelBody} text-body-lg text-muted`}>Tidak ada scan yang ditahan.</p>
      )}
    </section>
  )
}
