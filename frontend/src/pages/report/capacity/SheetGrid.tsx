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
  wrap = false,
  fit = false,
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
  /** What names the row; may be left out with `wrap`, when the page already says whose row it is. */
  rowHead?: (row: R) => ReactNode
  /** The TOTAL row under the lines (read-only). */
  total?: { head: ReactNode; row: R }
  canEdit: boolean
  onSave: (row: R, field: F, value: number | null) => Promise<void>
  minWidth?: string
  /** Column groups as blocks that go on to the next line instead of a wide table, so nothing scrolls
   * sideways (the user, 2026-12-14: one line's row, as a line leader fills it in). */
  wrap?: boolean
  /** The table narrows to the screen (labels wrap, down to `minWidth`) before it scrolls sideways. */
  fit?: boolean
}) {
  const [active, setActive] = useState<Cell | null>(null)
  // `replace`: opened by typing a number, which replaces the cell; else its text is selected.
  const [editing, setEditing] = useState<{ cell: Cell; text: string; replace: boolean } | null>(null)
  const [status, setStatus] = useState<Record<string, Status>>({})
  const editingRef = useRef<Cell | null>(null)
  const cells = useRef(new Map<string, HTMLElement>())
  const focusNext = useRef<Cell | null>(null)

  /** Where a key goes; in blocks there is no row under a cell, so Enter goes on to the next one. */
  const moveOf = (key: string, shift: boolean): Move | null => {
    const move = keyMove(key, shift)
    if (!wrap || key !== 'Enter') return move
    return shift ? 'prev' : 'next'
  }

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
    const current = (column.editValue ?? column.value)(row)
    // Left as the editor showed it: nothing typed, so a cell the scans fill in keeps following them.
    if (parsed.value === current || editText(parsed.value) === editText(current)) {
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
    if (event?.key === 'Tab' && sameCell(next, cell)) {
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
    const move = moveOf(e.key, e.shiftKey)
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
    const move = moveOf(e.key, e.shiftKey)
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

  /** What is in a cell and its colour: the editor, a button that opens it, or a read-only number. */
  function cellParts(row: R, r: number, c: number): { fill: string; body: ReactNode } {
    const column = columns[c]!
    const cell = { row: r, col: c }
    const note = column.note?.(row)
    const content = (
      <>
        <span className="block tabular-nums">{display(column, row, cell)}</span>
        {note && <span className="block text-caption leading-4 font-medium text-muted">{note}</span>}
      </>
    )
    const id = cellId(cell)
    const st = status[id]
    if (!editable(r, c)) {
      return {
        // Yellow only where it can be typed in here (the user, 2026-12-14).
        fill: column.input ? 'bg-paper' : 'bg-subtle text-ink',
        body: <div className="flex h-full flex-col justify-center px-2 py-1.5 text-right">{content}</div>,
      }
    }
    if (editing && sameCell(editing.cell, cell)) {
      return {
        fill: 'bg-paper',
        body: (
          <input
            // The editor opens where the cell was and takes the keys: opened with Enter or a click its
            // text is selected (typing replaces it), else the caret is after the number typed.
            ref={(el) => {
              if (!el || el === document.activeElement) return
              el.focus()
              if (editing.replace) el.setSelectionRange(el.value.length, el.value.length)
              else el.select()
            }}
            aria-label={`${column.label}, ${rowKey(row)}`}
            // size 1: the input's own default width (about 20 characters) no longer widens the column
            // while a cell is edited (the user, 2026-12-14); w-full makes it as wide as its cell.
            size={1}
            inputMode="decimal"
            autoComplete="off"
            value={editing.text}
            onChange={(e) => setEditing({ ...editing, text: e.target.value })}
            onKeyDown={onEditorKey}
            onBlur={() => commit(null)}
            className={`h-full w-full rounded-none border-2 border-blue bg-paper px-2 py-1.5 text-right text-body tabular-nums outline-none ${
              wrap ? 'min-h-11 min-w-0' : 'min-w-0'
            }`}
          />
        ),
      }
    }
    return {
      fill: 'bg-yellow-soft',
      body: (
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
          className={`relative flex h-full w-full items-center justify-end px-2 py-1.5 text-right outline-none hover:bg-yellow-ink/10 focus-visible:ring-2 focus-visible:ring-blue focus-visible:ring-inset ${
            wrap ? 'min-h-11' : 'min-h-9'
          } ${st?.state === 'error' ? 'ring-2 ring-red ring-inset' : ''} ${
            sameCell(active, cell) ? 'ring-2 ring-blue ring-inset' : ''
          }`}
        >
          <span>{content}</span>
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
      ),
    }
  }

  if (wrap) {
    // Where each group's columns start.
    const blocks = (groups ?? [{ label: '', span: columns.length }]).reduce<(ColumnGroup & { from: number })[]>(
      (all, g) => [...all, { ...g, from: all.reduce((n, b) => n + b.span, 0) }],
      [],
    )
    return (
      <div role="group" aria-label={label} className="grid gap-4 px-5 py-4 text-body leading-5">
        {rows.map((row, r) => (
          <div key={rowKey(row)} className="grid gap-3">
            {rowHead && <div className="font-semibold">{rowHead(row)}</div>}
            <div className="flex flex-wrap gap-3">
              {blocks.map((b) => (
                <div
                  key={b.from}
                  role="group"
                  aria-label={b.label || 'Hasil'}
                  // As wide as its columns need, growing to fill the row; never wider than the screen.
                  style={{ flex: `${b.span} 1 ${b.span * 5.75}rem` }}
                  className="flex max-w-full min-w-0 flex-col overflow-hidden rounded-lg border border-line"
                >
                  <p className="border-b border-line bg-snow px-2 py-1.5 text-center text-caption font-semibold tracking-wide text-muted uppercase">
                    {b.label || 'Hasil'}
                  </p>
                  {/* -mr / -mb: the outer lines of the cells fall under the block's own border. */}
                  <div className="-mr-px -mb-px grid flex-1 grid-cols-[repeat(auto-fit,minmax(5.25rem,1fr))]">
                    {columns.slice(b.from, b.from + b.span).map((column, i) => {
                      const { fill, body } = cellParts(row, r, b.from + i)
                      return (
                        <div key={column.key} className="flex min-w-0 flex-col border-r border-b border-line">
                          <p className="flex flex-1 items-end justify-end border-b border-line bg-snow px-2 py-1.5 text-right text-caption leading-4 font-semibold text-muted">
                            {column.label}
                          </p>
                          <div className={`grid h-14 shrink-0 ${fill}`}>{body}</div>
                        </div>
                      )
                    })}
                  </div>
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>
    )
  }

  const thBase = 'border-b border-r border-line px-2 py-1.5 text-caption font-semibold text-muted'
  return (
    // isolate: the pinned header and first column are layered among themselves only, so they stay under
    // the page's own sticky bars (title, filters).
    <div className="isolate overflow-auto">
      {/* Whole-pixel line heights (leading-5 / leading-4): with fractional rows the pinned first column
          lost some of its row lines on a normal (1x) screen. */}
      <table
        aria-label={label}
        className={`${fit ? 'w-full' : 'w-max min-w-full'} border-separate border-spacing-0 text-body leading-5`}
      >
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
                {rowHead?.(row)}
              </th>
              {columns.map((column, c) => {
                const { fill, body } = cellParts(row, r, c)
                return (
                  // h-px: a cell's height as a floor, so the button or editor (h-full) fills the whole row
                  // height (the user, 2026-12-14: an empty cell only took clicks in its middle).
                  <td key={column.key} className={`h-px border-b border-r border-line p-0 ${fill}`}>
                    {body}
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
