import { useEffect, useEffectEvent, useState } from 'react'
import { stationApi, type StationChoice, type StationClaim } from '../../lib/api.ts'
import AppMenu from '../shared/AppMenu.tsx'
import { Loading } from '../../components/ui/loading.tsx'

/** /scan and /st5 without a station picker: the device joins a station by itself and goes straight
 * to the scan screen: its previous station when that still exists, otherwise the first one this
 * user may open (a leader only gets stations of their own line). On /scan the process card says the
 * process; on /st5 the warehouse station's own process (GUDANG) is implied. */
export default function AutoStation({
  previousId,
  only,
  title,
  onChosen,
}: {
  previousId: number | null
  only: (choice: StationChoice) => boolean
  /** The screen name in the header, as on the scan screen that follows. */
  title: string
  onChosen: (claim: StationClaim) => void
}) {
  const [problem, setProblem] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0)

  const pick = useEffectEvent((list: StationChoice[]) => {
    const shown = list.filter(only)
    return shown.find((c) => c.id === previousId) ?? shown[0] ?? null
  })
  const done = useEffectEvent((claim: StationClaim) => onChosen(claim))

  // Runs once per attempt (and not again when the parent re-renders with new callbacks).
  useEffect(() => {
    let stop = false
    ;(async () => {
      try {
        const choice = pick(await stationApi.choices())
        if (!choice) {
          if (!stop) setProblem('Belum ada stasiun aktif. Tambahkan di Admin, menu Stasiun.')
          return
        }
        const claim = await stationApi.claim(choice.id)
        // A claim that lands after this attempt was dropped would leave a spare device behind.
        if (stop) void stationApi.release(claim.device_token).catch(() => undefined)
        else done(claim)
      } catch {
        if (!stop) setProblem('Server tidak bisa dihubungi. Periksa jaringan lalu coba lagi.')
      }
    })()
    return () => {
      stop = true
    }
  }, [attempt])

  return (
    <main className="flex min-h-full flex-col gap-8 bg-snow px-6 py-10 text-ink sm:px-10">
      <header className="flex items-center gap-4">
        <AppMenu />
        <h1 className="font-display text-h2">{title}</h1>
      </header>
      {problem ? (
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
      ) : (
        <Loading text="Menyiapkan layar scan…" />
      )}
    </main>
  )
}
