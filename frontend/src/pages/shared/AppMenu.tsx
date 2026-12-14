import { useRef, useState, type ReactNode } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { initials, screensFor, useAuth } from '../../lib/auth.ts'

/** The drawer's sections, top to bottom (the first has no heading); a section the user may open
 * nothing of is left out. */
const GROUPS: { key: string; title?: string; paths: string[] }[] = [
  { key: 'main', paths: ['/scan', '/st5', '/hari-ini', '/hp'] },
  { key: 'reports', title: 'Laporan', paths: ['/dashboard', '/dashboard-laporan', '/laporan', '/performa-worker', '/kapasitas-line'] },
  { key: 'manage', title: 'Kelola', paths: ['/admin'] },
]

/** Line icons (24px grid, 2px stroke) for each screen, drawn in the icon box of its menu item. */
const ICONS: Record<string, ReactNode> = {
  // A sweater, like the Produk box on the scan screen: the line's production.
  '/scan': (
    <path d="M20.38 3.46 16 2a4 4 0 0 1-8 0L3.62 3.46a2 2 0 0 0-1.34 2.23l.58 3.47a1 1 0 0 0 .99.84H6v10c0 1.1.9 2 2 2h8a2 2 0 0 0 2-2V10h2.15a1 1 0 0 0 .99-.84l.58-3.47a2 2 0 0 0-1.34-2.23z" />
  ),
  '/st5': <path d="M12 3l8 4.5v9L12 21l-8-4.5v-9zM4 7.5l8 4.5 8-4.5M12 12v9" />,
  // A calendar with a tick: what is due today.
  '/hari-ini': <path d="M4 6h16v14H4zM4 10h16M8 3v4M16 3v4M9 15l2 2 4-4" />,
  '/hp': <path d="M8 3h8a1 1 0 0 1 1 1v16a1 1 0 0 1-1 1H8a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1zM11 18h2" />,
  '/dashboard': <path d="M3 5h18v11H3zM8 20h8M12 16v4M7 12l3-3 3 2 4-4" />,
  '/laporan': <path d="M7 3h7l5 5v13H7zM14 3v5h5M10 17v-3M13 17v-5M16 17v-2" />,
  '/dashboard-laporan': <path d="M4 4v16h16M8 16v-5M12 16V8M16 16v-3M8 8h.01" />,
  // A person and a clock: who worked, and how long.
  // A gauge: how much of its capacity a line used.
  '/kapasitas-line': <path d="M3 18a9 9 0 1 1 18 0M12 18l4-6M7 18h.01M17 18h.01M12 9v.01" />,
  '/performa-worker': <path d="M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM2 21v-1a6 6 0 0 1 9-5.2M17 14v3l2 1M22 17a5 5 0 1 1-10 0 5 5 0 0 1 10 0z" />,
  '/admin': <path d="M4 7h10M18 7h2M4 17h4M12 17h8M14 5v4M8 15v4" />,
}

function isCurrent(path: string, to: string): boolean {
  return path === to || path.startsWith(`${to}/`)
}

/** Hamburger button that opens a side drawer with every screen this user may open, grouped, and
 * who is logged in at the bottom. The drawer slides in from the left over the dimmed page and
 * slides back out when closed (×, Escape, a click outside or picking a screen). Picking another
 * screen waits for the slide out before going there: every screen has its own menu, so navigating
 * at once would remove the drawer mid-way. A native modal <dialog>: focus stays inside while it is
 * open. */
