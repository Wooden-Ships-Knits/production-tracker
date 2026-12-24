import { useEffect, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { readApi } from '../../../lib/api.ts'
import { useAuth } from '../../../lib/auth.ts'
import { dateFormat } from '../../../lib/intl.ts'
import { useEventStream } from '../../../lib/useEventStream.ts'
import FilterPanel from '../../../components/FilterPanel.tsx'
import FilterSelect from '../../../components/FilterSelect.tsx'
import { filterSummary, rangeText } from '../../../components/filterText.ts'
import { pageX } from '../../../components/page.ts'
import { daysAgo } from '../PeriodFilter.tsx'
import CapacityInput from './CapacityInput.tsx'
import { useCapacityDay } from './useCapacityDay.ts'

const dateInput = 'h-10 rounded-lg border border-line bg-paper px-3 text-body font-normal text-ink hover:border-blue'

/** "Sen, 7 Des". */
const dayName = (iso: string) =>
  dateFormat({ weekday: 'short', day: 'numeric', month: 'short' }).format(new Date(`${iso}T00:00:00`))

/** Kapasitas line, its own screen in the sidebar (the user, 2026-12-22; the Kanban page's third tab from
 * 2026-12-14, and Laporan Line before that): the OutputFinal sheet Menu of one day (`?day=`, today without
 * one; `?date=` from a Laporan Line link), every line for admin and the warehouse account (or the Line
 * filter's), a line leader only their own. Loads again a second after a change of the stream. */
export default function CapacityLinePage() {
  const { user } = useAuth()
  const [params, setParams] = useSearchParams()
  const leaderLine = user?.role === 'leader' ? (user.line?.code ?? null) : null
  const day = params.get('day') || params.get('date') || daysAgo(0)
  const isToday = day === daysAgo(0)
  const line = leaderLine ?? (params.get('line') || '')
  const [tick, setTick] = useState(0)
  const capacity = useCapacityDay({ date: day, tick })
  const reload = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(() => () => {
    if (reload.current) clearTimeout(reload.current)
  }, [])

  const set = (changes: Record<string, string>) => {
    const next = new URLSearchParams(params)
    next.delete('date')
    for (const [k, v] of Object.entries(changes)) {
      if (v) next.set(k, v)
      else next.delete(k)
    }
    setParams(next, { replace: true })
  }

  // A receipt, a scan or a cell saved elsewhere: load again a second later.
  function scheduleLoad() {
    if (reload.current) clearTimeout(reload.current)
    reload.current = setTimeout(() => setTick((n) => n + 1), 1000)
  }
  useEventStream(readApi.streamUrl(line || null), {
    scan: scheduleLoad,
    change: scheduleLoad,
    reconnect: scheduleLoad,
  })

  // The sheet's lines in its order (VERA … DEV); a line from a link that is not one of them stays a choice.
  const lines = (capacity.data?.lines ?? []).map((l) => l.code)
  if (line && !lines.includes(line)) lines.push(line)
  // A leader without a line has no row to fill in (the server refuses it too).
  const noLine = user?.role === 'leader' && leaderLine === null

  return (
    <div className="relative flex h-page flex-col overflow-y-auto bg-snow text-ink">
      <header className={`sticky top-0 z-30 shrink-0 border-b border-line bg-paper pt-2 pb-[0.4375rem] shadow-sm ${pageX}`}>
        <div className="flex min-h-12 items-center gap-4">
          <h1 className="font-display text-h2">Kapasitas line</h1>
        </div>
      </header>

      {/* The empty last item keeps 24px (gap + 1 + pb-2) under the last card, also when the page scrolls. */}
      <main className={`flex min-h-0 min-w-0 flex-1 flex-col gap-[0.9375rem] pt-6 pb-2 after:h-px after:shrink-0 after:content-[''] ${pageX}`}>
        <FilterPanel label="Filter" summary={filterSummary([rangeText(day, day, daysAgo(0)), line ? `Line ${line}` : 'Semua line'])}>
          <label className="grid gap-1 text-body-sm font-semibold text-muted">
            Hari
            <span className="flex items-center gap-2">
              <input
                type="date"
                className={dateInput}
                value={day}
                onChange={(e) => e.target.value && set({ day: e.target.value === daysAgo(0) ? '' : e.target.value })}
              />
              {!isToday && (
                <button
                  type="button"
                  onClick={() => set({ day: '' })}
                  className="h-10 rounded-lg border border-line bg-paper px-3 text-body font-semibold text-ink hover:border-blue"
                >
                  Hari ini
                </button>
              )}
            </span>
          </label>
          {leaderLine ? (
            <p className="grid gap-1 text-body-sm font-semibold text-muted">
              Line
              <span className="flex h-10 items-center text-body text-ink">{leaderLine}</span>
            </p>
          ) : (
            <FilterSelect
              label="Line"
              value={line}
              onChange={(v) => set({ line: v })}
              options={[{ value: '', label: 'Semua line' }, ...lines.map((l) => ({ value: l, label: l }))]}
            />
          )}
        </FilterPanel>

        {noLine ? (
          <p role="alert" className="shrink-0 rounded-lg bg-red-soft px-4 py-3 font-semibold text-red">
            Akun ini belum punya line, jadi tidak ada kapasitas line yang bisa diisi.
          </p>
        ) : (
          <CapacityInput
            dayText={isToday ? 'hari ini' : dayName(day)}
            today={isToday}
            day={day}
            line={line || undefined}
            ownLine={leaderLine !== null}
            capacity={capacity}
            full={user?.role === 'admin' || user?.role === 'warehouse'}
            isAdmin={user?.role === 'admin'}
          />
        )}
      </main>
    </div>
  )
}
