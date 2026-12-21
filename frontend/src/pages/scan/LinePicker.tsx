import { useEffect, useState } from 'react'
import { stationApi, type StationChoice } from '../../lib/api.ts'

/** /scan, admin only (the user, 2026-12-21: "admin bisa ganti linenya"): which line this kiosk scans for.
 * A leader's kiosk is always their own line, so they never see it. Choosing a line lets go of this station
 * and joins that line's first line station, as AutoStation would; drafts follow (outbox.moveDrafts). */
export default function LinePicker({
  current,
  disabled,
  onChoose,
}: {
  /** The kiosk station's line code. */
  current: string
  /** A worker is logged in or a scan is half done: finish it first. */
  disabled: boolean
  onChoose: (stationId: number) => void
}) {
  const [lines, setLines] = useState<StationChoice[]>([])

  useEffect(() => {
    let stop = false
    stationApi
      .choices()
      .then((list) => {
        if (stop) return
        // One per line: its first line station (not the warehouse's), in the server's order.
        const first = new Map<string, StationChoice>()
        for (const c of list) {
          if (c.default_action === 'SELESAI' || first.has(c.line.code)) continue
          first.set(c.line.code, c)
        }
        setLines([...first.values()])
      })
      .catch(() => undefined)
    return () => {
      stop = true
    }
  }, [])

  if (lines.length < 2) return null
  return (
    <label className="flex items-center gap-2 text-body text-muted">
      Line
      <select
        aria-label="Line kiosk"
        className="h-10 rounded-lg border border-line bg-paper px-3 text-body font-semibold text-ink disabled:opacity-50"
        value={current}
        disabled={disabled}
        title={disabled ? 'Selesaikan scan yang sedang berjalan dulu' : undefined}
        onChange={(e) => {
          const to = lines.find((c) => c.line.code === e.target.value)
          // The select keeps no focus, so the scanner's next Enter never changes it.
          e.target.blur()
          if (to) onChoose(to.id)
        }}
      >
        {lines.map((c) => (
          <option key={c.line.code} value={c.line.code}>
            {c.line.code}
          </option>
        ))}
      </select>
    </label>
  )
}
