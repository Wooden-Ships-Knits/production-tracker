import { hhmm } from '../../lib/format.ts'
import type { ScanItem } from '../../lib/outbox.ts'
import { processText, productText, qtyText } from './draftText.ts'

/** Scans waiting on this station for the line leader, like the MENU sheet in the old Excel file. */
export default function DraftList({ drafts, onConfirm }: { drafts: ScanItem[]; onConfirm: () => void }) {
  return (
    <section aria-labelledby="drafts-title" className="grid gap-3">
      <h2 id="drafts-title" className="flex items-baseline justify-between gap-3 font-display text-3xl font-semibold">
        Belum dikonfirmasi
        <span className={`tabular-nums ${drafts.length ? 'text-sun' : 'text-navy-4'}`}>{drafts.length}</span>
      </h2>
      {drafts.length === 0 ? (
        <p className="text-lg text-navy-4">Scan yang ditambahkan menunggu di sini sampai line leader mengonfirmasi.</p>
      ) : (
        <ol className="max-h-[40vh] divide-y divide-navy-3 overflow-y-auto">
          {drafts.map((item) => (
            <li key={item.id} className="grid grid-cols-[auto_1fr_auto] gap-x-3 py-2">
              <span className="tabular-nums text-navy-4">{hhmm(item.body.scanned_at)}</span>
              <div className="min-w-0">
                <p className="truncate font-semibold">{processText(item)}</p>
                <p className="truncate text-navy-4">
                  {item.body.barcode} {productText(item)}
                </p>
                <p className="truncate text-sm text-navy-4">
                  {item.info?.operator_name ?? `NIK ${item.body.operator_badge}`}
                </p>
              </div>
              <span className="font-display text-2xl font-semibold tabular-nums">{qtyText(item)}</span>
            </li>
          ))}
        </ol>
      )}
      <button
        type="button"
        onClick={onConfirm}
        disabled={drafts.length === 0}
        className="rounded-xl bg-sun px-6 py-4 font-display text-3xl font-bold text-navy disabled:bg-navy-3 disabled:text-navy-4"
      >
        Konfirmasi{drafts.length ? ` (${drafts.length})` : ''}
      </button>
    </section>
  )
}
