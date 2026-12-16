import type { KanbanJob, KanbanState } from '../../lib/api.ts'
import { dateFormat } from '../../lib/intl.ts'
import type { FilterColumn } from '../scan/useColumnFilters.tsx'

// Status Barang (the user, 2026-12-16): Data Barang's jobs, simpler: a few columns of the job and how far it
// is, from confirmed scans (`KanbanJob.current` / `received` / `state`, app/kanban_today.py).

/** A job's state in words, in the order a line works through it (status is never colour alone). */
export const STATE_LABEL: Record<KanbanState, string> = {
  not_started: 'Belum mulai',
  in_progress: 'Proses',
  line_done: 'Selesai line',
  received: 'Diterima ST5',
}
const STATE_ORDER: KanbanState[] = ['not_started', 'in_progress', 'line_done', 'received']

/** An empty cell shows a dash, like every list; the filter's Kosong finds it. */
export const EMPTY = '–'

/** "7 Des 2026". */
const HARI_FORMAT = dateFormat({ day: 'numeric', month: 'short', year: 'numeric' })
const hari = (iso: string) => HARI_FORMAT.format(new Date(`${iso}T00:00:00`))

/** "3/10": pieces done at the furthest step with any piece, of the job's qty; a dash before the first. */
export const progressText = (r: KanbanJob) => (r.current ? `${r.current.done}/${r.qty}` : EMPTY)

const pad = (n: number) => String(n).padStart(8, '0')

export interface JobColumn extends FilterColumn<KanbanJob> {
  numeric?: boolean
}

export const STATUS_COLUMNS: JobColumn[] = [
  { key: 'so', label: 'SO', value: (r) => r.so_number || EMPTY },
  { key: 'style', label: 'Style', value: (r) => r.style || EMPTY },
  { key: 'color', label: 'Warna', value: (r) => r.color || EMPTY },
  { key: 'size', label: 'Size', value: (r) => r.size || EMPTY },
  { key: 'qty', label: 'Qty', numeric: true, value: (r) => String(r.qty), sortBy: (r) => pad(r.qty) },
  { key: 'line', label: 'Line', value: (r) => r.line || EMPTY },
  { key: 'hari', label: 'HARI', value: (r) => hari(r.target_date), sortBy: (r) => r.target_date },
  { key: 'posisi', label: 'Posisi', value: (r) => r.current?.label ?? EMPTY },
  {
    key: 'progres',
    label: 'Progres',
    numeric: true,
    value: progressText,
    // By the share done, a job not started first.
    sortBy: (r) => (r.current ? pad(Math.round((r.current.done / Math.max(r.qty, 1)) * 1e6)) : ''),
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
