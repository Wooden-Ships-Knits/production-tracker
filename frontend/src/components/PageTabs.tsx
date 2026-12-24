// Every page's tabs (the user, 2026-12-16: the Laporan produksi tabs on every page with tabs): under the page
// title, underlined when open (the user, 2026-12-14). No padding of their own: the first tab's word starts on
// the title's left edge, like every other part of the page (`pageX`; the user, 2026-12-14).

import { useEffect, useRef, useState } from 'react'
import { tabClass, tabsRow } from './tabs.ts'

/** Tabs hidden past an edge: the row fades out there under an arrow (a sign only, the row itself scrolls). */
function MoreTabs({ side }: { side: 'left' | 'right' }) {
  return (
    <span
      aria-hidden="true"
      className={`pointer-events-none absolute inset-y-0 flex w-12 items-center from-paper from-40% to-transparent text-blue ${
        side === 'right' ? 'right-0 justify-end bg-linear-to-l' : 'left-0 justify-start bg-linear-to-r'
      }`}
    >
      <svg viewBox="0 0 16 16" className="size-4" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
        <path d={side === 'right' ? 'm6 4 4 4-4 4' : 'm10 4-4 4 4 4'} />
      </svg>
    </span>
  )
}

/** The tabs of a page (Kanban, Laporan produksi, Laporan gudang). The page decides what a choice does (its
 * filters stay). The line under the open tab sits on the header's border: in the title bar (`pt-2 pb-[0.4375rem]`)
 * wrap it in `-mb-[0.4375rem]`, which takes the bar's bottom padding back (it was `-mb-5` for `py-5`, and left the
 * tabs 13px under the bar once the bar got `pb-[0.4375rem]`; the user, 2026-12-18). Where the row is wider than the
 * screen (a phone) the open tab scrolls into view and an arrow shows there are more (the user, 2026-12-23). */
export default function PageTabs<T extends string>({
  label,
  tabs,
  current,
  onSelect,
}: {
  label: string
  tabs: readonly { key: T; label: string }[]
  current: T
  onSelect: (tab: T) => void
}) {
  const row = useRef<HTMLElement>(null)
  const [more, setMore] = useState({ left: false, right: false })

  useEffect(() => {
    const el = row.current
    if (!el) return
    const measure = () => {
      const left = el.scrollLeft > 1
      const right = el.scrollLeft + el.clientWidth < el.scrollWidth - 1
      setMore((now) => (now.left === left && now.right === right ? now : { left, right }))
    }
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    el.addEventListener('scroll', measure, { passive: true })
    return () => {
      observer.disconnect()
      el.removeEventListener('scroll', measure)
    }
  }, [])

  // Only the row scrolls, never the page (scrollIntoView moves both).
  useEffect(() => {
    const el = row.current
    const open = el?.querySelector<HTMLElement>('[aria-current="page"]')
    if (!el || !open) return
    const box = el.getBoundingClientRect()
    const tab = open.getBoundingClientRect()
    const room = 48 // clear of the fade
    if (tab.right > box.right - room) el.scrollLeft += tab.right - box.right + room
    else if (tab.left < box.left + room) el.scrollLeft += tab.left - box.left - room
  }, [current])

  return (
    <div className="relative mt-3">
      <nav ref={row} aria-label={label} className={tabsRow}>
        {tabs.map((t) => (
          <button
            key={t.key}
            type="button"
            aria-current={current === t.key ? 'page' : undefined}
            onClick={() => onSelect(t.key)}
            className={tabClass(current === t.key)}
          >
            {t.label}
          </button>
        ))}
      </nav>
      {more.left && <MoreTabs side="left" />}
      {more.right && <MoreTabs side="right" />}
    </div>
  )
}
