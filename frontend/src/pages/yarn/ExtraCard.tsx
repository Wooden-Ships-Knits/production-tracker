import { useState } from 'react'
import { panel, panelBody, panelHeader, panelTitle } from '../../components/panel.ts'
import { field } from './yarnText.ts'

/** The start of Tambah benang: the barcode of the job that needs more yarn, scanned with no box focused, or typed. */
export default function ExtraCard({ opening, onOpen }: { opening: boolean; onOpen: (barcode: string) => void }) {
  const [typed, setTyped] = useState('')
  return (
    <section aria-labelledby="extra-title" className={panel}>
      <header className={panelHeader}>
        <h2 id="extra-title" className={panelTitle}>
          Tambah benang
        </h2>
      </header>
      <form
        className={`${panelBody} flex flex-wrap items-center gap-x-4 gap-y-3`}
        onSubmit={(e) => {
          e.preventDefault()
          if (!typed.trim() || opening) return
          // No box keeps the focus, so the next scan (an ID card in the pop-up) is read.
          if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
          onOpen(typed.trim())
          setTyped('')
        }}
      >
        <p className="text-body-lg">Scan barcode job yang benangnya kurang</p>
        <span className="text-body text-muted">atau</span>
        <div className="flex min-w-0 items-center gap-2 max-sm:w-full">
          <input
            aria-label="Barcode job"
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
    </section>
  )
}