export default function AppMenu({ floating = false }: { floating?: boolean }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [closing, setClosing] = useState(false)
  const { pathname } = useLocation()
  const navigate = useNavigate()
  const { user, logout } = useAuth()
  // The screen picked in the drawer: opened once the slide out has ended.
  const goTo = useRef<string | null>(null)
  // Start the slide out; the dialog really closes when it ends (onAnimationEnd).
  const close = () => {
    if (dialog.current?.open) setClosing(true)
  }
  // Only the screens this user may open; a TV with a read key and no login sees none.
  const screens = user ? screensFor(user) : []
  const groups = GROUPS.map((g) => ({ ...g, items: screens.filter((s) => g.paths.includes(s.to)) })).filter(
    (g) => g.items.length > 0,
  )
  // Position of each item from the top, so each slides in a little after the one above it.
  const order = new Map(groups.flatMap((g) => g.items).map((s, i) => [s.to, i]))
  return (
    <div className={floating ? 'fixed top-4 left-4 z-40' : 'shrink-0'}>
      <button
        type="button"
        aria-label="Buka menu"
        aria-haspopup="dialog"
        onClick={() => {
          setClosing(false)
          dialog.current?.showModal()
        }}
        className="grid size-12 place-items-center rounded-lg border border-line bg-paper text-ink shadow-sm hover:border-blue hover:text-blue print:hidden"
      >
        <svg viewBox="0 0 24 24" className="size-7" aria-hidden="true">
          <path d="M4 7h16M4 12h16M4 17h16" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" />
        </svg>
      </button>
      <dialog
        ref={dialog}
        aria-label="Menu"
        // A click on the backdrop lands on the dialog element itself.
        onClick={(e) => e.target === e.currentTarget && close()}
        // Escape: slide out like the other ways of closing, instead of vanishing.
        onCancel={(e) => {
          e.preventDefault()
          close()
        }}
        onAnimationEnd={(e) => {
          // Only the drawer's own slide (not an item's, nor the backdrop's fade) ends the close.
          if (e.target !== e.currentTarget || e.pseudoElement || !closing) return
          dialog.current?.close()
          setClosing(false)
          const to = goTo.current
          goTo.current = null
          if (to) navigate(to)
        }}
        className={`m-0 h-full max-h-none w-80 max-w-[85vw] border-r border-line bg-paper p-0 text-ink shadow-lg backdrop:bg-ink/40 backdrop:backdrop-blur-[2px] ${
          closing
            ? 'animate-[drawer-out_200ms_cubic-bezier(0.4,0,1,1)_forwards] backdrop:animate-[backdrop-out_200ms_ease-in_forwards]'
            : 'open:animate-[drawer-in_320ms_cubic-bezier(0.32,0.72,0,1)] backdrop:animate-[backdrop-in_240ms_ease-out]'
        }`}
      >
        <div className="flex h-full flex-col">
          {/* Only the close button: the drawer is named "Menu" for screen readers (aria-label). */}
          <header className="flex items-center justify-end px-5 pt-4">
            {/* First in the dialog, so it gets focus: a scanner's Enter only closes the menu. */}
            <button
              type="button"
              aria-label="Tutup menu"
              onClick={close}
              className="grid size-10 place-items-center rounded-lg border border-line text-h2 leading-none text-muted shadow-sm hover:bg-subtle hover:text-ink"
            >
              ×
            </button>
          </header>
          <nav aria-label="Layar" className="flex-1 overflow-y-auto px-3 py-4">
            {groups.map((group, index) => (
              <section key={group.key} className={index > 0 ? 'mt-3 border-t border-line pt-3' : ''}>
                {group.title && (
                  <h2 className="px-3 pb-2 text-body-sm font-semibold tracking-wider text-muted uppercase">{group.title}</h2>
                )}
                <ul className="flex flex-col gap-1">
                  {group.items.map((s) => {
                    const current = isCurrent(pathname, s.to)
                    const delay = 80 + (order.get(s.to) ?? 0) * 35
                    return (
                      <li
                        key={s.to}
                        className={closing ? '' : 'animate-[menu-item-in_280ms_ease-out_both]'}
                        style={{ animationDelay: `${delay}ms` }}
                      >
                        <Link
                          to={s.to}
                          onClick={(e) => {
                            // Ctrl/Cmd/Shift/middle click opens a new tab or window as usual.
                            if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
                            e.preventDefault()
                            if (pathname !== s.to) goTo.current = s.to
                            close()
                          }}
                          title={s.note}
                          aria-current={current ? 'page' : undefined}
                          className={`flex items-center gap-3 rounded-lg px-2.5 py-2 text-body-lg font-medium ${
                            current ? 'bg-blue-soft text-blue' : 'text-ink hover:bg-snow'
                          }`}
                        >
                          <span
                            aria-hidden="true"
                            className={`grid size-9 shrink-0 place-items-center rounded-md border ${
                              current ? 'border-blue/20 bg-paper text-blue' : 'border-line bg-snow text-muted'
                            }`}
                          >
                            <svg
                              viewBox="0 0 24 24"
                              className="size-5"
                              fill="none"
                              stroke="currentColor"
                              strokeWidth="2"
                              strokeLinecap="round"
                              strokeLinejoin="round"
                            >
                              {ICONS[s.to]}
                            </svg>
                          </span>
                          {s.label}
                          {current && <span className="sr-only"> (layar ini)</span>}
                        </Link>
                      </li>
                    )
                  })}
                </ul>
              </section>
            ))}
          </nav>
          {user && (
            <footer className="border-t border-line p-3">
              <div className="flex items-center gap-3 rounded-lg bg-snow p-2.5">
                <span
                  aria-hidden="true"
                  className="grid size-10 shrink-0 place-items-center rounded-full bg-blue text-body-sm font-bold text-paper"
                >
                  {initials(user.name)}
                </span>
                <span className="min-w-0 flex-1 truncate text-body font-semibold">{user.name}</span>
                <button
                  type="button"
                  aria-label={`Keluar (${user.username})`}
                  title="Keluar"
                  onClick={() => {
                    dialog.current?.close()
                    void logout()
                  }}
                  className="grid size-9 shrink-0 place-items-center rounded-lg text-muted hover:bg-subtle hover:text-ink"
                >
                  <svg
                    aria-hidden="true"
                    viewBox="0 0 24 24"
                    className="size-5"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  >
                    <path d="M9 4H5a1 1 0 0 0-1 1v14a1 1 0 0 0 1 1h4M16 17l5-5-5-5M21 12H9" />
                  </svg>
                </button>
              </div>
            </footer>
          )}
        </div>
      </dialog>
    </div>
  )
}
