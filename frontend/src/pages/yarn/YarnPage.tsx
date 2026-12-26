import { useEffect, useEffectEvent, useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import FilterPanel from '../../components/FilterPanel.tsx'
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
import { rollUp, type Drop } from '../../lib/dropDown.ts'
import { num } from '../../lib/format.ts'
import { newScanId } from '../../lib/stationStore.ts'
import { useEventStream } from '../../lib/useEventStream.ts'
import { changesNeeds, extraTotal, foldedNote, grams, isComplete, repeatOf, SAME_SCAN_MS, totalsOf } from '../../lib/yarn.ts'
import { Kpi } from '../report/Card.tsx'
import PeriodFilter, { daysAgo } from '../report/PeriodFilter.tsx'
import { useScanner } from '../scan/useScanner.ts'
import CancelForm from './CancelForm.tsx'
import DetailSheet, { type DetailOf } from './DetailSheet.tsx'
import ExtraList from './ExtraList.tsx'
import ExtraSheet from './ExtraSheet.tsx'
import ReceiveCard from './ReceiveCard.tsx'
import ReadyList from './ReadyList.tsx'
import ScanCard from './ScanCard.tsx'
import YarnDialog from './YarnDialog.tsx'
import YarnList from './YarnList.tsx'
import { failText, ghost, jobSub, jobText, rowButton, targetDay } from './yarnText.ts'

const EMPTY: YarnData = { rows: [], extras: [], ready: [], lines: [], reasons: [] }
/** The kanban item on screen; `scan`: the scan that opened it, null = opened with Beri sisa or Berikan. */
interface Opened {
  job: YarnJob
  demo: boolean
  scan: string | null
  /** How it slides open (the user, 2026-12-25); null = shown at once. */
  drop: Drop | null
  /** What this scan took the place of: Batal at the question why brings it back. */
  before: Opened | null
}

const clock = () => Date.now()

/** Penerimaan Benang (the user, 2026-12-24; spec docs/superpowers/specs/2026-12-24-yarn-per-kanban-design.md): gudang
 * benang scans a kanban item's barcode, which shows at once the yarns it needs, in grams, and confirms what it gave to
 * the leader. That one record is the line's receipt too: the leader's page only shows it, by itself, and confirms
 * nothing (the user, 2026-12-25). Every scan is counted: from an item's second one on, the page first asks why it is scanned
 * again (the user, 2026-12-24). Tambah benang (more yarn, with its reason and worker) starts from that same item's card,
 * and its list stands under the receipts: one flow from one scan, no tab of its own (the user, 2026-12-24).
 * Apart from Produksi: nothing here changes a job's processes. The yarn goes to the item's planned line unless another
 * is chosen on its card; the Line filter only filters what is shown. */
export default function YarnPage() {
  const { user } = useAuth()
  /** Gudang benang and an admin give yarn, for every line; a leader only sees their own line's. */
  const writer = user?.role === 'admin' || user?.role === 'yarn'
  const [params, setParams] = useSearchParams()
  const from = params.get('from') ?? daysAgo(0)
  const to = params.get('to') ?? daysAgo(0)
  const line = writer ? params.get('line') || null : null

  const [data, setData] = useState<YarnData>(EMPTY)
  const [names, setNames] = useState<string[]>([])
  const [loading, setLoading] = useState(true)
  const [problem, setProblem] = useState<string | null>(null)
  const [dirty, setDirtyState] = useState(false)
  // The same, read by an answer that was asked for before the typing began.
  const typing = useRef(false)
  function setDirty(now: boolean) {
    typing.current = now
    setDirtyState(now)
  }
  // The kanban item on screen. `card` counts up for a fresh form every time one is opened.
  const [open, setOpen] = useState<Opened | null>(null)
  const [card, setCard] = useState(0)
  // It is rolling up after Batal: still drawn, but closed for everything else (a scan opens the next one at once).
  const [closing, setClosing] = useState(false)
  const leaving = useRef<object | null>(null)
  // The scan's card is folded to its title (Kecilkan; the user, 2026-12-24). Open again on every load and every scan.
  const [folded, setFolded] = useState(false)
  const saving = useRef(false)
  const extras = useRef<HTMLDivElement>(null)
  const item = useRef<HTMLDivElement>(null)
  const [opening, setOpening] = useState(false)
  /** Opened without a line of its own (its kanban names none): asked for before it opens. */
  const [lineless, setLineless] = useState<{ barcode: string; demo: boolean; counted: boolean } | null>(null)
  /** Scanned past without being confirmed, the latest first: said until opened again, given or put aside. */
  const [missed, setMissed] = useState<YarnJob[]>([])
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

  // Only a help while typing: without them any name can still be typed.
  useEffect(() => {
    if (!writer) return
    let live = true
    yarnApi
      .names(null)
      .then((next) => live && setNames(next))
      .catch(() => undefined)
    return () => {
      live = false
    }
  }, [writer, card])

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

  const settle = (barcode: string) => setMissed((list) => list.filter((j) => j.product.barcode !== barcode))
  /** Show this item (null: none), as it is on the server now. */
  function showItem(next: Opened | null) {
    leaving.current = null
    setClosing(false)
    setOpen(next)
    if (next) settle(next.job.product.barcode)
    setDirty(false)
    setCard((n) => n + 1)
  }
  /** Slides open from the height the card's item has now (none: 0). `fresh`: a scan or Beri sisa, not the same item
   * going on. */
  const dropFrom = (fresh: boolean): Drop => ({ from: item.current?.offsetHeight ?? 0, fresh })
  /** Batal, Tutup (the user, 2026-12-25): the item rolls up to the scan box, then `next` drops down (none: the card is
   * empty). `part`: the same item stays, only this part of it rolls up. A scan meanwhile goes first. */
  async function closeItem(next: Opened | null, part?: string) {
    const mine = {}
    leaving.current = mine
    setClosing(true)
    setDirty(false)
    const block = item.current?.querySelector<HTMLElement>(part ?? ':scope > *')
    // Another item takes its place: the height stays, so the page under it does not jump up and down.
    if (block) await rollUp(block, next && !part ? block.offsetHeight : 0)
    if (leaving.current === mine) showItem(next && { ...next, drop: dropFrom(!part) })
  }
  /** The item on screen, none while it rolls up. */
  const shown = closing ? null : open
  /** Scanned again and nobody said why yet: that comes first. */
  const asking = shown !== null && repeatOf(shown.job, shown.scan) !== null
  // The item on screen was received or cancelled elsewhere: read it again, unless numbers are being typed (the server
  // still refuses more than what is left).
  function reread() {
    if (!shown || dirty || saving.current || asking) return
    const mine = ++jobAsked.current
    yarnApi
      .job(shown.job.product.barcode, shown.job.line)
      .then((job) => mine === jobAsked.current && !leaving.current && !typing.current && showItem({ ...shown, job, drop: null }))
      .catch(() => undefined)
  }

  function onChange(change: Change) {
    // The admin uploaded yarns or the kanban changed: the item on screen may need something else now.
    if (changesNeeds(change)) {
      scheduleLoad()
      reread()
      return
    }
    if (change.type !== 'yarn') return
    scheduleLoad()
    if (change.keys.what === 'receipt' && typeof change.keys.barcode === 'string') settle(change.keys.barcode)
    // A scan (this page's own too) changes nothing of the yarns: the form stays as it is.
    if (change.keys.what !== 'scan' && shown && change.keys.barcode === shown.job.product.barcode) reread()
  }
  /** Changes were missed (this tab was behind another one, or the connection was down): the item on screen may be one of
   * them, so it is read again with the lists. */
  function catchUp() {
    scheduleLoad()
    reread()
  }
  useEventStream(readApi.streamUrl(null), { change: onChange, reconnect: catchUp })

  /** The barcode of a kanban item, or null (said in a toast). */
  function barcodeOf(raw: string): string | null {
    const what = classifyScan(raw)
    if (what.kind === 'product') return what.barcode
    toast.add({ title: 'Bukan barcode kanban', description: `${raw}: scan barcode produk dari kanban`, type: 'error' })
    return null
  }
  /** Show the item and the yarns it needs. A scan is counted; opened from a list (`counted: false`) it is not. `to`: the
   * line that gets the yarn, null = the item's planned one. */
  async function openItem(
    raw: string,
    { demo = false, counted = true, to = null }: { demo?: boolean; counted?: boolean; to?: string | null } = {},
  ) {
    const barcode = barcodeOf(raw)
    if (!barcode) return
    // Whatever comes of it (its yarns, the question why, numbers not saved yet) is in the card.
    setFolded(false)
    setLineless(null)
    if (counted) {
      if (sent.current?.busy && sent.current.code === barcode) return
      if (shown && opened.current?.code === barcode && clock() - opened.current.at < SAME_SCAN_MS) return
    }
    if (asking) {
      askFirst()
      return
    }
    const before = shown?.job.product
    if (saving.current || (before && dirty)) {
      toast.add({
        title: 'Benang yang diisi belum dikonfirmasi',
        description: `${jobText(before!)}: tekan Sudah diberikan ke leader atau Batal dulu, lalu scan lagi`,
        type: 'error',
      })
      return
    }
    const mine = ++jobAsked.current
    setOpening(true)
    const scan = !counted ? null : { code: barcode, id: sent.current?.code === barcode ? sent.current.id : newScanId(), busy: true }
    if (scan) sent.current = scan
    try {
      const job = scan
        ? await yarnApi.scan({ scan_id: scan.id, barcode, line: to, ...(demo && { demo }) })
        : await yarnApi.job(barcode, to)
      if (scan && sent.current === scan) sent.current = null
      if (mine !== jobAsked.current) return
      // Scanned past an item without confirming it: said, so a hand-over is not thought to be recorded.
      if (before && before.barcode !== barcode && !isComplete(shown.job)) {
        setMissed((list) => [shown.job, ...list.filter((j) => j.product.barcode !== before.barcode)])
      }
      if (scan) opened.current = { code: barcode, at: clock() }
      showItem({ job, demo, scan: scan?.id ?? null, drop: dropFrom(true), before: shown && { ...shown, before: null } })
    } catch (e) {
      if (scan) scan.busy = false
      if (mine === jobAsked.current) {
        if (e instanceof ApiError && e.code === 'line_required') setLineless({ barcode, demo, counted })
        else toast.add({ title: 'Kanban tidak bisa dibuka', description: `${barcode}: ${failText(e)}`, type: 'error' })
      }
    } finally {
      if (mine === jobAsked.current) setOpening(false)
    }
  }
  function askFirst() {
    toast.add({
      title: 'Pilih dulu alasan scan ulang',
      description: `${jobText(open!.job.product)} sudah pernah discan. Pilih alasannya, atau tekan Batal`,
      type: 'error',
    })
  }
  /** Why it was scanned again is known: on with what that reason needs. */
  function onExplained(job: YarnJob, next: YarnScanReasonChoice['next']) {
    if (next === 'CLOSE') {
      void closeItem(null)
      toast.add({ title: 'Kanban ditutup', description: `${jobText(job.product)}: dicatat sebagai salah scan`, type: 'info' })
      return
    }
    const now = { ...open!, job, drop: dropFrom(false) }
    showItem(now)
    if (next === 'EXTRA') setExtra(now)
  }
  /** Batal at that question (the user, 2026-12-25): the scan counts no more, and the page is as it was before it (an
   * item that was open and not scanned away on purpose would else need one more scan, asked about again). */
  async function onScanCancelled(job: YarnJob) {
    const back = open!.before
    const same = back?.job.product.barcode === job.product.barcode && back.job.line === job.line
    // Another item may have changed meanwhile.
    const now = back && !same ? await yarnApi.job(back.job.product.barcode, back.job.line).catch(() => back.job) : job
    opened.current = null
    toast.add({ title: 'Scan dibatalkan', description: `${jobText(job.product)}: scan ini tidak dihitung`, type: 'info' })
    // The same item stays: only the question rolls up (all of its box when no other repeat is left to tell).
    const part = !same ? undefined : job.scans.length > 1 ? '[data-part=question]' : '[data-part=repeat]'
    await closeItem(back && { ...back, job: now }, part)
  }
  const popup = extra !== null || detail !== null || cancelling !== null
  function onScan(code: string, demo = false) {
    if (writer && !popup) void openItem(code, { demo })
  }
  useScanner((code) => onScan(code))
  const scanDemo = useEffectEvent((barcode: string) => onScan(barcode, true))
  useEffect(() => {
    if (popup || !writer) return
    return registerDemoPage({ label: 'Penerimaan Benang', scan: (barcode) => scanDemo(barcode) })
  }, [popup, writer])

  /** The item's yarn goes to this line; what was typed stays (the card's `key` too). */
  async function toLine(next: string) {
    if (!shown || saving.current) return
    const mine = ++jobAsked.current
    try {
      const job = await yarnApi.job(shown.job.product.barcode, next)
      if (mine === jobAsked.current && !leaving.current) setOpen((o) => o && { ...o, job, drop: null })
    } catch (e) {
      toast.add({ title: 'Line belum diganti', description: failText(e), type: 'error' })
    }
  }
  function showExtras() {
    // The card keeps no focus, so the scanner's next Enter never presses it.
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
    extras.current?.scrollIntoView({ block: 'start', behavior: 'smooth' })
  }
  /** From a list: no scan. */
  function give(barcode: string, to: string | null) {
    void openItem(barcode, { counted: false, to })
  }
  /** Received by several lines ("IMA, PARWATI"): seen from the first. */
  const firstLine = (row: YarnRow) => row.line.split(',')[0]!.trim()
  const detailOf = (row: YarnRow): DetailOf =>
    row.barcode === null ? { batchId: row.batch_id! } : { barcode: row.barcode, line: writer ? firstLine(row) : null }

  const totals = useMemo(() => totalsOf(data.rows), [data.rows])
  const added = useMemo(() => extraTotal(data.extras), [data.extras])
  const period = from === to ? from : `${from} ${to}`
  const showLine = writer && line === null

  return (
    <div className="min-h-full bg-snow text-ink">
      <header className={`sticky top-page z-30 border-b border-line bg-paper pt-2 pb-[7px] text-ink shadow-sm ${pageX}`}>
        <div className={`${titleRow} justify-between`}>
          <h1 className="font-display text-h2">Penerimaan Benang</h1>
          {!writer && <p className="text-body text-muted max-sm:hidden">Dicatat gudang benang, otomatis masuk ke sini</p>}
        </div>
      </header>

      <main className={`grid min-w-0 gap-[0.9375rem] py-6 ${pageX}`}>
        {writer && (
          <ScanCard
            opening={opening}
            onOpen={(barcode) => onScan(barcode)}
            folded={folded}
            onFold={setFolded}
            note={{
              ...foldedNote(shown?.job ?? null, asking, dirty),
              item: shown && `${jobText(shown.job.product)} · ${jobSub(shown.job.product)}`,
            }}
            alert={
              missed.length > 0 && (
                <ul role="alert" className="border-b border-line bg-sun-soft">
                  {missed.map((j) => (
                    <li
                      key={j.product.barcode}
                      className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-t border-line px-5 py-2.5 first:border-t-0"
                    >
                      <p className="text-body text-sun-ink">
                        ! <strong>{jobText(j.product)}</strong> · {jobSub(j.product)} belum dikonfirmasi
                      </p>
                      <div className="flex gap-2">
                        <button
                          type="button"
                          className={rowButton}
                          onClick={(e) => {
                            e.currentTarget.blur()
                            give(j.product.barcode, j.line)
                          }}
                        >
                          Buka lagi
                        </button>
                        <button
                          type="button"
                          className="h-9 rounded-lg px-3 text-body-sm font-semibold text-ink hover:bg-subtle"
                          onClick={(e) => {
                            e.currentTarget.blur()
                            settle(j.product.barcode)
                          }}
                        >
                          Abaikan
                        </button>
                      </div>
                    </li>
                  ))}
                </ul>
              )
            }
          >
            {lineless && (
              <div role="alert" className="flex flex-wrap items-center gap-x-4 gap-y-3 border-t border-line bg-sun-soft px-5 py-4">
                <p className="text-body text-sun-ink">
                  ! Kanban <strong className="tabular-nums">{lineless.barcode}</strong> belum punya line. Pilih line yang menerima benangnya.
                </p>
                <div className="flex gap-2">
                  <select
                    aria-label="Line yang menerima benang"
                    className="h-10 rounded-lg border border-line bg-paper pl-3 text-body font-semibold text-ink"
                    value=""
                    onChange={(e) => {
                      e.target.blur()
                      void openItem(lineless.barcode, { demo: lineless.demo, counted: lineless.counted, to: e.target.value })
                    }}
                  >
                    <option value="" disabled>
                      Pilih line
                    </option>
                    {data.lines.map((l) => (
                      <option key={l.code} value={l.code}>
                        {l.code}
                      </option>
                    ))}
                  </select>
                  <button type="button" className={ghost} onClick={() => setLineless(null)}>
                    Batal
                  </button>
                </div>
              </div>
            )}
            <div ref={item} inert={closing}>
              {open && (
                <ReceiveCard
                  key={card}
                  job={open.job}
                  scan={open.scan}
                  names={names}
                  lines={data.lines.map((l) => l.code)}
                  onLine={(next) => void toLine(next)}
                  demo={open.demo}
                  drop={open.drop}
                  onExplained={onExplained}
                  onScanCancelled={onScanCancelled}
                  onDirty={setDirty}
                  onSaving={(now) => {
                    saving.current = now
                  }}
                  onSaved={() => {
                    showItem(null)
                    void load()
                  }}
                  onExtra={() => setExtra(open)}
                  onClose={() => void closeItem(null)}
                />
              )}
            </div>
          </ScanCard>
        )}

        <FilterPanel label="Filter benang" summary={[from === to ? targetDay(from) : `${targetDay(from)} sampai ${targetDay(to)}`, line].filter(Boolean).join(' · ')}>
          <PeriodFilter from={from} to={to} onChange={set} />
          {writer && (
            <label className="grid gap-1">
              <span className="text-body-sm font-semibold text-muted">Line</span>
              <select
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
        </FilterPanel>

        <ReadyList
          rows={data.ready}
          showLine={showLine}
          onTake={writer ? (row) => give(row.barcode, row.line) : undefined}
        />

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
            hint={added === 0 ? 'Tidak ada tambah benang' : 'Di luar permintaan'}
            onClick={data.extras.length > 0 ? showExtras : undefined}
          />
        </div>
        <YarnList
          rows={data.rows}
          period={period}
          loading={loading}
          showLine={showLine}
          onRest={writer ? (row) => give(row.barcode!, firstLine(row)) : undefined}
          onDetail={(row) => setDetail(detailOf(row))}
        />
        {/* Most days have none: the card Tambahan says so, and the list is left out. */}
        {data.extras.length > 0 && (
          <div ref={extras} className="min-w-0 scroll-mt-32">
            <ExtraList rows={data.extras} period={period} loading={loading} showLine={showLine} onCancel={writer ? setCancelling : undefined} />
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
          writer={writer}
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
