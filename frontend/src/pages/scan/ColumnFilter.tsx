import { Popover } from '@base-ui/react/popover'
import { useState, type ReactNode } from 'react'
import {
  CONDITIONS,
  isActive,
  type ColumnFilterState,
  type Condition,
  type ConditionOp,
  type SortDir,
} from './columnFilterRules.ts'
import { idNumber } from '../../lib/intl.ts'

/** The most values the menu draws at once (Excel's list does the same); search finds the rest. */
const LISTED_MAX = 200

function Funnel({ filled }: { filled: boolean }) {
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true" className="size-3.5 shrink-0">
      <path
        d="M2 3h12l-4.6 5.4V13l-2.8-1.4V8.4z"
        fill={filled ? 'currentColor' : 'none'}
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
    </svg>
  )
}

/** One part of the pop-up that opens and closes (▸ / ▾), like the sheet's filter menu. */
function Fold({ title, open, onToggle, children }: { title: string; open: boolean; onToggle: () => void; children: ReactNode }) {
  return (
    <div className="border-t border-line px-3 py-2">
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        className="flex w-full items-center gap-2 rounded-md px-1 py-1.5 text-left text-body text-ink hover:bg-subtle"
      >
        <span aria-hidden="true" className="w-3 text-caption text-muted">
          {open ? '▾' : '▸'}
        </span>
        {title}
      </button>
      {open && <div className="grid gap-2 px-1 pt-1 pb-1">{children}</div>}
    </div>
  )
}

/** A column title with a filter button that opens the sheet-style menu: sort A→Z / Z→A (right
 * away), filter by condition and by values (applied with OK). The menu's fields take the keys
 * typed in them, so a scan while it is open is not read; it gives the focus back to the page when
 * it closes, so the next scan is. */
