// Periods ending today, in days; 1 is "Hari ini", the default.
const PRESETS = [1, 7, 14, 30] as const

function isoDay(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

/** The day `n` days before today, as YYYY-MM-DD (this computer's calendar). */
export function daysAgo(n: number): string {
  const d = new Date()
  d.setDate(d.getDate() - n)
  return isoDay(d)
}

/** The same day `n` months before today, as YYYY-MM-DD (the month's last day when it is shorter:
 * 31 Des → 31 Okt, 30 Apr → 28/29 Feb). */
export function monthsAgo(n: number, today: Date = new Date()): string {
  const day = today.getDate()
  const d = new Date(today.getFullYear(), today.getMonth() - n, 1)
  const last = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate()
  d.setDate(Math.min(day, last))
  return isoDay(d)
}

/** "Periode" of the report filter bars (Laporan gudang, Performa worker): Hari ini / 7 /
 * 14 / 30 hari, or two dates. `onChange` gets the link parameters to set ('' removes one). */
export default function PeriodFilter({
  from,
  to,
  onChange,
}: {
  from: string
  to: string
  onChange: (changes: Record<string, string>) => void
}) {
  const span = Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000) + 1
  const preset = to === daysAgo(0) ? PRESETS.find((n) => n === span) : undefined
  return (
    // A group with a plain title, not fieldset + legend: a legend is laid out outside the grid
    // and sat lower than the Account / Line / Season labels.
    <div role="group" aria-labelledby="report-period" className="grid gap-1">
      <span id="report-period" className="text-body-sm font-semibold text-muted">
        Periode
      </span>
      <div className="flex flex-wrap items-center gap-2">
        {PRESETS.map((n) => (
          <button
            key={n}
            type="button"
            aria-pressed={preset === n}
            onClick={() => onChange({ from: daysAgo(n - 1), to: '' })}
            className={`rounded-lg border px-3 py-2 font-semibold ${
              preset === n ? 'border-blue bg-blue text-paper shadow-sm' : 'border-line bg-paper hover:border-blue'
            }`}
          >
            {n === 1 ? 'Hari ini' : `${n} hari`}
          </button>
        ))}
        <label className="sr-only" htmlFor="report-from">
          Dari tanggal
        </label>
        <input
          id="report-from"
          type="date"
          className="rounded-lg border border-line bg-paper px-3 py-2"
          value={from}
          max={to}
          onChange={(e) => e.target.value && onChange({ from: e.target.value })}
        />
        <span className="text-muted">sampai</span>
        <label className="sr-only" htmlFor="report-to">
          Sampai tanggal
        </label>
        <input
          id="report-to"
          type="date"
          className="rounded-lg border border-line bg-paper px-3 py-2"
          value={to}
          min={from}
          onChange={(e) => e.target.value && onChange({ to: e.target.value })}
        />
      </div>
    </div>
  )
}
