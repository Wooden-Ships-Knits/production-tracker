/** The admin pages, listed under Pengaturan in the sidebar (and above the page while the sidebar is an
 * icon rail). Absolute paths: inside the /admin/* splat route relative links resolve against the full URL. */
export const ADMIN_NAV = [
  { to: '/admin/alur', label: 'Alur proses' },
  { to: '/admin/kartu-proses', label: 'Kartu proses' },
  { to: '/admin/produk', label: 'Produk dan import' },
  { to: '/admin/operator', label: 'Operator' },
  { to: '/admin/pengguna', label: 'Pengguna dan login' },
  { to: '/admin/rencana', label: 'Target' },
  { to: '/admin/shipment', label: 'Shipment' },
  { to: '/admin/api-key', label: 'API key' },
  { to: '/admin/pengaturan', label: 'Pengaturan' },
  { to: '/admin/bagian-style', label: 'Bagian per style' },
  { to: '/admin/kartu', label: 'Semua kartu' },
] as const
