import { Menu } from '@base-ui/react/menu'
import { Fragment, useState, type MouseEvent, type ReactNode } from 'react'
import { Link, useLocation } from 'react-router-dom'
import logo from '../../assets/pt-in-fashion-logo.png'
import { initials, roleText, screensFor, useAuth } from '../../lib/auth.ts'
import { ADMIN_NAV } from '../admin/adminNav.ts'
import DemoGate from './DemoGate.tsx'
import { SIDEBAR_KEY, SidebarContext } from './sidebar.ts'

/** The sidebar's groups, top to bottom (the first has no heading); a group the user may open nothing
 * of is left out. Laporan produksi and Laporan gudang are two entries (the user, 2026-12-14). Dashboard
 * line (/dashboard, the andon on the TVs) is not in the sidebar (the user, 2026-12-14); its address still
 * opens it. */
const GROUPS: { key: string; title?: string; paths: string[] }[] = [
  {
    key: 'main',
    paths: ['/scan', '/siapkan-benang', '/terima-benang', '/st5', '/hari-ini', '/kapasitas-line', '/layar-tv', '/hp'],
  },
  {
    key: 'reports',
    title: 'Laporan',
    paths: ['/laporan-produksi', '/laporan-gudang', '/shipment', '/performa-worker', '/transaksi'],
  },
  { key: 'manage', title: 'Kelola', paths: ['/admin'] },
]

const icon = (d: string) => (
  <svg
    viewBox="0 0 24 24"
    className="size-5 shrink-0"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.8"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <path d={d} />
  </svg>
)

/** Line icons (24px grid) for each screen. */
const ICONS: Record<string, ReactNode> = {
  // A sweater, like the Produk box on the scan screen: the line's production.
  '/scan': icon(
    'M20.38 3.46 16 2a4 4 0 0 1-8 0L3.62 3.46a2 2 0 0 0-1.34 2.23l.58 3.47a1 1 0 0 0 .99.84H6v10c0 1.1.9 2 2 2h8a2 2 0 0 0 2-2V10h2.15a1 1 0 0 0 .99-.84l.58-3.47a2 2 0 0 0-1.34-2.23z',
  ),
  // A cone of yarn with its thread: what the line gets from the yarn warehouse (the user, 2026-12-23).
  '/terima-benang': icon('M9 3h4l4 15H5zM3 21h16M8 7.5l6 1.5M6.8 12l8.4 2M17 18c4 0 4-5 2-7'),
  // The same cone with a tick: ready for the line (the user, 2026-12-25).
  '/siapkan-benang': icon('M8 3h4l3.5 11M8 3 4 18H2M2 21h9M6.9 7.5l6 1.5M5.7 12l5 1M13.5 18.5l2.5 2.5 5-5'),
  '/st5': icon('M12 3l8 4.5v9L12 21l-8-4.5v-9zM4 7.5l8 4.5 8-4.5M12 12v9'),
  // A calendar with a tick: what is due today.
  '/hari-ini': icon('M4 6h16v14H4zM4 10h16M8 3v4M16 3v4M9 15l2 2 4-4'),
  // A person: the manpower each line's capacity is worked out from (the user, 2026-12-22).
  '/kapasitas-line': icon('M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2M12 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8z'),
  // A TV on its stand: the board on the floor's 50-inch TV (the user, 2026-12-22).
  '/layar-tv': icon('M3 5h18v12H3zM8 21h8M12 17v4'),
  '/hp': icon('M8 3h8a1 1 0 0 1 1 1v16a1 1 0 0 1-1 1H8a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1zM11 18h2'),
  // Bars: the line's pieces per step.
  '/laporan-produksi': icon('M4 4v16h16M8 16v-5M12 16V8M16 16v-3'),
  // A box on a shelf: what came into the warehouse.
  '/laporan-gudang': icon('M3 21V9l9-6 9 6v12M7 21v-8h10v8M7 17h10'),
  // A truck: what leaves for the customer, per ship date.
  '/shipment': icon('M3 6h11v10H3zM14 9h4l3 3v4h-7M7.5 19a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3zM17.5 19a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3z'),
  // A person and a clock: who worked, and how long.
  '/performa-worker': icon(
    'M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM2 21v-1a6 6 0 0 1 9-5.2M17 14v3l2 1M22 17a5 5 0 1 1-10 0 5 5 0 0 1 10 0z',
  ),
  // A list with a pencil: every transaction, and the edits made to them.
  '/transaksi': icon('M8 6h12M8 12h7M8 18h4M4 6h.01M4 12h.01M4 18h.01M17.5 15.5l2 2-4.5 4.5H13v-2z'),
  '/admin': icon('M4 7h10M18 7h2M4 17h4M12 17h8M14 5v4M8 15v4'),
}

