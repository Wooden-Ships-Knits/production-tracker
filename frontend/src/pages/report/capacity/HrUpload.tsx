import { useMemo, useRef, useState } from 'react'
import { ApiError, capacityApi, type CapacityDay, type CapacityHrRow, type HrOperatorRow, type HrPreview } from '../../../lib/api.ts'
import { num } from '../../../lib/format.ts'
import { cellX, panelThead } from '../../../components/panel.ts'
import { toast } from '../../../components/ui/toast-manager.ts'
import { CLOSE_MS, cardMotion, overlayMotion, pastedRows } from '../../today/kanbanImport.ts'
import { oneDigit } from './capacityColumns.ts'
import {
  HR_LABELS,
  hrImportRows,
  hrPlan,
  operatorChanges,
  operatorCounts,
  operatorImport,
  untouchedLines,
  type HrCell,
  type HrPlanRow,
} from './hrImport.ts'
import { specialtyLabel } from './workerDetail.ts'

interface Props {
  /** The day on screen: the import returns its sheet, whose Data HR variance compares that day with it. */
  day: string
  /** Data HR as on screen, to show what changes. */
  current: readonly CapacityHrRow[]
  /** Shows the day the server sends back (useCapacityDay `saved`). */
  edit: (request: Promise<CapacityDay>) => Promise<void>
  onClose: () => void
}

type Source = 'file' | 'paste'
const FAILED: Record<Source, string> = {
  file: 'File tidak bisa dibaca',
  paste: 'Data tempelan tidak bisa dibaca',
}

// Side by side (md+) the two cards share their rows (subgrid): titles, texts and boxes line up.
const option =
  'grid content-start gap-3 rounded-lg border border-line bg-paper p-4 shadow-sm sm:p-5 md:row-span-4 md:grid-rows-subgrid'
const optionTitle = 'font-display text-h3'
const primary =
  'h-11 rounded-lg bg-blue px-5 text-body font-semibold text-paper shadow-sm enabled:hover:bg-blue-hover disabled:cursor-not-allowed disabled:opacity-50'
const th = `${cellX} py-2 text-body-sm font-semibold text-muted whitespace-nowrap`

/** Upload Data HR (the user, 2026-12-23; admin only): the HR manpower per line (Rajut, Linking, Finishing,
 * QC + leader, Total, Mekanik) from an Excel file (the table Data HR of sheet Menu is found by itself) or
 * from its cells copied and pasted, then every line with its numbers before → after to confirm. Only the
 * file's columns and lines are written; the rest keeps what was typed. HR's list of people (NIK, NAME,
 * POSITION: sheet Data HRD or EMPLOYE) in the same file, or pasted, gives each operator's section (the user,
 * 2026-12-24): the manpower column they count in. */
