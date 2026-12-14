import { useEffect, useEffectEvent, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { ApiError, readApi, type KanbanJob, type KanbanToday } from '../../lib/api.ts'
import { useAuth } from '../../lib/auth.ts'
import { num } from '../../lib/format.ts'
import { useEventStream } from '../../lib/useEventStream.ts'
import { cellX, panel, panelFooter, panelHeader, panelThead, panelTitle } from '../../components/panel.ts'
import FilterSelect from '../../components/FilterSelect.tsx'
import { Loading } from '../../components/ui/loading.tsx'
import { FilterSummary } from '../scan/ColumnFilter.tsx'
import { useColumnFilters, type FilterColumn } from '../scan/useColumnFilters.tsx'
import { usePagination } from '../../components/usePagination.tsx'
import { daysAgo } from '../report/PeriodFilter.tsx'
import KanbanUpload from './KanbanUpload.tsx'
import CapacityInput from './CapacityInput.tsx'
import { pageX } from '../../components/page.ts'
import { KANBAN_TABS, kanbanTab } from './kanbanTabs.ts'
import { dateFormat } from '../../lib/intl.ts'

const th = `${cellX} py-2 text-left text-body-sm font-semibold text-muted whitespace-nowrap`
const thNum = `${th} text-right`
// One line per job, like the sheet; the list scrolls sideways.
const td = `${cellX} py-2.5 align-top whitespace-nowrap`
const tdNum = `${td} text-right tabular-nums`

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
/** An empty cell shows a dash, like every list (the user, 2026-12-14); the filter's Kosong finds it. */
const EMPTY = '–'

const COLUMNS: FilterColumn<KanbanJob>[] = SHEET.map((title, i) => ({
  key: String(i),
  label: title,
  value: (r) => cell(r, title) || EMPTY,
  ...(NUMBERS.has(title) && { sortBy: (r: KanbanJob) => cell(r, title).padStart(8, '0') }),
  ...(title === 'HARI' && { sortBy: (r: KanbanJob) => r.target_date }),
  ...(title === 'KANBAN' && { sortBy: (r: KanbanJob) => r.kanban_date ?? '' }),
}))

/** Kanban hari ini: what each line must finish today (the kanban's HARI) and how far it is, for every
 * role; a line leader sees only their own line. Progress comes from confirmed scans, so a job moves as
 * soon as the leader confirms (the line's scan events reload the list). */
export default function KanbanTodayPage() {
  const { user } = useAuth()
  const [params, setParams] = useSearchParams()
  const leaderLine = user?.role === 'leader' ? (user.line?.code ?? null) : null
  const day = params.get('day') || daysAgo(0)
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
      setData(await readApi.kanbanToday({ day, line: line || null }))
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
  }, [day, line])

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

  const jobs = data?.rows ?? []
  const { rows, title, filtered, sorted, clear, key } = useColumnFilters(jobs, COLUMNS)
  // Every job of the day is loaded; the list draws a page (a new day or line starts at page 1).
  const paged = usePagination(rows, `${key}|${day}|${line}`, 'job')
  const shownQty = rows.reduce((sum, r) => sum + r.qty, 0)
  const isToday = day === daysAgo(0)

  return (
    // Fills the browser's height like Laporan: the list takes what is left and scrolls inside. relative:
    // anything absolutely placed inside (a hidden file input) scrolls with this box, never stretching the
    // window past the screen, which made the whole page scroll away into an empty one.
    <div className="relative flex h-dvh flex-col overflow-y-auto bg-snow text-ink">
      <header className={`sticky top-0 z-30 shrink-0 border-b border-line bg-paper py-5 shadow-sm ${pageX}`}>
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex min-h-12 items-center gap-4">
            <h1 className="font-display text-h2">Kanban</h1>
          </div>
        </div>
        {canFillCapacity && (
          <nav aria-label="Bagian kanban" className="mt-4 -mb-5 flex gap-1">
            {KANBAN_TABS.map((t) => (
              <button
                key={t.key}
                type="button"
                aria-current={tab === t.key ? 'page' : undefined}
                onClick={() => set({ tab: t.key === 'barang' ? '' : t.key })}
                className={`shrink-0 rounded-t-lg border-b-2 px-4 py-3 text-body-lg font-semibold whitespace-nowrap ${
                  tab === t.key ? 'border-blue bg-blue-soft text-blue' : 'border-transparent text-muted hover:bg-snow hover:text-ink'
                }`}
              >
                {t.label}
              </button>
            ))}
          </nav>
        )}
      </header>

      {/* The empty last item keeps 24px (gap + 1 + pb-2) under the list, also when the page scrolls. */}
      <main className={`flex min-h-0 min-w-0 flex-1 flex-col gap-[15px] pt-6 pb-2 after:h-px after:shrink-0 after:content-[''] ${pageX}`}>
        <div className="flex shrink-0 flex-wrap items-end gap-4 rounded-xl border border-line bg-paper px-5 py-4 shadow-sm" aria-label="Filter">
          <label className="grid gap-1 text-body-sm font-semibold text-muted">
            Hari (target selesai)
            <span className="flex items-center gap-2">
              <input
                type="date"
                className="h-10 rounded-lg border border-line bg-paper px-3 text-body font-normal text-ink hover:border-blue"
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

        {tab === 'kapasitas' ? (
          <CapacityInput
            dayText={isToday ? 'hari ini' : dayName(day)}
            day={day}
            line={line || undefined}
            ownLine={leaderLine !== null}
            tick={tick}
            full={user?.role === 'admin' || user?.role === 'warehouse'}
            isAdmin={user?.role === 'admin'}
          />
        ) : (
          <section aria-labelledby="kanban-title" className={`${panel} flex min-h-80 flex-1 flex-col`}>
            <header className={panelHeader}>
              <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                <h2 id="kanban-title" className={panelTitle}>
                  Data Barang
                </h2>
                <FilterSummary shown={rows.length} total={jobs.length} unit="job" filtered={filtered} sorted={sorted} onClear={clear} />
              </div>
              {user?.role === 'admin' && (
                <button
                  type="button"
                  onClick={() => setUploading(true)}
                  className="inline-flex h-10 shrink-0 items-center gap-2 rounded-lg border border-blue bg-paper px-4 text-body font-semibold text-blue shadow-sm hover:bg-blue-soft"
                >
                  <svg viewBox="0 0 20 20" aria-hidden="true" className="size-4" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M10 13V3M6 7l4-4 4 4M3 13v3a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-3" />
                  </svg>
                  Upload Kanban
                </button>
              )}
            </header>
            {loading && !data ? (
              <Loading text="Memuat kanban…" className="px-5 py-4" />
            ) : (
              <div ref={paged.top} className="min-h-0 flex-1 overflow-auto">
                <table className="w-full border-collapse text-body">
                  <thead className={`${panelThead} sticky top-0 z-10`}>
                    <tr>
                      {COLUMNS.map((c) => (
                        <th key={c.key} className={NUMBERS.has(c.label) ? thNum : th}>
                          {title(c.key, c.label)}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {rows.length === 0 && (
                      <tr>
                        <td colSpan={COLUMNS.length} className={`${cellX} py-6 text-center text-muted`}>
                          {jobs.length === 0
                            ? 'Tidak ada job yang harus selesai di hari ini.'
                            : 'Tidak ada job yang cocok dengan filter.'}
                        </td>
                      </tr>
                    )}
                    {paged.rows.map((r) => (
                      <tr key={r.barcode}>
                        {SHEET.map((t) => (
                          <td key={t} className={NUMBERS.has(t) ? tdNum : td}>
                            {cell(r, t) || <span className="text-muted">{EMPTY}</span>}
                          </td>
                        ))}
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
              </p>
              {paged.inlinePager}
            </footer>
          </section>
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
