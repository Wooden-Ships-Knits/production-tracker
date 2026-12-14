import { useMemo, useState } from 'react'
import { ApiError, adminApi, type KanbanPreview } from '../../lib/api.ts'
import { num } from '../../lib/format.ts'
import { cellX, panelThead } from '../../components/panel.ts'
import { toast } from '../../components/ui/toast-manager.ts'
import { daysAgo } from '../report/PeriodFilter.tsx'
import {
  applyEdits,
  cardMotion,
  inScope,
  overlayMotion,
  problemsOf,
  toImport,
  twinsOf,
  type DraftRow,
  type EditField,
  type Edits,
  type Scope,
} from './kanbanImport.ts'
import { dateFormat } from '../../lib/intl.ts'

const PAGE = 50

// Room for what the kanban writes in each column (the inputs would shrink to nothing otherwise).
type TextField = Exclude<EditField, 'qty' | 'target_date'>
const WIDTH: Record<TextField, string> = {
  so_number: 'min-w-48',
  style: 'min-w-80',
  color: 'min-w-72',
  size: 'min-w-20',
  account: 'min-w-24',
  line: 'min-w-28',
}

const th = `${cellX} py-2 text-left text-body-sm font-semibold text-muted whitespace-nowrap`
const td = `${cellX} py-1.5 align-top`
// A cell to correct: reads as text until pointed at or focused.
const field =
  'h-9 w-full min-w-0 rounded-md border border-transparent bg-transparent px-1.5 text-body text-ink hover:border-line focus:border-blue focus:bg-paper focus:outline-none'
const changed = 'bg-blue-soft!'
// The cards below xl (tablet, phone, a small laptop): a field looks like a field (no table row to line it up).
const cardField =
  'h-10 w-full min-w-0 rounded-md border border-line bg-paper px-2 text-body text-ink focus:border-blue focus:outline-none'
const cardLabel = 'grid min-w-0 content-start gap-1 text-body-sm font-semibold text-muted'
const rangeInput =
  'h-10 w-full rounded-lg border border-line bg-paper px-3 text-body font-normal text-ink hover:border-blue sm:w-auto'
const pager =
  'h-9 rounded-lg border border-line bg-paper px-3 text-body font-semibold text-ink shadow-sm enabled:hover:border-blue disabled:opacity-40'

