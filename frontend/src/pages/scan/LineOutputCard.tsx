import { useMemo, useState } from 'react'
import { Loading } from '../../components/ui/loading.tsx'
import type { CardOut } from '../../lib/api.ts'
import type { ScanItem } from '../../lib/outbox.ts'
import type { StreamState } from '../../lib/useEventStream.ts'
import { outputByStatus } from './lineOutput.ts'
import ReportCard from './ReportCard.tsx'
import StatusChart from './StatusChart.tsx'

const NONE: ScanItem[] = []

/** /scan, above the tabs (the user, 2026-12-24: "tampilan laporan chart kecil untuk line bisa lihat", then "ngga per
 * jam tapi per status"): what the line finished today, a column per status like its Excel chart TOTAL OUTPUT. */
export default function LineOutputCard({
  line,
  scans,
  cards,
  stream,
  loading,
}: {
  line: string
  /** The line's confirmed scans of today, from every computer, those already sent to ST5 too. */
  scans: ScanItem[]
  cards: CardOut[]
  stream: StreamState
  loading: boolean
}) {
  const [open, setOpen] = useState(false)
  // Worked out only while it is on screen: a busy line has a thousand scans a day.
  const seen = open ? scans : NONE
  const rows = useMemo(() => outputByStatus(seen, cards), [seen, cards])
  return (
    <ReportCard
      id="line-output"
      title="Total output hari ini"
      stream={open ? stream : null}
      open={open}
      onToggle={() => setOpen(!open)}
    >
      {rows.length > 0 ? (
        <StatusChart rows={rows} label={`Total output hari ini per status, line ${line}`} />
      ) : loading ? (
        <Loading size="sm" text="Memuat laporan…" />
      ) : (
        <p className="text-body text-muted">Belum ada output hari ini. Scan SELESAI masuk ke sini setelah dikonfirmasi.</p>
      )}
    </ReportCard>
  )
}
