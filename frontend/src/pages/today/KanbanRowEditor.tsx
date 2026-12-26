import { dateFormat } from '../../lib/intl.ts'
import type { DraftRow, EditField } from './kanbanImport.ts'
import type { KanbanCheck } from './kanbanUpload.ts'

const label = 'grid content-start gap-1 text-body-sm font-semibold text-muted'
const box = 'h-10 w-full rounded-lg border bg-paper px-2.5 text-body font-normal text-ink focus:border-blue focus:outline-none'

const TEXTS: { key: Exclude<EditField, 'target_date' | 'qty'>; title: string; wide?: boolean }[] = [
  { key: 'so_number', title: 'SO' },
  { key: 'style', title: 'Style', wide: true },
  { key: 'color', title: 'Warna', wide: true },
  { key: 'size', title: 'Size' },
  { key: 'account', title: 'Account' },
  { key: 'line', title: 'Line' },
]

/** Correct one kanban row before it is saved (Upload Kanban), or keep it out. A text is written to the row when its box
 * is left, so a big list is not worked out again on every key. */
export default function KanbanRowEditor({
  check: { row, off },
  onEdit,
  onToggle,
  onClose,
}: {
  check: KanbanCheck
  onEdit: (key: EditField, value: string | number | null) => void
  onToggle: () => void
  onClose: () => void
}) {
  const look = (key: EditField, of: DraftRow = row) => `${box} ${of.edited.has(key) ? 'border-blue' : 'border-line'}`
  return (
    <div className="grid gap-3 rounded-lg border border-line bg-snow p-3 sm:p-4">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-10">
        <label className={`${label} col-span-2 sm:col-span-1 xl:col-span-2`}>
          HARI
          <input
            type="date"
            className={look('target_date')}
            value={row.target_date ?? ''}
            onChange={(e) => onEdit('target_date', e.target.value || null)}
          />
          {row.target_text && !row.edited.has('target_date') && (
            <span className="font-normal">
              {row.target_date
                ? dateFormat({ weekday: 'long' }).format(new Date(`${row.target_date}T00:00:00`))
                : `Tertulis: ${row.target_text}`}
            </span>
          )}
        </label>
        {TEXTS.map(({ key, title, wide }) => (
          <label key={key} className={`${label} ${wide ? 'col-span-2 xl:col-span-2' : ''}`}>
            {title}
            <input
              key={row[key] ?? ''}
              className={look(key)}
              defaultValue={row[key] ?? ''}
              onBlur={(e) => {
                const value = e.target.value
                if (value !== (row[key] ?? '')) onEdit(key, value || null)
              }}
              onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
            />
          </label>
        ))}
        <label className={label}>
          Qty
          <input
            key={row.qty ?? ''}
            type="number"
            min={1}
            step={1}
            inputMode="numeric"
            className={`${look('qty')} text-right tabular-nums`}
            defaultValue={row.qty ?? ''}
            onBlur={(e) => {
              const value = e.target.value === '' ? null : Number(e.target.value)
              if (value !== row.qty) onEdit('qty', value)
            }}
            onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
          />
        </label>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <label className="flex min-h-10 cursor-pointer items-center gap-2 text-body">
          <input type="checkbox" className="size-4 shrink-0 accent-blue" checked={!off} onChange={onToggle} />
          Simpan baris ini
        </label>
        <button
          type="button"
          onClick={onClose}
          className="h-10 rounded-lg border border-blue bg-paper px-4 text-body font-semibold text-blue shadow-sm hover:bg-blue-soft"
        >
          Selesai
        </button>
      </div>
    </div>
  )
}