/** "Jum, 11 Des 2026". */
const dayName = (iso: string) =>
  dateFormat({
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  }).format(new Date(`${iso}T00:00:00`))
/** "21 Sep 2026". */
const dayLabel = (iso: string) =>
  dateFormat({ day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(`${iso}T00:00:00`))

interface Props {
  preview: KanbanPreview
  /** The close animation is playing (Batal or a finished import). */
  closing: boolean
  onClose: () => void
  /** Back to choosing the file or the pasted cells (the corrections here are dropped). */
  onBack: () => void
  /** After a successful import: the Kanban page loads again. */
  onDone: () => void
}

/** Upload Kanban, the confirmation pop-up (the user, 2026-12-12): every row of the sheet with the
 * Kanban page's columns, so nothing is imported unseen. The admin chooses the rows by HARI (a whole
 * MASTER DATA of past days would all show as Terlambat), unticks what stays out, and corrects what
 * Excel was read wrong (a HARI that is not a date, a missing qty; a barcode the kiosk cannot scan, or twice, is named and the row unticked). Import sends the
 * chosen rows as shown; it waits until no chosen row has a problem left. */
export default function KanbanImportDialog({ preview, closing, onClose, onBack, onDone }: Props) {
  const today = daysAgo(0)
  const [edits, setEdits] = useState<Edits>(() => new Map())
  const [off, setOff] = useState<ReadonlySet<number>>(() => new Set())
  // A week back by default: late jobs of last week come along, months of history do not.
  // A file brings a whole MASTER DATA, mostly past days: a week back by default. Pasted cells are
  // the rows the admin chose: all of them.
  const [scope, setScope] = useState<Scope>({
    from: preview.source === 'paste' ? '' : daysAgo(7),
    to: '',
    noHari: false,
  })
  const [onlyProblems, setOnlyProblems] = useState(false)
  const [page, setPage] = useState(0)
  const [busy, setBusy] = useState(false)

  const drafts = useMemo(() => applyEdits(preview.rows, edits), [preview.rows, edits])
  // Rows in the chosen HARI range, with their place in `drafts` (the key of an edit).
  const scoped = useMemo(
    () => drafts.flatMap((row, index) => (inScope(row, scope) ? [{ row, index }] : [])),
    [drafts, scope],
  )
  const chosen = useMemo(() => scoped.filter(({ index }) => !off.has(index)), [scoped, off])
  const twins = useMemo(() => twinsOf(chosen.map(({ row }) => row)), [chosen])
  const problems = useMemo(() => {
    const map = new Map<number, string[]>()
    for (const { row, index } of chosen) {
      const list = problemsOf(row, twins.get(row.row) ?? null, preview.source)
      if (list.length) map.set(index, list)
    }
    return map
  }, [chosen, twins, preview.source])
  const shown = onlyProblems ? scoped.filter(({ index }) => problems.has(index)) : scoped
  const pages = Math.max(1, Math.ceil(shown.length / PAGE))
  const at = Math.min(page, pages - 1)
  const pageRows = shown.slice(at * PAGE, at * PAGE + PAGE)

  const fresh = chosen.filter(({ row }) => !row.exists).length
  const pieces = chosen.reduce((sum, { row }) => sum + (row.qty ?? 0), 0)
  const late = chosen.filter(({ row }) => row.target_date && row.target_date < today).length
  const noHariCount = drafts.filter((r) => !r.target_date).length
  const allOn = scoped.length > 0 && chosen.length === scoped.length

  const edit = (index: number, key: EditField, value: string | number | null) =>
    setEdits((now) => {
      const next = new Map(now)
      const original = preview.rows[index]
      const change = { ...next.get(index) }
      if (original && original[key] === value) delete change[key]
      else Object.assign(change, { [key]: value })
      if (Object.keys(change).length) next.set(index, change)
      else next.delete(index)
      return next
    })
  const tick = (index: number) =>
    setOff((now) => {
      const next = new Set(now)
      if (next.has(index)) next.delete(index)
      else next.add(index)
      return next
    })
  const setRange = (change: Partial<Scope>) => {
    setScope((now) => ({ ...now, ...change }))
    setPage(0)
  }

  async function runImport() {
    setBusy(true)
    try {
      const report = await adminApi.importKanban(chosen.map(({ row }) => toImport(row)))
      toast.add({
        title: 'Kanban diimport',
        description: `${num(report.inserted)} job baru, ${num(report.updated)} diperbarui`,
        type: 'success',
      })
      onDone()
    } catch (e) {
      toast.add({
        title: 'Kanban gagal diimport',
        description: e instanceof ApiError ? e.message : 'Server tidak bisa dihubungi, coba lagi',
        type: 'error',
      })
    } finally {
      setBusy(false)
    }
  }

  // No Barcode column (the user, 2026-12-12): a barcode problem names the code; the row is unticked.
  // The cells are the same in the table (wide screens) and the cards (tablet, phone); only the frame
  // differs. A text cell is uncontrolled: kept while typing, written to the draft when it is left
  // (51k rows are not recomputed on every key); `key` resets it when the value changes elsewhere.
  const textInput = (row: DraftRow, index: number, key: TextField, label: string, look: string) => (
    <input
      key={`${index}-${key}-${row[key] ?? ''}`}
      className={`${look} ${row.edited.has(key) ? changed : ''}`}
      defaultValue={row[key] ?? ''}
      aria-label={`${label} baris ${row.row}`}
      onBlur={(e) => {
        const value = e.target.value
        if (value !== (row[key] ?? '')) edit(index, key, value || null)
      }}
      onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
    />
  )
  const dateInput = (row: DraftRow, index: number, look: string) => (
    <>
      <input
        type="date"
        className={`${look} ${row.edited.has('target_date') ? changed : ''}`}
        value={row.target_date ?? ''}
        aria-label={`HARI baris ${row.row}`}
        onChange={(e) => edit(index, 'target_date', e.target.value || null)}
      />
      {/* What Excel had, when it was not read as a date (or the date read from it). */}
      {row.target_text && !row.edited.has('target_date') && (
        <span className="block px-1.5 text-body-sm text-muted">
          {row.target_date ? dayName(row.target_date) : `Tertulis: ${row.target_text}`}
        </span>
      )}
    </>
  )
  const qtyInput = (row: DraftRow, index: number, look: string) => (
    <input
      key={`${index}-qty-${row.qty ?? ''}`}
      type="number"
      min={1}
      step={1}
      inputMode="numeric"
      className={`${look} text-right tabular-nums ${row.edited.has('qty') ? changed : ''}`}
      defaultValue={row.qty ?? ''}
      aria-label={`Qty baris ${row.row}`}
      onBlur={(e) => {
        const value = e.target.value === '' ? null : Number(e.target.value)
        if (value !== row.qty) edit(index, 'qty', value)
      }}
      onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
    />
  )
  const statusOf = (row: DraftRow, on: boolean, issues: string[]) =>
    issues.length > 0 ? (
      <ul className="grid gap-0.5 text-body-sm font-semibold text-red-hover">
        {issues.map((text) => (
          <li key={text}>! {text}</li>
        ))}
      </ul>
    ) : (
      <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-body-sm">
        <span
          className={`inline-flex rounded-full px-2.5 py-0.5 font-semibold whitespace-nowrap ${
            row.exists ? 'bg-snow text-muted ring-1 ring-line' : 'bg-kale-soft text-kale-ink'
          }`}
        >
          {row.exists ? 'Diperbarui' : 'Baru'}
        </span>
        {row.edited.size > 0 && <span className="text-blue">Diubah</span>}
        {!on && <span>Tidak diimport</span>}
      </span>
    )
  const selectAll = () =>
    setOff((now) => {
      const next = new Set(now)
      for (const { index } of scoped) {
        if (allOn) next.add(index)
        else next.delete(index)
      }
      return next
    })
  // Rows with a HARI that the date range hides, and the days they fall on.
  const outside = drafts.filter((r) => r.target_date && !inScope(r, scope)).map((r) => r.target_date!).sort()
  const empty = onlyProblems ? (
    'Tidak ada baris bermasalah.'
  ) : outside.length > 0 ? (
    <span className="inline-grid justify-items-center gap-3">
      <span>
        {num(outside.length)} baris punya HARI di luar rentang ini ({dayLabel(outside[0]!)}
        {outside.length > 1 && outside.at(-1) !== outside[0] ? ` – ${dayLabel(outside.at(-1)!)}` : ''}).
      </span>
      <button
        type="button"
        onClick={() => {
          setScope((s) => ({ ...s, from: '', to: '' }))
          setPage(0)
        }}
        className="h-10 rounded-lg border border-blue bg-paper px-4 font-semibold text-blue shadow-sm hover:bg-blue-soft"
      >
        Tampilkan semua tanggal
      </button>
    </span>
  ) : (
    'Tidak ada baris dengan HARI di rentang ini.'
  )

  return (
    // A phone gets the whole screen; from sm up a card over the page.
    <div className={`fixed inset-0 z-50 grid place-items-center bg-ink/30 backdrop-blur-sm sm:p-6 ${overlayMotion(closing)}`}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="kanban-import-title"
        className={`flex h-dvh w-full max-w-[1880px] flex-col overflow-hidden bg-paper text-ink shadow-lg sm:h-full sm:max-h-[94dvh] sm:rounded-lg ${cardMotion(closing)}`}
      >
        <header className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 border-b border-line px-4 py-4 sm:px-6">
          <h2 id="kanban-import-title" className="font-display text-h2">
            Cek data kanban sebelum diimport
          </h2>
          <p className="text-body-sm text-muted">
            {num(preview.rows.length)} baris terbaca{preview.source === 'paste' ? ' dari tempelan' : ''}
          </p>
        </header>

        {/* Which rows go in: two dates side by side on a phone, one line from sm up. */}
        <div className="grid grid-cols-2 items-end gap-x-3 gap-y-2 border-b border-line bg-snow px-4 py-3 sm:flex sm:flex-wrap sm:gap-x-6 sm:gap-y-3 sm:px-6">
          <label className="grid gap-1 text-body-sm font-semibold text-muted">
            HARI dari
            <input
              type="date"
              className={rangeInput}
              value={scope.from}
              onChange={(e) => setRange({ from: e.target.value })}
            />
          </label>
          <label className="grid gap-1 text-body-sm font-semibold text-muted">
            sampai
            <input type="date" className={rangeInput} value={scope.to} onChange={(e) => setRange({ to: e.target.value })} />
          </label>
          {(scope.from || scope.to) && (
            <button
              type="button"
              onClick={() => setRange({ from: '', to: '' })}
              className="col-span-2 h-10 rounded-lg border border-line bg-paper px-3 text-body font-semibold text-ink hover:border-blue"
            >
              Semua tanggal
            </button>
          )}
          <label className="col-span-2 flex min-h-10 cursor-pointer items-center gap-2 text-body">
            <input
              type="checkbox"
              className="size-4 shrink-0 accent-blue"
              checked={scope.noHari}
              onChange={(e) => setRange({ noHari: e.target.checked })}
            />
            Termasuk baris tanpa HARI ({num(noHariCount)})
          </label>
          <label className="col-span-2 flex min-h-10 cursor-pointer items-center gap-2 text-body">
            <input
              type="checkbox"
              className="size-4 shrink-0 accent-blue"
              checked={onlyProblems}
              onChange={(e) => {
                setOnlyProblems(e.target.checked)
                setPage(0)
              }}
            />
            Hanya yang bermasalah ({num(problems.size)})
          </label>
        </div>

        <div className="border-b border-line px-4 py-2.5 text-body sm:px-6" role="status" aria-live="polite">
          <strong className="tabular-nums">{num(chosen.length)}</strong> job akan diimport (
          <span className="tabular-nums">{num(fresh)}</span> baru,{' '}
          <span className="tabular-nums">{num(chosen.length - fresh)}</span> diperbarui,{' '}
          <span className="tabular-nums">{num(pieces)}</span> pcs)
          {problems.size > 0 && (
            <span className="block font-semibold text-red sm:inline">
              <span className="hidden sm:inline"> · </span>! {num(problems.size)} baris bermasalah: perbaiki atau
              hilangkan centangnya
            </span>
          )}
          {late > 0 && (
            <span className="block text-body-sm text-sun-ink">
              {num(late)} job HARI-nya sudah lewat: tampil Terlambat di Kanban selama belum diterima ST5.
            </span>
          )}
        </div>

        <div className="min-h-0 flex-1 overflow-auto">
          {/* Tablet and phone: one card per row, every field labelled. */}
          <div className="xl:hidden">
            <label className="sticky top-0 z-10 flex cursor-pointer items-center gap-2.5 border-b border-line bg-snow px-4 py-2.5 text-body font-semibold">
              <input type="checkbox" className="size-5 accent-blue" checked={allOn} onChange={selectAll} />
              Pilih semua ({num(scoped.length)})
            </label>
            {pageRows.length === 0 && <p className="px-4 py-6 text-center text-muted">{empty}</p>}
            <ul className="divide-y divide-line">
              {pageRows.map(({ row, index }) => {
                const on = !off.has(index)
                const issues = problems.get(index) ?? []
                return (
                  <li key={index} className={`grid gap-3 px-4 py-3 ${issues.length ? 'bg-red-soft' : on ? '' : 'text-muted'}`}>
                    <div className="flex items-start justify-between gap-3">
                      <label className="flex cursor-pointer items-center gap-2.5 text-body font-semibold">
                        <input
                          type="checkbox"
                          className="size-5 accent-blue"
                          checked={on}
                          onChange={() => tick(index)}
                          aria-label={`Import baris ${row.row}`}
                        />
                        Import
                      </label>
                      <div className="text-right">{statusOf(row, on, issues)}</div>
                    </div>
                    <div className="grid grid-cols-2 gap-x-3 gap-y-2 sm:grid-cols-4">
                      <label className={`${cardLabel} col-span-2 sm:col-span-1`}>
                        Hari
                        {dateInput(row, index, cardField)}
                      </label>
                      <label className={`${cardLabel} col-span-2 sm:col-span-1`}>
                        SO
                        {textInput(row, index, 'so_number', 'SO', cardField)}
                      </label>
                      <label className={`${cardLabel} col-span-2`}>
                        Style
                        {textInput(row, index, 'style', 'Style', cardField)}
                      </label>
                      <label className={`${cardLabel} col-span-2`}>
                        Warna
                        {textInput(row, index, 'color', 'Warna', cardField)}
                      </label>
                      <label className={cardLabel}>
                        Ukuran
                        {textInput(row, index, 'size', 'Ukuran', cardField)}
                      </label>
                      <label className={cardLabel}>
                        Qty
                        {qtyInput(row, index, cardField)}
                      </label>
                      <label className={cardLabel}>
                        Account
                        {textInput(row, index, 'account', 'Account', cardField)}
                      </label>
                      <label className={cardLabel}>
                        Line
                        {textInput(row, index, 'line', 'Line', cardField)}
                      </label>
                    </div>
                  </li>
                )
              })}
            </ul>
          </div>

          {/* Wide screens: the Kanban page's columns; wider than the window, it scrolls sideways. */}
          <table className="hidden w-full border-collapse text-body xl:table">
            <thead className={`${panelThead} sticky top-0 z-10`}>
              <tr>
                <th className={`${th} w-10`}>
                  <input
                    type="checkbox"
                    className="size-4 accent-blue"
                    checked={allOn}
                    aria-label="Pilih semua baris di rentang HARI ini"
                    onChange={selectAll}
                  />
                </th>
                <th className={th}>Hari</th>
                <th className={th}>SO</th>
                <th className={th}>Style</th>
                <th className={th}>Warna</th>
                <th className={th}>Ukuran</th>
                <th className={th}>Account</th>
                <th className={th}>Line</th>
                <th className={`${th} text-right`}>Qty</th>
                <th className={th}>Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {pageRows.length === 0 && (
                <tr>
                  <td colSpan={10} className={`${cellX} py-6 text-center text-muted`}>
                    {empty}
                  </td>
                </tr>
              )}
              {pageRows.map(({ row, index }) => {
                const on = !off.has(index)
                const issues = problems.get(index) ?? []
                return (
                  <tr key={index} className={issues.length ? 'bg-red-soft' : on ? undefined : 'text-muted'}>
                    <td className={`${td} pt-3`}>
                      <input
                        type="checkbox"
                        className="size-4 accent-blue"
                        checked={on}
                        onChange={() => tick(index)}
                        aria-label={`Import baris ${row.row}`}
                      />
                    </td>
                    <td className={`${td} min-w-40`}>{dateInput(row, index, field)}</td>
                    <td className={`${td} ${WIDTH.so_number}`}>{textInput(row, index, 'so_number', 'SO', field)}</td>
                    <td className={`${td} ${WIDTH.style}`}>{textInput(row, index, 'style', 'Style', field)}</td>
                    <td className={`${td} ${WIDTH.color}`}>{textInput(row, index, 'color', 'Warna', field)}</td>
                    <td className={`${td} ${WIDTH.size}`}>{textInput(row, index, 'size', 'Ukuran', field)}</td>
                    <td className={`${td} ${WIDTH.account}`}>{textInput(row, index, 'account', 'Account', field)}</td>
                    <td className={`${td} ${WIDTH.line}`}>{textInput(row, index, 'line', 'Line', field)}</td>
                    <td className={`${td} min-w-24`}>{qtyInput(row, index, field)}</td>
                    <td className={`${td} min-w-48 pt-2.5`}>{statusOf(row, on, issues)}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>

        {/* Phone: Batal / Import full width on top, the pages under them; from sm up one line. */}
        <footer className="flex flex-col-reverse gap-3 border-t border-line bg-snow px-4 py-3 sm:flex-row sm:items-center sm:justify-between sm:px-6 sm:py-4">
          <div className="flex items-center justify-between gap-2 text-body sm:justify-start">
            <button type="button" className={pager} disabled={at === 0} onClick={() => setPage(at - 1)}>
              ‹ <span className="hidden sm:inline">Sebelumnya</span>
            </button>
            <span className="px-2 tabular-nums text-muted">
              Halaman {num(at + 1)} dari {num(pages)}
            </span>
            <button type="button" className={pager} disabled={at >= pages - 1} onClick={() => setPage(at + 1)}>
              <span className="hidden sm:inline">Berikutnya</span> ›
            </button>
          </div>
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={onBack}
              disabled={busy}
              className="h-12 flex-1 rounded-lg px-4 text-body font-semibold text-blue hover:bg-blue-soft disabled:opacity-50 sm:flex-none"
            >
              ‹ Kembali
            </button>
            <button
              type="button"
              onClick={onClose}
              disabled={busy}
              className="h-12 flex-1 rounded-lg border border-blue bg-paper px-5 text-body font-semibold text-blue shadow-sm hover:bg-blue-soft disabled:opacity-50 sm:flex-none"
            >
              Batal
            </button>
            <button
              type="button"
              onClick={() => void runImport()}
              disabled={busy || chosen.length === 0 || problems.size > 0}
              className="h-12 flex-1 rounded-lg bg-blue px-6 text-body font-semibold text-paper shadow-sm enabled:hover:bg-blue-hover disabled:cursor-not-allowed disabled:opacity-50 sm:flex-none"
            >
              {busy ? 'Mengimport…' : `Import ${num(chosen.length)} job`}
            </button>
          </div>
        </footer>
      </div>
    </div>
  )
}
