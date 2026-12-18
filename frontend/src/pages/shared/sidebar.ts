import { createContext, useContext } from 'react'

/** Whether the sidebar is folded to its icon rail by the user (AppShell). Below `lg` it is a rail anyway;
 * a page that lists what the wide sidebar shows (the admin pages) uses this to show it itself. */
export const SidebarContext = createContext<{ collapsed: boolean }>({ collapsed: false })

export const useSidebar = () => useContext(SidebarContext)

/** Where the device keeps the user's choice: 'wide' once opened; nothing = the rail, the default
 * (the user, 2026-12-18). */
export const SIDEBAR_KEY = 'pt.sidebar'
