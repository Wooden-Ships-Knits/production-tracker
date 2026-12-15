/** The search box of a list card (Kanban, Laporan produksi, Laporan gudang), in the card's header band
 * next to Export Excel. */
export default function SearchInput({
  value,
  onChange,
  label,
  placeholder = 'Cari SO, style, warna…',
}: {
  value: string
  onChange: (value: string) => void
  label: string
  placeholder?: string
}) {
  return (
    <input
      type="search"
      aria-label={label}
      placeholder={placeholder}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      className="h-10 w-full min-w-0 rounded-lg border border-line bg-paper px-3 text-body hover:border-blue sm:w-72"
    />
  )
}
