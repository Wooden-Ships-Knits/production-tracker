import { useEffect, useState } from 'react'
import { ApiError, stationApi, type StationChoice, type StationClaim } from '../../lib/api.ts'
import AppMenu from '../shared/AppMenu.tsx'

/** First screen of a device: tap the station it stands at. No code needed. */
export default function StationPicker({
  previousId,
  onChosen,
  only = () => true,
  title = 'Pilih stasiun perangkat ini',
}: {
  previousId: number | null
  onChosen: (claim: StationClaim) => void
  /** Which stations this screen may become (/st5: the warehouse only, /scan: the rest). */
  only?: (choice: StationChoice) => boolean
  title?: string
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

  const shown = choices?.filter(only) ?? null
  const lines = [...new Set((shown ?? []).map((c) => c.line.code))]
  return (
    <main className="flex min-h-full flex-col gap-8 bg-snow px-6 py-10 text-ink sm:px-10">
      <header className="flex max-w-3xl items-start gap-4">
        <AppMenu />
        <div>
          <h1 className="font-display text-h2">{title}</h1>
          <p className="mt-2 text-body-lg text-muted">
            Scan dari perangkat ini dicatat untuk stasiun yang dipilih. Bisa diganti lagi dari layar scan.
          </p>
        </div>
      </header>

      {problem && (
        <div role="alert" className="flex flex-wrap items-center gap-4 text-body-lg font-semibold text-red">
          {problem}
          <button
            type="button"
            className="h-10 rounded-lg border border-blue bg-paper px-5 text-body font-semibold text-blue hover:bg-blue-soft"
            onClick={() => {
              setProblem(null)
              setAttempt((n) => n + 1)
            }}
          >
            Coba lagi
          </button>
        </div>
      )}
      {!shown && !problem && <p className="text-body-lg text-muted">Memuat daftar stasiun…</p>}
      {shown && shown.length === 0 && (
        <p className="text-body-lg text-muted">Belum ada stasiun aktif. Tambahkan di Admin, menu Stasiun.</p>
      )}

      {confirming && (
        <section
          role="alertdialog"
          aria-labelledby="takeover-title"
          className="grid max-w-3xl gap-4 rounded-xl border border-sun bg-paper px-6 py-5 shadow-lg"
        >
          <h2 id="takeover-title" className="font-display text-h2">
            {confirming.name} sedang dipakai perangkat lain
          </h2>
          <p className="text-body-lg">
            Kalau dipilih di sini, perangkat yang lain berhenti mencatat untuk {confirming.name} sampai memilih stasiun
            lagi. Scan yang sudah tersimpan di perangkat itu tidak hilang.
          </p>
          <div className="flex flex-wrap gap-3">
            <button
              type="button"
              disabled={busy}
              onClick={() => void choose(confirming)}
              className="h-12 rounded-lg bg-blue px-7 text-body-lg font-semibold text-paper shadow-sm enabled:hover:bg-blue-hover disabled:cursor-not-allowed disabled:opacity-50"
            >
              Pakai di perangkat ini
            </button>
            <button
              type="button"
              onClick={() => setConfirming(null)}
              className="h-12 rounded-lg border border-blue bg-paper px-7 text-body-lg font-semibold text-blue hover:bg-blue-soft"
            >
              Batal
            </button>
          </div>
        </section>
      )}

      {lines.map((code) => (
        <section key={code} aria-labelledby={`line-${code}`}>
          <h2 id={`line-${code}`} className="font-display text-h3 text-muted">
            Line {code}
          </h2>
          <ul className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {shown!
              .filter((c) => c.line.code === code)
              .map((choice) => (
                <li key={choice.id}>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => (choice.in_use ? setConfirming(choice) : void choose(choice))}
                    className={`flex h-full w-full flex-col items-start rounded-xl border bg-paper px-5 py-4 text-left shadow-sm transition-shadow enabled:hover:border-blue enabled:hover:shadow-md disabled:cursor-not-allowed disabled:opacity-50 ${
                      choice.id === previousId ? 'border-blue shadow-[inset_0_0_0_1px_var(--color-blue)]' : 'border-line'
                    }`}
                  >
                    <span className="font-display text-h1">{choice.name}</span>
                    <span className="mt-1 text-body text-muted">
                      {choice.process ? `Proses bawaan ${choice.process.name}` : 'Proses dari kartu'}
                      {choice.default_action ? `, selalu ${choice.default_action}` : ''}
                    </span>
                    {choice.id === previousId && (
                      <span className="mt-2 text-body-sm font-semibold">Stasiun perangkat ini sebelumnya</span>
                    )}
                    {choice.in_use && (
                      <span className="mt-2 flex items-center gap-2 text-body-sm font-semibold text-sun-ink">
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
