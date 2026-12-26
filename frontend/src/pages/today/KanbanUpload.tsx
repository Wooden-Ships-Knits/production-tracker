import { useEffect, useRef, useState, type DragEvent } from 'react'
import { ApiError, adminApi } from '../../lib/api.ts'
import KanbanCheck from './KanbanCheck.tsx'
import PasteBox from './PasteBox.tsx'
import { CLOSE_MS, cardMotion, overlayMotion } from './kanbanImport.ts'
import { NOTHING, failTitle, placeFiles, type UploadKind, type UploadRead, type Uploaded } from './kanbanUpload.ts'

interface Props {
  onClose: () => void
  /** After saving: the Kanban page loads again. */
  onDone: () => void
}

export interface Failure {
  title: string
  /** The file it is about. */
  from: string | null
  text: string
}

export function FailureNote({ failed }: { failed: Failure }) {
  return (
    <div role="alert" className="grid gap-0.5 rounded-lg border border-red/40 bg-red-soft px-4 py-3 text-body">
      <p className="font-semibold text-red-hover">✕ {failed.title}</p>
      <p className="break-words text-ink">
        {failed.from && <strong>{failed.from}: </strong>}
        {failed.text}
      </p>
    </div>
  )
}

/** Upload Kanban, one door (the user, 2026-12-26; before, a choice between Data kanban and Data benang): the admin brings
 * one or two Excel files (or pasted cells, or the workbook in Dropbox), their columns say what they hold, and
 * KanbanCheck shows it all in one list to check and save once. Nothing is written before that. The box for files and
 * the one to paste in both always show (the user, 2026-12-26). */
