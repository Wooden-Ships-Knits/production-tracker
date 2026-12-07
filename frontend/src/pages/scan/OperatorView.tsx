import { useState } from 'react'
import Numpad from './Numpad.tsx'

/** No operator yet: scan the ID card or type the NIK (like ID NUMBER in the old Excel sheet). */
export default function OperatorView({ onLogin }: { onLogin: (badge: string) => void }) {
  const [badge, setBadge] = useState('')
  return (
    <section className="flex flex-1 flex-col items-center justify-center gap-6 px-6 py-8">
      <div className="text-center">
        <h2 className="font-display text-5xl font-bold">Siapa yang bekerja di stasiun ini?</h2>
        <p className="mt-3 text-xl text-navy-4">Scan kartu NIK, atau ketik NIK lalu tekan Masuk.</p>
      </div>
      <output
        className="flex h-20 min-w-64 items-center justify-center rounded-2xl border-2 border-navy-3 px-6 font-display text-6xl font-bold tabular-nums"
        aria-label="NIK"
      >
        {badge || <span className="text-navy-3">NIK</span>}
      </output>
      <Numpad
        value={badge}
        maxLength={6}
        onChange={setBadge}
        onSubmit={() => {
          onLogin(badge)
          setBadge('')
        }}
        submitLabel="Masuk"
      />
    </section>
  )
}
