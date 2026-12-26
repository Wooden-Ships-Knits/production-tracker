import { numberFormat } from '../../../lib/intl.ts'
// An Excel-like grid of numbers (Kapasitas line): what a typed cell means, how a number is written,
// and where the keys move. Pure, so the rules are tested without a browser.

export type ParsedCell = { ok: true; value: number | null } | { ok: false; message: string }

export interface CellRules {
  /** Only the debt typed over the automatic one may be below zero. */
  allowNegative?: boolean
  max?: number
}

const NUMBER = /^-?\d+(?:[.,]\d+)?$/

/** A typed cell: "7", "7,5" or "7.5"; empty is an empty cell (null). Numbers only. */
export function parseCell(text: string, rules: CellRules = {}): ParsedCell {
  const t = text.trim()
  if (!t) return { ok: true, value: null }
  if (!NUMBER.test(t)) return { ok: false, message: 'Isi dengan angka, mis. 7 atau 7,5' }
  const value = Number(t.replace(',', '.'))
  if (value < 0 && !rules.allowNegative) return { ok: false, message: 'Tidak boleh kurang dari 0' }
  if (rules.max !== undefined && value > rules.max) return { ok: false, message: `Paling besar ${rules.max}` }
  return { ok: true, value }
}

/** A number as the sheet shows it, in Indonesian (7,5 · 1.250 · 67,5%); null is an empty cell. */
export function cellText(value: number | null | undefined, digits = 2, percent = false): string {
  if (value === null || value === undefined) return ''
  const shown = percent ? value * 100 : value
  // A tiny negative (an automatic debt of -0,007) would print as "-0": a value that rounds to zero shows as 0.
  const rounded = Math.abs(shown) < 0.5 * 10 ** -digits ? 0 : shown
  const text = numberFormat({ maximumFractionDigits: digits }).format(rounded)
  return percent ? `${text}%` : text
}

/** What a value looks like in the editor: the number with a comma, no thousands dots. A typed one
 *  (at most 4 decimals in the database) as it is; Jam kerja from the scans, not rounded, as its cell shows it:
 *  7.058333… reads 7,06. */
export function editText(value: number | null | undefined): string {
  if (value === null || value === undefined) return ''
  const typed = Number(value.toFixed(4)) === value
  return String(typed ? value : Number(value.toFixed(2))).replace('.', ',')
}

export type Move = 'up' | 'down' | 'left' | 'right' | 'next' | 'prev'

/** Enter goes down (Shift+Enter up), Tab right and on to the next row (Shift+Tab back), arrows. */
export function keyMove(key: string, shift: boolean): Move | null {
  switch (key) {
    case 'Enter':
      return shift ? 'up' : 'down'
    case 'Tab':
      return shift ? 'prev' : 'next'
    case 'ArrowUp':
      return 'up'
    case 'ArrowDown':
      return 'down'
    case 'ArrowLeft':
      return 'left'
    case 'ArrowRight':
      return 'right'
    default:
      return null
  }
}

/** A key that starts typing into a cell (replacing what is there), as in a sheet. */
export function startsEdit(key: string): boolean {
  return key.length === 1 && /[\d,.-]/.test(key)
}

export interface Cell {
  row: number
  col: number
}

export interface GridShape {
  rows: number
  cols: number
  /** Only cells that can be typed in take the cursor; the others are skipped. */
  editable: (row: number, col: number) => boolean
}

/** The next cell that can be typed in, in the direction of the move; the same cell at an edge. */
export function moveCell(from: Cell, move: Move, grid: GridShape): Cell {
  const { rows, cols, editable } = grid
  if (move === 'next' || move === 'prev') {
    const step = move === 'next' ? 1 : -1
    for (let i = from.row * cols + from.col + step; i >= 0 && i < rows * cols; i += step) {
      const cell = { row: Math.floor(i / cols), col: i % cols }
      if (editable(cell.row, cell.col)) return cell
    }
    return from
  }
  const steps: Record<typeof move, [number, number]> = { up: [-1, 0], down: [1, 0], left: [0, -1], right: [0, 1] }
  const [dr, dc] = steps[move]
  for (let r = from.row + dr, c = from.col + dc; r >= 0 && r < rows && c >= 0 && c < cols; r += dr, c += dc) {
    if (editable(r, c)) return { row: r, col: c }
  }
  return from
}
