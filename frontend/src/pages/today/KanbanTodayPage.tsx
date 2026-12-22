import { useDeferredValue, useEffect, useEffectEvent, useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { ApiError, readApi, type KanbanJob, type KanbanState, type KanbanToday } from '../../lib/api.ts'
import { useAuth } from '../../lib/auth.ts'
import { num } from '../../lib/format.ts'
import { useEventStream } from '../../lib/useEventStream.ts'
import { cellX, panel, panelFooter, panelHeader, panelThead, panelTitle } from '../../components/panel.ts'
import FilterSelect from '../../components/FilterSelect.tsx'
import { Loading } from '../../components/ui/loading.tsx'
import { FilterSummary } from '../scan/ColumnFilter.tsx'
import { useColumnFilters } from '../scan/useColumnFilters.tsx'
import { usePagination } from '../../components/usePagination.tsx'
import { daysAgo, monthsAgo } from '../report/PeriodFilter.tsx'
import KanbanUpload from './KanbanUpload.tsx'
import DropboxSync from './DropboxSync.tsx'
import CapacityInput from './CapacityInput.tsx'
import { pageX } from '../../components/page.ts'
import PageTabs from '../../components/PageTabs.tsx'
import { kanbanTab, kanbanTabs } from './kanbanTabs.ts'
import { EMPTY, STATE_LABEL, statusColumns, workLabel, workProgress, type JobColumn } from './kanbanStatus.ts'
import { dateFormat } from '../../lib/intl.ts'
import { monthOf, monthRange } from './kanbanMonths.ts'
import { searchJobs } from './kanbanSearch.ts'
import SearchInput from '../../components/SearchInput.tsx'
import { btn } from '../admin/styles.ts'
import ItemDetailSheet, { type DetailSubject } from '../log/ItemDetailSheet.tsx'

const th = `${cellX} py-2 text-left text-body-sm font-semibold text-muted whitespace-nowrap`
const thNum = `${th} text-right`
// One line per job, like the sheet; the list scrolls sideways.
// Text in the middle of the row, level with Status Barang's Detail button (the user, 2026-12-21).
const td = `${cellX} py-2.5 align-middle whitespace-nowrap`
const tdNum = `${td} text-right tabular-nums`
// Status Barang's Detail stays in view at the right edge while the list scrolls sideways.
const detailCol = 'sticky right-0 shadow-[-1px_0_0_var(--color-line)]'
const dateInput = 'h-10 rounded-lg border border-line bg-paper px-3 text-body font-normal text-ink hover:border-blue'

/** "Desember 2026". */
const monthName = (month: string) =>
  dateFormat({ month: 'long', year: 'numeric' }).format(new Date(`${month}-01T00:00:00`))
/** The Bulan choice of a range typed by hand. */
const OWN_RANGE = 'rentang'

/** "Sen, 7 Des". */
const dayName = (iso: string) =>
  dateFormat({ weekday: 'short', day: 'numeric', month: 'short' }).format(new Date(`${iso}T00:00:00`))

// Data Barang is the kanban's DATABARANG sheet as it is (the user, 2026-12-14: "samakan aja"): its
// columns, titles and cells (`KanbanJob.sheet`, app/kanban_today.py SHEET_COLUMNS), nothing added.
const SHEET = [
  'SKU', 'SO', 'UPC BARCODE', 'GENERATE CODE', 'ACCOUNT', '#', 'SO (5 digits)', 'Product Family', 'Product Code',
  'Product: Product Name', 'COLOR', 'SIZE', 'Qty', 'STOCK?', 'LINE', 'HARI', 'KANBAN', 'DELIVER', 'Status', 'DATE',
  'CHECK', 'SETOR', 'CC',
] as const
const NUMBERS = new Set<string>(['#', 'Qty'])
const cell = (r: KanbanJob, title: string) => (r.sheet[title] ?? '').trim()

const SHEET_COLUMNS: JobColumn[] = SHEET.map((title, i) => ({
  key: String(i),
  label: title,
  numeric: NUMBERS.has(title),
  value: (r) => cell(r, title) || EMPTY,
  ...(NUMBERS.has(title) && { sortBy: (r: KanbanJob) => cell(r, title).padStart(8, '0') }),
  ...(title === 'HARI' && { sortBy: (r: KanbanJob) => r.target_date }),
  ...(title === 'KANBAN' && { sortBy: (r: KanbanJob) => r.kanban_date ?? '' }),
}))

const EMPTY_JOBS: KanbanJob[] = []

/** Status Barang's state as a word on a tint (status is never colour alone). */
const STATE_TINT: Record<KanbanState, string> = {
  not_started: 'bg-subtle text-muted',
  in_progress: 'bg-sun-soft text-sun-ink',
  at_qc: 'bg-sun-soft text-sun-ink',
  line_done: 'bg-blue-soft text-blue',
  received: 'bg-kale-soft text-kale-ink',
}

/** Data Barang opens on the jobs due in the last 2 months up to today (the user, 2026-12-15). */
const RANGE_MONTHS = 2

/** Kanban: what each line must finish (the kanban's HARI) and how far it is, for every role; a line
 * leader sees only their own line. Progress comes from confirmed scans, so a job moves as
 * soon as the leader confirms (the line's scan events reload the list). */
export default function KanbanTodayPage() {
  const { user } = useAuth()
  const [params, setParams] = useSearchParams()
  const leaderLine = user?.role === 'leader' ? (user.line?.code ?? null) : null
  // Kapasitas line is one day (`day`); Data Barang a HARI range (`dari` / `sampai`).
  const day = params.get('day') || daysAgo(0)
  const defaultFrom = monthsAgo(RANGE_MONTHS)
  const dayTo = params.get('sampai') || daysAgo(0)
  const dayFrom = params.get('dari') || (defaultFrom <= dayTo ? defaultFrom : dayTo)
  const isDefaultRange = !params.get('dari') && !params.get('sampai')
  // Bulan (the user, 2026-12-15): '' the default range, a month, or a range typed by hand.
  const month = isDefaultRange ? '' : (monthOf(dayFrom, dayTo) ?? OWN_RANGE)
  const line = leaderLine ?? (params.get('line') || '')
  const [data, setData] = useState<KanbanToday | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const reload = useRef<ReturnType<typeof setTimeout> | null>(null)
  // Upload Kanban (admin): a file or pasted cells, checked in a pop-up before they are imported.
  const [uploading, setUploading] = useState(false)
  // Two tabs (the user, 2026-12-14): Data Barang, the day's jobs, and Kapasitas line (admin and the warehouse
  // account every line, a leader their own, as the server allows). The day and line filters serve both.
  const canFillCapacity = user != null && (user.role !== 'leader' || leaderLine !== null)
  const tab = kanbanTab(params, canFillCapacity)
  const [tick, setTick] = useState(0)

  const set = (changes: Record<string, string>) => {
    const next = new URLSearchParams(params)
    for (const [k, v] of Object.entries(changes)) {
      if (v) next.set(k, v)
      else next.delete(k)
    }
    setParams(next, { replace: true })
  }

  async function load() {
    try {
      setData(await readApi.kanbanToday({ day_from: dayFrom, day_to: dayTo, line: line || null }))
      setProblem(null)
    } catch (e) {
      setProblem(e instanceof ApiError ? e.message : 'Server tidak bisa dihubungi. Daftar di layar adalah data terakhir.')
    } finally {
      setLoading(false)
    }
  }
  const loadNow = useEffectEvent(() => void load())
  useEffect(() => {
    const first = setTimeout(() => loadNow(), 0)
    return () => clearTimeout(first)
  }, [dayFrom, dayTo, line])

  // A confirmed scan, a receipt or an import: load again a second later.
  function scheduleLoad() {
    if (reload.current) clearTimeout(reload.current)
    reload.current = setTimeout(() => {
      void load()
      setTick((n) => n + 1)
    }, 1000)
  }
  useEventStream(readApi.streamUrl(line || null), {
    scan: scheduleLoad,
    change: scheduleLoad,
    reconnect: scheduleLoad,
  })

  const jobs = data?.rows ?? EMPTY_JOBS
  const search = params.get('cari') ?? ''
  const isToday = day === daysAgo(0)
  // The months with a job due, plus the one chosen while the list loads; a hand-typed range shows as such.
  const months = new Set(data?.months ?? [])
  if (month && month !== OWN_RANGE) months.add(month)
  const monthOptions = [
    { value: '', label: '2 bulan terakhir' },
    ...(month === OWN_RANGE ? [{ value: OWN_RANGE, label: 'Rentang tanggal' }] : []),
    ...[...months].sort().reverse().map((m) => ({ value: m, label: monthName(m) })),
  ]
  const pickMonth = (v: string) => {
    if (v === OWN_RANGE) return
    set(v ? { dari: monthRange(v).from, sampai: monthRange(v).to } : { dari: '', sampai: '' })
  }

  return (
    // Fills the browser's height like Laporan: the list takes what is left and scrolls inside. relative:
    // anything absolutely placed inside (a hidden file input) scrolls with this box, never stretching the
    // window past the screen, which made the whole page scroll away into an empty one.
    <div className="relative flex h-page flex-col overflow-y-auto bg-snow text-ink">
      <header className={`sticky top-0 z-30 shrink-0 border-b border-line bg-paper pt-2 pb-[0.4375rem] shadow-sm ${pageX}`}>
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex min-h-12 items-center gap-4">
            <h1 className="font-display text-h2">Kanban</h1>
          </div>
        </div>
        {/* The tabs of Laporan produksi (the user, 2026-12-16). */}
        {user != null && (
          <div className="-mb-[0.4375rem]">
            <PageTabs
              label="Bagian kanban"
              tabs={kanbanTabs(canFillCapacity)}
              current={tab}
              onSelect={(t) => set({ tab: t === 'barang' ? '' : t })}
            />
          </div>
        )}
      </header>

      {/* The empty last item keeps 24px (gap + 1 + pb-2) under the list, also when the page scrolls. */}
      <main className={`flex min-h-0 min-w-0 flex-1 flex-col gap-[0.9375rem] pt-6 pb-2 after:h-px after:shrink-0 after:content-[''] ${pageX}`}>
        <div className="flex shrink-0 flex-wrap items-end gap-4 rounded-xl border border-line bg-paper px-5 py-4 shadow-sm" aria-label="Filter">
          {tab === 'kapasitas' ? (
            <label className="grid gap-1 text-body-sm font-semibold text-muted">
              Hari
              <span className="flex items-center gap-2">
                <input
                  type="date"
                  className={dateInput}
                  value={day}
                  onChange={(e) => e.target.value && set({ day: e.target.value === daysAgo(0) ? '' : e.target.value })}
                />
                {!isToday && (
                  <button
                    type="button"
                    onClick={() => set({ day: '' })}
                    className="h-10 rounded-lg border border-line bg-paper px-3 text-body font-semibold text-ink hover:border-blue"
                  >
                    Hari ini
                  </button>
                )}
              </span>
            </label>
          ) : (
            <FilterSelect
              label="Bulan"
              value={month}
              onChange={pickMonth}
              options={monthOptions}
            />
          )}
          {tab !== 'kapasitas' && (
            <div role="group" aria-labelledby="kanban-hari" className="grid gap-1">
              <span id="kanban-hari" className="text-body-sm font-semibold text-muted">
                Hari
              </span>
              <span className="flex flex-wrap items-center gap-2">
                <input
                  type="date"
                  aria-label="Hari dari"
                  className={dateInput}
                  value={dayFrom}
                  max={dayTo}
                  onChange={(e) => e.target.value && set({ dari: e.target.value, ...(e.target.value > dayTo && { sampai: e.target.value }) })}
                />
                <span className="text-body text-muted">sampai</span>
                <input
                  type="date"
                  aria-label="Hari sampai"
                  className={dateInput}
                  value={dayTo}
                  min={dayFrom}
                  onChange={(e) => e.target.value && set({ sampai: e.target.value, dari: dayFrom })}
                />
              </span>
            </div>
          )}
          {leaderLine ? (
            <p className="grid gap-1 text-body-sm font-semibold text-muted">
              Line
              <span className="flex h-10 items-center text-body text-ink">{leaderLine}</span>
            </p>
          ) : (
            <FilterSelect
              label="Line"
              value={line}
              onChange={(v) => set({ line: v })}
              options={[{ value: '', label: 'Semua line' }, ...(data?.lines ?? []).map((l) => ({ value: l, label: l }))]}
            />
          )}
        </div>

        {problem && (
          <p role="alert" className="shrink-0 rounded-lg bg-red-soft px-4 py-3 font-semibold text-red">
            {problem}
          </p>
        )}

        {/* The kanban from Dropbox by itself (admin; the user, 2026-12-18). */}
        {tab === 'barang' && user?.role === 'admin' && <DropboxSync tick={tick} onSynced={() => void load()} />}

        {tab === 'kapasitas' ? (
          <CapacityInput
            dayText={isToday ? 'hari ini' : dayName(day)}
            today={isToday}
            day={day}
            line={line || undefined}
            ownLine={leaderLine !== null}
            tick={tick}
            full={user?.role === 'admin' || user?.role === 'warehouse'}
            isAdmin={user?.role === 'admin'}
          />
        ) : (
          <JobList
            key={tab}
            status={tab === 'status'}
            ownLine={leaderLine !== null}
            jobs={jobs}
            loading={loading && !data}
            search={search}
            onSearch={(v) => set({ cari: v })}
            resetKey={`${dayFrom}|${dayTo}|${line}`}
            onUpload={tab === 'barang' && user?.role === 'admin' ? () => setUploading(true) : undefined}
          />
        )}
      </main>
      {uploading && (
        <KanbanUpload
          onClose={() => setUploading(false)}
          onDone={() => {
            setUploading(false)
            void load()
          }}
        />
      )}
    </div>
  )
}

/** The jobs of the range as a list: Data Barang (the kanban sheet's columns) or Status Barang (a few
 * columns and how far each job is). Each tab keeps its own column filters (`key={tab}`); the search (`cari`)
 * is the page's. */
function JobList({
  status,
  ownLine,
  jobs,
  loading,
  search,
  onSearch,
  resetKey,
  onUpload,
}: {
  status: boolean
  /** A line's own account: Status Barang without the Line column. */
  ownLine: boolean
  jobs: KanbanJob[]
  loading: boolean
  search: string
  onSearch: (v: string) => void
  resetKey: string
  onUpload?: () => void
}) {
  const columns = status ? statusColumns(ownLine) : SHEET_COLUMNS
  // Status Barang opens a job's Detail (the user, 2026-12-19): its steps, sends and scans, read only.
  const [detail, setDetail] = useState<DetailSubject | null>(null)
  const name = status ? 'Status Barang' : 'Data Barang'
  // Cari: every word somewhere in the job's row, over the jobs of the range (kept in the link as `cari`).
  // Deferred and memoised, so typing stays quick on a low-spec PC and the column filters run only when
  // the found jobs change.
  const query = useDeferredValue(search)
  const found = useMemo(() => searchJobs(jobs, query), [jobs, query])
  const { rows, title, filtered, sorted, clear, key } = useColumnFilters(found, columns)
  // Every job of the range is loaded; the list draws a page (a new range, line or search starts at page 1).
  const paged = usePagination(rows, `${key}|${resetKey}|${query}`, 'job')
  const shownQty = rows.reduce((sum, r) => sum + r.qty, 0)
  const shownReceived = rows.reduce((sum, r) => sum + r.received, 0)

  const body = (r: KanbanJob, c: JobColumn) => {
    if (status && c.key === 'state') {
      return (
        <span className={`inline-flex rounded-md px-2 py-0.5 text-body-sm font-semibold ${STATE_TINT[r.state]}`}>
          {STATE_LABEL[r.state]}
        </span>
      )
    }
    // Proses and Progres: one line per process being worked on, side by side, 3px apart (the user, 2026-12-16).
    if (status && (c.key === 'proses' || c.key === 'progres') && r.working.length) {
      return (
        <div className="grid gap-[0.1875rem]">
          {r.working.map((w) => (
            <div key={`${w.process_code}|${w.part ?? ''}`}>{c.key === 'proses' ? workLabel(w) : workProgress(w, r.qty)}</div>
          ))}
        </div>
      )
    }
    const text = c.value(r)
    return text === EMPTY ? <span className="text-muted">{EMPTY}</span> : text
  }

  return (
    <section aria-labelledby="kanban-title" className={`${panel} flex min-h-80 flex-1 flex-col`}>
      <header className={panelHeader}>
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <h2 id="kanban-title" className={panelTitle}>
            {name}
          </h2>
          <FilterSummary
            shown={rows.length}
            total={jobs.length}
            unit="job"
            filtered={filtered || found !== jobs}
            sorted={sorted}
            onClear={() => {
              clear()
              onSearch('')
            }}
          />
        </div>
        <div className="flex w-full max-w-lg items-center justify-end gap-2 sm:w-auto">
          <SearchInput label={`Cari di ${name}`} placeholder="Cari SO, barcode, style, warna…" value={search} onChange={onSearch} />
          {onUpload && (
            <button
              type="button"
              onClick={onUpload}
              className="inline-flex h-10 shrink-0 items-center gap-2 rounded-lg border border-blue bg-paper px-4 text-body font-semibold text-blue shadow-sm hover:bg-blue-soft"
            >
              <svg viewBox="0 0 20 20" aria-hidden="true" className="size-4" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                <path d="M10 13V3M6 7l4-4 4 4M3 13v3a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-3" />
              </svg>
              Upload Kanban
            </button>
          )}
        </div>
      </header>
      {loading ? (
        <Loading text="Memuat kanban…" className="px-5 py-4" />
      ) : (
        <div ref={paged.top} className="min-h-0 flex-1 overflow-auto">
          <table className="w-full border-collapse text-body">
            <thead className={`${panelThead} sticky top-0 z-10`}>
              <tr>
                {columns.map((c) => (
                  <th key={c.key} className={c.numeric ? thNum : th}>
                    {title(c.key, c.label)}
                  </th>
                ))}
                {/* No title over the Detail buttons (the user, 2026-12-21); the cell keeps the pinned column's grey. */}
                {status && (
                  <th className={`${th} ${detailCol} bg-snow`}>
                    <span className="sr-only">Detail</span>
                  </th>
                )}
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {rows.length === 0 && (
                <tr>
                  <td colSpan={columns.length + (status ? 1 : 0)} className={`${cellX} py-6 text-center text-muted`}>
                    {jobs.length === 0
                      ? 'Tidak ada job dengan HARI di rentang ini.'
                      : found.length === 0
                        ? `Tidak ada job yang cocok dengan “${query.trim()}” di rentang HARI ini.`
                        : 'Tidak ada job yang cocok dengan filter.'}
                  </td>
                </tr>
              )}
              {paged.rows.map((r) => (
                <tr key={r.barcode}>
                  {columns.map((c) => (
                    <td key={c.key} className={c.numeric ? tdNum : td}>
                      {body(r, c)}
                    </td>
                  ))}
                  {status && (
                    <td className={`${td} ${detailCol} bg-paper`}>
                      <button
                        type="button"
                        // Export Excel's look, 5px more room above and below than a flush fit (the user, 2026-12-21).
                        className={`${btn.outlineRow} -my-px`}
                        onClick={(e) => {
                          e.currentTarget.blur()
                          setDetail(r)
                        }}
                      >
                        Detail
                      </button>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {/* The pager on the row of the Total (the user, 2026-12-14). */}
      <footer className={panelFooter}>
        <p>
          Total <strong className="tabular-nums">{num(shownQty)} pcs</strong>
          {status && (
            <>
              {' · '}Diterima <strong className="tabular-nums">{num(shownReceived)} pcs</strong>
            </>
          )}
        </p>
        {paged.inlinePager}
      </footer>
      {detail && <ItemDetailSheet subject={detail} onClose={() => setDetail(null)} />}
    </section>
  )
}
