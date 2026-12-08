import { useEffect, useState } from 'react'
import { ApiError, stationApi, type StationChoice, type StationClaim } from '../../lib/api.ts'
import AppMenu from '../shared/AppMenu.tsx'

/** First screen of a device: tap the station it stands at. No code needed. */
export default function StationPicker({
  previousId,
  onChosen,
}: {
  previousId: number | null
  onChosen: (claim: StationClaim) => void
}) {
  const [choices, setChoices] = useState<StationChoice[] | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [confirming, setConfirming] = useState<StationChoice | null>(null)
  const [busy, setBusy] = useState(false)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    let stop = false
    stationApi.choices().then(
      (list) => {
        if (stop) return
        setChoices(list)
        setProblem(null)
      },
      () => !stop && setProblem('Server tidak bisa dihubungi. Periksa jaringan lalu coba lagi.'),
    )
    return () => {
      stop = true
    }
  }, [attempt])

  async function choose(choice: StationChoice) {
    if (busy) return
    setBusy(true)
    try {
      onChosen(await stationApi.claim(choice.id))
    } catch (e) {
      setProblem(
        e instanceof ApiError
          ? `${choice.name}: ${e.message}. Muat ulang daftar.`
          : 'Server tidak bisa dihubungi. Periksa jaringan lalu coba lagi.',
      )
      setConfirming(null)
    } finally {
      setBusy(false)
    }
  }

  const lines = [...new Set((choices ?? []).map((c) => c.line.code))]
  return (
    <main className="flex min-h-full flex-col gap-8 bg-navy px-6 py-10 text-snow sm:px-10">
      <header className="flex max-w-3xl items-start gap-4">
        <AppMenu />
        <div>
          <h1 className="font-display text-5xl font-bold leading-none">Pilih stasiun perangkat ini</h1>
          <p className="mt-3 text-xl text-navy-4">
            Scan dari perangkat ini dicatat untuk stasiun yang dipilih. Bisa diganti lagi dari layar scan.
          </p>
        </div>
      </header>

      {problem && (
        <div role="alert" className="flex flex-wrap items-center gap-4 text-xl font-semibold text-sun">
          {problem}
          <button
            type="button"
            className="rounded-lg border-2 border-navy-3 px-4 py-2 text-lg text-snow hover:border-navy-4"
            onClick={() => {
              setProblem(null)
              setAttempt((n) => n + 1)
            }}
          >
            Coba lagi
          </button>
        </div>
      )}
      {!choices && !problem && <p className="text-xl text-navy-4">Memuat daftar stasiun…</p>}
      {choices && choices.length === 0 && (
        <p className="text-xl text-navy-4">Belum ada stasiun aktif. Tambahkan di Admin, menu Stasiun.</p>
      )}

      {confirming && (
        <section
          role="alertdialog"
          aria-labelledby="takeover-title"
          className="grid max-w-3xl gap-4 rounded-2xl border-2 border-sun bg-navy-2 px-6 py-5"
        >
          <h2 id="takeover-title" className="font-display text-4xl font-bold">
            {confirming.name} sedang dipakai perangkat lain
          </h2>
          <p className="text-xl">
            Kalau dipilih di sini, perangkat yang lain berhenti mencatat untuk {confirming.name} sampai memilih stasiun
            lagi. Scan yang sudah tersimpan di perangkat itu tidak hilang.
          </p>
          <div className="flex flex-wrap gap-3">
            <button
              type="button"
              disabled={busy}
              onClick={() => void choose(confirming)}
              className="rounded-xl bg-sun px-6 py-3 font-display text-2xl font-bold text-navy disabled:opacity-50"
            >
              Pakai di perangkat ini
            </button>
            <button
              type="button"
              onClick={() => setConfirming(null)}
              className="rounded-xl border-2 border-navy-3 px-6 py-3 text-xl font-semibold hover:border-navy-4"
            >
              Batal
            </button>
          </div>
        </section>
      )}

      {lines.map((code) => (
        <section key={code} aria-labelledby={`line-${code}`}>
          <h2 id={`line-${code}`} className="font-display text-3xl font-semibold text-navy-4">
            Line {code}
          </h2>
          <ul className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {choices!
              .filter((c) => c.line.code === code)
              .map((choice) => (
                <li key={choice.id}>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => (choice.in_use ? setConfirming(choice) : void choose(choice))}
                    className={`flex h-full w-full flex-col items-start rounded-2xl border-2 px-5 py-4 text-left hover:border-snow disabled:opacity-50 ${
                      choice.id === previousId ? 'border-snow' : 'border-navy-3'
                    }`}
                  >
                    <span className="font-display text-4xl font-bold leading-none">{choice.name}</span>
                    <span className="mt-2 text-lg text-navy-4">
                      {choice.process ? `Proses bawaan ${choice.process.name}` : 'Proses dari kartu'}
                      {choice.default_action ? `, selalu ${choice.default_action}` : ''}
                    </span>
                    {choice.id === previousId && (
                      <span className="mt-2 text-base font-semibold">Stasiun perangkat ini sebelumnya</span>
                    )}
                    {choice.in_use && (
                      <span className="mt-2 flex items-center gap-2 text-base font-semibold text-sun">
                        <span className="size-2.5 rounded-full bg-sun" aria-hidden="true" />
                        Dipakai perangkat lain
                      </span>
                    )}
                  </button>
                </li>
              ))}
          </ul>
        </section>
      ))}
    </main>
  )
}
