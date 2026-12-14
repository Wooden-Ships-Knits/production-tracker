import { Navigate, NavLink, Route, Routes } from 'react-router-dom'
import ApiKeysPage from './ApiKeysPage.tsx'
import CardCatalogPage from './CardCatalogPage.tsx'
import CardsPage from './CardsPage.tsx'
import OperatorsPage from './OperatorsPage.tsx'
import PlansPage from './PlansPage.tsx'
import ProductsPage from './ProductsPage.tsx'
import RoutesPage from './RoutesPage.tsx'
import SettingsPage from './SettingsPage.tsx'
import ShipmentAdminPage from './ShipmentAdminPage.tsx'
import StylePartsPage from './StylePartsPage.tsx'
import { useSidebar } from '../shared/sidebar.ts'
import { ADMIN_NAV } from './adminNav.ts'
import UsersPage from './UsersPage.tsx'
import { pageX } from '../../components/page.ts'

/** Admin screens; App's RequireRole lets only admins in (the API refuses everyone else too). The pages are
 * listed under Pengaturan in the sidebar (AppShell, the user, 2026-12-14); while the sidebar is an icon
 * rail (folded, or below lg) they are a row of links above the page instead. */
export default function AdminApp() {
  const { collapsed } = useSidebar()

  return (
    <div className="flex min-h-full flex-col">
      <nav
        aria-label="Halaman pengaturan"
        className={`flex shrink-0 gap-1 overflow-x-auto border-b border-line bg-paper py-3 print:hidden ${pageX} ${
          collapsed ? '' : 'lg:hidden'
        }`}
      >
        {ADMIN_NAV.map((item) => (
          <NavLink
            key={item.to}
            to={item.to}
            className={({ isActive }) =>
              `shrink-0 rounded-lg px-3 py-2 text-body font-medium whitespace-nowrap ${
                isActive ? 'bg-blue-soft font-semibold text-blue' : 'text-ink hover:bg-snow'
              }`
            }
          >
            {item.label}
          </NavLink>
        ))}
      </nav>
      <main className={`min-w-0 flex-1 pt-5 pb-8 ${pageX}`}>
        <Routes>
          <Route index element={<Navigate to="/admin/alur" replace />} />
          <Route path="alur" element={<RoutesPage />} />
          <Route path="kartu-proses" element={<CardsPage />} />
          <Route path="produk" element={<ProductsPage />} />
          <Route path="operator" element={<OperatorsPage />} />
          <Route path="pengguna" element={<UsersPage />} />
          <Route path="rencana" element={<PlansPage />} />
          <Route path="shipment" element={<ShipmentAdminPage />} />
          <Route path="api-key" element={<ApiKeysPage />} />
          <Route path="pengaturan" element={<SettingsPage />} />
          <Route path="bagian-style" element={<StylePartsPage />} />
          <Route path="kartu" element={<CardCatalogPage />} />
          {/* Old links, e.g. the removed Stasiun page (/admin/stasiun). */}
          <Route path="*" element={<Navigate to="/admin/alur" replace />} />
        </Routes>
      </main>
    </div>
  )
}