const isCurrent = (path: string, to: string) => path === to || path.startsWith(`${to}/`)

/** A click leaves no focus behind on the link: on /scan and /st5 a scanner's Enter would press it. */
const dropFocus = (e: MouseEvent<HTMLElement>) => e.currentTarget.blur()

/** Folding and unfolding: the width moves and the words fade, 300ms (the user, 2026-12-14). Nothing moves
 * sideways inside: every icon keeps its place, 24px in, the middle of the 68px rail. */
const MOTION = 'duration-300 ease-[cubic-bezier(0.32,0.72,0,1)] motion-reduce:transition-none'

/** Every screen with the sidebar on its left (the user, 2026-12-14, like the wholesale dashboard; it was a
 * drawer behind a menu button): the screens this user may open in groups, the admin pages under
 * Pengaturan while one is open, and who is logged in with Keluar at the bottom. It is an icon rail below
 * `lg`, and on a wider screen too unless opened (the rail by default, the user, 2026-12-18; an opened one
 * is kept on the device), with an animation between the two.
 * Nobody logged in (login, a TV with a read key): the page alone. */
export default function AppShell({ children }: { children: ReactNode }) {
  const { user, logout } = useAuth()
  const { pathname } = useLocation()
  const [collapsed, setCollapsed] = useState(() => localStorage.getItem(SIDEBAR_KEY) !== 'wide')
  if (!user || pathname === '/login') return children

  const fold = () => {
    const next = !collapsed
    setCollapsed(next)
    if (next) localStorage.removeItem(SIDEBAR_KEY)
    else localStorage.setItem(SIDEBAR_KEY, 'wide')
  }
  const screens = screensFor(user)
  const groups = GROUPS.map((g) => ({ ...g, items: screens.filter((s) => g.paths.includes(s.to)) })).filter(
    (g) => g.items.length > 0,
  )
  // Literal classes for both shapes (Tailwind only sees whole class names): folded = always the rail,
  // else wide with the rail below lg (no folding there, so no animation).
  const wide = collapsed ? 'opacity-0' : 'max-lg:opacity-0'
  const rail = collapsed ? '' : 'opacity-0 max-lg:opacity-100'
  // A word next to an icon: stays in the layout (and for screen readers), fades out on the rail and is
  // cut off by the narrow sidebar.
  const label = `min-w-0 truncate whitespace-nowrap transition-opacity ${MOTION} ${wide}`
  const itemBase = 'group flex h-10 items-center gap-3 rounded-lg px-3 text-body-lg transition-colors duration-150'

  return (
    <SidebarContext value={{ collapsed }}>
      {/* One box as tall as the page: #root is the window's height, and a sticky bar stops at its parent's end. */}
      <div>
        {/* Demo bar (staging, make dev-demo): the whole width, over the sidebar too, pinned at the top
            (the user, 2026-12-21). The sidebar and the pages' own pinned title bars sit under it
            (--demo-bar-h, index.css top-page / h-page). */}
        {user.role === 'admin' && <DemoGate />}
        <div className="flex min-h-page">
          <aside
            aria-label="Menu"
            className={`sticky top-page z-40 flex h-page shrink-0 flex-col overflow-hidden border-r border-line bg-paper text-ink transition-[width] print:hidden ${MOTION} ${
              collapsed ? 'w-[4.25rem]' : 'w-60 max-lg:w-[4.25rem]'
            }`}
          >
            {/* Like a page header: 8px down, a 48px row, so the logo is level with every page title. The logo
                24px in, on the menu icons' edge; the pages use the same 24px (pageX). The button is as wide as
                a menu item and ends where they end, so on the rail it is in the middle. */}
            <div className="relative mt-2 mb-2 flex h-12 shrink-0 items-center justify-end px-3">
              <img
                src={logo}
                alt="PT In Fashion"
                width={960}
                height={241}
                className={`pointer-events-none absolute left-6 h-auto w-36 max-w-none transition-opacity ${MOTION} ${wide}`}
              />
              <button
                type="button"
                onClick={(e) => {
                  dropFocus(e)
                  fold()
                }}
                aria-label={collapsed ? 'Lebarkan menu' : 'Ciutkan menu'}
                title={collapsed ? 'Lebarkan menu' : 'Ciutkan menu'}
                // Beside the logo it sits level with the wordmark, which is the lower part of the image (its
                // middle 72% down, under the swoosh): 8px below the image's middle; on the rail in the middle.
                className={`relative grid h-9 w-11 shrink-0 place-items-center rounded-lg text-muted transition-transform hover:bg-snow hover:text-ink max-lg:hidden ${MOTION} ${
                  collapsed ? '' : 'translate-y-2'
                }`}
              >
                {icon(collapsed ? 'M4 5h16M4 19h16M10 9l3 3-3 3M4 12h9' : 'M4 5h16M4 19h16M14 9l-3 3 3 3M20 12h-9')}
              </button>
              {/* Below lg there is no folding: the button's place shows the mark only. */}
              <span
                aria-hidden="true"
                className="grid h-9 w-11 place-items-center rounded-lg bg-blue-soft font-display text-body font-bold text-blue lg:hidden"
              >
                PT
              </span>
            </div>

            <nav aria-label="Layar" className="flex-1 overflow-x-hidden overflow-y-auto px-3 py-4">
              {groups.map((group) => (
                <Fragment key={group.key}>
                  {/* The group's title, on the rail a line in its place: same height, so nothing jumps. */}
                  {group.title && (
                    <div className="relative h-[2.625rem]">
                      <p
                        className={`absolute bottom-1.5 left-3 text-body-sm font-semibold tracking-wider whitespace-nowrap text-muted uppercase transition-opacity ${MOTION} ${wide}`}
                      >
                        {group.title}
                      </p>
                      <div
                        role="separator"
                        className={`absolute inset-x-2 top-1/2 border-t border-line transition-opacity ${MOTION} ${rail}`}
                      />
                    </div>
                  )}
                  <ul className="flex flex-col gap-1">
                    {group.items.map((s) => {
                      const current = isCurrent(pathname, s.to)
                      return (
                        <li key={s.to}>
                          <Link
                            to={s.to}
                            onClick={dropFocus}
                            title={collapsed ? s.label : s.note}
                            aria-current={current ? 'page' : undefined}
                            className={`${itemBase} ${
                              current ? 'bg-subtle font-semibold text-ink' : 'font-medium text-ink/80 hover:bg-snow hover:text-ink'
                            }`}
                          >
                            <span className={current ? 'text-blue' : 'text-muted group-hover:text-ink'}>{ICONS[s.to]}</span>
                            <span className={label}>{s.label}</span>
                          </Link>
                          {/* The admin pages, while one is open and the sidebar is wide. Always in the tree so
                              opening Pengaturan slides them open (and leaving it or folding the sidebar
                              closes them), the links following one after another; moving between admin
                              pages keeps them still. */}
                          {s.to === '/admin' && (
                            <div
                              inert={!current || collapsed}
                              className={`grid transition-[grid-template-rows,opacity] max-lg:hidden ${MOTION} ${
                                current && !collapsed ? 'grid-rows-[1fr]' : 'grid-rows-[0fr] opacity-0'
                              }`}
                            >
                              {/* No margin or padding on the grid's child: folded, it must take no room at all. */}
                              <div className="min-h-0 overflow-hidden">
                              <ul className="mt-0.5 ml-[1.4rem] flex flex-col gap-0.5 border-l border-line py-0.5 pl-3">
                                {ADMIN_NAV.map((a, i) => {
                                  const here = isCurrent(pathname, a.to)
                                  return (
                                    <li
                                      key={a.to}
                                      className={
                                        current && !collapsed
                                          ? 'animate-[menu-item-in_300ms_cubic-bezier(0.32,0.72,0,1)_both] motion-reduce:animate-none'
                                          : undefined
                                      }
                                      style={current && !collapsed ? { animationDelay: `${i * 25}ms` } : undefined}
                                    >
                                      <Link
                                        to={a.to}
                                        onClick={dropFocus}
                                        aria-current={here ? 'page' : undefined}
                                        className={`flex h-8 items-center rounded-lg px-2.5 text-body whitespace-nowrap transition-colors duration-150 ${
                                          here ? 'font-semibold text-blue' : 'font-medium text-muted hover:text-ink'
                                        }`}
                                      >
                                        {a.label}
                                      </Link>
                                    </li>
                                  )
                                })}
                              </ul>
                              </div>
                            </div>
                          )}
                        </li>
                      )
                    })}
                  </ul>
                </Fragment>
              ))}
            </nav>

            {/* Who is logged in; Keluar opens from it (the user, 2026-12-14). One row like the menu items, so the
                rail keeps it in place. The menu is drawn outside the sidebar (a portal): the sidebar clips what
                sticks out. A click leaves no focus behind (finalFocus), for a scanner's Enter on /scan. */}
            <footer className="border-t border-line px-3 py-3">
              <Menu.Root>
                <Menu.Trigger
                  title={collapsed ? user.name : undefined}
                  aria-label={`${user.name}, menu akun`}
                  className={`${itemBase} w-full px-2 font-semibold text-ink hover:bg-snow data-[popup-open]:bg-subtle`}
                >
                  <span
                    aria-hidden="true"
                    className="grid size-7 shrink-0 place-items-center rounded-full bg-blue-soft text-body-sm font-bold text-blue"
                  >
                    {initials(user.name)}
                  </span>
                  <span className={`flex-1 text-left text-body ${label}`}>{user.username}</span>
                  <span className={`text-muted transition-opacity ${MOTION} ${wide}`}>
                    {icon('M8 9l4-4 4 4M8 15l4 4 4-4')}
                  </span>
                </Menu.Trigger>
                <Menu.Portal>
                  <Menu.Positioner side="top" align="start" sideOffset={8} className="z-50">
                    <Menu.Popup
                      finalFocus={(closeType) => closeType === 'keyboard'}
                      className="w-56 origin-[var(--transform-origin)] rounded-xl border border-line bg-paper p-1.5 text-ink shadow-lg outline-none transition-[opacity,scale] duration-150 data-[ending-style]:scale-95 data-[ending-style]:opacity-0 data-[starting-style]:scale-95 data-[starting-style]:opacity-0"
                    >
                      <div className="px-3 pt-2 pb-2.5">
                        <p className="truncate text-body-lg font-semibold">{user.name}</p>
                        <p className="truncate text-body text-muted">{roleText(user)}</p>
                      </div>
                      <div role="separator" className="-mx-1.5 my-1 border-t border-line" />
                      <Menu.Item
                        onClick={() => void logout()}
                        className="flex h-10 cursor-pointer items-center gap-3 rounded-lg px-3 text-body-lg font-medium text-ink outline-none data-[highlighted]:bg-subtle"
                      >
                        <span className="text-muted">{icon('M9 4H5a1 1 0 0 0-1 1v14a1 1 0 0 0 1 1h4M16 17l5-5-5-5M21 12H9')}</span>
                        Keluar
                      </Menu.Item>
                    </Menu.Popup>
                  </Menu.Positioner>
                </Menu.Portal>
              </Menu.Root>
            </footer>
          </aside>
          <div className="min-w-0 flex-1">
            {children}
          </div>
        </div>
      </div>
    </SidebarContext>
  )
}
