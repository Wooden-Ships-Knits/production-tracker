import { Popover } from '@base-ui/react/popover'
import { useState } from 'react'

/** The Season filter of /laporan: a button with what is picked, opening a searchable list of
 * checkboxes. Nothing ticked = every season. Each tick applies at once (no OK button). */
export default function SeasonFilter({
  seasons,
  value,
  onChange,
}: {
  /** Every season with a kanban, newest first (S27, F26, S26, ...). */
  seasons: string[]
  /** The seasons picked; empty = all. */
  value: string[]
  onChange: (value: string[]) => void
}) {
  const [search, setSearch] = useState('')
  const picked = new Set(value)
  // A season in the link that no kanban has (yet) still shows, ticked, so it can be unticked.
  const all = [...seasons, ...value.filter((s) => !seasons.includes(s))]
  const term = search.trim().toUpperCase()
  const shown = term ? all.filter((s) => s.includes(term)) : all
  const summary = value.length === 0 ? 'Semua' : value.length <= 2 ? value.join(', ') : `${value.length} season`

  const toggle = (season: string) =>
    // Keep the list's order (newest first) in the link, whatever order they were ticked in.
    onChange(all.filter((s) => (s === season ? !picked.has(s) : picked.has(s))))

  return (
    <div className="grid gap-1">
      <span id="season-label" className="text-body-sm font-semibold text-muted">
        Season
      </span>
      <Popover.Root onOpenChange={(open) => open || setSearch('')}>
        <Popover.Trigger
          aria-labelledby="season-label season-value"
          className={`flex min-w-32 items-center justify-between gap-3 rounded-lg border bg-paper px-3 py-2 text-left text-body hover:border-blue ${
            value.length > 0 ? 'border-blue' : 'border-line'
          }`}
        >
          <span id="season-value" className={value.length > 0 ? 'font-semibold text-ink' : 'text-ink'}>
            {summary}
          </span>
          <svg viewBox="0 0 16 16" aria-hidden="true" className="size-4 shrink-0 text-muted">
            <path d="m4 6 4 4 4-4" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </Popover.Trigger>
        <Popover.Portal>
          <Popover.Positioner side="bottom" align="start" sideOffset={6} className="z-50">
            <Popover.Popup className="flex max-h-[min(26rem,var(--available-height))] w-72 max-w-[calc(100vw-2rem)] flex-col overflow-hidden rounded-xl border border-line bg-paper text-left shadow-lg outline-none">
              <Popover.Title className="sr-only">Pilih season</Popover.Title>
              <div className="p-2">
                <input
                  type="search"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Cari season…"
                  aria-label="Cari season"
                  className="h-10 w-full rounded-lg border border-line bg-paper px-3 text-body text-ink placeholder:text-muted focus:border-blue focus:outline-none"
                />
              </div>
              <ul className="min-h-0 flex-1 overflow-y-auto px-2 pb-2" aria-label="Season">
                {shown.length === 0 && <li className="px-3 py-2 text-body text-muted">Tidak ada season yang cocok.</li>}
                {shown.map((s) => (
                  <li key={s}>
                    <label className="flex cursor-pointer items-center gap-3 rounded-md px-3 py-2 text-body text-ink hover:bg-subtle">
                      <input
                        type="checkbox"
                        checked={picked.has(s)}
                        onChange={() => toggle(s)}
                        className="size-4 accent-blue"
                      />
                      {s}
                    </label>
                  </li>
                ))}
              </ul>
              {value.length > 0 && (
                <div className="border-t border-line px-5 py-2.5">
                  <button type="button" className="text-body font-medium text-blue hover:underline" onClick={() => onChange([])}>
                    Semua season
                  </button>
                </div>
              )}
            </Popover.Popup>
          </Popover.Positioner>
        </Popover.Portal>
      </Popover.Root>
    </div>
  )
}
