/** A labelled filter dropdown, as on /laporan and the Dashboard laporan. The browser's own arrow
 * sits against the edge; this one matches the Season button's (px-3 inside the 1px border: 13px
 * from the edge). Options are listed as given: add a "Semua" one where the filter can be empty. */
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
      <span className="relative">
        <select
          className="w-full appearance-none rounded-lg border border-line bg-paper py-2 pr-10 pl-3 text-body font-normal text-ink hover:border-blue"
          value={value}
          onChange={(e) => onChange(e.target.value)}
        >
          {options.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
        <svg
          viewBox="0 0 16 16"
          aria-hidden="true"
          className="pointer-events-none absolute top-1/2 right-[13px] size-4 -translate-y-1/2 text-muted"
        >
          <path d="m4 6 4 4 4-4" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </span>
    </label>
  )
}
