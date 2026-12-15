import type { KanbanJob } from '../../lib/api.ts'
import { searchRows } from '../../lib/search.ts'

/** Data Barang's search: every cell of the job's kanban row and the barcode. */
export const searchJobs = (jobs: KanbanJob[], query: string) =>
  searchRows(jobs, query, (job) => [
    job.barcode,
    job.so_number,
    job.style,
    job.color,
    job.size,
    job.line,
    ...Object.values(job.sheet),
  ])
