import { useEffect, useEffectEvent, useMemo, useRef, useState } from 'react'
import {
  ApiError,
  readApi,
  stationApi,
  type Action,
  type CapacityAccumulated,
  type CapacityPeriod,
  type CapacityDay,
  type CardOut,
  type FlagDecision,
  type FlagOut,
  type OpenLot,
  type ProductLookup,
  type RemoteCode,
  type ScanRequest,
  type StationClaim,
  type StationReceipt,
  type TransferItem,
  type TransferOut,
} from '../../lib/api.ts'
import { cardIndex, classifyScan, normalizeCard } from '../../lib/classify.ts'
import {
  createOutbox,
  operatorItem,
  scanItem,
  type DraftInfo,
  type Outbox,
  type OutboxItem,
  type ScanItem,
  type SendResult,
} from '../../lib/outbox.ts'
import {
  clearPart,
  emptySlot,
  isRepair,
  otherLine,
  ownOpen,
  slotStatus,
  type Lookup,
  type Slot,
  type SlotPart,
  type SlotStatus,
} from '../../lib/slot.ts'
import { editMaxQty, receiveQty, receivingProblems, type ReceivingLookup } from '../../lib/receiving.ts'
import { useEventStream } from '../../lib/useEventStream.ts'
import {
  localDay,
  newScanId,
  serverNowIso,
  stationStore,
  syncClock,
  type KioskKind,
  type StoredOperator,
  type StoredStation,
} from '../../lib/stationStore.ts'
import { mayUseStation, useAuth } from '../../lib/auth.ts'
import { toast } from '../../components/ui/toast-manager.ts'
import CompleteSheet, { type Filled, type Gap } from './CompleteSheet.tsx'
import ConfirmSheet from './ConfirmSheet.tsx'
import BlockedSheet from './BlockedSheet.tsx'
import { draftProblems, followStart } from '../../lib/draftCheck.ts'
import DraftList from './DraftList.tsx'
import FlagsSection from './FlagsSection.tsx'
import OtherLineSheet, { type OtherLineAsk } from './OtherLineSheet.tsx'
import RemoveSheet from './RemoveSheet.tsx'
import { draftAsk, receivingAsk, receivingManyAsk } from './removeAsk.ts'
import SendSheet from './SendSheet.tsx'
import SentList from './SentList.tsx'
import SentDetailSheet from './SentDetailSheet.tsx'
import ProductionTabs, { type ProductionTab } from './ProductionTabs.tsx'
import RecentScans, { type ReceivingRow } from './RecentScans.tsx'
import TodayReceipts from './TodayReceipts.tsx'
import { useSheetHistory } from './useSheetHistory.ts'
import LineOutputChart from '../report/LineOutputChart.tsx'
import St5PeriodPicker from '../report/St5PeriodPicker.tsx'
import {
  ST5_PERIOD_KEY,
  includesToday,
  monthStart,
  parseSt5Choice,
  periodRows,
  periodSpan,
  periodTitle,
  weekStart,
  st5Rows,
  type LineOutput,
  type St5Choice,
  type St5Period,
} from '../report/st5Chart.ts'
import { panel, panelBody, panelHeader, panelTitle } from '../../components/panel.ts'
import ReceiptEditDialog, { type EditableReceipt } from '../shared/ReceiptEditDialog.tsx'
import {
  leftToSend,
  lineScanItem,
  mergeTransfers,
  missing,
  processName,
  sendable,
  sentJobs,
  wasSent,
  workTimes,
} from './draftText.ts'
import OvernightPanel from './OvernightPanel.tsx'
import ResultOverlay, { type OverlayContent } from './ResultOverlay.tsx'
import SlotPanel from './SlotPanel.tsx'
import AutoStation from './AutoStation.tsx'
import LinePicker from './LinePicker.tsx'
import { useScanner } from './useScanner.ts'
import { draftAdded, registerKiosk } from '../../lib/demoKiosk.ts'
import { openRemoteStream } from '../../lib/remoteStream.ts'
import { pageX } from '../../components/page.ts'
import { numberFormat } from '../../lib/intl.ts'

const APP_VERSION = '0.2.0'
const WAIT_FOR_ANSWER_MS = 4000
// Confirmed scans kept on the device (newest first), enough for a busy day at one station.
const KEEP_SENT = 1000
const NO_ISSUES: ReadonlyMap<string, string> = new Map()

/** SELESAI closes the worker's oldest open MULAI of this process (FIFO, like the server's
 * work_lots): its start time, preferring the same sweater part; null when none is open. */
function openedAt(slot: Slot, code: string, part: string | null, badge: string): string | null {
  if (slot.lookup?.state !== 'found') return null
  const lots = slot.lookup.data.open_lots
    .filter((lot) => lot.process_code === code && lot.operator_badge === badge)
    .sort((a, b) => a.started_at.localeCompare(b.started_at))
  return (lots.find((lot) => lot.part === part) ?? lots[0])?.started_at ?? null
}

