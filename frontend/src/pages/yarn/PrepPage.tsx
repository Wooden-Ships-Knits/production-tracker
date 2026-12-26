import { useEffect, useEffectEvent, useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import FilterPanel from '../../components/FilterPanel.tsx'
import { pageX, titleRow } from '../../components/page.ts'
import { toast } from '../../components/ui/toast-manager.ts'
import { ApiError, readApi, yarnApi, type Change, type YarnPrepList, type YarnPrepRow } from '../../lib/api.ts'
import { num } from '../../lib/format.ts'
import { newScanId } from '../../lib/stationStore.ts'
import { useEventStream } from '../../lib/useEventStream.ts'
import { changesNeeds } from '../../lib/yarn.ts'
import { EMPTY_TEXT, GROUP, GROUPS, groupCounts, hold, isSecondClick, listed, type HeldRow } from '../../lib/yarnPrep.ts'
import { daysAgo } from '../report/PeriodFilter.tsx'
import PrepListCard from './PrepList.tsx'
import { failText, field, jobText, targetDay } from './yarnText.ts'

const EMPTY: YarnPrepList = { rows: [], lines: [] }
const NONE_HELD: ReadonlyMap<string, HeldRow> = new Map()
/** A week back (late jobs) to two weeks ahead. */
const PERIOD = { from: () => daysAgo(7), to: () => daysAgo(-14) }

/** Persiapan Benang (the user, 2026-12-25; spec docs/superpowers/specs/2026-12-24-yarn-per-kanban-design.md, "Gudang
 * benang"): the yarn warehouse says of each kanban item whether its yarn is prepared, and nothing else: no scan and no
 * grams here. What is given to the leader is recorded on Penerimaan Benang, which moves an item to Sudah diberikan by
 * itself. */
export default function PrepPage() {
  const [params, setParams] = useSearchParams()
  const from = params.get('from') ?? PERIOD.from()
  const to = params.get('to') ?? PERIOD.to()
  const line = params.get('line') || null
  const group = GROUPS.find((s) => s === params.get('status')) ?? null

  const [data, setData] = useState<YarnPrepList>(EMPTY)
  const [loading, setLoading] = useState(true)
  const [problem, setProblem] = useState<string | null>(null)
  /** The item whose mark is being saved. */
  const [busy, setBusy] = useState<string | null>(null)
  const saving = useRef(false)
  /** The last item marked or unmarked here, and when its answer came. */
  const last = useRef<{ barcode: string; at: number } | null>(null)
  // The rows pressed here stay in their place until another list is chosen.
  const view = `${from} ${to} ${line ?? ''} ${group ?? ''}`
  const [kept, setKept] = useState({ view, rows: NONE_HELD })
  const held = kept.view === view ? kept.rows : NONE_HELD
  // The mark of an item whose answer was lost: pressing again sends the same id, so it is marked once.
  const sent = useRef(new Map<string, string>())
  // Counts up to load again with the filters of that moment.
  const [again, setAgain] = useState(0)
  const reload = useRef<ReturnType<typeof setTimeout> | null>(null)
  const asked = useRef(0)

  const set = (changes: Record<string, string>) => {
    const next = new URLSearchParams(params)
    for (const [k, v] of Object.entries(changes)) {
      if (v) next.set(k, v)
      else next.delete(k)
    }
    setParams(next, { replace: true })
  }

  async function load() {
    const mine = ++asked.current
    setLoading(true)
    try {
      const next = await yarnApi.prepList(from, to, line)
      if (mine !== asked.current) return
      setData(next)
      setProblem(null)
    } catch (e) {
      if (mine !== asked.current) return
      setProblem(failText(e, 'Server tidak bisa dihubungi. Data di layar adalah data terakhir.'))
    } finally {
      if (mine === asked.current) setLoading(false)
    }
  }
  const loadNow = useEffectEvent(() => void load())
  useEffect(() => {
    const first = setTimeout(() => loadNow(), 0)
    return () => clearTimeout(first)
  }, [from, to, line, again])

  function scheduleLoad() {
    if (reload.current) clearTimeout(reload.current)
    reload.current = setTimeout(() => setAgain((n) => n + 1), 500)
  }
  useEffect(
    () => () => {
      if (reload.current) clearTimeout(reload.current)
    },
    [],
  )
  // Given on Penerimaan Benang, or marked on another computer.
  function onChange(change: Change) {
    if (changesNeeds(change) || (change.type === 'yarn' && change.keys.what !== 'scan')) scheduleLoad()
  }
  useEventStream(readApi.streamUrl(null), { change: onChange, reconnect: scheduleLoad })

  /** Tandai siap, or Batalkan tanda of an item that is ready. */
  async function toggle(row: YarnPrepRow) {
    const { ready, barcode } = row
    if (saving.current || isSecondClick(last.current, barcode, performance.now())) return
    saving.current = true
    setBusy(barcode)
    setKept((k) => ({ view, rows: hold(k.view === view ? k.rows : NONE_HELD, data.rows, row) }))
    try {
      let job
      if (ready) {
        job = await yarnApi.cancelReady(ready.ready_id)
        // An id kept from a lost answer may be this mark's: the next mark is a new one.
        sent.current.delete(barcode)
      } else {
        const id = sent.current.get(barcode) ?? newScanId()
        sent.current.set(barcode, id)
        job = await yarnApi.markReady({ ready_id: id, barcode })
        sent.current.delete(barcode)
      }
      // An answer to a list asked for before this is older than it.
      asked.current += 1
      setLoading(false)
      const now = { state: job.state, ready: job.ready }
      setData((d) => ({ ...d, rows: d.rows.map((r) => (r.barcode === barcode ? { ...r, ...now } : r)) }))
      setKept((k) => {
        const mine = k.rows.get(barcode)
        return mine ? { ...k, rows: new Map(k.rows).set(barcode, { ...mine, row: { ...mine.row, ...now } }) } : k
      })
      last.current = { barcode, at: performance.now() }
      toast.add(
        ready
          ? { title: 'Tanda siap dibatalkan', description: jobText(row), type: 'info' }
          : { title: 'Benang ditandai siap', description: jobText(row), type: 'success' },
      )
    } catch (e) {
      // Refused (marked or given on another computer meanwhile): the list shows it as it is now.
      if (e instanceof ApiError && e.status < 500) sent.current.delete(barcode)
      toast.add({
        title: ready ? 'Tanda siap belum dibatalkan' : 'Benang belum ditandai siap',
        description: `${jobText(row)}: ${failText(e)}`,
        type: 'error',
      })
    } finally {
      saving.current = false
      setBusy(null)
      scheduleLoad()
    }
  }

  const counts = useMemo(() => groupCounts(data.rows), [data.rows])
  const rows = useMemo(() => listed(data.rows, held, group), [data.rows, held, group])
  const summary = `${targetDay(from)} sampai ${targetDay(to)} · ${line ?? 'Semua line'}`

  return (
    // From 640px it fills the browser's height like Kanban: the list takes what is left and scrolls inside, on a very
    // short window it keeps a minimum and this box scrolls (the user, 2026-12-25). A phone's cards scroll the page.
    <div className="flex min-h-full flex-col bg-snow text-ink sm:relative sm:h-page sm:min-h-0 sm:overflow-y-auto">
      <header className={`sticky top-page z-30 shrink-0 sm:top-0 border-b border-line bg-paper pt-2 pb-[7px] text-ink shadow-sm ${pageX}`}>
        <div className={titleRow}>
          <h1 className="font-display text-h2">Persiapan Benang</h1>
        </div>
      </header>

      <main className={`flex min-h-0 min-w-0 flex-1 flex-col gap-[0.9375rem] pt-6 pb-2 after:h-px after:shrink-0 after:content-[''] ${pageX}`}>
        <FilterPanel label="Filter kanban" summary={summary} className="bg-paper shadow-md">
          <div role="group" aria-labelledby="prep-days" className="grid gap-1">
            <span id="prep-days" className="text-body-sm font-semibold text-muted">
              HARI
            </span>
            <span className="flex flex-wrap items-center gap-2">
              <input
                type="date"
                aria-label="Hari dari"
                className={field}
                value={from}
                max={to}
                onChange={(e) => e.target.value && set({ from: e.target.value })}
              />
              <span className="text-body text-muted">sampai</span>
              <input
                type="date"
                aria-label="Hari sampai"
                className={field}
                value={to}
                min={from}
                onChange={(e) => e.target.value && set({ to: e.target.value })}
              />
            </span>
          </div>
          <label className="grid gap-1 text-body-sm font-semibold text-muted">
            Line
            <select
              className="h-10 rounded-lg border border-line bg-paper pl-3 text-body font-normal text-ink hover:border-blue"
              value={line ?? ''}
              onChange={(e) => {
                e.target.blur()
                set({ line: e.target.value })
              }}
            >
              <option value="">Semua line</option>
              {data.lines.map((l) => (
                <option key={l.code} value={l.code}>
                  {l.code}
                </option>
              ))}
            </select>
          </label>
        </FilterPanel>

        {problem && (
          <p role="alert" className="shrink-0 rounded-lg bg-red-soft px-4 py-3 font-semibold text-red">
            ✕ {problem}
          </p>
        )}

        {/* The numbers are the list's filter, like Laporan gudang's cards: pressed again, every kanban shows. */}
        <section aria-label="Status benang" className="grid shrink-0 gap-[0.9375rem] sm:grid-cols-3">
          {GROUPS.map((key) => {
            const on = group === key
            return (
              <button
                key={key}
                type="button"
                aria-pressed={on}
                onClick={(e) => {
                  e.currentTarget.blur()
                  set({ status: on ? '' : key })
                }}
                className={`grid min-w-0 cursor-pointer content-start gap-1 rounded-xl border border-line px-5 py-4 text-left shadow-md transition-colors ${
                  on ? 'bg-blue-soft ring-2 ring-blue ring-inset' : 'bg-paper hover:bg-snow'
                }`}
              >
                <span className="text-body font-semibold text-muted">{GROUP[key].label}</span>
                <span className={`font-display text-display tabular-nums ${key === 'ready' && counts.ready > 0 ? 'text-kale-ink' : 'text-ink'}`}>
                  {num(counts[key])}
                  <span className="ml-1 text-body-lg font-medium text-muted">kanban</span>
                </span>
                <span className="text-body-sm text-muted">{GROUP[key].hint}</span>
              </button>
            )
          })}
        </section>

        <PrepListCard
          rows={rows}
          title={group ? GROUP[group].label : 'Kanban'}
          empty={EMPTY_TEXT[group ?? 'all']}
          period={`${from} ${to}`}
          loading={loading}
          busy={busy}
          onToggle={(row) => void toggle(row)}
          onFilter={() => setKept((k) => (k.rows.size ? { ...k, rows: NONE_HELD } : k))}
        />
      </main>
    </div>
  )
}
