import { useId, useState, type CSSProperties, type ReactNode } from 'react'

/** The card of a page's filters. From 640px it is the row of boxes it always was; on a phone it folds to one
 * "Filter" button that says what is chosen, because the open card took a third of the screen or more (the
 * user, 2026-12-23). `summary` is that text (`filterSummary` in components/filterText.ts). */
export default function FilterPanel({
  label,
  summary,
  className = 'bg-paper shadow-sm',
  style,
  children,
}: {
  label: string
  summary: string
  /** Background, shadow and place (a bar that sticks under the title). */
  className?: string
  style?: CSSProperties
  children: ReactNode
}) {
  const [open, setOpen] = useState(false)
  const id = useId()
  return (
    <div
      role="group"
      aria-label={label}
      style={style}
      className={`flex min-w-0 shrink-0 flex-wrap items-end gap-4 rounded-xl border border-line px-5 sm:py-4 ${open ? 'pt-1 pb-4' : 'py-1'} ${className}`}
    >
      <button
        type="button"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen((o) => !o)}
        className="flex h-10 w-full min-w-0 items-center gap-3 text-left text-body sm:hidden"
      >
        <span className="shrink-0 font-semibold text-ink">Filter</span>
        <span className="min-w-0 flex-1 truncate text-muted">{summary}</span>
        <span className="flex shrink-0 items-center gap-1 font-semibold text-blue">
          {open ? 'Tutup' : 'Ubah'}
          <svg
            viewBox="0 0 16 16"
            aria-hidden="true"
            className={`size-4 transition-transform ${open ? 'rotate-180' : ''}`}
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="m4 6 4 4 4-4" />
          </svg>
        </span>
      </button>
      {/* `contents`: the boxes stay items of the card's own row. */}
      <div id={id} className={open ? 'contents' : 'hidden sm:contents'}>
        {children}
      </div>
    </div>
  )
}