/** The station day ("2026-12-09") of a scan time, like localDay() for now. */
function dayOf(iso: string): string {
  const at = new Date(iso)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}`
}
const CARDS_REFRESH_MS = 10 * 60_000
const FLAGS_REFRESH_MS = 30_000
// At the warehouse the same barcode is scanned once per piece; only a scanner reading one tag
// twice in a row (well under a second) is ignored.
const PIECE_DOUBLE_READ_MS = 700

/** The warehouse stations (ST5: only SELESAI) have their own screen, /st5; /scan is the line. */
const isReceiving = (station: { default_action: Action | null }) => station.default_action === 'SELESAI'

type Toast = { tone: 'success' | 'info' | 'warn' | 'error'; text: string; detail?: string }
const TOAST_TYPE = { success: 'success', info: 'info', warn: 'warning', error: 'error' } as const

/** Kiosk messages go to the shared toast (top right); each hides by itself after its timeout. */
function showToast({ tone, text, detail }: Toast) {
  toast.add({ title: text, description: detail, type: TOAST_TYPE[tone] })
}

/** /scan (kind 'line') and /st5 (kind 'receiving'): the same kiosk, each with its own station. */
/** Edit in Baru di-scan: the draft in the boxes, the draft as it was (Batal), and what the boxes
 * showed before (back after Selesai or Batal). */
interface DraftEdit {
  id: string
  original: ScanItem
  stash: { slot: Slot; operator: StoredOperator | null }
}

/** Above the scan boxes while a draft of Baru di-scan is edited. */
function EditBanner({
  item,
  ready,
  onDone,
  onCancel,
}: {
  item: ScanItem
  ready: boolean
  onDone: () => void
  onCancel: () => void
}) {
  const what = [item.info?.style ?? item.body.barcode, item.body.action, item.info?.process_label].filter(Boolean).join(' · ')
  return (
    <div
      role="status"
      className="mb-4 flex flex-wrap items-center justify-between gap-x-6 gap-y-3 rounded-xl border border-blue bg-blue-soft px-5 py-3"
    >
      <div className="min-w-0">
        <p className="text-body-lg font-semibold text-ink">
          <span aria-hidden="true">✎ </span>Mengedit scan: {what}
        </p>
        <p className="text-body text-muted">
          Scan ulang kartu ID Karyawan, kartu proses, MULAI/SELESAI, atau barcode produk yang ingin diubah. Perubahan
          langsung masuk ke Menunggu Konfirmasi.
        </p>
      </div>
      <div className="flex shrink-0 items-center gap-2">
        <button
          type="button"
          onClick={onCancel}
          className="h-10 rounded-lg border border-line-strong bg-paper px-4 text-body font-semibold text-ink shadow-sm hover:border-blue hover:text-blue"
        >
          Batal
        </button>
        <button
          type="button"
          onClick={onDone}
          disabled={!ready}
          title={ready ? undefined : 'Lengkapi semua kotak dulu'}
          className="h-10 rounded-lg bg-blue px-5 text-body font-semibold text-paper shadow-sm enabled:hover:bg-blue-hover disabled:cursor-not-allowed disabled:opacity-50"
        >
          Selesai
        </button>
      </div>
    </div>
  )
}

export default function ScanPage({ kind = 'line' }: { kind?: KioskKind }) {
  const { user } = useAuth()
  const [stored, setStored] = useState<StoredStation | null>(() => stationStore.station(kind))
  const [previousId, setPreviousId] = useState<number | null>(null)
  // The station this computer remembers is kept across logins: one the account may not use (the
  // admin's first line, ASTIN, when a leader logs in) is let go, and the device joins its own.
  const foreign = Boolean(stored && user && !mayUseStation(user, stored.station))
  useEffect(() => {
    if (!foreign || !stored) return
    void stationApi.release(stored.token).catch(() => undefined)
    stationStore.saveStation(null, kind)
    setStored(null)
  }, [foreign, stored, kind])
  if (!stored || foreign) {
    const onChosen = ({ device_token, station }: StationClaim) => {
      const value = { token: device_token, station }
      stationStore.saveStation(value, kind)
      setStored(value)
    }
    // No station picker: the device joins a station by itself (/scan: a line station, the process
    // card says the process; /st5: a warehouse station).
    return (
      <AutoStation
        previousId={previousId}
        only={kind === 'receiving' ? isReceiving : (c) => !isReceiving(c)}
        title={kind === 'receiving' ? 'Penerimaan ST5' : 'Produksi'}
        onChosen={onChosen}
      />
    )
  }
  return (
    <Kiosk
      key={stored.token}
      kind={kind}
      stored={stored}
      onChangeStation={(to) => {
        // Let go of the station (other devices on it carry on); fails quietly when the admin
        // already removed this device. `to`: the admin chose another line's station (LinePicker).
        void stationApi.release(stored.token).catch(() => undefined)
        setPreviousId(to ?? stored.station.id)
        stationStore.saveStation(null, kind)
        setStored(null)
      }}
    />
  )
}

/** How a send attempt ended, for the outbox: retry later, re-pair, or give up on this item. */
async function deliver(
  token: string,
  stationId: number,
  item: OutboxItem,
  setOnline: (v: boolean) => void,
): Promise<SendResult> {
  const sentAt = Date.now()
  try {
    const response =
      item.kind === 'scan'
        ? await stationApi.scan(token, item.body)
        : await stationApi.operatorEvent(token, stationId, item.body)
    syncClock(response.server_time, sentAt, Date.now())
    setOnline(true)
    return { kind: 'ok', response }
  } catch (e) {
    if (e instanceof ApiError) {
      if (e.status === 401 || e.status === 403) return { kind: 'auth', error: e.message }
      if (e.status >= 500 || e.status === 408 || e.status === 429) {
        setOnline(false)
        return { kind: 'retry', error: e.message }
      }
      return { kind: 'fatal', error: e.message }
    }
    setOnline(false)
    return { kind: 'retry', error: 'offline' }
  }
}

/** A /st5 tag the server held or refused after "Simpan": it stays in "Baru di-scan" until the
 * operator decides (held) or closes it (refused). */
interface ReceivingIssue {
  id: string
  barcode: string
  at: string
  qty: number
  product: ReceivingRow['product']
  kind: 'held' | 'rejected'
  reason: string | null
  received: number | null
  total: number | null
}

function issueOf(item: ScanItem): ReceivingIssue | null {
  const r = item.response
  const base = { id: item.id, barcode: item.body.barcode, at: item.body.scanned_at, qty: item.body.qty ?? 1 }
  if (!r) {
    if (item.state !== 'failed') return null
    return { ...base, product: null, kind: 'rejected', reason: item.error ?? null, received: null, total: null }
  }
  if (r.result === 'OK') return null
  const p = r.product
  return {
    ...base,
    barcode: p?.barcode ?? base.barcode,
    qty: r.qty ?? base.qty,
    product: p
      ? { so: p.so_number, style: p.style, color: p.color, size: p.size, qty: p.qty, status: p.status_text }
      : null,
    kind: r.result === 'FLAGGED' ? 'held' : 'rejected',
    reason: r.reason,
    received: p ? (p.steps.at(-1)?.finished_qty ?? 0) : null,
    total: p?.qty ?? null,
  }
}

/** The worker who is scanning; cleared after every finished scan (the next scan starts again
 * from the ID card) and on a new day. */
function todaysOperator(): StoredOperator | null {
  const stored = stationStore.operator()
  return stored && stored.day === localDay() ? stored : null
}

function Kiosk({
  kind,
  stored,
  onChangeStation,
}: {
  kind: KioskKind
  stored: StoredStation
  onChangeStation: (to?: number) => void
}) {
  const { token, station } = stored
  const { user } = useAuth()
  // /st5: every scan is a receipt at this station's process; no ID card, no process card or SELESAI.
  const receiving = kind === 'receiving'
  const [operator, setOperatorState] = useState<StoredOperator | null>(() =>
    kind === 'receiving' ? null : todaysOperator(),
  )
  const [cards, setCards] = useState<CardOut[]>(() => stationStore.cards())
  const [slot, setSlot] = useState<Slot>(() => emptySlot())
  const [drafts, setDrafts] = useState<ScanItem[]>([])
  // Edit in Baru di-scan: the draft is back in the boxes; what was on screen before comes back after.
  const [edit, setEdit] = useState<DraftEdit | null>(null)
  const [pending, setPending] = useState(0)
  // Connection state is not shown in the header for now; it is still tracked for later.
  const [, setOnline] = useState(() => navigator.onLine)
  const [overlay, setOverlay] = useState<OverlayContent | null>(null)
  const [authProblem, setAuthProblem] = useState(false)
  const [overnight, setOvernight] = useState<{ lots: OpenLot[]; at: string } | null>(null)
  // Today's confirmed scans of this device (still on their way, or sent): Daftar Produksi until the
  // server's list has them.
  const [confirmed, setConfirmed] = useState<ScanItem[]>([])
  // Daftar Produksi: today's scans of the whole line from the server (every computer of the line).
  const [lineScans, setLineScans] = useState<ScanItem[]>([])
  const [confirming, setConfirming] = useState(false)
  // The "are you sure" pop-up after Konfirmasi is pressed.
  const [asking, setAsking] = useState(false)
  // The drafts Konfirmasi will confirm: the ones the check found nothing wrong with.
  const [confirmIds, setConfirmIds] = useState<string[]>([])
  // Konfirmasi's check (draftCheck.ts): each draft's product as the server had it then. The drafts
  // that would be refused are marked in Menunggu Konfirmasi until fixed, and listed in BlockedSheet.
  const [draftLookups, setDraftLookups] = useState<ReadonlyMap<string, ProductLookup>>(() => new Map())
  const [blocked, setBlocked] = useState<string[] | null>(null)
  // Scans that lack an SO or a Jam Mulai: the leader fills them in before confirming.
  const [completing, setCompleting] = useState<Gap[] | null>(null)
  // A saved receipt (/st5) or a confirmed production scan (Daftar Produksi) being edited; `scanned`
  // is a product tag the scanner read meanwhile.
  const [editing, setEditing] = useState<{
    receipt: EditableReceipt
    scanned: string | null
    /** An ID card / a process card read meanwhile: Ganti pekerja / Ganti proses of a production scan. */
    worker?: string | null
    card?: string | null
    production?: boolean
  } | null>(null)
  // Produksi: a job the kanban planned for another line; the leader confirms before it is worked
  // on here. Jobs already confirmed today on this device are not asked again (MULAI, then SELESAI).
  const [otherLineAsk, setOtherLineAsk] = useState<OtherLineAsk | null>(null)
  // /st5 Hapus / Buang waits for "Ya" in RemoveSheet; `answer` hands the row's result back to Daftar terima.
  const [removing, setRemoving] = useState<{ row: ReceivingRow; answer: (error: string | null) => void } | null>(
    null,
  )
  // /scan Hapus in Menunggu Konfirmasi waits for "Ya" in RemoveSheet.
  const [removingDraft, setRemovingDraft] = useState<ScanItem | null>(null)
  // /st5 Hapus (N) on the rows ticked in Daftar terima waits for "Ya" in RemoveSheet.
  const [removingMany, setRemovingMany] = useState<ReceivingRow[] | null>(null)
  const otherLineOk = useRef(new Set<string>())
  // Kirim ke ST5: what the line sent today (scan_id -> when), and the rows in the pop-up.
  const [sentToSt5, setSentToSt5] = useState<ReadonlyMap<string, TransferOut>>(() => new Map())
  // Today's sends of the line, one per Kirim ke ST5: the list "Sudah dikirim ke ST5 hari ini".
  const [sentList, setSentList] = useState<TransferOut[]>([])
  const [sendList, setSendList] = useState<ScanItem[] | null>(null)
  // Tab Dikirim ke ST5: the send whose job's production rows show in the Detail pop-up.
  const [sentDetail, setSentDetail] = useState<TransferOut | null>(null)
  // KIRIM ST5 cards scanned so far: a new one confirms the open Kirim Barang ke ST5 pop-up.
  const [sendScan, setSendScan] = useState<{ barcode: string; n: number } | null>(null)
  // The phone's back gesture closes the pop-up on top (confirm, complete, edit), not the page.
  const sheetHistory = useSheetHistory(() => {
    setAsking(false)
    setBlocked(null)
    setCompleting(null)
    setEditing(null)
    setSendList(null)
    setSentDetail(null)
    // Back on Hapus / Buang keeps the tag or the draft.
    setRemovingDraft(null)
    setRemovingMany(null)
    if (removing) {
      removing.answer(null)
      setRemoving(null)
    }
    // Back on the "line lain" question is the same as Batal: the product is not taken.
    if (otherLineAsk) answerOtherLine(false)
  })
  // Receipts held at a station (a barcode received again) until the ST5 operator decides.
  const [flags, setFlags] = useState<FlagOut[]>([])
  const [receipts, setReceipts] = useState<StationReceipt[]>([])
  // /st5: what each scanned code is (for the problems in "Baru di-scan"), the tags the server held
  // or refused after Simpan, and whether Simpan is running.
  const [lookups, setLookups] = useState<ReadonlyMap<string, ReceivingLookup>>(() => new Map())
  const [issues, setIssues] = useState<ReceivingIssue[]>([])
  const [storing, setStoring] = useState(false)
  // /st5: today's output per line from what is saved (the Excel "ST 5" chart), kept live.
  const [todayOutput, setTodayOutput] = useState<LineOutput[]>([])
  // /st5: today's Kapasitas line (manpower typed in on the screen Kapasitas line): totals and the chart's numbers.
  const [todayCapacity, setTodayCapacity] = useState<CapacityDay | null>(null)
  // /st5: the Output ST5 hari ini card is closed on every load until "Lihat laporan" (the user, 2026-12-18).
  const [outputOpen, setOutputOpen] = useState(false)
  // /st5: the chart's period (the user, 2026-12-22), picked from the card's title and kept on the device:
  // today as it comes in, the last work day, the week or the month up to today, or days picked by hand;
  // the others are read only while the card is open on one of them.
  const [outputChoice, setOutputChoice] = useState<St5Choice>(() => parseSt5Choice(localStorage.getItem(ST5_PERIOD_KEY)))
  const [accumulated, setAccumulated] = useState<CapacityAccumulated | null>(null)
  const [ranged, setRanged] = useState<{ from: string; to: string; data: CapacityPeriod } | null>(null)
  const [periodProblem, setPeriodProblem] = useState<string | null>(null)
  const accumulatedWanted = receiving && outputOpen && outputChoice.key !== 'today'
  // Until the first read, the lists show a loading ring instead of "nothing yet": the device's own
  // list (outbox) and what comes from the server (receipts, output chart).
  const [outboxLoaded, setOutboxLoaded] = useState(false)
  const [serverLoaded, setServerLoaded] = useState(false)
  const outbox = useRef<Outbox | null>(null)
  const lastProduct = useRef<{ code: string; at: number } | null>(null)
  // /st5: tags go into the list one after another, so each one's qty sees the tags before it.
  const receiveChain = useRef<Promise<void>>(Promise.resolve())
  // The worker whose last scan was finished (added to the list): the kiosk asks for the ID card
  // again, but they are still at work, so no LOGOUT is sent unless someone else or PULANG follows.
  const finished = useRef<{ badge: string; name: string; day: string } | null>(null)
  const cardMap = useMemo(() => cardIndex(cards), [cards])
  // The card /st5 stands in for (GUDANG for ST5); without cached cards the process code is sent.
  const receivingCard = useMemo<CardOut | null>(() => {
    const process = station.process
    if (!process) return null
    const own = cards.filter((c) => c.process_code === process.code && !c.part)
    return (
      own.find((c) => c.code === 'GUDANG') ??
      own[0] ?? { code: '', process_code: process.code, process_name: process.name, part: null }
    )
  }, [cards, station.process])
  // While a draft is edited its own pieces do not count against what is left.
  const otherDrafts = edit ? drafts.filter((d) => d.id !== edit.id) : drafts
  const status = slotStatus(slot, station, operator?.badge ?? null, otherDrafts)
  // What the leader confirms: every scan in Baru di-scan (a complete scan goes there by itself).
  const confirmCount = drafts.length
  // Tab under the scan boxes: Produksi (Menunggu Konfirmasi + Daftar Produksi) or Dikirim ke ST5. A new
  // draft (a finished scan) brings Produksi back, so the leader sees it without looking for it.
  const [tab, setTab] = useState<ProductionTab>('produksi')
  const [seenDrafts, setSeenDrafts] = useState(confirmCount)
  if (seenDrafts !== confirmCount) {
    setSeenDrafts(confirmCount)
    if (confirmCount > seenDrafts && tab !== 'produksi') setTab('produksi')
  }
  const confirmPieces = drafts
    .filter((d) => confirmIds.includes(d.id))
    .reduce((sum, d) => sum + (d.body.qty ?? 0), 0)
  // Today's scans on this device, oldest first (Jam Mulai and notes read across both lists).
  // Daftar Produksi: the line's scans from the server, plus this computer's confirmed scans the
  // server list does not have yet (offline, or just sent).
  const produced = useMemo(() => {
    const known = new Set(lineScans.map((item) => item.id))
    return [...lineScans, ...confirmed.filter((item) => !known.has(item.id))].sort((a, b) =>
      a.body.scanned_at.localeCompare(b.body.scanned_at),
    )
  }, [lineScans, confirmed])
  // Rows that left the line (wasSent) no longer show in Daftar Produksi: tab Dikirim ke ST5 has them,
  // under Detail of each send.
  const producedOpen = useMemo(() => {
    const jobs = sentJobs(sentToSt5)
    return produced.filter((item) => !wasSent(item, sentToSt5, jobs))
  }, [produced, sentToSt5])
  const todays = useMemo(
    () => [...produced, ...drafts].sort((a, b) => a.body.scanned_at.localeCompare(b.body.scanned_at)),
    [produced, drafts],
  )
  // Drafts Konfirmasi would not confirm, checked again whenever they change (an Edit or − / + that
  // fixes one clears its mark); this computer's confirmed scans still on their way count before them.
  const draftIssues = useMemo(() => {
    if (draftLookups.size === 0) return NO_ISSUES
    const unsent = confirmed.filter((item) => item.state === 'pending')
    return draftProblems(drafts, unsent, draftLookups, station)
  }, [drafts, confirmed, draftLookups, station])
  // /st5 Sudah disimpan hari ini: the same array while the receipts are the same, so its filters and
  // sort are not worked out again on every scan or render (thousands of tags a day).
  const savedReceipts = useMemo(() => receipts.filter((r) => r.status === 'ACCEPTED'), [receipts])

  // Outbox: open it, keep the lists fresh, retry every 2 s and as soon as the network returns.
  useEffect(() => {
    let closed = false
    let box: Outbox | null = null
    const refresh = async () => {
      if (!box || closed) return
      const [p, d, r] = await Promise.all([box.pendingCount(), box.drafts(), box.recent(KEEP_SENT)])
      if (closed) return
      setPending(p)
      setDrafts(d)
      const today = localDay()
      setConfirmed(r.filter((item) => dayOf(item.body.scanned_at) === today))
      setOutboxLoaded(true)
    }
    void createOutbox({
      send: (item) => deliver(token, station.id, item, setOnline),
      keepDone: KEEP_SENT,
      // /st5 keeps its own queue: its scans go out with the warehouse station's token.
      dbName: kind === 'receiving' ? 'production-tracker-outbox-st5' : undefined,
    }).then((created) => {
      if (closed) {
        created.close()
        return
      }
      box = created
      outbox.current = created
      created.subscribe((event) => {
        if (event.type === 'auth') setAuthProblem(true)
        // /st5: a tag that waited for the network and was held or refused comes back to the list.
        if (kind === 'receiving' && event.type === 'sent' && event.item.kind === 'scan') {
          const issue = issueOf(event.item)
          if (issue) setIssues((list) => (list.some((i) => i.id === issue.id) ? list : [issue, ...list]))
        }
        void refresh()
      })
      // Drafts left from a station this device no longer has (another account used it) are this
      // station's now, so "Line" shows this line and Konfirmasi sends them with this token.
      void created
        .moveDrafts({ id: station.id, line: station.line.code })
        .then(() => (closed ? undefined : refresh()))
      void created.flush({ force: true })
    })
    const timer = setInterval(() => void box?.flush(), 2000)
    const onOnline = () => void box?.flush({ force: true })
    window.addEventListener('online', onOnline)
    return () => {
      closed = true
      clearInterval(timer)
      window.removeEventListener('online', onOnline)
      box?.close()
      outbox.current = null
    }
  }, [token, station.id, station.line.code, kind])

  // Phone as scanner: a phone on /hp that chose this station sends what its camera reads; it is
  // handled exactly like a USB scan, so operator, qty and confirmation all stay on this screen.
  const onPhoneCode = useEffectEvent((code: RemoteCode) => {
    handleScan(code.code)
  })
  useEffect(
    () =>
      openRemoteStream(token, {
        onCode: (code) => onPhoneCode(code),
        onAuth: () => setAuthProblem(true),
      }),
    [token],
  )

  // Process cards: cached on the device so cards are read offline too.
  useEffect(() => {
    let stop = false
    const load = async () => {
      try {
        const fresh = await stationApi.cards(token)
        if (stop) return
        stationStore.saveCards(fresh)
        setCards(fresh)
      } catch {
        // offline: keep the cached cards
      }
    }
    void load()
    const timer = setInterval(() => void load(), CARDS_REFRESH_MS)
    return () => {
      stop = true
      clearInterval(timer)
    }
  }, [token])

  async function loadFlags() {
    try {
      const day = localDay()
      const [held, today, output, sent, line, capacity] = await Promise.all([
        stationApi.flags(token),
        receiving ? stationApi.receipts(token) : Promise.resolve(null),
        receiving ? readApi.outputDaily({ from: day, to: day }).catch(() => null) : Promise.resolve(null),
        receiving ? Promise.resolve(null) : stationApi.transfers(token).catch(() => null),
        receiving ? Promise.resolve(null) : stationApi.lineScans(token).catch(() => null),
        receiving ? readApi.capacity(day).catch(() => null) : Promise.resolve(null),
      ])
      setFlags(held)
      if (today) setReceipts(today)
      if (output) setTodayOutput(output.by_line)
      if (capacity) setTodayCapacity(capacity)
      if (sent) {
        setSentToSt5(mergeTransfers(new Map(), sent))
        setSentList(sent)
      }
      if (line) setLineScans(line.map(lineScanItem))
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) setAuthProblem(true)
      // offline: keep the list we have
    } finally {
      // Offline the first time too: stop the loading ring and show what there is.
      setServerLoaded(true)
    }
  }
  const refreshFlags = useEffectEvent(() => void loadFlags())
  useEffect(() => {
    const first = setTimeout(() => refreshFlags(), 0)
    const timer = setInterval(() => refreshFlags(), FLAGS_REFRESH_MS)
    return () => {
      clearTimeout(first)
      clearInterval(timer)
    }
  }, [token])

  // /st5: any receipt saved anywhere (another ST5 device, a correction), a held receipt decided
  // on another device, or a correction in Admin > Shipment refreshes the chart and lists.
  async function loadAccumulated() {
    const choice = outputChoice
    try {
      if (choice.key === 'range') {
        const data = await readApi.capacityRange(choice.from, choice.to)
        setRanged({ from: choice.from, to: choice.to, data })
      } else if (choice.key !== 'today') {
        setAccumulated(await readApi.capacityAccumulated(localDay()))
      }
      setPeriodProblem(null)
    } catch (e) {
      // offline: keep the numbers on screen; a refusal (a range too long) is said
      if (e instanceof ApiError) setPeriodProblem(e.message)
    }
  }
  const refreshAccumulated = useEffectEvent(() => void loadAccumulated())
  useEffect(() => {
    if (!accumulatedWanted) return
    const first = setTimeout(() => refreshAccumulated(), 0)
    const timer = setInterval(() => refreshAccumulated(), FLAGS_REFRESH_MS)
    return () => {
      clearTimeout(first)
      clearInterval(timer)
    }
  }, [accumulatedWanted, outputChoice.key, outputChoice.from, outputChoice.to])

  /** A period from the card's title: kept on the device, and the card opens to show it. */
  function chooseOutput(choice: St5Choice) {
    setOutputChoice(choice)
    setPeriodProblem(null)
    localStorage.setItem(ST5_PERIOD_KEY, JSON.stringify(choice))
    setOutputOpen(true)
  }
  // A week or a month is read again only when what it counts moves: a receipt saved at ST5 (not every
  // scan of every line), a receipt edited, Kapasitas line typed in.
  const accumulatedReload = useRef<ReturnType<typeof setTimeout> | null>(null)
  function scheduleAccumulated() {
    if (!accumulatedWanted) return
    if (accumulatedReload.current) clearTimeout(accumulatedReload.current)
    accumulatedReload.current = setTimeout(() => void loadAccumulated(), 2000)
  }

  const outputReload = useRef<ReturnType<typeof setTimeout> | null>(null)
  function scheduleFlags() {
    if (outputReload.current) clearTimeout(outputReload.current)
    outputReload.current = setTimeout(() => void loadFlags(), 800)
  }
  // Produksi: the line's change feed, so a scan confirmed on another computer of the line shows
  // in Daftar Produksi right away (and the 30 s refresh catches up when the feed is down).
  const outputStream = useEventStream(readApi.streamUrl(receiving ? null : station.line.code), {
    scan: (item) => {
      scheduleFlags()
      if (item.status === 'ACCEPTED' && item.process_code === station.process?.code) scheduleAccumulated()
    },
    change: (change) => {
      // transfer: the line sent goods (Kirim ke ST5) on another computer, so Daftar Produksi shows it.
      if (change.type === 'flag' || change.type === 'warehouse' || change.type === 'transfer') scheduleFlags()
      if (change.type === 'flag' || change.type === 'warehouse') scheduleAccumulated()
      // Manpower typed in on the screen Kapasitas line moves the capacity marks of the chart.
      if (receiving && change.type === 'master' && String(change.keys.what ?? '').startsWith('capacity')) {
        scheduleFlags()
        scheduleAccumulated()
      }
    },
    reconnect: () => {
      void loadFlags()
      if (accumulatedWanted) void loadAccumulated()
    },
  })

  /** Edit a confirmed scan (Daftar Produksi, or a row of tab Dikirim ke ST5): cancel, qty, other barcode. */
  function correctScan(item: ScanItem) {
    sheetHistory.open()
    setEditing({
      scanned: null,
      production: true,
      receipt: {
        scan_id: item.id,
        barcode: item.response?.product?.barcode ?? item.body.barcode,
        qty: item.response?.qty ?? item.body.qty ?? 0,
        at: item.body.scanned_at,
        action: item.body.action,
        // "LINKING - DEMO CREW CHUNKY PURE SNOW M/L": the process, then the job.
        product: [
          item.info?.process_label,
          [item.info?.style, item.info?.color, item.info?.size].filter(Boolean).join(' '),
        ]
          .filter(Boolean)
          .join(' - '),
      },
    })
  }

  /** Kirim ke ST5 (Daftar Produksi footer, or the KIRIM ST5 card): the pop-up lists every finished
   * row not sent yet, all ticked; scanning a product's barcode there sends its ticked rows. */
  function openSend() {
    const ready = produced
      .filter((item) => sendable(item) && leftToSend(item, sentToSt5) > 0)
      .sort((a, b) => a.body.scanned_at.localeCompare(b.body.scanned_at))
    if (ready.length === 0) {
      showToast({ tone: 'info', text: 'Belum ada barang yang selesai QC untuk dikirim ke ST5' })
      return
    }
    sheetHistory.open()
    setSendList(ready)
  }

  async function sendToSt5(items: TransferItem[]): Promise<boolean> {
    try {
      const sent = await stationApi.sendToSt5(token, items)
      // No toast: the pop-up says what went, and each sent row shows "Dikirim ke ST5" (or
      // "Dikirim 3 dari 4") in Daftar Produksi.
      setSentToSt5((now) => mergeTransfers(now, sent))
      // A fully sent scan sent again returns its last send: keep one row per send.
      setSentList((now) => [...now, ...sent.filter((t) => !now.some((n) => n.transfer_id === t.transfer_id))])
      return true
    } catch (e) {
      showToast({
        tone: 'error',
        text: 'Gagal kirim ke ST5',
        detail: e instanceof ApiError ? e.message : 'Tidak terhubung ke server, coba lagi',
      })
      return false
    }
  }

  async function resolveFlag(
    flag: Pick<FlagOut, 'scan_id' | 'barcode' | 'qty'>,
    decision: FlagDecision,
  ): Promise<string | null> {
    if (!operator && !receiving) return 'Scan kartu ID Karyawan dulu'
    try {
      await stationApi.resolveFlag(token, station.id, flag.scan_id, {
        decision,
        operator_badge: operator?.badge ?? null,
      })
    } catch (e) {
      if (e instanceof ApiError) {
        if (e.status === 401) setAuthProblem(true)
        return e.message
      }
      return 'Tidak terhubung ke server, coba lagi'
    }
    setFlags((current) => current.filter((f) => f.scan_id !== flag.scan_id))
    setIssues((list) => list.filter((i) => i.id !== flag.scan_id))
    // The product box and the problems of the tags still in the list use the new progress.
    if (receiving) void lookUp(flag.barcode)
    showToast({
      tone: 'info',
      text: decision === 'ACCEPT' ? `${flag.qty} pcs ${flag.barcode} diterima` : `Scan ${flag.barcode} dibuang`,
    })
    void loadFlags()
    return null
  }

  // Heartbeat: tells the dashboard this station is alive (and how many scans wait for the leader).
  async function sendHeartbeat() {
    const sentAt = Date.now()
    try {
      const res = await stationApi.heartbeat(token, station.id, {
        queue_length: pending,
        draft_count: drafts.length,
        operator_badge: operator?.badge ?? null,
        mode: slot.action,
        app_version: APP_VERSION,
      })
      syncClock(res.server_time, sentAt, Date.now())
      setOnline(true)
      setAuthProblem(false)
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) setAuthProblem(true)
      else setOnline(false)
    }
  }
  const beat = useEffectEvent(() => void sendHeartbeat())
  useEffect(() => {
    const first = setTimeout(() => beat(), 0)
    const timer = setInterval(() => beat(), station.settings.heartbeat_seconds * 1000)
    return () => {
      clearTimeout(first)
      clearInterval(timer)
    }
  }, [station.settings.heartbeat_seconds])
  useEffect(() => {
    const soon = setTimeout(() => beat(), 300)
    return () => clearTimeout(soon)
  }, [drafts.length, operator?.badge])

  // A new day: whoever is still logged in has to scan the NIK again (that LOGIN ends the pause).
  function dropYesterdaysOperator(): boolean {
    if (!operator || operator.day === localDay()) return false
    setOperator(null)
    setSlot(emptySlot())
    setOvernight(null)
    showToast({ tone: 'info', text: 'Hari baru: scan ID Karyawan untuk mulai' })
    return true
  }
  const checkDay = useEffectEvent(() => void dropYesterdaysOperator())
  useEffect(() => {
    const timer = setInterval(() => checkDay(), 60_000)
    return () => clearInterval(timer)
  }, [])

  // Keep the screen on while the kiosk page is open.
  useEffect(() => {
    let lock: WakeLockSentinel | null = null
    const request = () => {
      if (document.visibilityState === 'visible' && 'wakeLock' in navigator) {
        navigator.wakeLock.request('screen').then((l) => (lock = l)).catch(() => undefined)
      }
    }
    request()
    document.addEventListener('visibilitychange', request)
    return () => {
      document.removeEventListener('visibilitychange', request)
      void lock?.release()
    }
  }, [])

  useEffect(() => {
    if (!overlay) return
    const timer = setTimeout(() => setOverlay(null), 4000)
    return () => clearTimeout(timer)
  }, [overlay])


  function setOperator(value: StoredOperator | null) {
    stationStore.saveOperator(value)
    setOperatorState(value)
  }

  function queueOperatorEvent(kind: 'LOGIN' | 'LOGOUT', badge: string, at: string): string {
    const eventId = newScanId()
    const box = outbox.current
    if (box) {
      void box
        .add(operatorItem({ event_id: eventId, kind, operator_badge: badge, at }))
        .then(() => box.flush({ force: true }))
    }
    return eventId
  }

  /** The scan in the boxes as a draft (body and what the list shows), or null while it is not complete. */
  function draftOf(current: Slot, st: SlotStatus, op: StoredOperator | null): { body: ScanRequest; info: DraftInfo } | null {
    if (!op || !st.ready || !st.process || !current.barcode || !current.action) return null
    const product = current.lookup?.state === 'found' ? current.lookup.data.product : null
    // A job of another line the leader said Ya to: the scan carries it, so the server logs it.
    const planned = product ? otherLine(product, station.line.code) : null
    const otherOk = planned !== null && otherLineOk.current.has(`${localDay()}|${current.barcode}`)
    return {
      body: {
          ...(otherOk ? { other_line_ok: true } : {}),
          scan_id: newScanId(),
          barcode: current.barcode,
          station_id: station.id,
          action: current.action,
          qty: st.qty,
          process_card: current.card?.code ?? null,
          process_code: st.process.code,
          scanned_at: current.scannedAt ?? serverNowIso(),
          operator_badge: op.badge,
        },
      info: {
          operator_name: op.nickname ?? op.name,
          style: product?.style ?? null,
          color: product?.color ?? null,
          size: product?.size ?? null,
          so_number: product?.so_number ?? null,
          account: product?.account ?? null,
          line_code: product?.line_code ?? null,
          product_type: product?.product_type ?? null,
          product_qty: product?.qty ?? null,
          // The worker's open MULAI on the server: its − / + follows their MULAI drafts (draftMax).
          ...(current.action === 'SELESAI' && product && !isRepair(current.card) && current.lookup?.state === 'found'
            ? { own_open: ownOpen(current.lookup.data, st.process.code, st.process.part, op.badge) }
            : {}),
          process_label: st.process.label,
          part: st.process.part,
          started_at: current.action === 'SELESAI' ? openedAt(current, st.process.code, st.process.part, op.badge) : null,
          ...(otherOk ? { planned_line: planned, worked_line: station.line.code } : {}),
        },
    }
  }

  /** The scan being built goes into Baru di-scan (only when it is complete). */
  async function addDraft(current: Slot, st: SlotStatus, op: StoredOperator | null): Promise<boolean> {
    const box = outbox.current
    const draft = draftOf(current, st, op)
    if (!box || !draft) return false
    await box.add(scanItem(draft.body, draft.info), { draft: true })
    draftAdded({ id: draft.body.scan_id, barcode: draft.body.barcode })
    return true
  }

  /** Before the slot is replaced (next barcode, other worker, PULANG): keep it if complete.
   * True when it was added to the list. */
  async function settleSlot(): Promise<boolean> {
    if (!slot.barcode) return false
    if (await addDraft(slot, status, operator)) {
      showToast({ tone: 'info', text: `Masuk ke Menunggu Konfirmasi: ${slot.barcode}` })
      return true
    }
    showToast({ tone: 'warn', text: `Scan ${slot.barcode} belum lengkap, tidak dicatat` })
    return false
  }

  // No Simpan: once worker, process, MULAI/SELESAI and product are scanned (and the product is
  // known, and another line's job was answered), the scan goes into Baru di-scan by itself and the
  // next scan starts again from the worker's ID card. The qty is what is left; the leader can change
  // it there before Konfirmasi. The ref keeps it from being added twice.
  const autoAdding = useRef(false)
  useEffect(() => {
    if (receiving || edit || otherLineAsk || autoAdding.current) return
    if (!status.ready || slot.lookup?.state === 'loading') return
    autoAdding.current = true
    const current = slot
    void (async () => {
      try {
        if (!(await addDraft(current, status, operator))) return
        finishScan()
        const product = current.lookup?.state === 'found' ? current.lookup.data.product : null
        // A SELESAI no MULAI covers goes in too; the note says its minutes are not counted.
        showToast({
          tone: status.note ? 'warn' : 'info',
          text: `Masuk ke Menunggu Konfirmasi: ${product?.style ?? current.barcode}`,
          detail: status.note
            ? `${status.note}. Scan berikutnya mulai dari kartu ID Karyawan.`
            : 'Scan berikutnya mulai dari kartu ID Karyawan.',
        })
      } finally {
        autoAdding.current = false
      }
    })()
  })

  /** Edit in Baru di-scan: the draft goes back into the boxes (what was on screen is kept aside),
   * and scanning a code again replaces that part. */
  function startEdit(id: string) {
    const item = drafts.find((d) => d.id === id)
    if (!item || edit) return
    const body = item.body
    const card =
      (body.process_card ? cardMap.get(normalizeCard(body.process_card)) : undefined) ??
      cards.find((c) => c.process_code === body.process_code && (c.part ?? null) === (item.info?.part ?? null)) ?? {
        code: body.process_card ?? body.process_code ?? '',
        process_code: body.process_code ?? '',
        process_name: item.info?.process_label ?? body.process_code ?? '',
        part: item.info?.part ?? null,
      }
    setEdit({ id, original: item, stash: { slot, operator } })
    setOperatorState({
      badge: body.operator_badge ?? '',
      name: item.info?.operator_name ?? null,
      nickname: null,
      day: localDay(),
    })
    setOvernight(null)
    setSlot({
      barcode: body.barcode,
      scannedAt: body.scanned_at,
      lookup: { state: 'loading' },
      action: body.action,
      card,
      qty: body.qty ?? null,
    })
    lastProduct.current = null
    void lookUp(body.barcode)
  }

  // While editing, every complete state of the boxes is written to the draft right away (it keeps
  // its place in the list); what the leader filled in before (SO, Jam Mulai) stays while it still fits.
  useEffect(() => {
    if (!edit || otherLineAsk || !status.ready || slot.lookup?.state === 'loading') return
    const draft = draftOf({ ...slot, scannedAt: edit.original.body.scanned_at }, status, operator)
    const now = drafts.find((d) => d.id === edit.id)
    if (!draft || !now) return
    const before = edit.original.body
    const sameJob = draft.body.barcode === before.barcode
    const sameWork =
      sameJob &&
      draft.body.process_code === before.process_code &&
      draft.body.action === before.action &&
      draft.body.operator_badge === before.operator_badge
    const body: ScanRequest = {
      ...draft.body,
      ...(sameJob && before.so_number ? { so_number: before.so_number } : {}),
      ...(sameWork && before.started_at ? { started_at: before.started_at } : {}),
    }
    const changed =
      JSON.stringify({ ...body, scan_id: '' }) !== JSON.stringify({ ...now.body, scan_id: '' }) ||
      JSON.stringify(draft.info) !== JSON.stringify(now.info ?? null)
    if (changed) void outbox.current?.replaceDraft(edit.id, body, draft.info)
  })

  /** − / + on a draft in Menunggu Konfirmasi. A MULAI lowered below its SELESAI takes the SELESAI down
   * with it; a MULAI raised leaves it (the user, 2026-12-18). */
  async function changeDraftQty(id: string, qty: number | null) {
    const box = outbox.current
    if (!box) return
    await box.updateDraft(id, { qty })
    await followMulai(id)
  }

  /** The SELESAI drafts above what the changed MULAI draft now starts come down to it. */
  async function followMulai(id: string) {
    const box = outbox.current
    if (!box) return
    const current = await box.drafts()
    const changed = current.find((item) => item.id === id)
    if (!changed) return
    for (const [selesai, qty] of followStart(changed, current)) await box.updateDraft(selesai, { qty })
  }

  /** Selesai (keep the changes) or Batal (the draft as it was): the boxes show what was there before. */
  async function endEdit(keep: boolean) {
    const current = edit
    if (!current) return
    if (!keep) await outbox.current?.replaceDraft(current.id, current.original.body, current.original.info)
    else await followMulai(current.id)
    setEdit(null)
    setSlot(current.stash.slot)
    setOperatorState(current.stash.operator)
    lastProduct.current = null
    showToast({ tone: 'info', text: keep ? 'Perubahan disimpan di Menunggu Konfirmasi' : 'Edit dibatalkan' })
  }

  /** While editing: another worker's ID card replaces the worker of this draft (no LOGIN/LOGOUT:
   * nobody arrives or leaves the station). */
  async function editOperator(badge: string) {
    let name: string | null = null
    let nickname: string | null = null
    try {
      const found = await stationApi.operatorByBadge(token, badge)
      name = found.name
      nickname = found.nickname
    } catch (e) {
      if (e instanceof ApiError && e.status === 404) {
        showToast({ tone: 'error', text: `ID Karyawan ${badge} tidak terdaftar` })
        return
      }
      if (e instanceof ApiError && e.status === 401) setAuthProblem(true)
    }
    setOperatorState({ badge, name, nickname, day: localDay() })
  }

  /** A scan went into the leader's list: the next one starts again from the worker's ID card
   * (ID Karyawan → proses → MULAI/SELESAI → produk), every time. */
  function finishScan() {
    if (operator) {
      const name = operator.nickname ?? operator.name ?? `ID Karyawan ${operator.badge}`
      finished.current = { badge: operator.badge, name, day: operator.day }
    }
    setOperator(null)
    setOvernight(null)
    setSlot(emptySlot())
  }

  async function lookUp(barcode: string): Promise<Lookup> {
    setLookups((m) => (m.get(barcode) === 'loading' ? m : new Map(m).set(barcode, 'loading')))
    let lookup: Lookup
    try {
      lookup = { state: 'found', data: await stationApi.product(token, barcode) }
      setOnline(true)
    } catch (e) {
      if (e instanceof ApiError && e.status === 404) lookup = { state: 'missing' }
      else {
        if (e instanceof ApiError && e.status === 401) setAuthProblem(true)
        else if (!(e instanceof ApiError)) setOnline(false)
        lookup = { state: 'offline' }
      }
    }
    // A UPC used by exactly one kanban job comes back as that job: keep its kanban barcode.
    const kanban = lookup.state === 'found' ? lookup.data.product.barcode : barcode
    setSlot((current) => (current.barcode === barcode ? { ...current, barcode: kanban, lookup } : current))
    const known: ReceivingLookup = lookup.state === 'found' ? lookup.data : lookup.state === 'missing' ? 'missing' : 'offline'
    setLookups((m) => new Map(m).set(barcode, known))
    if (!receiving && lookup.state === 'found') {
      const product = lookup.data.product
      const planned = otherLine(product, station.line.code)
      if (planned && !otherLineOk.current.has(`${localDay()}|${kanban}`)) {
        sheetHistory.open()
        setOtherLineAsk({
          barcode: kanban,
          planned,
          line: station.line.code,
          product: [product.style, product.color, product.size].filter(Boolean).join(' '),
          so: product.so_number,
        })
      }
    }
    return lookup
  }

  /** The leader's answer on a job of another line: Ya keeps the product, Batal clears it. */
  function answerOtherLine(yes: boolean) {
    const ask = otherLineAsk
    setOtherLineAsk(null)
    if (!ask) return
    if (yes) {
      otherLineOk.current.add(`${localDay()}|${ask.barcode}`)
      return
    }
    setSlot((s) => (s.barcode === ask.barcode ? clearPart(s, 'barcode') : s))
    lastProduct.current = null
    showToast({ tone: 'info', text: 'Produk tidak dikerjakan', detail: `Produk line ${ask.planned} dibatalkan dari scan ini` })
  }

  /** /st5: a tag scan takes what the job has left on the kanban (receiveQty: 5 pcs → 5; 2 received →
   * 3; the user, 2026-12-18). It goes into "Daftar terima" (a draft on this device) with its problem,
   * if any; "Simpan" sends the list once every problem is solved. A job received before is counted
   * straight away (repeat_ok), not held for Terima. */
  async function receiveTag(barcode: string) {
    const box = outbox.current
    if (!box) return
    const now = Date.now()
    const last = lastProduct.current
    if (last && last.code === barcode && now - last.at < PIECE_DOUBLE_READ_MS) return
    lastProduct.current = { code: barcode, at: now }
    const at = serverNowIso()
    // The product box shows the tag just scanned (details and progress).
    setSlot({
      ...emptySlot(),
      barcode,
      scannedAt: at,
      lookup: { state: 'loading' },
      action: 'SELESAI',
      card: receivingCard,
    })
    const looked = lookUp(barcode)
    const add = async () => {
      const lookup = await looked
      const qty = receiveQty(lookup.state === 'found' ? lookup.data : null, barcode, await box.drafts())
      const scanId = newScanId()
      await box.add(
        scanItem({
          scan_id: scanId,
          barcode,
          station_id: station.id,
          action: 'SELESAI',
          qty,
          repeat_ok: true,
          process_card: receivingCard?.code || null,
          process_code: receivingCard?.process_code ?? station.process?.code ?? null,
          scanned_at: at,
          operator_badge: null,
        }),
        { draft: true },
      )
      draftAdded({ id: scanId, barcode })
    }
    const next = receiveChain.current.then(add, add)
    receiveChain.current = next.catch(() => undefined)
    await next
  }

  /** /st5 "Simpan": send every tag in the list at once. Held or refused ones come back to the list. */
  async function saveReceiving() {
    const box = outbox.current
    if (!box || drafts.length === 0) return
    setStoring(true)
    const ids = drafts.map((d) => d.id)
    const codes = [...new Set(drafts.map((d) => d.body.barcode))]
    await box.confirm(ids, serverNowIso())
    void box.flush({ force: true })
    const answers = await Promise.all(ids.map((id) => box.waitFor(id, WAIT_FOR_ANSWER_MS)))
    setStoring(false)
    const found = answers.flatMap((a) => {
      const issue = a?.kind === 'scan' ? issueOf(a) : null
      return issue ? [issue] : []
    })
    if (found.length) setIssues((list) => [...found.filter((f) => !list.some((i) => i.id === f.id)), ...list])
    const saved = answers.filter((a) => a?.kind === 'scan' && a.response?.result === 'OK').length
    const waiting = answers.filter((a) => !a).length
    showToast(
      waiting
        ? { tone: 'warn', text: `${waiting} scan belum terkirim: tersimpan di perangkat, dikirim saat jaringan kembali` }
        : found.length
          ? { tone: 'warn', text: `${saved} disimpan, ${found.length} perlu dicek` }
          : { tone: 'info', text: `${saved} pcs disimpan` },
    )
    void loadFlags()
    for (const code of codes) void lookUp(code)
  }

  /** /st5 Terima: a repeated tag is another piece (a draft gets repeat_ok; a held one is accepted). */
  async function acceptRow(row: ReceivingRow): Promise<string | null> {
    if (row.kind === 'draft') {
      await outbox.current?.updateDraft(row.id, { repeat_ok: true })
      return null
    }
    return resolveFlag({ scan_id: row.id, barcode: row.barcode, qty: row.qty }, 'ACCEPT')
  }

  /** /st5 Buang / Hapus / Tutup: drop a draft, discard a held tag, or close a refused one. */
  async function discardRow(row: ReceivingRow): Promise<string | null> {
    if (row.kind === 'draft') {
      await outbox.current?.removeDraft(row.id)
      return null
    }
    if (row.kind === 'rejected') {
      setIssues((list) => list.filter((i) => i.id !== row.id))
      return null
    }
    return resolveFlag({ scan_id: row.id, barcode: row.barcode, qty: row.qty }, 'DISCARD')
  }

  /** /st5 Hapus (N): every ticked row leaves as its own button would take it (drafts removed, held
   * tags discarded, refused notes closed), one after another; one toast says how it went. */
  async function discardMany(rows: ReceivingRow[]) {
    const errors: string[] = []
    for (const row of rows) {
      const error = await discardRow(row)
      if (error) errors.push(error)
    }
    const done = rows.length - errors.length
    showToast(
      errors.length
        ? { tone: 'error', text: `${done} dari ${rows.length} baris dihapus`, detail: errors[0] }
        : { tone: 'info', text: `${rows.length} baris dihapus dari Daftar terima` },
    )
  }

  /** /st5 Hapus / Buang: asked first (RemoveSheet); Tutup on a refused tag only closes a note. */
  function askDiscard(row: ReceivingRow): Promise<string | null> {
    if (row.kind === 'rejected') return discardRow(row)
    return new Promise((answer) => {
      sheetHistory.open()
      setRemoving({ row, answer })
    })
  }

  async function startProduct(barcode: string) {
    const now = Date.now()
    const last = lastProduct.current
    if (last && last.code === barcode && now - last.at < station.settings.debounce_seconds * 1000) {
      showToast({ tone: 'warn', text: 'Scan ganda diabaikan' })
      return
    }
    lastProduct.current = { code: barcode, at: now }
    // The product is scanned last: the process card and MULAI/SELESAI already in the boxes belong
    // to it. A complete scan still on screen (its product was loading) goes into the list first;
    // this barcode then belongs to the next scan, which starts with the worker's ID card.
    if (slot.barcode && (await addDraft(slot, status, operator))) {
      showToast({ tone: 'info', text: `Masuk ke Menunggu Konfirmasi: ${slot.barcode}` })
      finishScan()
      lastProduct.current = null
      showToast({ tone: 'warn', text: 'Scan sebelumnya sudah masuk daftar. Scan kartu ID Karyawan dulu.' })
      return
    }
    // Otherwise a wrong product is simply replaced; the card and MULAI/SELESAI stay.
    setSlot({ ...slot, barcode, scannedAt: serverNowIso(), lookup: { state: 'loading' }, qty: null })
    void lookUp(barcode)
  }

  async function switchOperator(badge: string) {
    // Same worker's card again: nothing changes. No toast for a worker's card (the Karyawan box
    // shows who is in); only problems are told.
    if (operator?.badge === badge) return
    let name: string | null = null
    let nickname: string | null = null
    try {
      const found = await stationApi.operatorByBadge(token, badge)
      name = found.name
      nickname = found.nickname
    } catch (e) {
      if (e instanceof ApiError && e.status === 404) {
        showToast({ tone: 'error', text: `ID Karyawan ${badge} tidak terdaftar` })
        return
      }
      if (e instanceof ApiError && e.status === 401) {
        setAuthProblem(true)
        return
      }
      // Offline: accept the badge now, the server checks it when the scans arrive.
    }
    const at = serverNowIso()
    // The worker of the last finished scan scans their card again: same session, no new LOGIN.
    const previous = finished.current
    finished.current = null
    const resumed = previous !== null && previous.badge === badge && previous.day === localDay()
    if (operator) {
      // Another worker takes over: the previous one's scan is kept only if it was complete.
      await settleSlot()
      queueOperatorEvent('LOGOUT', operator.badge, at)
      setSlot(emptySlot())
    } else if (previous && !resumed) {
      // Someone else follows a finished scan: the previous worker leaves the station now.
      queueOperatorEvent('LOGOUT', previous.badge, at)
    }
    // Nobody logged in (start, or "Scan ulang" on a wrong ID card): the scan in progress is theirs.
    setOperator({ badge, name, nickname, day: localDay() })
    setOvernight(null)
    if (!name) showToast({ tone: 'warn', text: `ID Karyawan ${badge} dipakai. Nama dicek saat online.` })
    if (resumed) return
    const eventId = queueOperatorEvent('LOGIN', badge, at)
    const answer = await outbox.current?.waitFor(eventId, WAIT_FOR_ANSWER_MS)
    if (answer?.kind === 'operator' && answer.response) {
      const lots = answer.response.open_lots.filter((lot) => lot.started_before_today)
      if (lots.length > 0) {
        setOvernight({ lots, at })
      }
    }
  }

  /** "Scan ulang" on the operator box (wrong ID card): log them out but keep the scan in progress,
   * so the right operator's ID card picks it up. */
  function rescanOperator() {
    if (!operator) return
    if (edit) {
      setOperatorState(null)
      showToast({ tone: 'info', text: 'Scan ulang kartu ID Karyawan' })
      return
    }
    queueOperatorEvent('LOGOUT', operator.badge, serverNowIso())
    setOperator(null)
    setOvernight(null)
    showToast({ tone: 'info', text: 'Scan ulang kartu ID Karyawan' })
  }

  async function endShift() {
    if (!operator) {
      // PULANG right after a finished scan: that worker goes home.
      const previous = finished.current
      finished.current = null
      if (!previous) return
      queueOperatorEvent('LOGOUT', previous.badge, serverNowIso())
      setOvernight(null)
      showToast({ tone: 'info', text: `${previous.name} pulang. Pekerjaan yang belum selesai dijeda sampai besok.` })
      return
    }
    await settleSlot()
    queueOperatorEvent('LOGOUT', operator.badge, serverNowIso())
    const who = operator.nickname ?? operator.name ?? `ID Karyawan ${operator.badge}`
    setOperator(null)
    setSlot(emptySlot())
    setOvernight(null)
    showToast({ tone: 'info', text: `${who} pulang. Pekerjaan yang belum selesai dijeda sampai besok.` })
  }

  function setAction(action: Action) {
    if (station.default_action && action !== station.default_action) {
      showToast({ tone: 'error', text: `Stasiun ini hanya mencatat ${station.default_action}` })
      return
    }
    setSlot((s) => ({ ...s, action, qty: null }))
  }

  function setCard(card: CardOut | null) {
    setSlot((s) => ({ ...s, card, qty: null }))
  }

  /** Konfirmasi pressed: a ready scan on screen joins the list first. A scan without an SO cannot
   * be confirmed: the leader fills it in (CompleteSheet, where a SELESAI without Jam Mulai may get
   * one too), then the yes/no pop-up asks as usual. */
  async function startConfirm() {
    const box = outbox.current
    if (!box || confirming) return
    if (slot.barcode && status.ready && (await addDraft(slot, status, operator))) finishScan()
    const current = await box.drafts()
    // Each product as the server has it now (another computer may have scanned it meanwhile); a
    // product that cannot be read (offline) is left to the server.
    const barcodes = [...new Set(current.map((item) => item.body.barcode))]
    const read = await Promise.all(
      barcodes.map((code) => stationApi.product(token, code).then((data) => [code, data] as const, () => null)),
    )
    const lookups = new Map(read.filter((entry) => entry !== null))
    setDraftLookups(lookups)
    const unsent = (await box.recent(KEEP_SENT)).filter((item) => item.state === 'pending')
    const problems = draftProblems(current, unsent, lookups, station)
    sheetHistory.open()
    // One draft the server would refuse holds them all back (the user, 2026-12-18).
    if (problems.size > 0) {
      setBlocked([...problems.keys()])
      return
    }
    setConfirmIds(current.map((item) => item.id))
    const all = [...produced, ...current]
    const gaps = current
      .map((item) => ({ item, need: missing(item), start: workTimes(item, all).start }))
      .filter((gap) => gap.need.length > 0)
    if (gaps.length > 0) {
      setCompleting(gaps)
    } else {
      setAsking(true)
    }
  }

  async function saveCompleted(values: Record<string, Filled>) {
    const box = outbox.current
    if (!box) return
    for (const [id, change] of Object.entries(values)) await box.updateDraft(id, change)
    setCompleting(null)
    setAsking(true)
  }

  /** Konfirmasi in Daftar Produksi: the leader confirms every draft at once (a ready scan on
   * screen is added first), no pop-up. The rows stay in the list, marked as confirmed. */
  async function confirmAll(checked: string[]) {
    const box = outbox.current
    if (!box || confirming) return
    setConfirming(true)
    try {
      // Only the drafts Konfirmasi checked (still drafts): one it found a problem with stays.
      const ids = (await box.drafts()).map((d) => d.id).filter((id) => checked.includes(id))
      if (ids.length === 0) return
      await box.confirm(ids, serverNowIso())
      void box.flush({ force: true })
      const answers = await Promise.all(ids.map((id) => box.waitFor(id, WAIT_FOR_ANSWER_MS)))
      const scans = answers.filter((a): a is ScanItem => a?.kind === 'scan')
      const rejected = scans.filter((a) => a.state === 'failed' || a.response?.result === 'REJECTED')
      // The leader already said Ya to another line's job: no toast for that note.
      const notes = (a: ScanItem) => (a.response?.warnings ?? []).filter((w) => w.code !== 'OTHER_LINE')
      const warned = scans.filter((a) => notes(a).length)
      const waiting = ids.length - scans.length
      // One error toast per rejected scan, with the server's reason (e.g. OVER_QTY's text).
      for (const item of rejected) {
        const reason = item.state === 'failed' ? (item.error ?? 'Tidak terkirim') : (item.response?.reason ?? 'Ditolak')
        showToast({
          tone: 'error',
          text: `Scan ditolak: ${item.body.barcode}`,
          detail: `${item.body.action} ${processName(item)}. ${reason}`,
        })
      }
      for (const item of warned) {
        showToast({
          tone: 'warn',
          text: `Catatan: ${item.body.barcode}`,
          detail: notes(item).map((w) => w.message).join('. '),
        })
      }
      const accepted = ids.length - rejected.length - waiting
      if (accepted > 0) showToast({ tone: 'success', text: `${accepted} scan dikonfirmasi` })
      if (waiting > 0) {
        showToast({ tone: 'warn', text: `${waiting} scan dikonfirmasi, dikirim saat jaringan kembali` })
      }
    } finally {
      setConfirming(false)
    }
  }

  /** "Scan ulang" on a box: clear that part only; the next scan of that kind fills it again. */
  function rescan(part: SlotPart) {
    // The same barcode may be scanned again right away (no "Scan ganda diabaikan").
    if (part === 'barcode') lastProduct.current = null
    setSlot((s) => clearPart(s, part))
    showToast({
      tone: 'info',
      text: { barcode: 'Scan ulang barcode produk', card: 'Scan ulang kartu proses', action: 'Scan ulang MULAI atau SELESAI' }[part],
    })
  }

  /** One handler for every code, from the HID scanner or a phone on /hp. */
  function handleScan(raw: string) {
    if (editing) {
      // While a saved receipt is being edited, a product tag fills in "Ganti barcode"; on a production
      // scan an ID card fills in "Ganti pekerja" and a process card "Ganti proses".
      const code = classifyScan(raw, cardMap)
      if (code.kind === 'product') {
        setEditing({ ...editing, scanned: code.barcode })
      } else if (code.kind === 'operator' && editing.production) {
        setEditing({ ...editing, worker: code.badge })
      } else if (code.kind === 'card' && editing.production) {
        setEditing({ ...editing, card: code.code })
      }
      return
    }
    if (asking || completing || otherLineAsk || removing || removingDraft || removingMany) {
      showToast({ tone: 'warn', text: 'Tutup layar konfirmasi dulu sebelum scan' })
      return
    }
    if (sentDetail) {
      // Detail of a send is only to read: a scan means the leader is back at work, so it closes and the
      // code is handled as usual.
      sheetHistory.close()
      setSentDetail(null)
    }
    if (sendList) {
      // Kirim Barang ke ST5 is open: only a product barcode means something here (it sends that product).
      const code = classifyScan(raw, cardMap)
      if (code.kind === 'product') {
        const barcode = code.barcode
        setSendScan((now) => ({ barcode, n: (now?.n ?? 0) + 1 }))
      } else showToast({ tone: 'warn', text: 'Scan barcode produk yang mau dikirim, atau tekan Batal' })
      return
    }
    if (edit && !receiving) {
      // Edit in Baru di-scan: the code scanned replaces that part of the draft.
      const code = classifyScan(raw, cardMap)
      if (code.kind === 'send') {
        showToast({ tone: 'warn', text: 'Selesaikan edit dulu (Selesai atau Batal)' })
        return
      }
      if (code.kind === 'invalid') {
        setOverlay({ tone: 'reject', title: 'Kode tidak dikenali', lines: [], barcode: code.raw, product: null })
        return
      }
      if (code.kind === 'operator') return void editOperator(code.badge)
      if (code.kind === 'logout') {
        showToast({ tone: 'warn', text: 'Selesaikan edit dulu (Selesai atau Batal)' })
        return
      }
      if (code.kind === 'action') return setAction(code.action)
      if (code.kind === 'card') {
        if (!code.card) {
          showToast({ tone: 'error', text: `Kartu proses ${code.code} tidak dikenal` })
          return
        }
        return setCard(code.card)
      }
      setSlot({ ...slot, barcode: code.barcode, lookup: { state: 'loading' }, qty: null })
      void lookUp(code.barcode)
      return
    }
    const current = dropYesterdaysOperator() ? null : operator
    const scanned = classifyScan(raw, cardMap)
    if (scanned.kind === 'invalid') {
      setOverlay({ tone: 'reject', title: 'Kode tidak dikenali', lines: [], barcode: scanned.raw, product: null })
      return
    }
    if (receiving) {
      // /st5: only product tags; ID cards, process cards and MULAI/SELESAI are not needed there.
      if (scanned.kind === 'product') return void receiveTag(scanned.barcode)
      showToast({ tone: 'info', text: 'Di Penerimaan ST5 cukup scan tag barang' })
      return
    }
    // KIRIM ST5 outside the pop-up opens it (the leader's card; no ID card needed).
    if (scanned.kind === 'send') return openSend()
    if (scanned.kind === 'operator') return void switchOperator(scanned.badge)
    if (scanned.kind === 'logout') return void endShift()
    if (!current) {
      showToast({ tone: 'error', text: 'Scan kartu ID Karyawan dulu' })
      return
    }
    setOvernight(null)
    if (scanned.kind === 'action') return setAction(scanned.action)
    if (scanned.kind === 'card') {
      if (!scanned.card) {
        showToast({ tone: 'error', text: `Kartu proses ${scanned.code} tidak dikenal` })
        return
      }
      return setCard(scanned.card)
    }
    void startProduct(scanned.barcode)
  }
  useScanner(handleScan)

  // The demo bar (staging / make dev-demo) scans into this kiosk like a scanner, so its scans wait in
  // Menunggu Konfirmasi / Daftar terima as real ones do (lib/demoKiosk.ts). A virtual scan of the same
  // product again is meant: no "Scan ganda diabaikan".
  const onDemoScan = useEffectEvent((code: string) => {
    lastProduct.current = null
    handleScan(code)
  })
  const demoState = useEffectEvent(() => ({
    badge: operator?.badge ?? null,
    card: slot.card?.code ?? null,
    action: slot.action ?? null,
  }))
  const onDemoMark = useEffectEvent(async (id: string, qty: number) => {
    if (receiving) await outbox.current?.updateDraft(id, { qty })
    else await changeDraftQty(id, qty)
    await outbox.current?.updateDraft(id, { demo: true })
  })
  useEffect(
    () =>
      registerKiosk({
        kind: receiving ? 'receiving' : 'production',
        line: station.line.code,
        scan: (code) => onDemoScan(code),
        state: () => demoState(),
        mark: (id, qty) => onDemoMark(id, qty),
      }),
    [receiving, station.line.code],
  )

  // /st5 "Baru di-scan": the drafts with their problems, the tags held or refused after Simpan, and
  // held tags from before (another session, or before a reload). Newest first.
  const receivingRows = useMemo<ReceivingRow[]>(() => {
    if (!receiving) return []
    const problems = receivingProblems(drafts, lookups)
    const productOf = (code: string, d?: ScanItem): ReceivingRow['product'] => {
      const known = lookups.get(code)
      if (known && typeof known !== 'string') {
        const p = known.product
        return {
          so: p.so_number,
          style: p.style,
          color: p.color,
          size: p.size,
          qty: p.qty,
          status: p.status_text,
          photo: p.image_thumb_url ?? null,
          stock: p.stock ?? null,
          shipping: p.shipping ?? null,
          est: p.est_shipment ?? null,
        }
      }
      return d?.info
        ? {
            so: d.info.so_number ?? null,
            style: d.info.style,
            color: d.info.color,
            size: d.info.size,
            qty: d.info.product_qty ?? 0,
            status: null,
          }
        : null
    }
    const draftRows: ReceivingRow[] = drafts.map((d) => {
      const check = problems.get(d.id)
      const known = lookups.get(d.body.barcode)
      return {
        id: d.id,
        barcode: d.body.barcode,
        at: d.body.scanned_at,
        qty: d.body.qty ?? 1,
        product: productOf(d.body.barcode, d),
        kind: 'draft',
        problem: check?.problem ?? null,
        // Every /st5 tag carries repeat_ok (counted at once): the note only where the job really was
        // received before or is earlier in this list.
        confirmed: d.body.repeat_ok === true && ((check?.received ?? 0) > 0 || (check?.earlier ?? 0) > 0),
        reason: null,
        kanban: known && typeof known !== 'string' ? known.product.barcode : null,
        received: check?.received ?? null,
        total: check?.total ?? null,
        earlier: check?.earlier ?? 0,
        max: check?.max ?? null,
        unsent: check?.unsent ?? false,
        sent: check?.sent ?? null,
      }
    })
    const issueRows: ReceivingRow[] = issues.map((i) => ({
      ...i,
      problem: null,
      confirmed: false,
      kanban: i.barcode,
      earlier: 0,
      max: null,
    }))
    const seen = new Set(issues.map((i) => i.id))
    const older: ReceivingRow[] = flags
      .filter((f) => !seen.has(f.scan_id))
      .map((f) => ({
        id: f.scan_id,
        barcode: f.barcode,
        at: f.scanned_at,
        qty: f.qty,
        product: {
          so: f.product.so_number,
          style: f.product.style,
          color: f.product.color,
          size: f.product.size,
          qty: f.product.qty,
          status: f.product.status_text,
          photo: f.product.image_thumb_url ?? null,
          stock: f.product.stock ?? null,
          shipping: f.product.shipping ?? null,
          est: f.product.est_shipment ?? null,
        },
        kind: 'held',
        problem: null,
        confirmed: false,
        reason: f.reason,
        kanban: f.barcode,
        received: f.product.steps.at(-1)?.finished_qty ?? 0,
        total: f.product.qty,
        earlier: 0,
        max: null,
      }))
    return [...draftRows, ...issueRows, ...older].sort((a, b) => b.at.localeCompare(a.at))
  }, [receiving, drafts, lookups, issues, flags])

  // /st5: pieces of the product in the box still waiting in "Baru di-scan" (a UPC counts as its job).
  const pendingPieces = useMemo(() => {
    if (!receiving || !slot.barcode) return 0
    const kanbanOf = (code: string) => {
      const known = lookups.get(code)
      return known && typeof known !== 'string' ? known.product.barcode : code
    }
    return drafts
      .filter((d) => d.body.barcode === slot.barcode || kanbanOf(d.body.barcode) === slot.barcode)
      .reduce((sum, d) => sum + (d.body.qty ?? 1), 0)
  }, [receiving, slot.barcode, drafts, lookups])

  // /st5: saved rows of a barcode with a problem in "Baru di-scan" are marked in "Sudah disimpan":
  // over the kanban qty (red) wins over a repeat to decide (yellow).
  const decideBarcodes = useMemo(() => {
    const marks = new Map<string, 'repeat' | 'over'>()
    for (const r of receivingRows) {
      const mark = r.problem?.kind === 'over' ? 'over' : r.kind === 'held' || r.problem?.kind === 'repeat' ? 'repeat' : null
      if (!mark) continue
      for (const code of r.kanban ? [r.barcode, r.kanban] : [r.barcode]) {
        if (marks.get(code) !== 'over') marks.set(code, mark)
      }
    }
    return marks
  }, [receivingRows])

  // /st5: tags left in the list from before a reload get their product looked up again.
  const unknownCodes = receiving ? [...new Set(drafts.map((d) => d.body.barcode))].filter((c) => !lookups.has(c)) : []
  const lookUpUnknown = useEffectEvent(() => {
    for (const code of unknownCodes) void lookUp(code)
  })
  const unknownKey = unknownCodes.join('|')
  useEffect(() => {
    if (!unknownKey) return
    const soon = setTimeout(() => lookUpUnknown(), 0)
    return () => clearTimeout(soon)
  }, [unknownKey])

  // /st5: the Excel "ST 5" chart: every line of Kapasitas line (VERA … DEV) with its capacity, actual
  // and variance; the receipts alone while Kapasitas line cannot be read. Another period: its sums.
  const outputKey = outputChoice.key
  const period =
    outputKey === 'today'
      ? null
      : outputKey === 'range'
        ? ranged && ranged.from === outputChoice.from && ranged.to === outputChoice.to
          ? ranged.data
          : null
        : (accumulated?.[outputKey] ?? null)
  const chartRows = outputKey === 'today' ? st5Rows(todayCapacity, todayOutput) : period ? periodRows(period) : []
  const outputTitle = periodTitle(outputChoice, period)
  const outputDay = localDay()
  // Under each period in the title's list, the days it counts.
  const periodHints: Record<St5Period, string> = {
    today: 'Realtime, dari yang sudah disimpan',
    previous: accumulated ? periodSpan(accumulated.previous) : 'Hari kerja terakhir sebelum hari ini',
    week: periodSpan({ first: weekStart(outputDay), last: outputDay }),
    month: periodSpan({ first: monthStart(outputDay), last: outputDay }),
    range: '',
  }
  // Next to the title: the days the chart counts and, over several days, how many were work days.
  const outputSpan =
    outputKey === 'today'
      ? null
      : period
        ? `${periodSpan(period)}${period.with_debt ? '' : ` · ${period.total.days} hari kerja`}`
        : outputKey === 'range'
          ? periodSpan({ first: outputChoice.from, last: outputChoice.to })
          : outputKey === 'previous'
            ? null
            : periodHints[outputKey]
  const outputLive = includesToday(outputChoice, outputDay)

  // /st5: today's output chart, a card of the list stack like Daftar terima and Sudah disimpan hari ini,
  // closed until "Lihat laporan" (the user, 2026-12-18), so the scan box has the whole width.
  const outputCard = receiving ? (
    <section aria-labelledby="output-title" className={panel}>
      <header className={`${panelHeader} transition-colors duration-300 ${outputOpen ? '' : 'border-b-transparent'}`}>
        {/* The period is the title's filter (the user, 2026-12-22), like Realtime's cards: no row of its own,
            so Daftar terima under it keeps its height. */}
        <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
          <h2 id="output-title" className={panelTitle}>
            Output ST5
          </h2>
          <St5PeriodPicker choice={outputChoice} onChoose={chooseOutput} hints={periodHints} today={outputDay} />
          {outputSpan && <span className="text-body-sm text-muted">{outputSpan}</span>}
        </div>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          {outputLive ? (
            <p className="flex items-center gap-2 text-body text-muted">
              <span
                className={`size-2.5 rounded-full ${outputStream === 'live' ? 'bg-kale' : 'bg-sun'}`}
                aria-hidden="true"
              />
              {outputStream === 'live' ? 'Realtime' : 'Menyambung…'} · per line, dari yang sudah disimpan
            </p>
          ) : (
            <p className="text-body text-muted">Per line, dari yang sudah disimpan</p>
          )}
          <button
            type="button"
            aria-expanded={outputOpen}
            aria-controls="output-body"
            onClick={() => setOutputOpen((open) => !open)}
            className="inline-flex h-10 shrink-0 items-center gap-2 rounded-lg border border-blue bg-paper px-4 text-body font-semibold text-blue shadow-sm hover:bg-blue-soft"
          >
            <svg
              viewBox="0 0 16 16"
              aria-hidden="true"
              className={`size-4 transition-transform ${outputOpen ? 'rotate-180' : ''}`}
            >
              <path d="m4 6 4 4 4-4" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
            {outputOpen ? 'Tutup laporan' : 'Lihat laporan'}
          </button>
        </div>
      </header>
      {/* Opens and closes by sliding (grid rows 0fr ↔ 1fr, 300ms like the sidebar; the user, 2026-12-18).
          Kept mounted so the chart has its width when it slides open; inert while closed. */}
      <div
        id="output-body"
        inert={!outputOpen}
        className={`grid transition-[grid-template-rows,opacity] duration-300 ease-out ${outputOpen ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0'}`}
      >
        <div className="min-h-0 overflow-hidden">
          <div className={`${panelBody} grid gap-3`}>
            <CapacityStrip
              total={outputKey === 'today' ? (todayCapacity?.total ?? null) : (period?.total ?? null)}
              note={period && !period.with_debt ? 'Kapasitas dan variance dari hari yang diisi, tanpa debt' : undefined}
            />
            {periodProblem && outputKey !== 'today' && (
              <p role="alert" className="rounded-lg bg-red-soft px-3 py-2 font-semibold text-red">
                {periodProblem}
              </p>
            )}
            <LineOutputChart
              rows={chartRows}
              label={`${outputTitle} per line`}
              height={340}
              loading={outputKey === 'today' ? !serverLoaded : !period}
            />
          </div>
        </div>
      </div>
    </section>
  ) : null


  return (
    // /st5 from 1024px fills the window exactly (Produk box and lists), so no room is kept under it.
    <div className={`flex min-h-full flex-col bg-snow pb-20 text-ink ${receiving ? 'lg:pb-0' : ''}`}>
      {/* Pinned to the top of the window: the menu, the screen name and the user stay in view while
          the page scrolls down to Daftar Produksi. Above the page (z-30), under pop-ups and toasts. */}
      <header className={`sticky top-page z-30 flex flex-wrap items-center justify-between gap-6 border-b border-line bg-paper pt-2 pb-[0.4375rem] shadow-sm ${pageX}`}>
        <div className="flex min-h-12 items-center gap-4">
          <h1 className="font-display text-h2">{receiving ? 'Penerimaan ST5' : 'Produksi'}</h1>
        </div>
        {!receiving && user?.role === 'admin' && (
          <LinePicker
            current={station.line.code}
            disabled={Boolean(operator || edit || slot.barcode || slot.card || slot.action)}
            onChoose={(to) => onChangeStation(to)}
          />
        )}
      </header>

      {authProblem && (
        <div role="alert" className={`flex flex-wrap items-center justify-between gap-4 border-b border-sun bg-sun-soft py-4 text-ink ${pageX}`}>
          <p className="text-body-lg font-semibold">
            Perangkat ini tidak lagi tersambung ke {station.name}. Scan tetap tersimpan di perangkat ini; sambungkan lagi untuk
            mengirimnya.
          </p>
          <button type="button" className="h-10 rounded-lg bg-blue px-5 text-body font-semibold text-paper shadow-sm hover:bg-blue-hover" onClick={() => onChangeStation()}>
            Sambungkan lagi
          </button>
        </div>
      )}

      <main className={`flex flex-1 flex-col gap-8 py-6 ${pageX}`}>
        <section className="flex w-full min-w-0 flex-1 flex-col gap-5" aria-label="Scan">
          <SlotPanel
            operator={
              // Only the name is shown; while it is unknown the badge stands in, so the box still says who.
              operator
                ? { name: operator.nickname ?? operator.name ?? `ID Karyawan ${operator.badge}`, badge: operator.badge }
                : null
            }
            onRescanOperator={rescanOperator}
            slot={slot}
            status={status}
            station={station}
            banner={
              <>
                {/* Work left open on an earlier day, after the ID card: a notice above the boxes (no
                    pop-up, the user, 2026-12-15); the next scan clears it. */}
                {overnight && (
                  <OvernightPanel lots={overnight.lots} resumedAt={overnight.at} onDismiss={() => setOvernight(null)} />
                )}
                {edit && (
                  <EditBanner
                    item={edit.original}
                    ready={status.ready && slot.lookup?.state !== 'loading'}
                    onDone={() => void endEdit(true)}
                    onCancel={() => void endEdit(false)}
                  />
                )}
              </>
            }
            onRescan={rescan}
            receiving={receiving}
            pendingPieces={pendingPieces}
            below={
              receiving ? (
                <TodayReceipts
                  items={savedReceipts}
                  loading={!serverLoaded}
                  highlight={decideBarcodes}
                  onEdit={(r) => {
                    sheetHistory.open()
                    setEditing({
                      scanned: null,
                      receipt: {
                        scan_id: r.scan_id,
                        barcode: r.barcode,
                        qty: r.qty,
                        max_qty: editMaxQty(r.qty, r.original_qty),
                        at: r.scanned_at,
                        product: [r.style, r.color, r.size].filter(Boolean).join(' '),
                      },
                    })
                  }}
                />
              ) : null
            }
          >
            {/* Two tabs (the user, 2026-12-16). Produksi: Menunggu Konfirmasi, complete scans waiting for the
                leader (qty, Edit, Hapus, Konfirmasi), and Daftar Produksi under it, what was confirmed today
                (same columns, 15px apart). Dikirim ke ST5: what the line sent today. */}
            {!receiving && (
              <div className="flex min-w-0 flex-col gap-[0.9375rem]">
                <ProductionTabs current={tab} onSelect={setTab} waiting={confirmCount} sent={sentList.length} />
                {tab === 'produksi' && (
                  <>
                    <DraftList
                      variant="new"
                      items={drafts}
                      all={todays}
                      loading={!outboxLoaded}
                      confirmCount={confirmCount}
                      confirming={confirming}
                      problems={draftIssues}
                      onConfirm={() => void startConfirm()}
                      // The draft being edited takes its qty from the boxes.
                      onQty={(id, qty) =>
                        id === edit?.id ? setSlot((s) => ({ ...s, qty })) : void changeDraftQty(id, qty)
                      }
                      // Hapus asks first (RemoveSheet); the draft goes only on "Ya, hapus".
                      onRemove={(id) => {
                        const item = drafts.find((d) => d.id === id)
                        if (!item) return
                        sheetHistory.open()
                        setRemovingDraft(item)
                      }}
                      onEdit={startEdit}
                      editingId={edit?.id ?? null}
                    />
                    <DraftList
                      variant="list"
                      items={producedOpen}
                      all={todays}
                      loading={!outboxLoaded}
                      sent={sentToSt5}
                      onSend={openSend}
                      onCorrect={correctScan}
                    />
                  </>
                )}
                {/* What left the line today, one row per Kirim ke ST5 (the user, 2026-12-16). */}
                {/* Tab Dikirim ke ST5 (the user, 2026-12-16): what left the line today, one row per Kirim ke ST5;
                    Detail shows the job's production rows in Daftar Produksi's format, in a pop-up. Those rows
                    no longer show in Daftar Produksi ("jangan disatukan"). */}
                {tab === 'dikirim' && (
                  <SentList
                    items={sentList}
                    loading={!serverLoaded}
                    onDetail={(t) => {
                      sheetHistory.open()
                      setSentDetail(t)
                    }}
                  />
                )}
              </div>
            )}
            {/* /st5: what was just scanned (problems solved in their row, then Simpan), then what is saved;
                15px apart, like Menunggu Konfirmasi and Daftar Produksi on /scan. "Dikirim dari line" is not
                shown here (the user, 2026-12-11). */}
            {receiving && (
              // From 1024px the right column of the top row: Output ST5 its own height, Daftar terima the rest
              // (at least 240px; the page scrolls when the chart is open on a short window). Sudah disimpan hari
              // ini is under both columns (`below`).
              <div className="flex min-w-0 flex-col gap-[0.9375rem] lg:flex-1">
                {outputCard}
                <RecentScans
                  rows={receivingRows}
                  saving={storing}
                  onAccept={acceptRow}
                  onDiscard={askDiscard}
                  onDiscardMany={(rows) => {
                    sheetHistory.open()
                    setRemovingMany(rows)
                  }}
                  onQty={(row, qty) => void outbox.current?.updateDraft(row.id, { qty })}
                  onSave={() => void saveReceiving()}
                />
              </div>
            )}
          </SlotPanel>
        </section>
        {/* Line stations: receipts held there (a barcode received again) get their own section. */}
        {!receiving && flags.length > 0 && (
          <FlagsSection
            flags={flags}
            decidedBy={operator ? (operator.nickname ?? operator.name ?? `ID Karyawan ${operator.badge}`) : null}
            onResolve={resolveFlag}
          />
        )}
      </main>

      {overlay && <ResultOverlay content={overlay} onClose={() => setOverlay(null)} />}
      {blocked && (
        <BlockedSheet
          blocked={drafts
            .filter((item) => blocked.includes(item.id))
            .map((item) => ({ item, problem: draftIssues.get(item.id) ?? 'Akan ditolak server' }))}
          onClose={() => {
            sheetHistory.close()
            setBlocked(null)
          }}
        />
      )}
      {completing && (
        <CompleteSheet
          gaps={completing}
          onSave={(v) => void saveCompleted(v)}
          onClose={() => {
            sheetHistory.close()
            setCompleting(null)
          }}
        />
      )}
      {otherLineAsk && (
        <OtherLineSheet
          ask={otherLineAsk}
          onAnswer={(yes) => {
            sheetHistory.close()
            answerOtherLine(yes)
          }}
        />
      )}
      {removing && (
        <RemoveSheet
          ask={receivingAsk(removing.row)}
          onConfirm={() => {
            sheetHistory.close()
            setRemoving(null)
            void discardRow(removing.row).then(removing.answer)
          }}
          onClose={() => {
            sheetHistory.close()
            setRemoving(null)
            removing.answer(null)
          }}
        />
      )}
      {removingMany && (
        <RemoveSheet
          ask={receivingManyAsk(removingMany)}
          onConfirm={() => {
            sheetHistory.close()
            setRemovingMany(null)
            void discardMany(removingMany)
          }}
          onClose={() => {
            sheetHistory.close()
            setRemovingMany(null)
          }}
        />
      )}
      {removingDraft && (
        <RemoveSheet
          ask={draftAsk(removingDraft)}
          onConfirm={() => {
            sheetHistory.close()
            setRemovingDraft(null)
            void outbox.current?.removeDraft(removingDraft.id)
          }}
          onClose={() => {
            sheetHistory.close()
            setRemovingDraft(null)
          }}
        />
      )}
      {sentDetail && (
        <SentDetailSheet
          transfer={sentDetail}
          items={produced.filter((item) => (item.response?.product?.barcode ?? item.body.barcode) === sentDetail.barcode)}
          all={todays}
          sent={sentToSt5}
          // Edit closes the detail and opens the edit pop-up in its place.
          onCorrect={(item) => {
            setSentDetail(null)
            correctScan(item)
          }}
          onClose={() => {
            sheetHistory.close()
            setSentDetail(null)
          }}
        />
      )}
      {sendList && (
        <SendSheet
          items={sendList}
          left={(item) => leftToSend(item, sentToSt5)}
          confirmScan={sendScan}
          onSend={sendToSt5}
          onClose={() => {
            sheetHistory.close()
            setSendList(null)
          }}
        />
      )}
      {asking && (
        <ConfirmSheet
          count={confirmIds.length}
          pieces={confirmPieces}
          onConfirm={() => {
            sheetHistory.close()
            setAsking(false)
            void confirmAll(confirmIds)
          }}
          onClose={() => {
            sheetHistory.close()
            setAsking(false)
          }}
        />
      )}
      {editing && (
        <ReceiptEditDialog
          receipt={editing.receipt}
          scannedCode={editing.scanned}
          scannedWorker={editing.worker ?? null}
          scannedCard={editing.card ?? null}
          production={editing.production}
          onClose={() => {
            sheetHistory.close()
            setEditing(null)
          }}
          onDone={(result) => {
            const code = editing.receipt.barcode
            sheetHistory.close()
            setEditing(null)
            showToast({
              tone: 'success',
              text: result.qty === 0 ? `Scan ${code} dikoreksi` : `${code} dikoreksi: ${result.qty} pcs`,
            })
            void loadFlags()
            // /st5 shows the job again in the Produk box; on /scan the boxes are the next scan's.
            if (!editing.production) void lookUp(code)
          }}
        />
      )}
    </div>
  )
}


