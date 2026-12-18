import { useEffect, useRef, useState } from 'react'
import { ApiError, adminApi, type KanbanPreview } from '../../lib/api.ts'
import { num } from '../../lib/format.ts'
import { toast } from '../../components/ui/toast-manager.ts'
import KanbanImportDialog from './KanbanImportDialog.tsx'
import { CLOSE_MS, cardMotion, overlayMotion, pastedRows } from './kanbanImport.ts'

interface Props {
  onClose: () => void
  /** After a successful import: the Kanban page loads again. */
  onDone: () => void
}

// Side by side (md+) the two cards share their rows (subgrid): titles, texts and boxes line up.
const option =
  'grid content-start gap-3 rounded-lg border border-line bg-paper p-4 shadow-sm sm:p-5 md:row-span-4 md:grid-rows-subgrid'
const optionTitle = 'font-display text-h3'

type Source = 'dropbox' | 'file' | 'paste'
const FAILED: Record<Source, string> = {
  dropbox: 'Kanban di Dropbox tidak bisa diambil',
  file: 'File tidak bisa dibaca',
  paste: 'Data tempelan tidak bisa dibaca',
}

/** Upload Kanban (the user, 2026-12-12), two steps: the kanban comes from the workbook in Dropbox
 * (the link sticker-generator reads, set on the server; the user, 2026-12-18), an Excel file (sheet
 * MASTER DATA is found by itself) or from its cells copied in Excel and pasted here; then
 * KanbanImportDialog shows every row to confirm and correct before anything is imported. Kembali
 * there comes back here with an empty paste box. */
