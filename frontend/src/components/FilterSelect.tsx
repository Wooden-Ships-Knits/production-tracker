/** A labelled filter dropdown, as on /laporan and the Dashboard laporan. Its arrow, the Season
 * button's (13px from the edge), is every select's now: drawn in index.css. Options are listed as
 * given: add a "Semua" one where the filter can be empty. */
export default function FilterSelect({
  label,
  value,
  options,
  onChange,
}: {
  label: string
  value: string
  options: { value: string; label: string }[]
  onChange: (value: string) => void
}) {
  return (
    <label className="grid gap-1 text-body-sm font-semibold text-muted">
      {label}
      <select
        className="w-full rounded-lg border border-line bg-paper py-2 pl-3 text-body font-normal text-ink hover:border-blue"
        value={value}
        onChange={(e) => onChange(e.target.value)}
      >
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </label>
  )
}
