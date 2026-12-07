interface NumpadProps {
  value: string
  maxLength: number
  onChange: (value: string) => void
  onSubmit?: () => void
  submitLabel?: string
}

const KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9']

/** On-screen digits, so tablets never need the system keyboard. */
export default function Numpad({ value, maxLength, onChange, onSubmit, submitLabel = 'OK' }: NumpadProps) {
  const press = (digit: string) => {
    if (value.length < maxLength) onChange(value + digit)
  }
  const key =
    'h-16 rounded-xl bg-navy-2 font-display text-3xl font-semibold text-snow active:bg-navy-3 disabled:opacity-40'
  return (
    <div className="grid w-full max-w-sm grid-cols-3 gap-3">
      {KEYS.map((digit) => (
        <button key={digit} type="button" className={key} onClick={() => press(digit)}>
          {digit}
        </button>
      ))}
      <button type="button" className={key} onClick={() => onChange(value.slice(0, -1))} aria-label="Hapus angka terakhir">
        Hapus
      </button>
      <button type="button" className={key} onClick={() => press('0')}>
        0
      </button>
      <button
        type="button"
        className="h-16 rounded-xl bg-snow font-display text-2xl font-bold text-navy active:bg-line disabled:opacity-40"
        onClick={onSubmit}
        disabled={!onSubmit || value.length === 0}
      >
        {submitLabel}
      </button>
    </div>
  )
}
