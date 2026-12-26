import { useState } from 'react'
import { num } from '../../lib/format.ts'
import { pastedRows } from './kanbanImport.ts'

/** Cells copied in Excel and pasted (Upload Kanban): the kanban's or the yarns', recognised like a file. */
export default function PasteBox({
  title,
  busy,
  onRead,
}: {
  /** Where it stands by itself; none under the button that opens it. */
  title?: string
  busy: boolean
  onRead: (text: string) => void
}) {
  const [text, setText] = useState('')
  // Excel rows with something in them (the title row too).
  const lines = pastedRows(text)
  return (
    <div className="grid gap-3 rounded-lg border border-line bg-paper p-4">
      <div className="grid gap-1">
        {title && <p className="font-display text-h3">{title}</p>}
        <p className="text-body text-muted">Di Excel, pilih barisnya bersama baris judul kolom, salin, lalu tempel di sini.</p>
      </div>
      <textarea
        value={text}
        onChange={(e) => setText(e.target.value)}
        readOnly={busy}
        placeholder="Tempel di sini…"
        spellCheck={false}
        wrap="off"
        aria-label="Data yang ditempel dari Excel"
        className="min-h-32 w-full resize-y rounded-lg border border-line bg-paper px-3 py-2 font-code text-body-sm text-ink focus:border-blue focus:outline-none"
      />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <span className="text-body-sm text-muted tabular-nums">{lines > 0 && `${num(lines)} baris tertempel`}</span>
        <span className="flex gap-2">
          {text && (
            <button
              type="button"
              onClick={() => setText('')}
              disabled={busy}
              className="h-11 rounded-lg px-3 text-body font-semibold text-blue hover:bg-blue-soft disabled:opacity-50"
            >
              Kosongkan
            </button>
          )}
          <button
            type="button"
            onClick={() => onRead(text)}
            disabled={lines === 0 || busy}
            className="h-11 rounded-lg bg-blue px-5 text-body font-semibold text-paper shadow-sm enabled:hover:bg-blue-hover disabled:cursor-not-allowed disabled:opacity-50"
          >
            {busy ? 'Membaca…' : 'Lanjut'}
          </button>
        </span>
      </div>
    </div>
  )
}
