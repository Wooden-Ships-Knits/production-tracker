import type { LogRow } from '../../lib/api.ts'
import { num } from '../../lib/format.ts'
import { editedTitle } from './itemDetail.ts'

/** A transaction's pieces now; a cancelled one struck through at its first qty. An edited one is
 * marked ✎ (a glyph, never colour alone) and opens its timeline (Riwayat; the user, 2026-12-19). */
export default function EditedQty({ row, onHistory }: { row: LogRow; onHistory: (row: LogRow) => void }) {
  const qty = (
    <span className={`font-semibold tabular-nums ${row.status === 'cancelled' ? 'line-through' : ''}`}>
      {num(row.status === 'cancelled' ? row.original_qty : row.qty)}
    </span>
  )
  if (row.edits <= 0) return qty
  return (
    <button
      type="button"
      onClick={() => onHistory(row)}
      title={editedTitle(row)}
      aria-label={`${row.qty} pcs. ${editedTitle(row)}`}
      className="inline-flex items-baseline gap-1 rounded px-1 text-sun-ink underline-offset-2 hover:underline"
    >
      <span aria-hidden="true">✎</span>
      {qty}
    </button>
  )
}