export default function HrUpload({ day, current, edit, onClose }: Props) {
  const fileInput = useRef<HTMLInputElement>(null)
  const [text, setText] = useState('')
  const [reading, setReading] = useState<Source | null>(null)
  const [dragging, setDragging] = useState(false)
  const [preview, setPreview] = useState<HrPreview | null>(null)
  const [busy, setBusy] = useState(false)
  // Closing (Batal, or after the import) plays the close animation first, then leaves.
  const [closing, setClosing] = useState(false)
  const leaving = useRef(false)
  const close = () => {
    if (leaving.current) return
    leaving.current = true
    setClosing(true)
    setTimeout(onClose, CLOSE_MS)
  }

  const plan = useMemo(() => (preview ? hrPlan(preview, current) : []), [preview, current])
  const rows = useMemo(() => hrImportRows(plan), [plan])
  const people = useMemo(() => (preview ? operatorChanges(preview) : []), [preview])
  const total = [rows.length && `${num(rows.length)} line`, people.length && `${num(people.length)} operator`]
    .filter(Boolean)
    .join(' dan ')
  const problems = plan.filter((r) => r.state === 'problem').length
  const skipped = plan.filter((r) => r.state === 'skipped')
  const untouched = useMemo(() => untouchedLines(plan, current), [plan, current])
  const lines = pastedRows(text)

  async function read(how: Source, load: () => Promise<HrPreview>) {
    setReading(how)
    try {
      setPreview(await load())
    } catch (e) {
      toast.add({
        title: FAILED[how],
        description: e instanceof ApiError ? e.message : 'Server tidak bisa dihubungi, coba lagi',
        type: 'error',
      })
    } finally {
      setReading(null)
    }
  }
  const readFile = (file: File) => void read('file', () => capacityApi.hrPreview(file))

  async function runImport() {
    setBusy(true)
    try {
      await edit(capacityApi.importHr(day, rows, operatorImport(people)))
      toast.add({
        title: 'Data HR diimport',
        description: [
          rows.length > 0 && `${num(rows.length)} line diperbarui: ${rows.map((r) => r.line).join(', ')}`,
          people.length > 0 && `${num(people.length)} operator diperbarui bagiannya`,
        ]
          .filter(Boolean)
          .join('. '),
        type: 'success',
      })
      close()
    } catch (e) {
      toast.add({
        title: 'Data HR gagal diimport',
        description: e instanceof ApiError ? e.message : 'Server tidak bisa dihubungi, coba lagi',
        type: 'error',
      })
    } finally {
      setBusy(false)
    }
  }

  return (
    // A phone gets the whole screen; from sm up a card over the page.
    <div className={`fixed inset-0 z-50 grid place-items-center bg-ink/30 backdrop-blur-sm sm:p-6 ${overlayMotion(closing)}`}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="hr-upload-title"
        className={`flex h-dvh w-full max-w-5xl flex-col overflow-hidden bg-paper text-ink shadow-lg sm:h-auto sm:max-h-[94dvh] sm:rounded-lg ${cardMotion(closing)}`}
      >
        <header className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 border-b border-line px-4 py-4 sm:px-6">
          <h2 id="hr-upload-title" className="font-display text-h2">
            {preview ? 'Cek Data HR sebelum diimport' : 'Upload Data HR'}
          </h2>
          {preview && (
            <p className="text-body-sm text-muted">
              {preview.rows.length > 0 &&
                `${num(preview.rows.length)} line terbaca ${preview.source === 'paste' ? 'dari tempelan' : `dari sheet ${preview.sheet}`}`}
              {preview.rows.length > 0 && preview.operators && ' · '}
              {preview.operators &&
                `${num(preview.operators.rows.length)} operator terbaca ${preview.source === 'paste' ? 'dari tempelan' : `dari sheet ${preview.operators.sheet}`}`}
            </p>
          )}
        </header>

        {preview ? (
          <>
            <div className="border-b border-line px-4 py-2.5 text-body sm:px-6" role="status" aria-live="polite">
              {preview.rows.length > 0 && (
                <>
                  <strong className="tabular-nums">{num(rows.length)}</strong> line berubah
                </>
              )}
              {preview.rows.length > 0 && preview.operators && ' · '}
              {preview.operators && (
                <>
                  <strong className="tabular-nums">{num(people.length)}</strong> operator baru atau berubah
                </>
              )}
              {problems > 0 && (
                <span className="block font-semibold text-red sm:inline">
                  <span className="hidden sm:inline"> · </span>! {num(problems)} line bermasalah: perbaiki di Excel
                  lalu baca lagi
                </span>
              )}
              {preview.rows.length > 0 && (
                <span className="block text-body-sm text-muted">
                  Yang diimport hanya kolom yang ada di file; sel kosong ikut dikosongkan.
                  {untouched.length > 0 && ` ${untouched.join(', ')} tidak ada di file: tetap.`}
                  {skipped.length > 0 &&
                    ` ${skipped.map((r) => r.read.line_text).join(', ')} tidak ada di Kapasitas line: dilewati.`}
                </span>
              )}
            </div>
            <div className="min-h-0 flex-1 overflow-auto">
              {preview.rows.length > 0 && (
                <table className="w-full border-collapse text-body">
                  <thead className={`${panelThead} sticky top-0 z-10`}>
                    <tr>
                      <th className={`${th} text-left`}>Line</th>
                      {plan[0]?.cells.map((c) => (
                        <th key={c.key} className={`${th} text-right`}>
                          {HR_LABELS[c.key]}
                        </th>
                      ))}
                      <th className={`${th} text-left`}>Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {plan.map((r) => (
                      <PlanRow key={r.read.row} row={r} />
                    ))}
                  </tbody>
                </table>
              )}
              {preview.operators && <Operators rows={preview.operators.rows} changes={people} />}
            </div>
            <footer className="flex flex-col-reverse gap-3 border-t border-line bg-snow px-4 py-3 sm:flex-row sm:items-center sm:justify-end sm:px-6 sm:py-4">
              <button
                type="button"
                onClick={() => setPreview(null)}
                disabled={busy}
                className="h-12 rounded-lg px-4 text-body font-semibold text-blue hover:bg-blue-soft disabled:opacity-50"
              >
                ‹ Kembali
              </button>
              <button
                type="button"
                onClick={close}
                disabled={busy}
                className="h-12 rounded-lg border border-blue bg-paper px-5 text-body font-semibold text-blue shadow-sm hover:bg-blue-soft disabled:opacity-50"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={() => void runImport()}
                disabled={busy || problems > 0 || !total}
                className={`${primary} h-12 px-6`}
              >
                {busy ? 'Mengimport…' : total ? `Import ${total}` : 'Tidak ada perubahan'}
              </button>
            </footer>
          </>
        ) : (
          <>
            <div className="grid min-h-0 flex-1 content-start gap-4 overflow-y-auto bg-snow px-4 py-4 sm:px-6 sm:py-5">
              <p className="text-body text-muted">
                Jumlah operator menurut HR per line: Rajut, Linking, Finishing, QC + leader, Total dan Mekanik.
                Variance tetap dihitung di sini. Daftar operator HR (NIK, NAME, POSITION) mengisi bagian tiap
                operator di tabel Manpower.
              </p>
              <div className="grid gap-4 md:grid-cols-2 md:grid-rows-[auto_auto_1fr_auto]">
                {/* 1. A file: chosen or dropped here. */}
                <section
                  aria-labelledby="hr-file-title"
                  className={`${option} ${dragging ? 'border-blue bg-blue-soft' : ''}`}
                  onDragOver={(e) => {
                    e.preventDefault()
                    setDragging(true)
                  }}
                  onDragLeave={() => setDragging(false)}
                  onDrop={(e) => {
                    e.preventDefault()
                    setDragging(false)
                    const file = e.dataTransfer.files[0]
                    if (file && !reading) readFile(file)
                  }}
                >
                  <h3 id="hr-file-title" className={optionTitle}>
                    Pilih file Excel
                  </h3>
                  <p className="text-body text-muted">
                    File .xlsx atau .xlsm, misalnya OutputFinal: tabel Data HR (judul LINE, RAJUT, LINKING, …) di
                    sheet Menu dan daftar operator (judul NIK, NAME, POSITION) di sheet Data HRD atau EMPLOYE
                    dicari otomatis.
                  </p>
                  <input
                    ref={fileInput}
                    type="file"
                    accept=".xlsx,.xlsm"
                    className="hidden"
                    onChange={(e) => {
                      const file = e.target.files?.[0]
                      e.target.value = ''
                      if (file) readFile(file)
                    }}
                  />
                  <div className="grid min-h-40 place-items-center rounded-lg border-2 border-dashed border-line px-4 py-6 text-center md:row-span-2">
                    <div className="grid justify-items-center gap-3">
                      <svg
                        viewBox="0 0 24 24"
                        aria-hidden="true"
                        className="size-8 text-blue"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="1.6"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      >
                        <path d="M12 15V4M7.5 8.5 12 4l4.5 4.5M4 15v4a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-4" />
                      </svg>
                      <button
                        type="button"
                        onClick={() => fileInput.current?.click()}
                        disabled={reading !== null}
                        className={`${primary} disabled:cursor-wait`}
                      >
                        {reading === 'file' ? 'Membaca file…' : 'Pilih file'}
                      </button>
                      <span className="hidden text-body-sm text-muted sm:block">atau tarik file ke sini</span>
                    </div>
                  </div>
                </section>

                {/* 2. Cells copied in Excel and pasted. */}
                <section aria-labelledby="hr-paste-title" className={option}>
                  <h3 id="hr-paste-title" className={optionTitle}>
                    Tempel dari Excel
                  </h3>
                  <ol className="list-decimal space-y-0.5 pl-5 text-body text-muted">
                    <li>Pilih tabel Data HR, mulai baris judul LINE, RAJUT, … sampai line terakhir, atau daftar operator mulai
                      baris judul NIK, NAME, POSITION.</li>
                    <li>Salin (Ctrl+C / ⌘C), lalu tempel di kotak ini (Ctrl+V / ⌘V).</li>
                  </ol>
                  <textarea
                    value={text}
                    onChange={(e) => setText(e.target.value)}
                    placeholder={'LINE\tRAJUT\tLINKING\tFINSHING\tQC+LEADER\tTOTAL\tVARIANCE\tMechanic\nVERA\t17\t4\t4\t4\t26\t\t1'}
                    spellCheck={false}
                    wrap="off"
                    aria-label="Data HR yang ditempel dari Excel"
                    className="min-h-40 w-full resize-y rounded-lg border border-line bg-paper px-3 py-2 font-code text-body-sm text-ink focus:border-blue focus:outline-none"
                  />
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <span className="text-body-sm text-muted tabular-nums">
                      {lines > 0 ? `${num(lines)} baris tertempel` : 'Tanpa baris judul: urutan kolom seperti contoh'}
                    </span>
                    <span className="flex gap-2">
                      {text && (
                        <button
                          type="button"
                          onClick={() => setText('')}
                          disabled={reading !== null}
                          className="h-11 rounded-lg px-3 text-body font-semibold text-blue hover:bg-blue-soft disabled:opacity-50"
                        >
                          Kosongkan
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => void read('paste', () => capacityApi.hrPreviewText(text))}
                        disabled={lines === 0 || reading !== null}
                        className={primary}
                      >
                        {reading === 'paste' ? 'Membaca…' : 'Lanjut'}
                      </button>
                    </span>
                  </div>
                </section>
              </div>
            </div>
            <footer className="flex justify-end border-t border-line px-4 py-3 sm:px-6 sm:py-4">
              <button
                type="button"
                onClick={close}
                disabled={reading !== null}
                className="h-12 w-full rounded-lg border border-blue bg-paper px-5 text-body font-semibold text-blue shadow-sm hover:bg-blue-soft disabled:opacity-50 sm:w-auto"
              >
                Batal
              </button>
            </footer>
          </>
        )}
      </div>
    </div>
  )
}

/** HR's list of people (the user, 2026-12-24): how many in each section, then those added or changed. */
function Operators({ rows, changes }: { rows: readonly HrOperatorRow[]; changes: readonly HrOperatorRow[] }) {
  return (
    <section aria-labelledby="hr-operators-title" className="border-t border-line first:border-t-0">
      <div className="px-4 py-3 sm:px-6">
        <h3 id="hr-operators-title" className="font-display text-h3">
          Bagian operator menurut HR
        </h3>
        <p className="text-body">
          {operatorCounts(rows).map(({ group, count }, i) => (
            <span key={group ?? 'scan'} className="whitespace-nowrap">
              {i > 0 && <span className="text-muted"> · </span>}
              {specialtyLabel(group)} <strong className="tabular-nums">{num(count)}</strong>
            </span>
          ))}
        </p>
        <p className="text-body-sm text-muted">
          Scan pertama: posisinya tidak menyebut Rajut, Linking, Finishing atau QC + leader, jadi operator dihitung
          di bagian scan pertamanya hari itu. Bagian yang dipilih di Pengaturan › Operator tidak berubah.
        </p>
      </div>
      {changes.length > 0 && (
        <table className="w-full border-collapse text-body">
          <thead className={panelThead}>
            <tr>
              <th className={`${th} text-left`}>Operator</th>
              <th className={`${th} text-left`}>Posisi HR</th>
              <th className={`${th} text-left`}>Bagian</th>
              <th className={`${th} text-left`}>Status</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {changes.map((o) => (
              <tr key={o.badge}>
                <td className={`${cellX} py-2 align-top`}>
                  <span className="font-semibold">{o.name}</span>
                  <span className="block font-code text-caption text-muted">{o.badge}</span>
                </td>
                <td className={`${cellX} py-2 align-top`}>
                  {o.position}
                  {o.before_position && (
                    <span className="block text-body-sm text-muted">sebelumnya {o.before_position}</span>
                  )}
                </td>
                <td className={`${cellX} py-2 align-top`}>
                  {specialtyLabel(o.chosen ?? o.group)}
                  {o.chosen && <span className="block text-body-sm text-muted">dipilih di Pengaturan</span>}
                </td>
                <td className={`${cellX} py-2 align-top text-body-sm font-semibold text-blue`}>
                  {o.state === 'new' ? 'Operator baru' : o.before_position ? 'Berubah' : 'Posisi baru'}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  )
}

/** One line: each number as it becomes, the one it replaces under it; a column not in the file greyed. */
function PlanRow({ row }: { row: HrPlanRow }) {
  const { read, state } = row
  return (
    <tr className={state === 'problem' ? 'bg-red-soft' : state === 'skipped' ? 'text-muted' : undefined}>
      <td className={`${cellX} py-2 align-top font-semibold whitespace-nowrap`}>
        {read.line ?? read.line_text}
        {read.line && read.line !== read.line_text && (
          <span className="block text-body-sm font-normal text-muted">tertulis {read.line_text}</span>
        )}
      </td>
      {row.cells.map((c) => (
        <td
          key={c.key}
          className={`${cellX} py-2 text-right align-top tabular-nums ${c.changed ? 'bg-blue-soft' : ''}`}
          title={state !== 'skipped' && !c.read ? 'Kolom ini tidak ada di file: tetap' : undefined}
        >
          <Cell cell={c} skipped={state === 'skipped'} />
        </td>
      ))}
      <td className={`${cellX} py-2 align-top text-body-sm`}>
        {state === 'problem' ? (
          <ul className="grid gap-0.5 font-semibold text-red-hover">
            {read.problems.map((p) => (
              <li key={p}>! {p}</li>
            ))}
          </ul>
        ) : state === 'skipped' ? (
          'Dilewati: tidak ada di Kapasitas line'
        ) : state === 'changed' ? (
          <span className="font-semibold text-blue">Berubah</span>
        ) : (
          'Sama'
        )}
      </td>
    </tr>
  )
}

function Cell({ cell, skipped }: { cell: HrCell; skipped: boolean }) {
  if (skipped) return <>{oneDigit(cell.value)}</>
  if (!cell.read) return <span className="text-muted">{oneDigit(cell.before)}</span>
  return (
    <>
      <span className={cell.changed ? 'font-semibold' : undefined}>{oneDigit(cell.value)}</span>
      {cell.changed && <span className="block text-body-sm text-muted">sebelumnya {oneDigit(cell.before)}</span>}
    </>
  )
}
