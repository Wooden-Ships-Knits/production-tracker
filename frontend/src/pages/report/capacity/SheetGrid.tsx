// An Excel-like grid of numbers for Kapasitas line: typed cells are light blue and open on a click,
// Enter or F2, or when a number is typed (it replaces the cell); Enter, Tab and the arrows move
// between the typed cells; a cell is saved when it is left (blur), with "…" while it saves and "!"
// with the reason when it fails. Read-only cells (receipts, worked out) are grey.
import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { toast } from '../../../components/ui/toast-manager.ts'
import type { ColumnGroup, SheetColumn } from './capacityColumns.ts'
import { cellText, editText, keyMove, moveCell, parseCell, startsEdit, type Cell, type Move } from './sheetGrid.ts'

type Status = { state: 'saving'; value: number | null } | { state: 'error'; message: string }

const sameCell = (a: Cell | null, b: Cell) => a !== null && a.row === b.row && a.col === b.col
const cellId = (cell: Cell) => `${cell.row}:${cell.col}`

function without(status: Record<string, Status>, id: string): Record<string, Status> {
  const rest = { ...status }
  delete rest[id]
  return rest
}

export default function SheetGrid<R, F extends string>({
  label,
  head,
  columns,
  groups,
  rows,
  rowKey,
  rowHead,
  total,
  canEdit,
  onSave,
  minWidth = '4.75rem',
}: {
  /** What the table is, for screen readers ("Kapasitas line 14 Des"). */
  label: string
  /** The header of the first, pinned column ("Line"). */
  head: string
  columns: SheetColumn<R, F>[]
  /** A header row of column groups above the labels. */
  groups?: ColumnGroup[]
  rows: R[]
  rowKey: (row: R) => string
  rowHead: (row: R) => ReactNode
  /** The TOTAL row under the lines (read-only). */
  total?: { head: ReactNode; row: R }
  canEdit: boolean
  onSave: (row: R, field: F, value: number | null) => Promise<void>
  minWidth?: string
}) {
  const [active, setActive] = useState<Cell | null>(null)
  // `replace`: opened by typing a number, which replaces the cell; else its text is selected.
  const [editing, setEditing] = useState<{ cell: Cell; text: string; replace: boolean } | null>(null)
  const [status, setStatus] = useState<Record<string, Status>>({})
  const editingRef = useRef<Cell | null>(null)
  const cells = useRef(new Map<string, HTMLElement>())
  const focusNext = useRef<Cell | null>(null)

  const editable = (row: number, col: number) => canEdit && row < rows.length && columns[col]?.input !== undefined
  const shape = { rows: rows.length, cols: columns.length, editable }
  // The cell Tab enters the grid on: the active one, else the first typed cell.
  const entry = active ?? (canEdit ? moveCell({ row: 0, col: -1 }, 'next', shape) : null)

  useEffect(() => {
    const cell = focusNext.current
    if (!cell) return
    focusNext.current = null
    cells.current.get(cellId(cell))?.focus()
  })

  function go(cell: Cell) {
    setActive(cell)
    focusNext.current = cell
  }

  function begin(cell: Cell, text?: string) {
    const column = columns[cell.col]!
    const row = rows[cell.row]!
    const current = (column.editValue ?? column.value)(row)
    editingRef.current = cell
    setActive(cell)
    setEditing({ cell, text: text ?? editText(current), replace: text !== undefined })
  }

  async function save(cell: Cell, text: string) {
    const column = columns[cell.col]!
    const row = rows[cell.row]!
    if (!column.input) return
    const id = cellId(cell)
    const parsed = parseCell(text, column.input)
    if (!parsed.ok) {
      setStatus((s) => ({ ...s, [id]: { state: 'error', message: parsed.message } }))
      toast.add({ title: `${column.label}: tidak disimpan`, description: parsed.message, type: 'error' })
      return
    }
    if (parsed.value === (column.editValue ?? column.value)(row)) {
      setStatus((s) => without(s, id))
      return
    }
    setStatus((s) => ({ ...s, [id]: { state: 'saving', value: parsed.value } }))
    try {
      await onSave(row, column.input.field, parsed.value)
      setStatus((s) => without(s, id))
    } catch (e) {
      const message = e instanceof Error ? e.message : 'Server tidak bisa dihubungi'
      setStatus((s) => ({ ...s, [id]: { state: 'error', message } }))
      toast.add({ title: `${column.label}: tidak disimpan`, description: message, type: 'error' })
    }
  }

  /** Close the editor (saving what was typed) and, with a move, go on to the next typed cell. */
  function commit(move: Move | null, event?: KeyboardEvent) {
    const cell = editingRef.current
    if (!cell || !editing) return
    editingRef.current = null
    const text = editing.text
    setEditing(null)
    void save(cell, text)
    const next = move ? moveCell(cell, move, shape) : cell
    // Tab on the last typed cell leaves the grid as usual.
    if (move && (move === 'next' || move === 'prev') && sameCell(next, cell)) {
      setActive(cell)
      return
    }
    event?.preventDefault()
    go(next)
  }

  function onCellKey(cell: Cell, e: KeyboardEvent) {
    if (e.key === 'Enter' || e.key === 'F2') {
      e.preventDefault()
      begin(cell)
      return
    }
    if (e.key === 'Delete' || e.key === 'Backspace') {
      e.preventDefault()
      void save(cell, '')
      return
    }
    if (startsEdit(e.key) && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault()
      begin(cell, e.key)
      return
    }
    const move = keyMove(e.key, e.shiftKey)
    if (!move) return
    const next = moveCell(cell, move, shape)
    if (sameCell(next, cell)) return // an edge: Tab leaves the grid, arrows stay
    e.preventDefault()
    go(next)
  }

  function onEditorKey(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'Escape') {
      e.preventDefault()
      const cell = editingRef.current
      editingRef.current = null
      setEditing(null)
      if (cell) go(cell)
      return
    }
    const move = keyMove(e.key, e.shiftKey)
    // Left and right move the caret inside the editor; the rest closes it and moves on.
    if (!move || move === 'left' || move === 'right') return
    commit(move, e)
  }

  function display(column: SheetColumn<R, F>, row: R, cell: Cell | null) {
    const pending = cell ? status[cellId(cell)] : undefined
    const value = pending?.state === 'saving' ? pending.value : column.value(row)
    const text = cellText(value, column.digits ?? 2, column.percent)
    return text || column.blank?.(row) || ''
  }

  const thBase = 'border-b border-r border-line px-2 py-1.5 text-caption font-semibold text-muted'
  return (
    <div className="overflow-auto">
      <table aria-label={label} className="w-max min-w-full border-separate border-spacing-0 text-body">
        <thead className="sticky top-0 z-20 bg-snow">
          {groups && (
            <tr>
              <th className={`${thBase} sticky left-0 z-30 bg-snow`} />
              {groups.map((g, i) => (
                <th key={i} colSpan={g.span} className={`${thBase} text-center uppercase tracking-wide`}>
                  {g.label}
                </th>
              ))}
            </tr>
          )}
          <tr>
            <th scope="col" className={`${thBase} sticky left-0 z-30 bg-snow text-left`}>
              {head}
            </th>
            {columns.map((c) => (
              <th
                key={c.key}
                scope="col"
                style={{ minWidth }}
                className={`${thBase} text-right align-bottom leading-tight ${c.input ? 'text-blue' : ''}`}
              >
                {c.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, r) => (
            <tr key={rowKey(row)}>
              <th
                scope="row"
                className="sticky left-0 z-10 border-b border-r border-line bg-paper px-3 py-1.5 text-left font-semibold whitespace-nowrap"
              >
                {rowHead(row)}
              </th>
              {columns.map((column, c) => {
                const cell = { row: r, col: c }
                const note = column.note?.(row)
                const content = (
                  <>
                    <span className="block tabular-nums">{display(column, row, cell)}</span>
                    {note && <span className="block text-caption font-medium text-muted">{note}</span>}
                  </>
                )
                const id = cellId(cell)
                const st = status[id]
                if (!editable(r, c)) {
                  return (
                    <td
                      key={column.key}
                      className={`border-b border-r border-line px-2 py-1.5 text-right ${
                        column.input ? 'bg-yellow-soft' : 'bg-subtle text-ink'
                      }`}
                    >
                      {content}
                    </td>
                  )
                }
                if (editing && sameCell(editing.cell, cell)) {
                  return (
                    // h-px: a cell's height as a floor, so the editor (h-full) fills the whole row height.
                    <td key={column.key} className="h-px border-b border-r border-line bg-paper p-0">
                      <input
                        // The editor opens where the cell was and takes the keys: opened with Enter
                        // or a click its text is selected (typing replaces it), else the caret is
                        // after the number typed.
                        ref={(el) => {
                          if (!el || el === document.activeElement) return
                          el.focus()
                          if (editing.replace) el.setSelectionRange(el.value.length, el.value.length)
                          else el.select()
                        }}
                        aria-label={`${column.label}, ${rowKey(row)}`}
                        inputMode="decimal"
                        autoComplete="off"
                        value={editing.text}
                        onChange={(e) => setEditing({ ...editing, text: e.target.value })}
                        onKeyDown={onEditorKey}
                        onBlur={() => commit(null)}
                        className="h-full w-full min-w-[4.75rem] rounded-none border-2 border-blue bg-paper px-2 py-1.5 text-right text-body tabular-nums outline-none"
                      />
                    </td>
                  )
                }
                return (
                  // The whole cell is the button (the user, 2026-12-14: an empty cell only took clicks in
                  // its middle): h-px gives the cell a height its h-full child can fill.
                  <td key={column.key} className="h-px border-b border-r border-line bg-yellow-soft p-0">
                    <button
                      type="button"
                      ref={(el) => {
                        if (el) cells.current.set(id, el)
                        else cells.current.delete(id)
                      }}
                      tabIndex={entry && sameCell(entry, cell) ? 0 : -1}
                      aria-label={`${rowKey(row)}, ${column.label}: ${display(column, row, cell) || 'kosong'}${
                        st?.state === 'error' ? `, tidak disimpan: ${st.message}` : ''
                      }`}
                      title={st?.state === 'error' ? st.message : undefined}
                      onFocus={() => setActive(cell)}
                      onClick={() => begin(cell)}
                      onKeyDown={(e) => onCellKey(cell, e)}
                      className={`relative flex h-full min-h-9 w-full items-center justify-end px-2 py-1.5 text-right outline-none hover:bg-yellow-ink/10 focus-visible:ring-2 focus-visible:ring-blue focus-visible:ring-inset ${
                        st?.state === 'error' ? 'ring-2 ring-red ring-inset' : ''
                      } ${sameCell(active, cell) ? 'ring-2 ring-blue ring-inset' : ''}`}
                    >
                      {content}
                      {st && (
                        <span
                          aria-hidden="true"
                          className={`absolute top-0.5 left-1 text-caption font-bold ${
                            st.state === 'error' ? 'text-red' : 'text-muted'
                          }`}
                        >
                          {st.state === 'error' ? '!' : '…'}
                        </span>
                      )}
                    </button>
                  </td>
                )
              })}
            </tr>
          ))}
          {total && (
            <tr className="font-semibold">
              <th
                scope="row"
                className="sticky left-0 z-10 border-r border-line bg-snow px-3 py-2 text-left whitespace-nowrap"
              >
                {total.head}
              </th>
              {columns.map((column) => (
                <td key={column.key} className="border-r border-line bg-snow px-2 py-2 text-right tabular-nums">
                  {display(column, total.row, null)}
                </td>
              ))}
            </tr>
          )}
        </tbody>
      </table>
    </div>
  )
}
