import { useEffect, useEffectEvent, useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { pageX, titleRow } from '../../components/page.ts'
import { toast } from '../../components/ui/toast-manager.ts'
import {
  ApiError,
  readApi,
  yarnApi,
  type Change,
  type YarnExtraRow,
  type YarnJob,
  type YarnList as YarnData,
  type YarnRow,
  type YarnScanReasonChoice,
} from '../../lib/api.ts'
import { useAuth } from '../../lib/auth.ts'
import { classifyScan } from '../../lib/classify.ts'
import { registerDemoPage } from '../../lib/demoPage.ts'
import { num } from '../../lib/format.ts'
import { newScanId } from '../../lib/stationStore.ts'
import { useEventStream } from '../../lib/useEventStream.ts'
import { extraTotal, foldedNote, grams, repeatOf, SAME_SCAN_MS, totalsOf } from '../../lib/yarn.ts'
import { Kpi } from '../report/Card.tsx'
import PeriodFilter, { daysAgo } from '../report/PeriodFilter.tsx'
import { useScanner } from '../scan/useScanner.ts'
import CancelForm from './CancelForm.tsx'
import DetailSheet, { type DetailOf } from './DetailSheet.tsx'
import ExtraList from './ExtraList.tsx'
import ExtraSheet from './ExtraSheet.tsx'
import ReceiveCard from './ReceiveCard.tsx'
import ScanCard from './ScanCard.tsx'
import YarnDialog from './YarnDialog.tsx'
import YarnList from './YarnList.tsx'
import { ghost, jobSub, jobText } from './yarnText.ts'

const EMPTY: YarnData = { rows: [], extras: [], lines: [], reasons: [] }
/** The kanban item on screen; `scan`: the scan that opened it, null = opened with Terima sisa. */
interface Opened {
  job: YarnJob
  demo: boolean
  scan: string | null
}
const messageOf = (e: unknown) => (e instanceof ApiError ? e.message : 'Tidak terhubung ke server, coba lagi')

/** Terima benang (the user, 2026-12-24; spec docs/superpowers/specs/2026-12-24-yarn-per-kanban-design.md): at the yarn
 * warehouse a kanban item's barcode is scanned and shows at once which yarns it needs, in grams; what is handed over is
 * received for that item. Every scan is counted: from an item's second one on, the page first asks why it is scanned
 * again (the user, 2026-12-24). Tambah benang (more yarn, with its reason and worker) starts from that same item's card,
 * and its list stands under the receipts: one flow from one scan, no tab of its own (the user, 2026-12-24).
 * Apart from Produksi: nothing here changes a job's processes. A leader records for their own line, an admin for the
 * line chosen in the title bar (else the item's planned one). */
export default function YarnPage() {
  const { user } = useAuth()
  const admin = user?.role === 'admin'
  const [params, setParams] = useSearchParams()
  const from = params.get('from') ?? daysAgo(0)
  const to = params.get('to') ?? daysAgo(0)
  const line = admin ? params.get('line') || null : null

  const [data, setData] = useState<YarnData>(EMPTY)
  const [names, setNames] = useState<string[]>([])
  const [loading, setLoading] = useState(true)
  const [problem, setProblem] = useState<string | null>(null)
  const [dirty, setDirty] = useState(false)
  // The kanban item on screen. `card` counts up for a fresh form every time one is opened.
  const [open, setOpen] = useState<Opened | null>(null)
  const [card, setCard] = useState(0)
  // The scan's card is folded to its title (Kecilkan; the user, 2026-12-24). Open again on every load and every scan.
  const [folded, setFolded] = useState(false)
  const saving = useRef(false)
  const extras = useRef<HTMLDivElement>(null)
  const [opening, setOpening] = useState(false)
  const [extra, setExtra] = useState<{ job: YarnJob; demo: boolean } | null>(null)
  const [detail, setDetail] = useState<DetailOf | null>(null)
  const [cancelling, setCancelling] = useState<YarnExtraRow | null>(null)
  // Counts up to load again; the effect below then reads the period and line of that moment. (A timer that kept
  // the `load` it was made with brought back the line shown before.)
  const [again, setAgain] = useState(0)
  const reload = useRef<ReturnType<typeof setTimeout> | null>(null)
  const asked = useRef(0)
  // The latest item asked for: a slower answer for the one before is dropped.
  const jobAsked = useRef(0)
  // The scan being sent, or whose answer was lost: scanning that barcode again sends the same id, so it counts once.
  const sent = useRef<{ code: string; id: string; busy: boolean } | null>(null)
  // The barcode that opened the item on screen, and when (a scanner may read one label twice).
  const opened = useRef<{ code: string; at: number } | null>(null)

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

  /** Show this item (null: none), as it is on the server now. */
  function showItem(next: Opened | null) {
    setOpen(next)
    setDirty(false)
    setCard((n) => n + 1)
  }
  /** Scanned again and nobody said why yet: that comes first. */
  const asking = open !== null && repeatOf(open.job, open.scan) !== null
  // The item on screen was received or cancelled elsewhere: read it again, unless numbers are being typed (the server
  // still refuses more than what is left).
  function reread() {
    if (!open || dirty || saving.current || asking) return
    const mine = ++jobAsked.current
    yarnApi
      .job(open.job.product.barcode, open.job.line)
      .then((job) => mine === jobAsked.current && showItem({ ...open, job }))
      .catch(() => undefined)
  }

  function onChange(change: Change) {
    if (change.type !== 'yarn') return
    scheduleLoad()
    // A scan (this page's own too) changes nothing of the yarns: the form stays as it is.
    if (change.keys.what !== 'scan' && open && change.keys.barcode === open.job.product.barcode) reread()
  }
  useEventStream(readApi.streamUrl(null), { change: onChange, reconnect: scheduleLoad })

  /** The barcode of a kanban item, or null (said in a toast). */
  function barcodeOf(raw: string): string | null {
    const what = classifyScan(raw)
    if (what.kind === 'product') return what.barcode
    toast.add({ title: 'Bukan barcode kanban', description: `${raw}: scan barcode produk dari kanban`, type: 'error' })
    return null
  }
  /** Show the item and the yarns it needs. A scan is counted (`rest`: "Terima sisa" of the list is not). */
  async function openItem(raw: string, { demo = false, rest }: { demo?: boolean; rest?: { line: string | null } } = {}) {
    const barcode = barcodeOf(raw)
    if (!barcode) return
    // Whatever comes of it (its yarns, the question why, numbers not saved yet) is in the card.
    setFolded(false)
    if (!rest) {
      if (sent.current?.busy && sent.current.code === barcode) return
      if (open && opened.current?.code === barcode && Date.now() - opened.current.at < SAME_SCAN_MS) return
    }
    if (asking) {
      askFirst()
      return
    }
    const before = open?.job.product
    if (saving.current || (before && dirty)) {
      toast.add({
        title: 'Benang yang diisi belum disimpan',
        description: `${jobText(before!)}: tekan Simpan atau Batal dulu, lalu scan lagi`,
        type: 'error',
      })
      return
    }
    const mine = ++jobAsked.current
    setOpening(true)
    const scan = rest ? null : { code: barcode, id: sent.current?.code === barcode ? sent.current.id : newScanId(), busy: true }
    if (scan) sent.current = scan
    try {
      const job = scan
        ? await yarnApi.scan({ scan_id: scan.id, barcode, line, ...(demo && { demo }) })
        : await yarnApi.job(barcode, rest?.line ?? line)
      if (scan && sent.current === scan) sent.current = null
      if (mine !== jobAsked.current) return
      // Scanned past an item without Simpan: said, so a hand-over is not thought to be recorded.
      if (before && before.barcode !== barcode && open.job.yarns.some((y) => y.left_g !== 0)) {
        toast.add({ title: 'Kanban sebelumnya tidak disimpan', description: jobText(before), type: 'info' })
      }
      if (scan) opened.current = { code: barcode, at: Date.now() }
      showItem({ job, demo, scan: scan?.id ?? null })
    } catch (e) {
      if (scan) scan.busy = false
      if (mine === jobAsked.current) {
        toast.add({ title: 'Kanban tidak bisa dibuka', description: `${barcode}: ${messageOf(e)}`, type: 'error' })
      }
    } finally {
      if (mine === jobAsked.current) setOpening(false)
    }
  }
  function askFirst() {
    toast.add({
      title: 'Pilih dulu alasan scan ulang',
      description: `${jobText(open!.job.product)} sudah pernah discan`,
      type: 'error',
    })
  }
  /** Why it was scanned again is known: on with what that reason needs. */
  function onExplained(job: YarnJob, next: YarnScanReasonChoice['next']) {
    if (next === 'CLOSE') {
      showItem(null)
      toast.add({ title: 'Kanban ditutup', description: `${jobText(job.product)}: dicatat sebagai salah scan`, type: 'info' })
      return
    }
    const now = { ...open!, job }
    showItem(now)
    if (next === 'EXTRA') setExtra(now)
  }
  const popup = extra !== null || detail !== null || cancelling !== null
  function onScan(code: string, demo = false) {
    if (!popup) void openItem(code, { demo })
  }
  useScanner((code) => onScan(code))
  const scanDemo = useEffectEvent((barcode: string) => onScan(barcode, true))
  useEffect(() => {
    if (popup) return
    return registerDemoPage({ label: 'Terima benang', scan: (barcode) => scanDemo(barcode) })
  }, [popup])

  /** The admin's line: the item on screen is received for it too, unless numbers were typed for the line before. */
  function chooseLine(next: string) {
    if (asking) {
      setFolded(false)
      askFirst()
      return
    }
    if (open && dirty) {
      setFolded(false)
      toast.add({ title: 'Benang yang diisi belum disimpan', description: 'Tekan Simpan atau Batal dulu, lalu ganti line', type: 'error' })
      return
    }
    showItem(null)
    set({ line: next })
  }
  function showExtras() {
    // The card keeps no focus, so the scanner's next Enter never presses it.
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
    extras.current?.scrollIntoView({ block: 'start', behavior: 'smooth' })
  }
  const detailOf = (row: YarnRow): DetailOf =>
    // Received by several lines ("IMA, PARWATI"): seen from the first.
    row.barcode === null ? { batchId: row.batch_id! } : { barcode: row.barcode, line: admin ? row.line.split(',')[0]!.trim() : null }

  const totals = useMemo(() => totalsOf(data.rows), [data.rows])
  const added = useMemo(() => extraTotal(data.extras), [data.extras])
  const share = totals.estimate > 0 ? Math.round((added / totals.estimate) * 100) : 0
  const period = from === to ? from : `${from} ${to}`
  const showLine = admin && line === null

  return (
    <div className="min-h-full bg-snow text-ink">
      <header className={`sticky top-page z-30 border-b border-line bg-paper pt-2 pb-[7px] text-ink shadow-sm ${pageX}`}>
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
                  chooseLine(e.target.value)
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
      </header>

      <main className={`grid min-w-0 gap-[0.9375rem] py-6 ${pageX}`}>
        <ScanCard
          opening={opening}
          onOpen={(barcode) => onScan(barcode)}
          folded={folded}
          onFold={setFolded}
          note={{
            ...foldedNote(open?.job ?? null, asking, dirty),
            item: open && `${jobText(open.job.product)} · ${jobSub(open.job.product)}`,
          }}
        >
          {open && (
            <ReceiveCard
              key={card}
              job={open.job}
              scan={open.scan}
              names={names}
              demo={open.demo}
              onExplained={onExplained}
              onDirty={setDirty}
              onSaving={(now) => {
                saving.current = now
              }}
              onSaved={() => {
                showItem(null)
                void load()
              }}
              onExtra={() => setExtra(open)}
              onClose={() => showItem(null)}
            />
          )}
        </ScanCard>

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

        <div className="grid gap-[0.9375rem] sm:grid-cols-3">
          <Kpi label="Permintaan" value={num(totals.estimate)} unit="g" hint="Benang yang diterima di periode ini" />
          <Kpi
            label="Diterima"
            value={num(totals.received)}
            unit="g"
            hint={totals.left > 0 ? `Belum diterima ${grams(totals.left)}` : 'Tanpa benang tambahan'}
          />
          <Kpi
            label="Tambahan"
            value={num(added)}
            unit="g"
            tone={added > 0 ? 'sun' : 'ink'}
            hint={added === 0 ? 'Tidak ada tambah benang' : totals.estimate > 0 ? `${share}% dari permintaan` : 'Di periode ini'}
            onClick={data.extras.length > 0 ? showExtras : undefined}
          />
        </div>
        <YarnList
          rows={data.rows}
          period={period}
          loading={loading}
          showLine={showLine}
          onRest={(row) => void openItem(row.barcode!, { rest: { line: admin ? row.line.split(',')[0]!.trim() : null } })}
          onDetail={(row) => setDetail(detailOf(row))}
        />
        {/* Most days have none: the card Tambahan says so, and the list is left out. */}
        {data.extras.length > 0 && (
          <div ref={extras} className="min-w-0 scroll-mt-32">
            <ExtraList rows={data.extras} period={period} loading={loading} showLine={showLine} onCancel={setCancelling} />
          </div>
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
            reread()
            void load()
          }}
        />
      )}
      {detail && (
        <DetailSheet
          of={detail}
          admin={admin}
          onClose={() => setDetail(null)}
          onChanged={() => {
            toast.add({ title: 'Penerimaan benang dibatalkan', type: 'success' })
            reread()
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
                reread()
                void load()
              }}
            />
          </div>
        </YarnDialog>
      )}
    </div>
  )
}
