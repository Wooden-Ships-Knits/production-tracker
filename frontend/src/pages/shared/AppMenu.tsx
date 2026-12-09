import { useRef } from 'react'
import { Link, useLocation } from 'react-router-dom'

const SCREENS = [
  { to: '/', label: 'Beranda', note: 'Semua layar' },
  { to: '/scan', label: 'Produksi', note: 'Scan worker dan konfirmasi leader' },
  { to: '/hp', label: 'Scanner HP', note: 'Kamera HP sebagai scanner stasiun' },
  { to: '/dashboard', label: 'Dashboard line', note: 'Andon untuk TV' },
  { to: '/laporan', label: 'Laporan gudang', note: 'Diterima ST5 per kanal, line, hari' },
  { to: '/shipment', label: 'Shipment', note: 'Order per tanggal shipment' },
  { to: '/admin', label: 'Admin', note: 'Stasiun, produk, packing, pengaturan' },
] as const

function isCurrent(path: string, to: string): boolean {
  return to === '/' ? path === '/' : path === to || path.startsWith(`${to}/`)
}

/** Hamburger button that opens a drawer with every screen of the project. A native modal
 * <dialog>: Escape and a click outside close it, focus stays inside while it is open. */
export default function AppMenu({ floating = false }: { floating?: boolean }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const { pathname } = useLocation()
  const close = () => dialog.current?.close()
  return (
    <div className={floating ? 'fixed top-4 left-4 z-40' : 'shrink-0'}>
      <button
        type="button"
        aria-label="Buka menu"
        aria-haspopup="dialog"
        onClick={() => dialog.current?.showModal()}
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
        className="m-0 h-full max-h-none w-80 max-w-[85vw] bg-paper p-0 text-ink shadow-lg backdrop:bg-ink/40"
      >
        <div className="flex h-full flex-col gap-2 px-4 py-5">
          <div className="mb-3 flex items-center justify-between gap-3 px-2">
            <p className="font-display text-h3">Production Tracker</p>
            {/* First in the dialog, so it gets focus: a scanner's Enter only closes the menu. */}
            <button
              type="button"
              aria-label="Tutup menu"
              onClick={close}
              className="grid size-10 place-items-center rounded-lg text-h2 leading-none text-muted hover:bg-subtle hover:text-ink"
            >
              ×
            </button>
          </div>
          <nav aria-label="Layar" className="flex flex-col gap-1">
            {SCREENS.map((s) => {
              const current = isCurrent(pathname, s.to)
              return (
                <Link
                  key={s.to}
                  to={s.to}
                  onClick={close}
                  aria-current={current ? 'page' : undefined}
                  className={`rounded-lg px-3 py-2.5 ${current ? 'bg-blue-soft text-blue' : 'text-ink hover:bg-snow'}`}
                >
                  <span className="block font-semibold">
                    {s.label}
                    {current && <span className="sr-only"> (layar ini)</span>}
                  </span>
                  <span className="block text-body-sm text-muted">{s.note}</span>
                </Link>
              )
            })}
          </nav>
        </div>
      </dialog>
    </div>
  )
}
