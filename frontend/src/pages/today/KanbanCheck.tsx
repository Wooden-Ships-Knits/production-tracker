import { Fragment, useEffect, useMemo, useState, type ReactNode } from 'react'
import ExportButton from '../../components/ExportButton.tsx'
import YarnColorBox from '../../components/YarnColorBox.tsx'
import { cellX, panelThead } from '../../components/panel.ts'
import { toast } from '../../components/ui/toast-manager.ts'
import { usePagination } from '../../components/usePagination.tsx'
import { ApiError, adminApi, type KanbanImportRow, type KanbanPreviewRow, type KanbanYarnRow } from '../../lib/api.ts'
import { excelFileName, factoryToday } from '../../lib/excel.ts'
import { num, shortSo } from '../../lib/format.ts'
import { dateFormat } from '../../lib/intl.ts'
import { daysAgo } from '../report/PeriodFilter.tsx'
import KanbanRowEditor from './KanbanRowEditor.tsx'
import { FailureNote, type Failure } from './KanbanUpload.tsx'
import UploadSlot from './UploadSlot.tsx'
import { applyEdits, cardMotion, inScope, type EditField, type Edits, type Scope } from './kanbanImport.ts'
import {
  checkKanban,
  filtered,
  kanbanToMatch,
  kanbanToSave,
  leftSheet,
  placeOf,
  saveLabel,
  savedText,
  savingNote,
  savingOf,
  uploadFilters,
  uploadRows,
  yarnGrams,
  yarnsToSave,
  type UploadFilter,
  type UploadKind,
  type UploadRow,
  type Uploaded,
} from './kanbanUpload.ts'

const edge = 'first:pl-6 last:pr-6'
const th = `${cellX} ${edge} py-2 text-left text-body-sm font-semibold text-muted whitespace-nowrap`
const td = `${cellX} ${edge} py-2.5 align-top`
const dateBox = 'h-10 rounded-lg border border-line bg-paper px-2.5 text-body text-ink focus:border-blue focus:outline-none'
const COLUMNS = 9

/** A pause after a correction before the yarns are matched again. */
const SETTLE_MS = 400
const NO_ROWS: KanbanPreviewRow[] = []
const NO_YARNS: KanbanYarnRow[] = []

/** "Kam, 24 Des". */
const dayName = (iso: string) =>
  dateFormat({ weekday: 'short', day: 'numeric', month: 'short' }).format(new Date(`${iso}T00:00:00`))
