import { useEffect, useEffectEvent } from 'react'
import type { TransferOut } from '../../lib/api.ts'
import { dayTime, num, productTypeLabel } from '../../lib/format.ts'
import type { ScanItem } from '../../lib/outbox.ts'
import DraftList from './DraftList.tsx'

interface SentDetailSheetProps {
  /** The send whose job is shown. */
  transfer: TransferOut
  /** Today's confirmed production rows of that job, in Daftar Produksi's format. */
  items: ScanItem[]
  /** Every scan of today (Jam Mulai and notes read across the list). */
  all: ScanItem[]
  sent: ReadonlyMap<string, TransferOut>
  onCorrect: (item: ScanItem) => void
  onClose: () => void
}

/** Tab Dikirim ke ST5, Detail on a send (the user, 2026-12-16): the job's production rows of today in
 * Daftar Produksi's format, in a pop-up over the scan screen. Escape, Tutup or a tap outside closes it.
 * As wide as the screen allows: Daftar Produksi lays its columns out by the window's width, so a
 * narrower pop-up cut off Status and Edit on a 1920px screen (QA, 2026-12-16). */
export default function SentDetailSheet({ transfer, items, all, sent, onCorrect, onClose }: SentDetailSheetProps) {
  const close = useEffectEvent(onClose)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [])
  const job = [productTypeLabel(transfer.product_type), transfer.color, transfer.size].filter(Boolean).join(' · ')
  return (
    <div
      className="fixed inset-0 z-50 grid place-items-center bg-ink/30 p-4 backdrop-blur-sm animate-[backdrop-in_180ms_ease-out] sm:p-8"
      onClick={(e) => e.target === e.currentTarget && onClose()}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="sent-detail-title"
        className="flex max-h-full w-full flex-col overflow-hidden rounded-lg bg-paper text-ink shadow-lg animate-[pop-in_220ms_cubic-bezier(0.2,0.9,0.3,1.1)]"
      >
        <header className="flex flex-wrap items-start justify-between gap-3 border-b border-line px-6 py-4">
          <div className="min-w-0">
            <h2 id="sent-detail-title" className="font-display text-h2">
              {transfer.style ?? transfer.barcode}
            </h2>
            <p className="mt-1 text-body text-muted">
              {[job, transfer.so_number].filter(Boolean).join(' · ')}
            </p>
            <p className="mt-1 text-body font-medium text-kale-ink">
              <span aria-hidden="true">✓ </span>
              Dikirim ke ST5 {num(transfer.qty)} pcs pada {dayTime(transfer.sent_at)} oleh {transfer.sent_by}
            </p>
          </div>
          <button
            type="button"
            onClick={(e) => {
              e.currentTarget.blur()
              onClose()
            }}
            className="h-11 rounded-lg border border-line bg-paper px-5 text-body font-semibold hover:bg-subtle"
          >
            Tutup
          </button>
        </header>
        <div className="min-h-0 overflow-y-auto bg-snow p-4 sm:p-6">
          <DraftList
            variant="list"
            title="Riwayat produksi"
            empty="Tidak ada scan produksi barang ini hari ini."
            items={items}
            all={all}
            sent={sent}
            onCorrect={onCorrect}
          />
        </div>
      </div>
    </div>
  )
}
