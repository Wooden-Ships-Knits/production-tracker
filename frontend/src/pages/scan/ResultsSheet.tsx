import { useEffect, useEffectEvent, useRef } from 'react'
import { num } from '../../lib/format.ts'
import type { OutboxItem, ScanItem } from '../../lib/outbox.ts'
import { processText, productText, qtyText } from './draftText.ts'

export interface ConfirmedScan {
  draft: ScanItem
  /** The outbox item once the server answered; null while it is still waiting (offline). */
  answer: OutboxItem | null
}

type Outcome = 'ok' | 'warn' | 'reject' | 'waiting'

function outcome({ answer }: ConfirmedScan): { kind: Outcome; text: string } {
  if (!answer) return { kind: 'waiting', text: 'Tersimpan di perangkat, dikirim saat jaringan kembali' }
  if (answer.kind !== 'scan') return { kind: 'waiting', text: '' }
  if (answer.state === 'failed') return { kind: 'reject', text: answer.error ?? 'Tidak terkirim' }
  const r = answer.response
  if (!r) return { kind: 'waiting', text: 'Menunggu jawaban server' }
  if (r.result === 'REJECTED') return { kind: 'reject', text: r.reason ?? 'Ditolak' }
  if (r.warnings.length) return { kind: 'warn', text: r.warnings.map((w) => w.message).join('. ') }
  return { kind: 'ok', text: r.product?.status_text ?? 'Tersimpan' }
}

const TONE: Record<Outcome, { mark: string; label: string; className: string }> = {
  ok: { mark: '✓', label: 'Tersimpan', className: 'bg-kale-soft text-kale' },
  warn: { mark: '!', label: 'Tersimpan dengan catatan', className: 'bg-sun-soft text-navy' },
  reject: { mark: '✕', label: 'Ditolak', className: 'bg-red-soft text-red' },
  waiting: { mark: '↻', label: 'Menunggu terkirim', className: 'bg-blue-soft text-blue' },
}

/** What happened to each confirmed scan; rejected ones stay visible until the leader closes. */
export default function ResultsSheet({ results, onClose }: { results: ConfirmedScan[]; onClose: () => void }) {
  const closeButton = useRef<HTMLButtonElement>(null)
  const rows = results.map((r) => ({ ...r, result: outcome(r) }))
  const counts = (kind: Outcome) => rows.filter((r) => r.result.kind === kind).length
  const allOk = rows.every((r) => r.result.kind === 'ok')

  const close = useEffectEvent(() => onClose())
  useEffect(() => {
    closeButton.current?.focus()
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close()
    }
    document.addEventListener('keydown', onKey)
    // Nothing to read when everything went through: close by itself.
    const timer = allOk ? setTimeout(() => close(), 6000) : undefined
    return () => {
      document.removeEventListener('keydown', onKey)
      clearTimeout(timer)
    }
  }, [allOk])

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="results-title"
      className="fixed inset-0 z-50 flex flex-col bg-snow text-navy"
    >
      <header className="border-b border-line px-6 py-5 sm:px-10">
        <h2 id="results-title" className="font-display text-5xl font-bold leading-none">
          {allOk ? `${num(rows.length)} scan tersimpan` : 'Hasil konfirmasi'}
        </h2>
        <ul className="mt-3 flex flex-wrap gap-2 text-lg font-semibold">
          {(['ok', 'warn', 'reject', 'waiting'] as const)
            .filter((kind) => counts(kind) > 0)
            .map((kind) => (
              <li key={kind} className={`rounded-lg px-3 py-1 ${TONE[kind].className}`}>
                {TONE[kind].mark} {num(counts(kind))} {TONE[kind].label.toLowerCase()}
              </li>
            ))}
        </ul>
      </header>
      <ol className="flex-1 divide-y divide-line overflow-y-auto px-6 sm:px-10">
        {rows.map(({ draft, answer, result }) => {
          const item = answer?.kind === 'scan' ? answer : draft
          return (
            <li key={draft.id} className="grid gap-x-6 gap-y-1 py-3 md:grid-cols-[minmax(0,1fr)_auto]">
              <div className="min-w-0">
                <p className="font-display text-2xl font-semibold">
                  {processText(item)}, {qtyText(item)}
                </p>
                <p className="truncate text-lg text-muted">
                  {draft.body.barcode} {productText(item)}
                </p>
              </div>
              <p className={`self-start rounded-lg px-3 py-1 text-lg font-semibold ${TONE[result.kind].className}`}>
                {TONE[result.kind].mark} {result.text || TONE[result.kind].label}
              </p>
            </li>
          )
        })}
      </ol>
      <footer className="flex justify-end border-t border-line bg-paper px-6 py-4 sm:px-10">
        <button
          ref={closeButton}
          type="button"
          onClick={onClose}
          className="rounded-xl bg-navy px-8 py-4 font-display text-3xl font-bold text-snow"
        >
          Selesai
        </button>
      </footer>
    </div>
  )
}
