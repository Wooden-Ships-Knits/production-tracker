import type { ReactNode } from 'react'
import { panel, panelBody, panelHeader, panelTitle } from '../../components/panel.ts'
import type { StreamState } from '../../lib/useEventStream.ts'

/** A report on a kiosk screen: Output ST5 on /st5, Output hari ini on /scan. A card in the lists' look,
 * closed until "Lihat laporan" so the lists keep their height, sliding open and shut (the user, 2026-12-18). */
export default function ReportCard({
  id,
  title,
  aside,
  stream,
  open,
  onToggle,
  children,
}: {
  id: string
  title: string
  /** Next to the title: what the chart shows, picked there. */
  aside?: ReactNode
  /** The change feed's state, while the report follows it. */
  stream: StreamState | null
  open: boolean
  onToggle: () => void
  children: ReactNode
}) {
  return (
    <section aria-labelledby={`${id}-title`} className={panel}>
      <header className={`${panelHeader} transition-colors duration-300 ${open ? '' : 'border-b-transparent'}`}>
        <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
          <h2 id={`${id}-title`} className={panelTitle}>
            {title}
          </h2>
          {aside}
        </div>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          {stream && (
            <p className="flex items-center gap-2 text-body text-muted">
              <span className={`size-2.5 rounded-full ${stream === 'live' ? 'bg-kale' : 'bg-sun'}`} aria-hidden="true" />
              {stream === 'live' ? 'Live' : 'Menyambung…'}
            </p>
          )}
          <button
            type="button"
            aria-expanded={open}
            aria-controls={`${id}-body`}
            onClick={onToggle}
            className="inline-flex h-10 shrink-0 items-center gap-2 rounded-lg border border-blue bg-paper px-4 text-body font-semibold text-blue shadow-sm hover:bg-blue-soft"
          >
            <svg viewBox="0 0 16 16" aria-hidden="true" className={`size-4 transition-transform ${open ? 'rotate-180' : ''}`}>
              <path d="m4 6 4 4 4-4" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
            {open ? 'Tutup laporan' : 'Lihat laporan'}
          </button>
        </div>
      </header>
      {/* Slides by its grid row (0fr ↔ 1fr, 300ms like the sidebar). Kept mounted so the chart has its width
          when it opens; inert while closed. */}
      <div
        id={`${id}-body`}
        inert={!open}
        className={`grid transition-[grid-template-rows,opacity] duration-300 ease-out ${open ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0'}`}
      >
        <div className="min-h-0 overflow-hidden">
          <div className={`${panelBody} grid gap-3`}>{children}</div>
        </div>
      </div>
    </section>
  )
}