export default function KanbanUpload({ onClose, onDone }: Props) {
  const fileInput = useRef<HTMLInputElement>(null)
  const [uploaded, setUploaded] = useState<Uploaded>(NOTHING)
  const [reading, setReading] = useState(false)
  const [failed, setFailed] = useState<Failure | null>(null)
  const [dragging, setDragging] = useState(false)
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
  // Closing (Batal, or after saving) plays the close animation first, then leaves.
  const [closing, setClosing] = useState(false)
  const leaving = useRef(false)
  const close = (then: () => void) => {
    if (leaving.current) return
    leaving.current = true
    setClosing(true)
    setTimeout(then, CLOSE_MS)
  }

  /** Read one or more sources and put them in their places. True when they are there. */
  async function read(
    sources: { name: string; load: () => Promise<UploadRead['found']> }[],
    want: UploadKind | null = null,
  ): Promise<boolean> {
    if (reading) return false
    setReading(true)
    setFailed(null)
    try {
      const reads: UploadRead[] = []
      for (const { name, load } of sources) {
        try {
          reads.push({ name, found: await load() })
        } catch (e) {
          setFailed({
            title: failTitle(e instanceof ApiError ? e.code : null, `${name} tidak bisa dibaca`),
            from: sources.length > 1 || e instanceof ApiError ? name : null,
            text: e instanceof ApiError ? e.message : 'Server tidak bisa dihubungi, coba lagi',
          })
          return false
        }
      }
      const placed = placeFiles(uploaded, reads, want)
      if ('problem' in placed) {
        setFailed({ title: 'File tidak sesuai', from: null, text: placed.problem })
        return false
      }
      setUploaded(placed.next)
      return true
    } finally {
      setReading(false)
    }
  }
  const readFiles = (files: File[], want: UploadKind | null = null) => {
    if (files.length === 0) return
    if (files.length > 2) {
      setFailed({ title: 'Terlalu banyak file', from: null, text: 'Pilih paling banyak dua file: satu data kanban dan satu data benang.' })
      return
    }
    void read(
      files.map((file) => ({ name: file.name, load: () => adminApi.kanbanPreview(file) })),
      want,
    )
  }
  const readText = (text: string, want: UploadKind | null = null) =>
    read([{ name: 'Tempelan', load: () => adminApi.kanbanPreviewText(text) }], want)
  const readDropbox = (want: UploadKind | null = null) =>
    void read([{ name: 'Kanban di Dropbox', load: () => adminApi.kanbanPreviewDropbox() }], want)

  // A file dropped anywhere on the pop-up is taken; beside it, the browser would open the file and leave the page.
  const over = (e: DragEvent) => {
    e.preventDefault()
    setDragging(true)
  }
  const drop = (e: DragEvent) => {
    e.preventDefault()
    setDragging(false)
    if (!reading) readFiles([...e.dataTransfer.files])
  }

  const checking = uploaded.kanban !== null || uploaded.yarn !== null
  return (
    <div
      className={`fixed inset-0 z-50 grid place-items-center bg-ink/30 backdrop-blur-sm sm:p-6 ${overlayMotion(closing)}`}
      onDragOver={checking ? (e) => e.preventDefault() : over}
      onDragLeave={() => setDragging(false)}
      onDrop={checking ? (e) => e.preventDefault() : drop}
    >
      {checking ? (
        <KanbanCheck
          uploaded={uploaded}
          closing={closing}
          reading={reading}
          failed={failed}
          onFiles={readFiles}
          onText={readText}
          onDropbox={dropbox ? readDropbox : null}
          onRemove={(kind) => {
            setFailed(null)
            setUploaded((now) => ({ ...now, [kind]: null }))
          }}
          onClose={() => close(onClose)}
          onDone={() => close(onDone)}
        />
      ) : (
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
            {failed && <FailureNote failed={failed} />}
            <input
              ref={fileInput}
              type="file"
              accept=".xlsx,.xlsm"
              multiple
              className="hidden"
              onChange={(e) => {
                const files = [...(e.target.files ?? [])]
                e.target.value = ''
                readFiles(files)
              }}
            />
            <div
              className={`grid min-h-56 place-items-center rounded-lg border-2 border-dashed px-4 py-8 text-center ${
                dragging ? 'border-blue bg-blue-soft' : 'border-line-strong bg-paper'
              }`}
            >
              <div className="grid justify-items-center gap-2">
                <p className="font-display text-h3">
                  <span className="hidden sm:inline">Tarik file Excel ke sini</span>
                  <span className="sm:hidden">Pilih file Excel</span>
                </p>
                <p className="text-body text-muted">
                  Bisa data kanban, data benang, atau dua file sekaligus. Jenisnya dikenali otomatis.
                </p>
                <button
                  type="button"
                  onClick={() => fileInput.current?.click()}
                  disabled={reading}
                  className="mt-2 h-11 rounded-lg bg-blue px-5 text-body font-semibold text-paper shadow-sm enabled:hover:bg-blue-hover disabled:cursor-wait disabled:opacity-60"
                >
                  {reading ? 'Membaca…' : 'Pilih file'}
                </button>
                {dropbox && (
                  <button
                    type="button"
                    onClick={() => readDropbox()}
                    disabled={reading}
                    className="h-10 rounded-lg px-3 text-body font-semibold text-blue hover:bg-blue-soft disabled:opacity-50"
                  >
                    Ambil data kanban dari Dropbox
                  </button>
                )}
              </div>
            </div>
            <p className="flex items-center gap-3 text-body-sm text-muted before:h-px before:flex-1 before:bg-line after:h-px after:flex-1 after:bg-line">
              atau
            </p>
            <PasteBox title="Tempel dari Excel" busy={reading} onRead={(text) => void readText(text)} />
          </div>

          <footer className="flex justify-end border-t border-line px-4 py-3 sm:px-6 sm:py-4">
            <button
              type="button"
              onClick={() => close(onClose)}
              className="h-12 w-full rounded-lg border border-blue bg-paper px-5 text-body font-semibold text-blue shadow-sm hover:bg-blue-soft sm:w-auto"
            >
              Batal
            </button>
          </footer>
        </div>
      )}
    </div>
  )
}
