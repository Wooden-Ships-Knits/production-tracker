import { useState, type ReactNode } from 'react'
import { panel, panelBody, panelHeader, panelTitle } from '../../components/panel.ts'
import type { foldedNote } from '../../lib/yarn.ts'
import { field, rowButton } from './yarnText.ts'

const NOTE_TONE = { muted: 'text-muted', sun: 'font-semibold text-sun-ink', kale: 'font-semibold text-kale-ink' }

/** Where everything the yarn warehouse writes on Penerimaan Benang starts, Tambah benang too: a kanban item's barcode,
 * scanned with no box focused, or typed.
 * The item it opens stands in the same card (`children`; the user, 2026-12-24: one container). Kecilkan folds the card
 * to its title, which then says what is inside; what was typed stays, and the page opens it again on a scan. */
export default function ScanCard({
  opening,
  onOpen,
  folded,
  onFold,
  note,
  alert,
  children,
}: {
  opening: boolean
  onOpen: (barcode: string) => void
  folded: boolean
  onFold: (folded: boolean) => void
  /** Said next to the title while folded: the item inside and where it stands. */
  note: ReturnType<typeof foldedNote> & { item: string | null }
  /** Stays in view while folded too. */
  alert?: ReactNode
  children: ReactNode
}) {
  const [typed, setTyped] = useState('')
  return (
    <section aria-labelledby="yarn-scan-title" className={panel}>
      <header className={`${panelHeader} transition-colors duration-300 ${folded ? 'border-b-transparent' : ''}`}>
        <h2 id="yarn-scan-title" className={panelTitle}>
          Scan barcode kanban
        </h2>
        {folded && (
          <p className="flex min-w-0 flex-1 flex-wrap gap-x-3 text-body max-sm:order-last max-sm:basis-full">
            {note.item && <span className="min-w-0 truncate font-semibold">{note.item}</span>}
            <span className={NOTE_TONE[note.tone]}>{note.text}</span>
          </p>
        )}
        <button
          type="button"
          aria-expanded={!folded}
          aria-controls="yarn-scan-body"
          className={`${rowButton} inline-flex items-center gap-2`}
          onClick={(e) => {
            e.currentTarget.blur()
            onFold(!folded)
          }}
        >
          <svg
            viewBox="0 0 16 16"
            aria-hidden="true"
            className={`size-4 transition-transform ${folded ? '' : 'rotate-180'}`}
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="m4 6 4 4 4-4" />
          </svg>
          {folded ? 'Lebarkan' : 'Kecilkan'}
        </button>
      </header>
      {alert}
      {/* Slides like Output ST5 on /st5. Kept mounted, so numbers typed before folding are still there; inert while
          folded. overflow-clip: a hidden box could be scrolled by the item's scrollIntoView. */}
      <div
        id="yarn-scan-body"
        inert={folded}
        className={`grid transition-[grid-template-rows,opacity] duration-300 ease-out ${folded ? 'grid-rows-[0fr] opacity-0' : 'grid-rows-[1fr] opacity-100'}`}
      >
        <div className="min-h-0 min-w-0 overflow-clip">
          <form
            className={`${panelBody} flex flex-wrap items-center gap-x-4 gap-y-3`}
            onSubmit={(e) => {
              e.preventDefault()
              if (!typed.trim() || opening) return
              // No box keeps the focus, so the next scan is read.
              if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
              onOpen(typed.trim())
              setTyped('')
            }}
          >
            <p className="text-body-lg">Scan barcode kanban untuk memberikan atau menambah benang</p>
            <span className="text-body text-muted">atau</span>
            <div className="flex min-w-0 items-center gap-2 max-sm:w-full">
              <input
                aria-label="Barcode kanban"
                className={`${field} w-60 min-w-0 tabular-nums max-sm:flex-1`}
                placeholder="ketik barcode"
                autoComplete="off"
                value={typed}
                onChange={(e) => setTyped(e.target.value)}
              />
              <button
                type="submit"
                disabled={opening || !typed.trim()}
                className="h-10 rounded-lg border border-blue bg-paper px-4 text-body font-semibold text-blue enabled:hover:bg-blue-soft disabled:cursor-not-allowed disabled:opacity-50"
              >
                {opening ? 'Membuka…' : 'Buka'}
              </button>
            </div>
          </form>
          {children}
        </div>
      </div>
    </section>
  )
}
