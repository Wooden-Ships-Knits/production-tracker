import { useRef, useState, type ReactNode } from 'react'
import PasteBox from './PasteBox.tsx'
import { KIND_LABEL, type UploadKind } from './kanbanUpload.ts'

const link = 'h-9 rounded-lg px-2.5 text-body font-semibold text-blue hover:bg-blue-soft disabled:opacity-50'

/** One of the two places above the list (Upload Kanban): what was read for it, or a dashed one to add it, so nobody has
 * to start over when the other file is missing (the user, 2026-12-26). */
export default function UploadSlot({
  kind,
  found,
  hint,
  busy,
  onFiles,
  onText,
  onDropbox,
  onRemove,
}: {
  kind: UploadKind
  /** The count behind the title, the file and what else to know; null: nothing read yet. */
  found: { count: string; name: string; note?: ReactNode } | null
  /** Under the title while it is empty. */
  hint: string
  busy: boolean
  onFiles: (files: File[]) => void
  onText: (text: string) => Promise<boolean>
  onDropbox: (() => void) | null
  onRemove: (() => void) | null
}) {
  const input = useRef<HTMLInputElement>(null)
  const [dragging, setDragging] = useState(false)
  const [pasting, setPasting] = useState(false)
  const title = kind === 'kanban' ? 'Data kanban' : 'Data benang'
  return (
    <div
      className={`grid content-start gap-3 rounded-lg border px-4 py-3 ${
        dragging ? 'border-blue bg-blue-soft' : found ? 'border-line bg-paper' : 'border-dashed border-line-strong bg-paper'
      }`}
      onDragOver={(e) => {
        e.preventDefault()
        setDragging(true)
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={(e) => {
        e.preventDefault()
        setDragging(false)
        if (!busy) onFiles([...e.dataTransfer.files])
      }}
    >
      <input
        ref={input}
        type="file"
        accept=".xlsx,.xlsm"
        className="hidden"
        aria-label={`File ${KIND_LABEL[kind]}`}
        onChange={(e) => {
          const files = [...(e.target.files ?? [])]
          e.target.value = ''
          onFiles(files)
        }}
      />
      <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-2">
        <div className="grid min-w-0 flex-1 basis-56 gap-0.5 text-body">
          <p>
            {found ? (
              <>
                <strong className="text-kale-ink">✓ {title}</strong> · <span className="tabular-nums">{found.count}</span>
              </>
            ) : (
              <strong>{title} belum ada</strong>
            )}
          </p>
          <p className="break-words text-body-sm text-muted">{found ? found.name : hint}</p>
          {found?.note}
        </div>
        <div className={`flex flex-wrap items-center gap-1 ${found ? '-my-1.5' : ''}`}>
          {found ? (
            <>
              <button type="button" className={link} disabled={busy} onClick={() => input.current?.click()} aria-label={`Ganti file ${KIND_LABEL[kind]}`}>
                Ganti
              </button>
              {onRemove && (
                <button type="button" className={link} disabled={busy} onClick={onRemove} aria-label={`Keluarkan ${KIND_LABEL[kind]}`}>
                  Keluarkan
                </button>
              )}
            </>
          ) : (
            <>
              <button
                type="button"
                disabled={busy}
                onClick={() => input.current?.click()}
                className="h-10 rounded-lg border border-blue bg-paper px-4 text-body font-semibold text-blue shadow-sm hover:bg-blue-soft disabled:opacity-50"
              >
                {busy ? 'Membaca…' : `Tambah file ${KIND_LABEL[kind]}`}
              </button>
              <button type="button" className={link} aria-expanded={pasting} onClick={() => setPasting((v) => !v)}>
                Tempel <span aria-hidden="true">{pasting ? '▴' : '▾'}</span>
              </button>
              {onDropbox && (
                <button type="button" className={link} disabled={busy} onClick={onDropbox}>
                  Dari Dropbox
                </button>
              )}
            </>
          )}
        </div>
      </div>
      {!found && pasting && (
        <PasteBox
          busy={busy}
          onRead={(text) => {
            void onText(text).then((done) => done && setPasting(false))
          }}
        />
      )}
    </div>
  )
}