const oneDecimal = (n: number) => numberFormat({ maximumFractionDigits: 1 }).format(n)

/** /st5: today's Actual / Kapasitas / Variance of Kapasitas line. */
/** Actual / Kapasitas / Variance of the chart's period, over every line. */
function CapacityStrip({
  total,
  note,
}: {
  total: { actual: number; capacity: number | null; variance: number | null; unfilled: number } | null
  note?: string
}) {
  if (!total) return null
  const { actual, capacity, variance } = total
  return (
    <div className="flex flex-wrap items-center gap-x-5 gap-y-1 rounded-lg border border-line bg-snow px-3 py-2 text-body">
      <span>
        <span className="text-muted">Actual</span>{' '}
        <span className="font-semibold tabular-nums">{oneDecimal(actual)}</span>
      </span>
      <span>
        <span className="text-muted">Kapasitas</span>{' '}
        <span className="font-semibold tabular-nums">{capacity === null ? '–' : oneDecimal(capacity)}</span>
      </span>
      <span>
        <span className="text-muted">Variance</span>{' '}
        {variance === null ? (
          <span className="font-semibold">–</span>
        ) : (
          <span className={`font-semibold tabular-nums ${variance >= 0 ? 'text-kale-ink' : 'text-sun-ink'}`}>
            {variance > 0 ? '+' : ''}
            {oneDecimal(variance)} {variance >= 0 ? '(di atas)' : '(kurang)'}
          </span>
        )}
      </span>
      {total.unfilled > 0 && <span className="text-body-sm text-sun-ink">{total.unfilled} line belum diisi</span>}
      {note && <span className="text-body-sm text-muted">{note}</span>}
    </div>
  )
}
