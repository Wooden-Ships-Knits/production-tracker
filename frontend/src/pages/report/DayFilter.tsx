import { daysAgo } from './PeriodFilter.tsx'

/** One factory date with the day before / after and "Hari ini" (Kapasitas line). Dates are
 * YYYY-MM-DD; moving a day uses the calendar, not 24 hours of the browser's zone. */
function shiftDay(day: string, by: number): string {
  const [y, m, d] = day.split('-').map(Number)
  const next = new Date(Date.UTC(y!, m! - 1, d! + by))
  return next.toISOString().slice(0, 10)
}

export default function DayFilter({ day, onChange }: { day: string; onChange: (day: string) => void }) {
  const today = daysAgo(0)
  const step = 'rounded-lg border border-line bg-paper px-3 py-2 font-semibold hover:border-blue'
  return (
    <div role="group" aria-labelledby="report-day" className="grid gap-1">
      <span id="report-day" className="text-body-sm font-semibold text-muted">
        Tanggal
      </span>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className={step} onClick={() => onChange(shiftDay(day, -1))} aria-label="Hari sebelumnya">
          ‹
        </button>
        <label className="sr-only" htmlFor="report-day-input">
          Tanggal
        </label>
        <input
          id="report-day-input"
          type="date"
          className="rounded-lg border border-line bg-paper px-3 py-2"
          value={day}
          onChange={(e) => e.target.value && onChange(e.target.value)}
        />
        <button type="button" className={step} onClick={() => onChange(shiftDay(day, 1))} aria-label="Hari berikutnya">
          ›
        </button>
        <button
          type="button"
          aria-pressed={day === today}
          onClick={() => onChange(today)}
          className={`rounded-lg border px-3 py-2 font-semibold ${
            day === today ? 'border-blue bg-blue text-paper shadow-sm' : 'border-line bg-paper hover:border-blue'
          }`}
        >
          Hari ini
        </button>
      </div>
    </div>
  )
}
