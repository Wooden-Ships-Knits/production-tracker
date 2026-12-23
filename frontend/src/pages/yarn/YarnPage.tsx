import { useEffect, useEffectEvent, useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import PageTabs from '../../components/PageTabs.tsx'
import { pageX, titleRow } from '../../components/page.ts'
import { toast } from '../../components/ui/toast-manager.ts'
import { ApiError, readApi, yarnApi, type Change, type YarnList as YarnData } from '../../lib/api.ts'
import { useAuth } from '../../lib/auth.ts'
import { num } from '../../lib/format.ts'
import { useEventStream } from '../../lib/useEventStream.ts'
import { grams, totalsOf } from '../../lib/yarn.ts'
import { Kpi } from '../report/Card.tsx'
import PeriodFilter, { daysAgo } from '../report/PeriodFilter.tsx'
import ExtraList from './ExtraList.tsx'
import ExtraSheet, { type ExtraSubject } from './ExtraSheet.tsx'
import HistorySheet, { type HistorySubject } from './HistorySheet.tsx'
import ReceiveCard from './ReceiveCard.tsx'
import YarnList from './YarnList.tsx'

const TABS = [
  { key: 'penerimaan', label: 'Penerimaan' },
  { key: 'tambahan', label: 'Benang tambahan' },
] as const
type Tab = (typeof TABS)[number]['key']

const EMPTY: YarnData = { rows: [], extras: [], lines: [], reasons: [] }

/** Terima benang (the user, 2026-12-23; spec docs/superpowers/specs/2026-12-23-yarn-receiving-design.md): the yarn
 * a line gets from the yarn warehouse per kanban job, in grams, and every Tambah benang with its reason. Apart
 * from Produksi: nothing here changes a job's processes. A leader records for their own line, an admin for the
 * line chosen in the title bar (every line: the job's own). */
export default function YarnPage() {
  const { user } = useAuth()
  const admin = user?.role === 'admin'
  const [params, setParams] = useSearchParams()
  const from = params.get('from') ?? daysAgo(0)
  const to = params.get('to') ?? daysAgo(0)
  const line = admin ? params.get('line') || null : null
  const tab: Tab = params.get('tab') === 'tambahan' ? 'tambahan' : 'penerimaan'

  const [data, setData] = useState<YarnData>(EMPTY)
  const [loading, setLoading] = useState(true)
  const [problem, setProblem] = useState<string | null>(null)
  const [dirty, setDirty] = useState(false)
  const [extra, setExtra] = useState<{ subject: ExtraSubject; demo: boolean } | null>(null)
  const [history, setHistory] = useState<HistorySubject | null>(null)
  const [refresh, setRefresh] = useState<{ barcode: string; seq: number } | null>(null)
  // Counts up to load again; the effect below then reads the period and line of that moment. (A timer that kept
  // the `load` it was made with brought back the line shown before.)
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
      const next = await yarnApi.list(from, to, line)
      // A slower answer for the period or line shown before is dropped.
      if (mine !== asked.current) return
      setData(next)
      setProblem(null)
    } catch (e) {
      if (mine !== asked.current) return
      setProblem(e instanceof ApiError ? e.message : 'Server tidak bisa dihubungi. Data di layar adalah data terakhir.')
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
  function onChange(change: Change) {
    if (change.type !== 'yarn') return
    scheduleLoad()
    const { barcode } = change.keys
    if (typeof barcode === 'string') setRefresh({ barcode, seq: change.seq })
  }
  useEventStream(readApi.streamUrl(null), { change: onChange, reconnect: scheduleLoad })

  const totals = useMemo(() => totalsOf(data.rows), [data.rows])
  const share = totals.estimate > 0 ? Math.round((totals.extra / totals.estimate) * 100) : 0
  const period = from === to ? from : `${from} ${to}`
  const showLine = admin && line === null
  const receiving = tab === 'penerimaan'

  return (
    <div className="min-h-full bg-snow text-ink">
      <header className={`sticky top-page z-30 border-b border-line bg-paper pt-2 text-ink shadow-sm ${pageX}`}>
        <div className={`${titleRow} justify-between`}>
          <h1 className="font-display text-h2">Terima benang</h1>
          {admin && (
            <label className="flex items-center gap-2 text-body text-muted">
              Line
              <select
                aria-label="Line penerima"
                className="h-10 rounded-lg border border-line bg-paper pl-3 text-body font-semibold text-ink disabled:opacity-50"
                value={line ?? ''}
                disabled={dirty}
                title={dirty ? 'Simpan atau batalkan benang yang sedang diisi dulu' : undefined}
                onChange={(e) => {
                  // The select keeps no focus, so the scanner's next Enter never changes it.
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
          )}
        </div>
        <PageTabs
          label="Terima benang"
          tabs={TABS}
          current={tab}
          onSelect={(next) => set({ tab: next === 'tambahan' ? next : '' })}
        />
      </header>

      <main className={`grid min-w-0 gap-[0.9375rem] py-6 ${pageX}`}>
        {/* Kept while the other tab is open: numbers typed for a job are not lost. */}
        <div hidden={!receiving} className="min-w-0">
          <ReceiveCard
            key={line ?? ''}
            line={line}
            paused={!receiving || extra !== null || history !== null}
            refresh={refresh}
            onDirty={setDirty}
            onSaved={() => void load()}
            onExtra={(subject, demo) => setExtra({ subject, demo })}
          />
        </div>

        <div
          className="flex flex-wrap items-end gap-4 rounded-xl border border-line bg-paper px-5 py-4 shadow-md"
          aria-label="Filter benang"
        >
          <PeriodFilter from={from} to={to} onChange={set} />
        </div>

        {problem && (
          <p role="alert" className="rounded-lg bg-red-soft px-4 py-3 font-semibold text-red">
            ✕ {problem}
          </p>
        )}

        {receiving ? (
          <>
            <div className="grid gap-[0.9375rem] sm:grid-cols-3">
              <Kpi label="Estimasi" value={num(totals.estimate)} unit="g" hint="Benang yang tercatat di periode ini" />
              <Kpi label="Diterima" value={num(totals.received)} unit="g" hint="Dari gudang benang, tanpa tambahan" />
              <Kpi
                label="Tambahan"
                value={num(totals.extra)}
                unit="g"
                tone={totals.extra > 0 ? 'sun' : 'ink'}
                hint={totals.extra > 0 ? `${share}% dari estimasi` : 'Tidak ada tambah benang'}
              />
            </div>
            <YarnList
              rows={data.rows}
              period={period}
              loading={loading}
              showLine={showLine}
              onExtra={(row) => setExtra({ subject: row, demo: false })}
              onDetail={setHistory}
            />
          </>
        ) : (
          <ExtraList rows={data.extras} period={period} loading={loading} showLine={showLine} onDetail={setHistory} />
        )}
      </main>

      {extra && (
        <ExtraSheet
          subject={extra.subject}
          reasons={data.reasons}
          demo={extra.demo}
          onClose={() => setExtra(null)}
          onDone={(_job, qty) => {
            toast.add({ title: `Benang ditambah: ${grams(qty)}`, description: extra.subject.yarn, type: 'success' })
            setExtra(null)
            void load()
          }}
        />
      )}
      {history && (
        <HistorySheet
          subject={history}
          onClose={() => setHistory(null)}
          onChanged={() => {
            toast.add({ title: 'Catatan benang dibatalkan', type: 'success' })
            void load()
          }}
        />
      )}
    </div>
  )
}