const dayLabel = (iso: string) =>
  dateFormat({ day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(`${iso}T00:00:00`))

/** The rows that go in at first: a file brings a whole MASTER DATA, mostly past days, so a week back; pasted cells are
 * the rows the admin chose, so all of them. */
const firstScope = (uploaded: Uploaded): Scope => ({
  from: uploaded.kanban?.source === 'paste' ? '' : daysAgo(7),
  to: '',
  noHari: false,
})

/** What the row needs, or why it is not saved. */
function Yarns({ row, pasted }: { row: UploadRow; pasted: boolean }) {
  if (row.state === 'off') return <p className="text-muted">Tidak disimpan: kamu keluarkan dari daftar</p>
  if (row.state === 'left')
    return (
      <p>
        <strong className="text-red-hover">Tidak disimpan:</strong> {row.reasons.join('. ')}{' '}
        <span className="text-muted">({placeOf(row, pasted)})</span>
      </p>
    )
  return (
    <div className="grid gap-1">
      {row.yarns.length === 0 ? (
        <p className="text-muted">– Belum ada data benang, bisa menyusul</p>
      ) : (
        <ul aria-label="Benang yang diperlukan" className="flex flex-wrap gap-1.5">
          {row.yarns.map((y) => (
            <YarnColorBox key={y.yarn} name={y.yarn}>
              <b className="font-bold">{yarnGrams(y.grams)}</b>
            </YarnColorBox>
          ))}
        </ul>
      )}
      {row.notes.map((note) => (
        <p key={note} className="text-body-sm text-muted">
          {note}
        </p>
      ))}
    </div>
  )
}

interface Props {
  uploaded: Uploaded
  closing: boolean
  /** A file, a paste or the Dropbox workbook is being read. */
  reading: boolean
  /** Why the last one could not be read. */
  failed: Failure | null
  onFiles: (files: File[], want: UploadKind) => void
  onText: (text: string, want: UploadKind) => Promise<boolean>
  onDropbox: ((want: UploadKind) => void) | null
  onRemove: (kind: UploadKind) => void
  onClose: () => void
  onDone: () => void
}

/** Upload Kanban, the one check before the one Simpan (the user, 2026-12-26): every kanban with its yarns beside it, what
 * cannot be saved on top with why. A row that cannot be saved holds nothing back: the others are saved, it stays on
 * screen afterwards to export and correct in Excel. The yarns are matched by the server against the kanban as it will be
 * once these rows are saved (`kanbanMatch`), again after every correction. */
export default function KanbanCheck({ uploaded, closing, reading, failed, onFiles, onText, onDropbox, onRemove, onClose, onDone }: Props) {
  const { kanban, yarn } = uploaded
  const [edits, setEdits] = useState<Edits>(() => new Map())
  const [off, setOff] = useState<ReadonlySet<number>>(() => new Set())
  const [scope, setScope] = useState<Scope>(() => firstScope(uploaded))
  /** The row being corrected, and whether it stood on top: it stays where it is until Selesai. */
  const [editing, setEditing] = useState<{ index: number; top: boolean } | null>(null)
  const [filter, setFilter] = useState<UploadFilter>('all')
  const [busy, setBusy] = useState(false)
  /** After Simpan: the rows that were not saved. */
  const [left, setLeft] = useState<UploadRow[] | null>(null)

  // Another kanban file starts without the corrections of the one before.
  const [seen, setSeen] = useState(kanban)
  if (seen !== kanban) {
    setSeen(kanban)
    setEdits(new Map())
    setOff(new Set())
    setScope(firstScope(uploaded))
    setEditing(null)
    setFilter('all')
  }

  const originals = kanban?.rows ?? NO_ROWS
  const drafts = useMemo(() => applyEdits(originals, edits), [originals, edits])
  const checks = useMemo(() => checkKanban(drafts, scope, off, kanban?.source ?? 'file'), [drafts, scope, off, kanban])

  // The yarns: matched to the kanban already here when read; with a kanban file, matched again together with it.
  const [matched, setMatched] = useState<{ yarn: Uploaded['yarn']; to: KanbanImportRow[]; rows: KanbanYarnRow[] } | null>(null)
  const [matchFailed, setMatchFailed] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0)
  const to = useMemo(() => (yarn && kanban ? kanbanToMatch(checks, yarn.rows) : null), [checks, yarn, kanban])
  const waiting = to !== null && (matched?.to !== to || matched.yarn !== yarn)
  const first = matched?.yarn !== yarn
  useEffect(() => {
    if (!to || !yarn) return
    let live = true
    const timer = setTimeout(
      () => {
        setMatchFailed(null)
        adminApi
          .kanbanMatch(
            to,
            yarn.rows.map(({ row, cells }) => ({ row, cells })),
          )
          .then((rows) => live && setMatched({ yarn, to, rows }))
          .catch((e) => live && setMatchFailed(e instanceof ApiError ? e.message : 'Server tidak bisa dihubungi'))
      },
      first ? 0 : SETTLE_MS,
    )
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [to, yarn, first, attempt])
  const yarnRows = !yarn ? NO_YARNS : !kanban ? yarn.rows : matched?.yarn === yarn ? matched.rows : NO_YARNS

  const rows = useMemo(
    () => left ?? uploadRows(drafts, checks, originals, yarnRows, editing),
    [left, drafts, checks, originals, yarnRows, editing],
  )
  const filters = useMemo(() => uploadFilters(rows), [rows])
  const saving = useMemo(() => savingOf(rows), [rows])
  const shown = useMemo(() => filtered(rows, filter), [rows, filter])
  const { rows: pageRows, top, pager } = usePagination(shown, `${filter}|${scope.from}|${scope.to}|${scope.noHari}`, 'baris')

  const edit = (index: number, key: EditField, value: string | number | null) =>
    setEdits((now) => {
      const next = new Map(now)
      const change = { ...next.get(index) }
      if (originals[index]?.[key] === value) delete change[key]
      else Object.assign(change, { [key]: value })
      if (Object.keys(change).length) next.set(index, change)
      else next.delete(index)
      return next
    })
  const toggle = (index: number) =>
    setOff((now) => {
      const next = new Set(now)
      if (!next.delete(index)) next.add(index)
      return next
    })

  async function save() {
    setBusy(true)
    try {
      const report = await adminApi.importKanban(kanbanToSave(checks), yarnsToSave(yarnRows))
      const kept = rows.filter((r) => r.state === 'left')
      toast.add({
        title: saving.kanban > 0 ? 'Kanban disimpan' : 'Data benang disimpan',
        description: savedText(report, kept.length),
        type: 'success',
      })
      if (kept.length === 0) {
        onDone()
        return
      }
      setEditing(null)
      setLeft(kept)
      setFilter('all')
    } catch (e) {
      toast.add({
        title: 'Belum ada yang disimpan',
        description: e instanceof ApiError ? e.message : 'Server tidak bisa dihubungi, coba lagi',
        type: 'error',
      })
      // What is here may have changed since the check: match again.
      setMatched(null)
      setAttempt((n) => n + 1)
    } finally {
      setBusy(false)
    }
  }

  const pastedOf = (r: UploadRow) => (r.from === 'kanban' ? kanban : yarn)?.source === 'paste'
  const noHari = drafts.filter((r) => !r.target_date).length
  const fresh = checks.filter((r) => !r.row.exists).length
  const late = checks.filter((r) => r.row.target_date && r.row.target_date < daysAgo(0)).length
  // Rows with a HARI that the chosen days hide.
  const outside = drafts.flatMap((r) => (r.target_date && !inScope(r, scope) ? [r.target_date] : [])).sort()
  const orphans = yarnRows.filter((y) => y.status === 'not_found').length
  const nothing = saving.kanban + saving.yarnOnly === 0
  const locked = busy || reading

  const editor = (row: UploadRow) => {
    if (left || !row.check || editing?.index !== row.check.index) return null
    const { index } = row.check
    return (
      <KanbanRowEditor
        check={row.check}
        onEdit={(key, value) => edit(index, key, value)}
        onToggle={() => toggle(index)}
        onClose={() => setEditing(null)}
      />
    )
  }
  const editButton = (row: UploadRow) =>
    row.check &&
    !left && (
      <button
        type="button"
        aria-expanded={editing?.index === row.check.index}
        aria-label={`Ubah ${placeOf(row, pastedOf(row))}`}
        disabled={busy}
        onClick={() => {
          const { index } = row.check!
          setEditing(editing?.index === index ? null : { index, top: row.state === 'left' })
        }}
        className="-my-1.5 h-9 rounded-lg px-2.5 text-body font-semibold whitespace-nowrap text-blue hover:bg-blue-soft disabled:opacity-50"
      >
        {row.check.row.edited.size > 0 ? 'Diubah ✎' : 'Ubah'}
      </button>
    )
  const tone = (row: UploadRow) => (row.state === 'left' ? 'bg-red-soft/70' : row.state === 'off' ? 'text-muted' : '')

  const empty: ReactNode =
    waiting && !matchFailed ? (
      'Mencocokkan benang…'
    ) : filter !== 'all' ? (
      'Tidak ada baris di pilihan ini.'
    ) : outside.length > 0 ? (
      <span className="inline-grid justify-items-center gap-3">
        <span>
          {num(outside.length)} baris punya HARI di luar tanggal ini ({dayLabel(outside[0]!)}
          {outside.at(-1) !== outside[0] ? ` – ${dayLabel(outside.at(-1)!)}` : ''}).
        </span>
        <button
          type="button"
          onClick={() => setScope((s) => ({ ...s, from: '', to: '' }))}
          className="h-10 rounded-lg border border-blue bg-paper px-4 font-semibold text-blue shadow-sm hover:bg-blue-soft"
        >
          Tampilkan semua tanggal
        </button>
      </span>
    ) : noHari > 0 ? (
      'Baris di file ini tidak punya HARI. Centang "Termasuk tanpa HARI" untuk menampilkannya.'
    ) : (
      'Tidak ada baris.'
    )

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="kanban-check-title"
      className={`flex h-dvh w-full max-w-[100rem] flex-col overflow-hidden bg-paper text-ink shadow-lg sm:h-full sm:max-h-[94dvh] sm:rounded-lg ${cardMotion(closing)}`}
    >
      <header className="border-b border-line px-4 py-4 sm:px-6">
        <h2 id="kanban-check-title" className="font-display text-h2">
          {left ? `${num(left.length)} baris tidak disimpan` : 'Cek sebelum disimpan'}
        </h2>
      </header>

      {/* On a phone the whole body scrolls, so the list is not squeezed under the two boxes. */}
      <div ref={top} className="flex min-h-0 flex-1 flex-col overflow-y-auto">
        <div className="grid shrink-0 gap-3 border-b border-line bg-snow px-4 py-3 sm:px-6 sm:py-4">
          {left ? (
            <p className="text-body" role="status">
              Yang lain sudah disimpan. Betulkan baris ini di Excel, lalu upload lagi.
            </p>
          ) : (
            <>
              {failed && <FailureNote failed={failed} />}
              <div className="grid gap-3 lg:grid-cols-2">
                <UploadSlot
                  kind="kanban"
                  found={
                    kanban && {
                      count:
                        checks.length === kanban.rows.length
                          ? `${num(checks.length)} kanban`
                          : `${num(checks.length)} dari ${num(kanban.rows.length)} baris, menurut HARI`,
                      name: kanban.name,
                      note: checks.length > 0 && (
                        <p className="text-body-sm text-muted">
                          {num(fresh)} baru, {num(checks.length - fresh)} sudah ada (diperbarui)
                          {late > 0 && <span className="text-sun-ink"> · {num(late)} HARI-nya sudah lewat</span>}
                        </p>
                      ),
                    }
                  }
                  hint={
                    orphans > 0
                      ? `${num(orphans)} baris benang belum punya kanban. Tambahkan data kanbannya di sini.`
                      : 'Benangnya masuk ke kanban yang sudah ada.'
                  }
                  busy={locked}
                  onFiles={(files) => onFiles(files, 'kanban')}
                  onText={(text) => onText(text, 'kanban')}
                  onDropbox={onDropbox && (() => onDropbox('kanban'))}
                  onRemove={yarn && (() => onRemove('kanban'))}
                />
                <UploadSlot
                  kind="yarn"
                  found={
                    yarn && {
                      count: `${num(yarn.rows.length)} baris`,
                      name: yarn.name,
                      note: yarn.other_sheets.length > 0 && (
                        <p className="text-body-sm text-sun-ink">
                          Dibaca dari sheet {yarn.sheet}. Sheet lain yang juga berisi benang tidak dibaca:{' '}
                          {yarn.other_sheets.join(', ')}
                        </p>
                      ),
                    }
                  }
                  hint="Boleh menyusul."
                  busy={locked}
                  onFiles={(files) => onFiles(files, 'yarn')}
                  onText={(text) => onText(text, 'yarn')}
                  onDropbox={null}
                  onRemove={kanban && (() => onRemove('yarn'))}
                />
              </div>
            </>
          )}
          {!left && (
            <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
              <div role="group" aria-label="Baris yang ditampilkan" className="flex flex-wrap gap-2">
                {filters.map(({ key, label, count }) => {
                  const red = key === 'left' && count > 0
                  return (
                    <button
                      key={key}
                      type="button"
                      aria-pressed={filter === key}
                      disabled={count === 0 && key !== 'all' && filter !== key}
                      onClick={() => setFilter(key)}
                      className={`h-10 rounded-lg border px-3 text-body font-semibold tabular-nums disabled:opacity-50 ${
                        red
                          ? `bg-red-soft text-red-hover ${filter === key ? 'border-red' : 'border-red/30 hover:border-red'}`
                          : filter === key
                            ? 'border-blue bg-blue-soft text-blue'
                            : 'border-line bg-paper text-ink enabled:hover:border-blue'
                      }`}
                    >
                      {label} ({num(count)})
                    </button>
                  )
                })}
              </div>
              {kanban && (
                <div role="group" aria-label="HARI kanban yang disimpan" className="flex flex-wrap items-center gap-2 text-body">
                  <label className="flex items-center gap-2 text-muted">
                    HARI
                    <input
                      type="date"
                      aria-label="HARI dari"
                      className={dateBox}
                      value={scope.from}
                      disabled={busy}
                      onChange={(e) => setScope((s) => ({ ...s, from: e.target.value }))}
                    />
                  </label>
                  <label className="flex items-center gap-2 text-muted">
                    sampai
                    <input
                      type="date"
                      className={dateBox}
                      value={scope.to}
                      disabled={busy}
                      onChange={(e) => setScope((s) => ({ ...s, to: e.target.value }))}
                    />
                  </label>
                  {(scope.from || scope.to) && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => setScope((s) => ({ ...s, from: '', to: '' }))}
                      className="h-10 rounded-lg px-2.5 font-semibold text-blue hover:bg-blue-soft disabled:opacity-50"
                    >
                      Semua tanggal
                    </button>
                  )}
                  {noHari > 0 && (
                    <label className="flex min-h-10 cursor-pointer items-center gap-2">
                      <input
                        type="checkbox"
                        className="size-4 shrink-0 accent-blue"
                        checked={scope.noHari}
                        disabled={busy}
                        onChange={(e) => setScope((s) => ({ ...s, noHari: e.target.checked }))}
                      />
                      Termasuk tanpa HARI ({num(noHari)})
                    </label>
                  )}
                </div>
              )}
            </div>
          )}
          {matchFailed && !left && (
            <div role="alert" className="flex flex-wrap items-center gap-3 text-body font-semibold text-red-hover">
              Benang belum bisa dicocokkan: {matchFailed}
              <button
                type="button"
                onClick={() => setAttempt((n) => n + 1)}
                className="h-9 rounded-lg px-2.5 text-blue hover:bg-blue-soft"
              >
                Coba lagi
              </button>
            </div>
          )}
        </div>

        {shown.length === 0 && <div className="px-4 py-10 text-center text-body text-muted">{empty}</div>}
        {shown.length > 0 && (
          <>
            {/* Tablet and phone: one card per row. */}
            <ul className="divide-y divide-line xl:hidden">
              {pageRows.map((row) => (
                <li key={row.key} className={`grid gap-2 px-4 py-3 text-body sm:px-6 ${tone(row)}`}>
                  <div className="flex items-start justify-between gap-3">
                    <div className="grid min-w-0 gap-0.5">
                      <span className="font-semibold break-words">{row.name ?? row.style ?? 'Tanpa nama produk'}</span>
                      {row.name === null && <span>{[row.color, row.size].filter(Boolean).join(' · ')}</span>}
                      <span className="text-body-sm text-muted">
                        {[
                          row.so ? `SO ${shortSo(row.so)}` : 'Tanpa SO',
                          row.qty === null ? 'Qty kosong' : `${num(row.qty)} pcs`,
                          row.line ?? 'Tanpa line',
                          row.target_date ? dayName(row.target_date) : 'Tanpa HARI',
                        ].join(' · ')}
                      </span>
                    </div>
                    {editButton(row)}
                  </div>
                  <Yarns row={row} pasted={pastedOf(row)} />
                  {editor(row)}
                </li>
              ))}
            </ul>

            <table className="hidden w-full border-collapse text-body xl:table">
              <thead className={`${panelThead} sticky top-0 z-10`}>
                <tr>
                  <th className={th}>Hari</th>
                  <th className={th}>SO</th>
                  <th className={th}>Style</th>
                  <th className={th}>Warna</th>
                  <th className={th}>Size</th>
                  <th className={`${th} text-right`}>Qty</th>
                  <th className={th}>Line</th>
                  <th className={th}>Benang yang diperlukan</th>
                  <th className={th} aria-label="Ubah" />
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {pageRows.map((row) => {
                  const open = editor(row)
                  return (
                    <Fragment key={row.key}>
                      <tr className={tone(row)}>
                        <td className={`${td} whitespace-nowrap`}>{row.target_date ? dayName(row.target_date) : '–'}</td>
                        <td className={`${td} whitespace-nowrap tabular-nums`} title={row.so ?? undefined}>
                          {shortSo(row.so) ?? '–'}
                        </td>
                        {row.name === null ? (
                          <>
                            <td className={`${td} min-w-44`}>{row.style ?? '–'}</td>
                            <td className={`${td} min-w-32`}>{row.color ?? '–'}</td>
                            <td className={`${td} whitespace-nowrap`}>{row.size ?? '–'}</td>
                          </>
                        ) : (
                          <td colSpan={3} className={td}>
                            {row.name}
                          </td>
                        )}
                        <td className={`${td} text-right tabular-nums`}>{row.qty === null ? '–' : num(row.qty)}</td>
                        <td className={`${td} whitespace-nowrap`}>{row.line ?? '–'}</td>
                        <td className={`${td} w-1/2`}>
                          <Yarns row={row} pasted={pastedOf(row)} />
                        </td>
                        <td className={`${td} text-right`}>{editButton(row)}</td>
                      </tr>
                      {open && (
                        <tr className="border-t-0!">
                          <td colSpan={COLUMNS} className="px-6 pb-4">
                            {open}
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  )
                })}
              </tbody>
            </table>
          </>
        )}
      </div>
      {pager}

      <footer className="flex flex-col gap-3 border-t border-line px-4 py-3 text-body sm:flex-row sm:items-center sm:justify-between sm:px-6 sm:py-4">
        {left ? (
          <span />
        ) : (
          <p role="status" className="min-w-0">
            {waiting ? (
              matchFailed ? (
                'Belum bisa disimpan'
              ) : (
                'Mencocokkan benang…'
              )
            ) : nothing ? (
              <strong>Belum ada yang bisa disimpan</strong>
            ) : (
              <>
                <strong className="tabular-nums">
                  {saving.kanban > 0 ? `${num(saving.kanban)} kanban disimpan` : `Benang ${num(saving.yarnOnly)} kanban disimpan`}
                </strong>
                <span className="text-muted tabular-nums">{savingNote(saving)}</span>
              </>
            )}
          </p>
        )}
        {left ? (
          <div className="flex items-center justify-end gap-2 sm:gap-3">
            <ExportButton
              fileName={excelFileName(['Upload kanban', 'tidak disimpan'], factoryToday())}
              sheets={() => [leftSheet(left)]}
            />
            <button
              type="button"
              onClick={onDone}
              className="h-12 rounded-lg bg-blue px-6 font-semibold text-paper shadow-sm hover:bg-blue-hover"
            >
              Tutup
            </button>
          </div>
        ) : (
          <div className="flex shrink-0 items-center gap-2 sm:gap-3">
            <button
              type="button"
              onClick={onClose}
              disabled={busy}
              className="h-12 flex-1 rounded-lg border border-blue bg-paper px-5 font-semibold text-blue shadow-sm hover:bg-blue-soft disabled:opacity-50 sm:flex-none"
            >
              Batal
            </button>
            <button
              type="button"
              onClick={() => void save()}
              disabled={locked || waiting || nothing}
              className="h-12 flex-2 rounded-lg bg-blue px-5 font-semibold whitespace-nowrap text-paper tabular-nums shadow-sm enabled:hover:bg-blue-hover disabled:cursor-not-allowed disabled:opacity-50 sm:flex-none sm:px-6"
            >
              {busy ? 'Menyimpan…' : saveLabel(saving)}
            </button>
          </div>
        )}
      </footer>
    </div>
  )
}
