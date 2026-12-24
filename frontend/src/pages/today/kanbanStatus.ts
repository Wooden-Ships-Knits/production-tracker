import type { KanbanJob, KanbanState, KanbanWork } from '../../lib/api.ts'
import { processPartLabel, shortSo } from '../../lib/format.ts'
import { dateFormat } from '../../lib/intl.ts'
import { stageChoices, stagePills, stagesText } from '../../lib/stages.ts'
import type { FilterColumn } from '../scan/useColumnFilters.tsx'

// Status Barang (the user, 2026-12-16): Data Barang's jobs, simpler: a few columns of the job and how far it
// is, from confirmed scans (`KanbanJob.current` / `received` / `state`, app/kanban_today.py).

/** A job's state in words, in the order a line works through it (status is never colour alone). Di QC: a
 * piece reached QC; Selesai QC: every piece finished it, ready for Kirim ke ST5 (the user, 2026-12-18). */
export const STATE_LABEL: Record<KanbanState, string> = {
  not_started: 'Belum mulai',
  in_progress: 'Proses',
  at_qc: 'Di QC',
  line_done: 'Selesai QC',
  received: 'Diterima ST5',
}
const STATE_ORDER: KanbanState[] = ['not_started', 'in_progress', 'at_qc', 'line_done', 'received']

/** An empty cell shows a dash, like every list; the filter's Kosong finds it. */
export const EMPTY = '–'

/** "7 Des 2026". */
const HARI_FORMAT = dateFormat({ day: 'numeric', month: 'short', year: 'numeric' })
const hari = (iso: string) => HARI_FORMAT.format(new Date(`${iso}T00:00:00`))

/** "KNIT · Badan depan": one process being worked on. */
export const workLabel = (w: KanbanWork) => processPartLabel(w.label, w.part)
/** "1/3": its pieces finished, of the job's qty. */
export const workProgress = (w: KanbanWork, qty: number) => `${w.finished}/${qty}`

const pad = (n: number) => String(n).padStart(8, '0')

export interface JobColumn extends FilterColumn<KanbanJob> {
  numeric?: boolean
}

export const STATUS_COLUMNS: JobColumn[] = [
  { key: 'so', label: 'SO', value: (r) => shortSo(r.so_number) ?? EMPTY },
  { key: 'style', label: 'Style', value: (r) => r.style || EMPTY },
  { key: 'color', label: 'Warna', value: (r) => r.color || EMPTY },
  { key: 'size', label: 'Size', value: (r) => r.size || EMPTY },
  { key: 'qty', label: 'Qty', numeric: true, value: (r) => String(r.qty), sortBy: (r) => pad(r.qty) },
  { key: 'line', label: 'Line', value: (r) => r.line || EMPTY },
  { key: 'hari', label: 'HARI', value: (r) => hari(r.target_date), sortBy: (r) => r.target_date },
  // Proses (the user, 2026-12-16; was Posisi): every process and part being worked on at once, one per line
  // (`working`), each its own choice in the filter; Progres puts each one's pieces on the same line.
  {
    key: 'proses',
    label: 'Proses',
    value: (r) => r.working.map(workLabel).join(', ') || EMPTY,
    parts: (r) => (r.working.length ? r.working.map(workLabel) : [EMPTY]),
  },
  {
    key: 'progres',
    label: 'Progres',
    numeric: true,
    value: (r) => r.working.map((w) => workProgress(w, r.qty)).join(', ') || EMPTY,
    // By the share done, a job not started first.
    sortBy: (r) => (r.current ? pad(Math.round((r.current.done / Math.max(r.qty, 1)) * 1e6)) : ''),
  },
  // Posisi (the user, 2026-12-23): where its pieces not received are, one place per line ("Antri linking 3",
  // "Menunggu ST5 2"), as Layar TV and the kiosks say it; each place its own choice in the filter, the furthest
  // place first when sorted.
  {
    key: 'posisi',
    label: 'Posisi',
    value: (r) => stagesText(stagePills(r.stages)) || EMPTY,
    parts: (r) => (r.stages.length ? stageChoices(stagePills(r.stages)) : [EMPTY]),
    sortBy: (r) => pad(r.stages[0]?.rank ?? 999), // nothing left on the line: the furthest
  },
  { key: 'received', label: 'Diterima', numeric: true, value: (r) => String(r.received), sortBy: (r) => pad(r.received) },
  {
    key: 'state',
    label: 'Status',
    value: (r) => STATE_LABEL[r.state],
    sortBy: (r) => String(STATE_ORDER.indexOf(r.state)),
  },
]

/** A line's own account (a leader) sees only its own line's jobs, so Status Barang leaves Line out (the user,
 * 2026-12-16). Both lists are constants, so the column filters run only when the data changes. */
const OWN_LINE_COLUMNS = STATUS_COLUMNS.filter((c) => c.key !== 'line')
export const statusColumns = (ownLine: boolean): JobColumn[] => (ownLine ? OWN_LINE_COLUMNS : STATUS_COLUMNS)