export default function KanbanUpload({ onClose, onDone }: Props) {
  const fileInput = useRef<HTMLInputElement>(null)
  const [text, setText] = useState('')
  const [reading, setReading] = useState<Source | null>(null)
  // Ambil dari Dropbox only when the server has the link.
  const [dropbox, setDropbox] = useState(false)
  useEffect(() => {
    let live = true
    adminApi
      .kanbanDropbox()
      .then((status) => live && setDropbox(status.configured))
      .catch(() => undefined)
    return () => {
      live = false
    }
  }, [])
  const [dragging, setDragging] = useState(false)
  const [preview, setPreview] = useState<KanbanPreview | null>(null)
  // Closing (Batal, or after the import) plays the close animation first, then leaves.
  const [closing, setClosing] = useState(false)
  const leaving = useRef(false)
  const close = (then: () => void) => {
    if (leaving.current) return
    leaving.current = true
    setClosing(true)
    setTimeout(then, CLOSE_MS)
  }

  // What was pasted: Excel rows with something in them (the title row too, when copied).
  const lines = pastedRows(text)

  async function read(how: Source, load: () => Promise<KanbanPreview>) {
    setReading(how)
    try {
      const result = await load()
      if (result.rows.length === 0) {
        toast.add({ title: 'Tidak ada baris kanban', description: `${result.sheet} kosong`, type: 'error' })
        return
      }
      setPreview(result)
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
  const readFile = (file: File) => void read('file', () => adminApi.kanbanPreview(file))

  if (preview) {
    return (
      <KanbanImportDialog
        preview={preview}
        closing={closing}
        onClose={() => close(onClose)}
        onBack={() => {
          setPreview(null)
          setText('')
        }}
        onDone={() => close(onDone)}
      />
    )
  }

  return (
    <div className={`fixed inset-0 z-50 grid place-items-center bg-ink/30 backdrop-blur-sm sm:p-6 ${overlayMotion(closing)}`}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="kanban-upload-title"
        className={`flex h-dvh w-full max-w-4xl flex-col overflow-hidden bg-paper text-ink shadow-lg sm:h-auto sm:max-h-[94dvh] sm:rounded-lg ${cardMotion(closing)}`}
      >
        <header className="border-b border-line px-4 py-4 sm:px-6">
          <h2 id="kanban-upload-title" className="font-display text-h2">
            Upload Kanban
          </h2>
        </header>

        <div className="grid min-h-0 flex-1 content-start gap-4 overflow-y-auto bg-snow px-4 py-4 sm:px-6 sm:py-5">
          {/* 0. The workbook in Dropbox, read on the server: the quickest way in. */}
          {dropbox && (
            <section
              aria-labelledby="upload-dropbox-title"
              className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-line bg-paper p-4 shadow-sm sm:p-5"
            >
              <div className="grid gap-1">
                <h3 id="upload-dropbox-title" className={optionTitle}>
                  Ambil dari Dropbox
                </h3>
                <p className="text-body text-muted">
                  File kanban terbaru di Dropbox PPIC (sama dengan sticker-generator), sheet MASTER DATA. Job dengan
                  HARI seminggu terakhir ke depan juga sudah disinkron otomatis; ambil di sini untuk memilih baris
                  sendiri.
                </p>
              </div>
              <button
                type="button"
                onClick={() => void read('dropbox', () => adminApi.kanbanPreviewDropbox())}
                disabled={reading !== null}
                className="h-11 w-full rounded-lg bg-blue px-5 text-body font-semibold text-paper shadow-sm enabled:hover:bg-blue-hover disabled:cursor-wait disabled:opacity-60 sm:w-auto"
              >
                {reading === 'dropbox' ? 'Mengambil dari Dropbox…' : 'Ambil dari Dropbox'}
              </button>
            </section>
          )}
          <div className="grid gap-4 md:grid-cols-2 md:grid-rows-[auto_auto_1fr_auto]">
            {/* 1. A file: chosen or dropped here. */}
            <section
              aria-labelledby="upload-file-title"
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
              <h3 id="upload-file-title" className={optionTitle}>
                Pilih file Excel
              </h3>
              <p className="text-body text-muted">
                File .xlsx atau .xlsm. Sheet MASTER DATA dibaca otomatis (kalau tidak ada: KANBAN atau DATABARANG).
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
                    className="h-11 rounded-lg bg-blue px-5 text-body font-semibold text-paper shadow-sm enabled:hover:bg-blue-hover disabled:cursor-wait disabled:opacity-60"
                  >
                    {reading === 'file' ? 'Membaca file…' : 'Pilih file'}
                  </button>
                  <span className="hidden text-body-sm text-muted sm:block">atau tarik file ke sini</span>
                </div>
              </div>
            </section>

            {/* 2. Cells copied in Excel and pasted. */}
            <section aria-labelledby="upload-paste-title" className={option}>
              <h3 id="upload-paste-title" className={optionTitle}>
                Tempel dari Excel
              </h3>
              <ol className="list-decimal space-y-0.5 pl-5 text-body text-muted">
                <li>Buka sheet MASTER DATA, pilih baris yang mau diimport (ikutkan baris judul kolom).</li>
                <li>Salin (Ctrl+C / ⌘C), lalu tempel di kotak ini (Ctrl+V / ⌘V).</li>
              </ol>
              <textarea
                value={text}
                onChange={(e) => setText(e.target.value)}
                placeholder="Tempel di sini…"
                spellCheck={false}
                wrap="off"
                aria-label="Data kanban yang ditempel dari Excel"
                className="min-h-40 w-full resize-y rounded-lg border border-line bg-paper px-3 py-2 font-code text-body-sm text-ink focus:border-blue focus:outline-none"
              />
              <div className="flex flex-wrap items-center justify-between gap-3">
                <span className="text-body-sm text-muted tabular-nums">
                  {lines > 0 && `${num(lines)} baris tertempel`}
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
                    onClick={() => void read('paste', () => adminApi.kanbanPreviewText(text))}
                    disabled={lines === 0 || reading !== null}
                    className="h-11 rounded-lg bg-blue px-5 text-body font-semibold text-paper shadow-sm enabled:hover:bg-blue-hover disabled:cursor-not-allowed disabled:opacity-50"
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
            onClick={() => close(onClose)}
            disabled={reading !== null}
            className="h-12 w-full rounded-lg border border-blue bg-paper px-5 text-body font-semibold text-blue shadow-sm hover:bg-blue-soft disabled:opacity-50 sm:w-auto"
          >
            Batal
          </button>
        </footer>
      </div>
    </div>
  )
}