export function ColumnFilter({
  label,
  options: listOptions,
  state,
  sort,
  onApply,
  onSort,
  children,
}: {
  label: string
  /** Every value in the list for this column, in order: made when the menu opens (with thousands
   * of rows, making every column's list on every render of the table was slow on a weak PC). */
  options: () => string[]
  state: ColumnFilterState | undefined
  sort: SortDir | null
  onApply: (state: ColumnFilterState) => void
  onSort: (dir: SortDir) => void
  children: ReactNode
}) {
  const [open, setOpen] = useState(false)
  const [options, setOptions] = useState<string[]>([])
  // What the leader is choosing; applied only with OK.
  const [ticked, setTicked] = useState<Set<string>>(new Set())
  const [condition, setCondition] = useState<Condition | null>(null)
  const [search, setSearch] = useState('')
  const [showValues, setShowValues] = useState(true)
  const [showCondition, setShowCondition] = useState(false)
  const active = isActive(state)

  function onOpenChange(next: boolean) {
    if (next) {
      // Start from what is applied now, with the values the list has now.
      const now = listOptions()
      setOptions(now)
      setTicked(new Set(state?.values ?? now))
      setCondition(state?.condition ?? null)
      setShowCondition(Boolean(state?.condition))
      setShowValues(true)
      setSearch('')
    }
    setOpen(next)
  }

  const shown = options.filter((o) => o.toLowerCase().includes(search.trim().toLowerCase()))
  // At most LISTED_MAX values are drawn: a menu of thousands of checkboxes took a third of a second
  // to open on a slow PC. Pilih semua / Hapus still cover every match; typing narrows the list.
  const listed = shown.length > LISTED_MAX ? shown.slice(0, LISTED_MAX) : shown
  const allTicked = options.every((o) => ticked.has(o))
  const conditionDef = condition ? CONDITIONS.find((c) => c.op === condition.op) : null

  function apply() {
    onApply({
      values: allTicked ? null : options.filter((o) => ticked.has(o)),
      condition: condition && (!conditionDef?.needsText || condition.text.trim()) ? condition : null,
    })
    setOpen(false)
  }

  const menuItem = 'w-full rounded-md px-3 py-2 text-left text-body text-ink hover:bg-subtle'
  const link = 'font-medium text-blue hover:underline disabled:text-muted disabled:no-underline'
  const field = 'h-9 w-full rounded-md border border-line bg-paper px-2.5 text-body text-ink focus:border-blue focus:outline-none'

  return (
    <span className="inline-flex items-center gap-1">
      <span className={active ? 'text-blue' : ''}>{children}</span>
      {sort && (
        <span aria-label={sort === 'asc' ? 'urut A ke Z' : 'urut Z ke A'} className="text-caption text-blue">
          {sort === 'asc' ? '↑' : '↓'}
        </span>
      )}
      <Popover.Root open={open} onOpenChange={onOpenChange}>
        <Popover.Trigger
          aria-label={`Filter ${label}${active ? ' (aktif)' : ''}`}
          className={`grid size-6 place-items-center rounded-md hover:bg-line ${active ? 'bg-blue-soft text-blue' : 'text-muted'}`}
        >
          <Funnel filled={active} />
        </Popover.Trigger>
        <Popover.Portal>
          <Popover.Positioner side="bottom" align="start" sideOffset={6} className="z-50">
            <Popover.Popup
              finalFocus={false}
              className="w-80 max-w-[calc(100vw-2rem)] overflow-hidden rounded-xl border border-line bg-paper text-left font-normal shadow-lg outline-none"
            >
              <Popover.Title className="sr-only">Filter {label}</Popover.Title>
              <div className="grid p-2">
                <button
                  type="button"
                  className={`${menuItem} ${sort === 'asc' ? 'font-semibold text-blue' : ''}`}
                  onClick={() => {
                    onSort('asc')
                    setOpen(false)
                  }}
                >
                  Urutkan A → Z
                </button>
                <button
                  type="button"
                  className={`${menuItem} ${sort === 'desc' ? 'font-semibold text-blue' : ''}`}
                  onClick={() => {
                    onSort('desc')
                    setOpen(false)
                  }}
                >
                  Urutkan Z → A
                </button>
              </div>
              <Fold title="Filter berdasarkan kondisi" open={showCondition} onToggle={() => setShowCondition((v) => !v)}>
                <select
                  aria-label="Kondisi"
                  className={field}
                  value={condition?.op ?? ''}
                  onChange={(e) => {
                    const op = e.currentTarget.value as ConditionOp | ''
                    setCondition(op ? { op, text: condition?.text ?? '' } : null)
                  }}
                >
                  <option value="">Tidak ada</option>
                  {CONDITIONS.map((c) => (
                    <option key={c.op} value={c.op}>
                      {c.label}
                    </option>
                  ))}
                </select>
                {conditionDef?.needsText && (
                  <input
                    aria-label="Nilai kondisi"
                    className={field}
                    placeholder="Nilai"
                    value={condition?.text ?? ''}
                    onChange={(e) => setCondition({ op: conditionDef.op, text: e.currentTarget.value })}
                    onKeyDown={(e) => e.key === 'Enter' && apply()}
                  />
                )}
              </Fold>
              <Fold title="Filter berdasarkan nilai" open={showValues} onToggle={() => setShowValues((v) => !v)}>
                <div className="flex items-center justify-between gap-2 text-body-sm">
                  <span>
                    <button
                      type="button"
                      className={link}
                      onClick={() => setTicked((now) => new Set([...now, ...shown]))}
                    >
                      Pilih semua
                    </button>
                    <span className="text-muted"> - </span>
                    <button
                      type="button"
                      className={link}
                      onClick={() => {
                        const gone = new Set(shown)
                        setTicked((now) => new Set([...now].filter((o) => !gone.has(o))))
                      }}
                    >
                      Hapus
                    </button>
                  </span>
                  <span className="text-muted">
                    {allTicked
                      ? `Semua ${idNumber(options.length)} dicentang`
                      : `${idNumber(ticked.size)} dari ${idNumber(options.length)} dicentang`}
                  </span>
                </div>
                <input
                  aria-label="Cari nilai"
                  className={field}
                  placeholder="Cari nilai"
                  value={search}
                  onChange={(e) => setSearch(e.currentTarget.value)}
                />
                <ul className="max-h-60 overflow-y-auto py-1">
                  {shown.length === 0 && <li className="px-1 py-1.5 text-body-sm text-muted">Tidak ada nilai yang cocok</li>}
                  {listed.map((o) => (
                    <li key={o}>
                      <label className="flex cursor-pointer items-start gap-2.5 rounded-md px-1 py-1.5 text-body-sm text-ink hover:bg-subtle">
                        <input
                          type="checkbox"
                          className="mt-0.5 size-4 shrink-0 accent-blue"
                          checked={ticked.has(o)}
                          onChange={(e) => {
                            const on = e.currentTarget.checked
                            setTicked((now) => {
                              const next = new Set(now)
                              if (on) next.add(o)
                              else next.delete(o)
                              return next
                            })
                          }}
                        />
                        <span className="min-w-0 break-words">{o}</span>
                      </label>
                    </li>
                  ))}
                  {shown.length > listed.length && (
                    <li className="px-1 py-1.5 text-body-sm text-muted">
                      {idNumber(listed.length)} dari {idNumber(shown.length)} nilai ditampilkan; ketik di Cari nilai untuk
                      yang lain.
                    </li>
                  )}
                </ul>
              </Fold>
              <div className="flex justify-end gap-2 border-t border-line px-3 py-3">
                <Popover.Close className="h-9 rounded-lg border border-line-strong bg-paper px-4 text-body font-semibold text-ink hover:bg-subtle">
                  Batal
                </Popover.Close>
                <button
                  type="button"
                  onClick={apply}
                  className="h-9 rounded-lg bg-blue px-5 text-body font-semibold text-paper hover:bg-blue-hover"
                >
                  OK
                </button>
              </div>
            </Popover.Popup>
          </Popover.Positioner>
        </Popover.Portal>
      </Popover.Root>
    </span>
  )
}

/** "2 dari 3 scan · Hapus filter" next to a table title while it is filtered ("Hapus urutan" when
 * it is only sorted). */
export function FilterSummary({
  shown,
  total,
  unit,
  filtered,
  sorted,
  onClear,
}: {
  shown: number
  total: number
  unit: string
  filtered: boolean
  sorted: boolean
  onClear: () => void
}) {
  if (!filtered && !sorted) return null
  return (
    <p className="text-body-sm text-muted">
      {filtered && `${idNumber(shown)} dari ${idNumber(total)} ${unit} · `}
      <button type="button" onClick={onClear} className="font-semibold text-blue hover:underline">
        {filtered ? 'Hapus filter' : 'Hapus urutan'}
      </button>
    </p>
  )
}
