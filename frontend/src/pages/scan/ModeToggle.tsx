import type { Action } from '../../lib/api.ts'

interface ModeToggleProps {
  mode: Action
  onChange: (mode: Action) => void
}

const MODES: { value: Action; hint: string }[] = [
  { value: 'MULAI', hint: 'Mulai dikerjakan' },
  { value: 'SELESAI', hint: 'Selesai dikerjakan' },
]

/** The scan mode, like the STATUS cell in the old Excel sheet; also set by CMD-MULAI/CMD-SELESAI cards. */
export default function ModeToggle({ mode, onChange }: ModeToggleProps) {
  return (
    <div role="radiogroup" aria-label="Mode scan" className="grid grid-cols-2 gap-3">
      {MODES.map(({ value, hint }) => {
        const active = value === mode
        return (
          <button
            key={value}
            type="button"
            role="radio"
            aria-checked={active}
            onClick={() => onChange(value)}
            className={`flex flex-col items-start rounded-2xl border-2 px-6 py-5 text-left transition-colors ${
              active ? 'border-snow bg-snow text-navy' : 'border-navy-3 text-navy-4 hover:border-navy-4'
            }`}
          >
            <span className="font-display text-5xl font-bold leading-none">{value}</span>
            <span className="mt-2 text-base">{hint}</span>
          </button>
        )
      })}
    </div>
  )
}
