import { useEffect, useEffectEvent, useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import PageTabs from '../../components/PageTabs.tsx'
import { pageX, titleRow } from '../../components/page.ts'
import { toast } from '../../components/ui/toast-manager.ts'
import {
  ApiError,
  readApi,
  yarnApi,
  type Change,
  type YarnBatch,
  type YarnExtraRow,
  type YarnJob,
  type YarnList as YarnData,
} from '../../lib/api.ts'
import { useAuth } from '../../lib/auth.ts'
import { classifyScan } from '../../lib/classify.ts'
import { registerDemoPage } from '../../lib/demoPage.ts'
import { num } from '../../lib/format.ts'
import { useEventStream } from '../../lib/useEventStream.ts'
import { extraTotal, grams, totalsOf } from '../../lib/yarn.ts'
import { Kpi } from '../report/Card.tsx'
import PeriodFilter, { daysAgo } from '../report/PeriodFilter.tsx'
import { useScanner } from '../scan/useScanner.ts'
import BatchSheet from './BatchSheet.tsx'
import CancelForm from './CancelForm.tsx'
import ExtraCard from './ExtraCard.tsx'
import ExtraList from './ExtraList.tsx'
import ExtraSheet from './ExtraSheet.tsx'
import ReceiveCard from './ReceiveCard.tsx'
import YarnDialog from './YarnDialog.tsx'
import YarnList from './YarnList.tsx'
import { ghost, jobText } from './yarnText.ts'

const TABS = [
  { key: 'penerimaan', label: 'Penerimaan' },
  { key: 'tambahan', label: 'Tambah benang' },
] as const
type Tab = (typeof TABS)[number]['key']

const EMPTY: YarnData = { rows: [], extras: [], lines: [], reasons: [] }
const messageOf = (e: unknown) => (e instanceof ApiError ? e.message : 'Tidak terhubung ke server, coba lagi')

/** Terima benang (the user, 2026-12-23; spec docs/superpowers/specs/2026-12-23-yarn-receiving-design.md): the yarn a
 * line gets from the yarn warehouse per batch, in grams, and every Tambah benang with its job, reason and worker.
 * Apart from Produksi: nothing here changes a job's processes. A leader records for their own line, an admin for the
 * line chosen in the title bar. A job's barcode scanned on either tab opens Tambah benang. */
export default function YarnPage() {
  const { user } = useAuth()
  const admin = user?.role === 'admin'
  const [params, setParams] = useSearchParams()
  const from = params.get('from') ?? daysAgo(0)
  const to = params.get('to') ?? daysAgo(0)
  const line = admin ? params.get('line') || null : null
  const tab: Tab = params.get('tab') === 'tambahan' ? 'tambahan' : 'penerimaan'

  const [data, setData] = useState<YarnData>(EMPTY)
  const [names, setNames] = useState<string[]>([])
  const [loading, setLoading] = useState(true)
  const [problem, setProblem] = useState<string | null>(null)
  const [dirty, setDirty] = useState(false)
  // The card on screen: a new batch, or the rest of `batch`. `card` counts up for a fresh one after a save.
  const [batch, setBatch] = useState<YarnBatch | null>(null)
  const [card, setCard] = useState(0)
  const [opening, setOpening] = useState(false)
  const [extra, setExtra] = useState<{ job: YarnJob; demo: boolean } | null>(null)
  const [detail, setDetail] = useState<string | null>(null)
  const [cancelling, setCancelling] = useState<YarnExtraRow | null>(null)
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

  // Only a help while typing: without them any name can still be typed.
  useEffect(() => {
    let live = true
    yarnApi
      .names(line)
      .then((next) => live && setNames(next))
      .catch(() => undefined)
    return () => {
      live = false
    }
  }, [line, card])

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

  /** Show the card for this batch (null: a new one), with nothing typed. */
  function showCard(next: YarnBatch | null) {
    setBatch(next)
    setCard((n) => n + 1)
  }
  async function openRest(batchId: string) {
    if (dirty) {
      toast.add({
        title: 'Benang yang diisi belum disimpan',
        description: 'Tekan Simpan atau Batal dulu, lalu buka batch lain',
        type: 'error',
      })
      return
    }
    try {
      showCard(await yarnApi.batch(batchId))
    } catch (e) {
      toast.add({ title: 'Batch tidak bisa dibuka', description: messageOf(e), type: 'error' })
    }
  }
  // The batch in the card was received or cancelled elsewhere: read it again, unless numbers are being typed (the
  // server still refuses more than what is left).
  function rereadBatch() {
    if (!batch || dirty) return
    yarnApi
      .batch(batch.batch_id)
      .then(showCard)
      .catch(() => undefined)
  }

  function onChange(change: Change) {
    if (change.type !== 'yarn') return
    scheduleLoad()
    if (batch && change.line_code === batch.line && change.keys.batch === batch.number) rereadBatch()
  }
  useEventStream(readApi.streamUrl(null), { change: onChange, reconnect: scheduleLoad })

  const busy = opening || extra !== null || detail !== null || cancelling !== null
  async function openJob(raw: string, demo = false) {
    const what = classifyScan(raw)
    if (what.kind !== 'product') {
      toast.add({ title: 'Bukan barcode job', description: `${raw}: scan barcode produk dari kanban`, type: 'error' })
      return
    }
    setOpening(true)
    try {
      setExtra({ job: await yarnApi.job(what.barcode, line), demo })
    } catch (e) {
      toast.add({ title: 'Job tidak bisa dibuka', description: `${what.barcode}: ${messageOf(e)}`, type: 'error' })
    } finally {
      setOpening(false)
    }
  }
  useScanner((code) => {
    if (!busy) void openJob(code)
  })
  const scanDemo = useEffectEvent((barcode: string) => void openJob(barcode, true))
  useEffect(() => {
    if (busy) return
    return registerDemoPage({ label: 'Tambah benang', scan: (barcode) => scanDemo(barcode) })
  }, [busy])

  const totals = useMemo(() => totalsOf(data.rows), [data.rows])
  const added = useMemo(() => extraTotal(data.extras), [data.extras])
  const share = totals.estimate > 0 ? Math.round((added / totals.estimate) * 100) : 0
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
                className="h-10 rounded-lg border border-line bg-paper pl-3 text-body font-semibold text-ink"
                value={line ?? ''}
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
        {/* Kept while the other tab is open: numbers typed for a batch are not lost. */}
        <div hidden={!receiving} className="min-w-0">
          <ReceiveCard
            key={card}
            line={line}
            needLine={showLine}
            batch={batch}
            names={names}
            onDirty={setDirty}
            onSaved={() => {
              showCard(null)
              void load()
            }}
            onClose={() => showCard(null)}
          />
        </div>
        {!receiving && <ExtraCard opening={opening} onOpen={(barcode) => void openJob(barcode)} />}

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
              <Kpi label="Estimasi" value={num(totals.estimate)} unit="g" hint="Batch yang diterima di periode ini" />
              <Kpi
                label="Diterima"
                value={num(totals.received)}
                unit="g"
                hint={totals.left > 0 ? `Belum datang ${grams(totals.left)}` : 'Tanpa benang tambahan'}
              />
              <Kpi
                label="Tambahan"
                value={num(added)}
                unit="g"
                tone={added > 0 ? 'sun' : 'ink'}
                hint={added === 0 ? 'Tidak ada tambah benang' : totals.estimate > 0 ? `${share}% dari estimasi` : 'Di periode ini'}
                onClick={() => set({ tab: 'tambahan' })}
              />
            </div>
            <YarnList
              rows={data.rows}
              period={period}
              loading={loading}
              showLine={showLine}
              onRest={(row) => void openRest(row.batch_id)}
              onDetail={(row) => setDetail(row.batch_id)}
            />
          </>
        ) : (
          <ExtraList rows={data.extras} period={period} loading={loading} showLine={showLine} onCancel={setCancelling} />
        )}
      </main>

      {extra && (
        <ExtraSheet
          job={extra.job}
          reasons={data.reasons}
          names={names}
          demo={extra.demo}
          onClose={() => setExtra(null)}
          onDone={(yarn, qty) => {
            toast.add({ title: `Benang ditambah: ${grams(qty)}`, description: `${yarn} · ${jobText(extra.job.product)}`, type: 'success' })
            setExtra(null)
            void load()
          }}
        />
      )}
      {detail && (
        <BatchSheet
          batchId={detail}
          onClose={() => setDetail(null)}
          onChanged={() => {
            toast.add({ title: 'Penerimaan benang dibatalkan', type: 'success' })
            void load()
          }}
        />
      )}
      {cancelling && (
        <YarnDialog
          title="Batalkan tambah benang"
          sub={
            <p>
              <strong>
                {cancelling.yarn} {grams(cancelling.qty_g)}
              </strong>{' '}
              untuk {jobText(cancelling)}
            </p>
          }
          onClose={() => setCancelling(null)}
          footer={
            <button type="button" className={`${ghost} ml-auto`} onClick={() => setCancelling(null)}>
              Tutup
            </button>
          }
        >
          <div className="grid gap-4">
            <p className="text-body">
              {cancelling.reason}
              {cancelling.operator_name && <> · {cancelling.operator_name}</>}
              {cancelling.note && <> · {cancelling.note}</>}
            </p>
            <CancelForm
              entryId={cancelling.entry_id}
              onClose={() => setCancelling(null)}
              onCancelled={() => {
                toast.add({ title: 'Tambah benang dibatalkan', type: 'success' })
                setCancelling(null)
                void load()
              }}
            />
          </div>
        </YarnDialog>
      )}
    </div>
  )
}
