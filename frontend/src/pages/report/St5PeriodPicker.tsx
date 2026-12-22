import { Popover } from '@base-ui/react/popover'
import { useState } from 'react'
import { ST5_PERIODS, RANGE_MAX_DAYS, monthStart, rangeProblem, type St5Choice, type St5Period } from './st5Chart.ts'

const dateInput =
  'h-9 w-full min-w-0 rounded-lg border border-line bg-paper px-2 text-body font-normal text-ink hover:border-blue'

/** The /st5 chart's period, picked from the card's title (the user, 2026-12-22), like Realtime's cards: Hari
 * ini, Hari sebelumnya, Minggu ini, Bulan ini (a pick applies at once and closes the list) or Rentang
 * tanggal, two dates applied with Tampilkan. The kiosk reads a scanner from the page: a pick or a click
 * outside leaves no focus behind, so the scanner's Enter never presses the button again. */
export default function St5PeriodPicker({
  choice,
  onChoose,
  hints,
  today,
}: {
  choice: St5Choice
  onChoose: (choice: St5Choice) => void
  /** Under each period, the days it counts ("21–22 Des"). */
  hints: Record<St5Period, string>
  today: string
}) {
  const [open, setOpen] = useState(false)
  // The range being typed: the one chosen last, else the month so far.
  const [from, setFrom] = useState(choice.key === 'range' ? choice.from : monthStart(today))
  const [to, setTo] = useState(choice.key === 'range' ? choice.to : today)
  const problem = rangeProblem(from, to, today)
  const label = ST5_PERIODS.find((p) => p.key === choice.key)!.label
  const pick = (next: St5Choice) => {
    onChoose(next)
    setOpen(false)
  }

  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger
        aria-label={`Periode grafik: ${label}, pilih yang ditampilkan`}
        className="flex h-9 items-center gap-1.5 rounded-lg border border-line bg-paper px-3 text-body font-semibold text-ink hover:border-blue data-[popup-open]:border-blue"
      >
        {label}
        <svg viewBox="0 0 16 16" aria-hidden="true" className="size-4 shrink-0 text-muted">
          <path d="m4 6 4 4 4-4" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner side="bottom" align="start" sideOffset={6} className="z-50">
          <Popover.Popup
            finalFocus={(closeType) => closeType === 'keyboard'}
            className="w-96 max-w-[calc(100vw-2rem)] rounded-xl border border-line bg-paper p-2 text-left shadow-lg outline-none"
          >
            <Popover.Title className="px-3 pt-1 pb-2 text-body-sm font-semibold text-muted">Periode grafik</Popover.Title>
            <div role="radiogroup" aria-label="Periode grafik">
              {ST5_PERIODS.filter((p) => p.key !== 'range').map((o) => (
                <label key={o.key} className="flex cursor-pointer items-start gap-3 rounded-md px-3 py-2 hover:bg-subtle">
                  <input
                    type="radio"
                    name="st5-period"
                    checked={o.key === choice.key}
                    onChange={() => pick({ key: o.key, from: '', to: '' })}
                    className="mt-0.5 size-4 accent-blue"
                  />
                  <span className="grid">
                    <span className="text-body text-ink">{o.label}</span>
                    <span className="text-body-sm text-muted">{hints[o.key]}</span>
                  </span>
                </label>
              ))}
              <div className="rounded-md px-3 py-2">
                <label className="flex cursor-pointer items-start gap-3">
                  <input
                    type="radio"
                    name="st5-period"
                    checked={choice.key === 'range'}
                    disabled={problem !== null}
                    onChange={() => pick({ key: 'range', from, to })}
                    className="mt-0.5 size-4 accent-blue"
                  />
                  <span className="grid">
                    <span className="text-body text-ink">Rentang tanggal</span>
                    <span className="text-body-sm text-muted">Pilih sendiri, paling lama {RANGE_MAX_DAYS} hari</span>
                  </span>
                </label>
                <div className="mt-2 grid grid-cols-2 gap-2 pl-7">
                  <label className="grid gap-1 text-body-sm font-semibold text-muted">
                    Dari
                    <input type="date" className={dateInput} value={from} max={to || today} onChange={(e) => setFrom(e.target.value)} />
                  </label>
                  <label className="grid gap-1 text-body-sm font-semibold text-muted">
                    Sampai
                    <input type="date" className={dateInput} value={to} min={from} max={today} onChange={(e) => setTo(e.target.value)} />
                  </label>
                </div>
                <div className="mt-2 flex flex-wrap items-center gap-3 pl-7">
                  <button
                    type="button"
                    disabled={problem !== null}
                    onClick={() => pick({ key: 'range', from, to })}
                    className="h-9 rounded-lg bg-blue px-4 text-body-sm font-semibold text-paper shadow-sm enabled:hover:bg-blue/90 disabled:opacity-50"
                  >
                    Tampilkan
                  </button>
                  {problem && <span className="text-body-sm text-red">{problem}</span>}
                </div>
              </div>
            </div>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  )
}
