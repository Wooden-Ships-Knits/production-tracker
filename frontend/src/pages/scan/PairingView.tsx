import { useState } from 'react'
import { ApiError, stationApi, type PairResponse } from '../../lib/api.ts'
import Numpad from './Numpad.tsx'
import { useScanner } from './useScanner.ts'

/** First run on a device: pair it to a station with the 6-digit code from the admin page. */
export default function PairingView({ onPaired }: { onPaired: (paired: PairResponse) => void }) {
  const [code, setCode] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  async function pair(value: string) {
    if (!/^\d{6}$/.test(value) || busy) return
    setBusy(true)
    setError(null)
    try {
      onPaired(await stationApi.pair(value))
    } catch (e) {
      setError(
        e instanceof ApiError
          ? 'Kode tidak berlaku. Buat kode baru di Admin, menu Stasiun.'
          : 'Server tidak bisa dihubungi. Periksa jaringan lalu coba lagi.',
      )
      setCode('')
    } finally {
      setBusy(false)
    }
  }

  useScanner((scanned) => {
    if (/^\d{6}$/.test(scanned.trim())) void pair(scanned.trim())
  })

  return (
    <main className="flex min-h-full flex-col items-center justify-center gap-8 bg-navy px-6 py-10 text-snow">
      <div className="max-w-lg text-center">
        <h1 className="font-display text-5xl font-bold">Pasangkan stasiun ini</h1>
        <p className="mt-4 text-xl text-navy-4">
          Buka Admin, menu Stasiun, pilih stasiunnya lalu buat kode pairing. Ketik atau scan kode 6 angka itu di
          sini.
        </p>
      </div>
      <output
        className="flex h-20 min-w-72 items-center justify-center rounded-2xl border-2 border-navy-3 px-6 font-display text-6xl font-bold tracking-[0.3em] tabular-nums"
        aria-label="Kode pairing"
      >
        {code.padEnd(6, '·')}
      </output>
      {error && (
        <p role="alert" className="max-w-lg text-center text-xl font-semibold text-sun">
          {error}
        </p>
      )}
      <Numpad
        value={code}
        maxLength={6}
        onChange={(value) => {
          setCode(value)
          if (value.length === 6) void pair(value)
        }}
        onSubmit={() => void pair(code)}
        submitLabel={busy ? '…' : 'Pasang'}
      />
    </main>
  )
}
