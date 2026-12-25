import { useMemo, type ReactNode } from 'react'
import { panel, panelFooter, panelHeader, panelThead, panelTitle } from '../../components/panel.ts'
import ExportButton from '../../components/ExportButton.tsx'
import { ActionChip } from '../../components/ActionChip.tsx'
import type { TransferOut } from '../../lib/api.ts'
import { excelFileName, factoryToday, sheet } from '../../lib/excel.ts'
import { dayTime, num, productTypeLabel, shortDate, shortSo } from '../../lib/format.ts'
import type { ScanItem } from '../../lib/outbox.ts'
import { draftMax } from '../../lib/draftCheck.ts'
import {
  confirmation,
  editNote,
  editParts,
  leftToSend,
  replaced,
  missing,
  processLabel,
  processName,
  processPart,
  productType,
  sendable,
  sentJobs,
  soNumber,
  workTimes,
  type Confirmation,
  type EditParts,
  minutesOf,
} from './draftText.ts'
import { FilterSummary } from './ColumnFilter.tsx'
import { useColumnFilters, type FilterColumn } from './useColumnFilters.tsx'
import { usePagination } from '../../components/usePagination.tsx'
import { Loading } from '../../components/ui/loading.tsx'

/** Status is never colour alone: each state has a glyph and a word. */
const CONFIRM_TONE: Record<Confirmation, { mark: string; className: string }> = {
  draft: { mark: '•', className: 'bg-sun-soft text-sun-ink' },
  waiting: { mark: '↻', className: 'bg-blue-soft text-blue' },
  ok: { mark: '✓', className: 'bg-kale-soft text-kale-ink' },
  warn: { mark: '!', className: 'bg-sun-soft text-sun-ink' },
  reject: { mark: '✕', className: 'bg-red-soft text-red' },
}

interface DraftListProps {
  /** "new": Baru di-scan, the drafts waiting for the leader (Konfirmasi, Edit, Hapus, qty).
   * "list": Daftar Produksi, today's confirmed scans (Export Excel, Kirim ke ST5). */
  variant: 'new' | 'list'
  /** The rows of this section, oldest first. */
  items: ScanItem[]
  /** Every scan of today on this device (Jam Mulai and notes read across both sections). */
  all: ScanItem[]
  /** Scans the Konfirmasi button would confirm. */
  confirmCount?: number
  confirming?: boolean
  /** Drafts Konfirmasi will not confirm, with why (lib/draftCheck.ts): marked until fixed. */
  problems?: ReadonlyMap<string, string>
  onConfirm?: () => void
  onQty?: (id: string, qty: number | null) => void
  onRemove?: (id: string) => void
  /** Edit: the draft goes back into the scan boxes; scanning a code again replaces that part. */
  onEdit?: (id: string) => void
  /** The draft being edited in the scan boxes. */
  editingId?: string | null
  /** Scans the line already sent to ST5 today, by scan_id. */
  sent?: ReadonlyMap<string, TransferOut>
  /** Kirim ke ST5 in the header, left of Export Excel: opens the pop-up where the leader checks the finished goods. */
  onSend?: () => void
  /** Daftar Produksi: Edit a confirmed scan (cancel, qty, other barcode, with a reason; like /st5).
   * Absent = read only. */
  onCorrect?: (item: ScanItem) => void
  /** The device's list is still being read: a loading ring instead of the empty text. */
  loading?: boolean
  /** Another title for the list variant (tab Dikirim ke ST5: the rows that left the line). */
  title?: string
  /** What an empty list says instead of the default. */
  empty?: string
}

const NO_SENT: ReadonlyMap<string, TransferOut> = new Map()
const NO_PROBLEMS: ReadonlyMap<string, string> = new Map()

/** A field the leader has to fill in before Konfirmasi (glyph and word, not colour alone). */
function Lacking({ text = 'Belum diisi' }: { text?: string }) {
  return (
    <span className="inline-flex items-center gap-1 whitespace-nowrap rounded-full bg-sun-soft px-2 py-0.5 text-body-sm font-medium text-sun-ink">
      <span aria-hidden="true">!</span> {text}
    </span>
  )
}

const th = 'px-2.5 py-2 text-left align-bottom text-body-sm font-semibold text-muted'
const td = 'px-2.5 py-2.5 align-middle break-words'
/** Columns of their own only from 1680px; below that their value sits in a neighbour's cell. */
const wide = 'hidden min-[1680px]:table-cell'
/** That value in the neighbour's cell (1280–1679px), on its own line. */
const compact = 'block min-[1680px]:hidden'

interface Row {
  item: ScanItem
  draft: boolean
  qty: number | null
  max: number | null
  state: ReturnType<typeof confirmation>
  /** Jam: when this scan happened, i.e. when the process started (MULAI) or finished (SELESAI). */
  time: ReactNode
  so: ReactNode
  kind: string | null
  /** Proses as the card says it, part included: "KNIT Lengan" (RAJUT-LENGAN), "LINKING". */
  process: string
  /** ["Hanging swatch", "KALE GREEN", "S/M"]: what the table shows in columns of its own when wide. */
  details: string[]
  /** Menit/pcs and Total menit as shown ("–" when there is none yet), and why there is none. */
  perPiece: string
  totalMinutes: string
  noMinutes: string | null
}


/** "Sweater · KHAKI/BABY SURF · M/L", breaking only between the parts, so a colour is never split
 * over two lines (the user, 2026-12-18). */
function Details({ parts }: { parts: string[] }) {
  return parts.map((part, i) => (
    <span key={i}>
      {i > 0 && ' · '}
      <span className="whitespace-nowrap">{part}</span>
    </span>
  ))
}

/** A confirmed scan with no pieces left whose edit counted them all again on another row. */
const standsReplaced = (item: ScanItem): boolean =>
  item.state !== 'draft' && rowQty(item) === 0 && replaced(item.info)

function rowOf(item: ScanItem, drafts: ScanItem[], problem?: string): Row {
  const info = item.info
  const draft = item.state === 'draft'
  const lacks = missing(item)
  const kind = productTypeLabel(productType(item))
  return {
    item,
    draft,
    qty: rowQty(item),
    max: item.state === 'draft' ? draftMax(item, drafts) : (info?.product_qty ?? null),
    // A draft Konfirmasi will not confirm: refused before it is sent.
    state: problem ? { kind: 'reject', text: 'Tidak bisa dikonfirmasi', reason: problem } : confirmation(item),
    time: dayTime(item.body.scanned_at),
    so: shortSo(soNumber(item)) ?? (lacks.includes('so') ? <Lacking /> : '–'),
    kind,
    process: processName(item),
    details: [kind, info?.color, info?.size].filter((part): part is string => Boolean(part)),
    ...minutesOf(item),
  }
}

/** Qty as the list shows it: a draft's typed qty, else what the server applied; null = "sisa". */
function rowQty(item: ScanItem): number | null {
  if (item.state === 'draft') return item.body.qty ?? null
  return item.response?.qty ?? item.body.qty ?? null
}

/** What the Status chip says beyond Draft / Terkonfirmasi: what a draft still lacks, or the
 * server's answer (waiting, rejected, warning). */
function statusNote(item: ScanItem): string | null {
  if (item.state === 'draft') return missing(item).length ? 'Belum diisi: SO' : null
  const state = confirmation(item)
  if (state.kind === 'waiting') return 'Menunggu terkirim'
  if (state.kind === 'reject') return state.reason ? `${state.text}: ${state.reason}` : state.text
  return state.reason ?? null
}

/** The work minutes of a SELESAI (per piece, or in all) as numbers for Excel, one decimal; null when the screen
 * shows none (minutesOf says why). */
function workMinutes(item: ScanItem, perPiece: boolean): number | null {
  const work = item.response?.work
  if (item.body.action !== 'SELESAI' || !work || work.pieces < 1) return null
  const minutes = work.seconds / 60 / (perPiece ? work.pieces : 1)
  return Math.round(minutes * 10) / 10
}

/** Daftar Produksi as a file: the rows on screen (`shown`, after the column filters), drafts on this device and
 * confirmed scans; times and notes read the whole list (`items`), as on screen. No barcode or ID Karyawan column,
 * like the screen (the user, 2026-12-12). */
function listSheet(shown: ScanItem[], items: ScanItem[]) {
  return sheet<ScanItem>(
    'Sudah dikonfirmasi',
    [
      { header: 'Jam scan', value: (item) => item.body.scanned_at, kind: 'datetime' },
      { header: 'Jam Mulai', value: (item) => workTimes(item, items).start, kind: 'datetime' },
      { header: 'Jam Selesai', value: (item) => workTimes(item, items).finish, kind: 'datetime' },
      { header: 'SO', value: (item) => soNumber(item) },
      { header: 'Jenis', value: (item) => productTypeLabel(productType(item)) },
      { header: 'Style', value: (item) => item.info?.style },
      { header: 'Warna', value: (item) => item.info?.color },
      { header: 'Size', value: (item) => item.info?.size },
      { header: 'Qty', value: rowQty, kind: 'number' },
      { header: 'Account', value: (item) => item.info?.account },
      { header: 'Line', value: (item) => item.info?.line_code },
      { header: 'Aksi', value: (item) => item.body.action },
      { header: 'Proses', value: processLabel },
      { header: 'Bagian', value: processPart },
      { header: 'Karyawan', value: (item) => item.info?.operator_name },
      { header: 'Menit/pcs', value: (item) => workMinutes(item, true), kind: 'number' },
      { header: 'Total menit', value: (item) => workMinutes(item, false), kind: 'number' },
      { header: 'Status', value: (item) => (item.state === 'draft' ? 'Draft' : 'Terkonfirmasi') },
      { header: 'Keterangan', value: (item) => statusNote(item) },
    ],
    shown,
  )
}

const stepper =
  'grid size-8 place-items-center rounded-lg border border-line bg-paper font-display text-h3 shadow-sm hover:bg-subtle active:bg-line disabled:opacity-40'

/** Drafts: − qty + (the leader corrects it before Konfirmasi); confirmed scans: the number, as wide. */
function Qty({ row, onQty }: { row: Row; onQty?: (id: string, qty: number | null) => void }) {
  const { item, qty, max } = row
  if (!row.draft || !onQty) {
    const original = item.info?.edited ? (item.info.original_qty ?? null) : null
    if (original !== null && original !== qty) {
      return (
        <span className="block w-[6.75rem] text-center">
          <span className={`font-display text-h3 tabular-nums ${qty === 0 ? 'text-muted line-through' : ''}`}>
            {qty === 0 ? original : (qty ?? 'sisa')}
          </span>
          {qty !== 0 && <span className="block text-caption text-muted">dari {original}</span>}
        </span>
      )
    }
    return <span className="block w-[6.75rem] text-center font-display text-h3 tabular-nums">{qty ?? 'sisa'}</span>
  }
  return (
    <div className="flex items-center gap-1.5" role="group" aria-label={`Qty ${item.body.barcode}`}>
      <button
        type="button"
        className={stepper}
        aria-label="Kurangi qty"
        disabled={qty === null || qty <= 1}
        onClick={() => onQty(item.id, Math.max(1, (qty ?? 1) - 1))}
      >
        −
      </button>
      <output className="w-8 text-center font-display text-h3 tabular-nums">{qty ?? 'sisa'}</output>
      <button
        type="button"
        className={stepper}
        aria-label="Tambah qty"
        disabled={qty !== null && max !== null && qty >= max}
        onClick={() => onQty(item.id, (qty ?? 0) + 1)}
      >
        +
      </button>
    </div>
  )
}

/** The job (kanban barcode) of a scan: the server's answer, else the code scanned. */
const jobOf = (item: ScanItem) => item.response?.product?.barcode ?? item.body.barcode

/** In the Style cell, under type, colour and size: "Dikirim ke ST5" on every confirmed row of a job
 * the line sent (its MULAI and earlier steps too), so the leader sees at a glance what left the
 * line. A finished row still waiting for Kirim ke ST5 shows nothing until it is sent itself. */
function SentToSt5({
  item,
  sent,
  jobs,
}: {
  item: ScanItem
  sent: ReadonlyMap<string, TransferOut>
  jobs: ReadonlyMap<string, string>
}) {
  if (item.state === 'draft') return null
  const own = sent.get(item.id)
  const at = own?.sent_at ?? (sendable(item) ? undefined : jobs.get(jobOf(item)))
  if (!at) return null
  // Part of a finished row sent (the rest can go later): "Dikirim 3 dari 4 ke ST5".
  const left = own ? leftToSend(item, sent) : 0
  if (own && left > 0) {
    return (
      <span className="mt-1.5 flex items-center gap-1 whitespace-nowrap text-body-sm font-medium text-sun-ink">
        <span aria-hidden="true">◐</span> Dikirim {num(own.qty)} dari {num(own.qty + left)} ke ST5 pada {dayTime(at)}
      </span>
    )
  }
  return (
    <span className="mt-1.5 flex items-center gap-1 whitespace-nowrap text-body-sm font-medium text-kale-ink">
      <span aria-hidden="true">✓</span> Dikirim ke ST5 pada {dayTime(at)}
    </span>
  )
}

/** The line that works the job; a job the kanban planned for another line (the leader said Ya)
 * shows the move under it. */
function LineCell({ item }: { item: ScanItem }) {
  const moved = Boolean(item.body.other_line_ok && item.info?.planned_line)
  const line = (moved ? item.info?.worked_line : null) ?? item.info?.line_code
  return (
    <>
      {line ?? '–'}
      <OtherLineNote item={item} />
    </>
  )
}

/** A job the kanban planned for another line, worked on here after the leader said Ya. */
function OtherLineNote({ item }: { item: ScanItem }) {
  const planned = item.info?.planned_line
  if (!item.body.other_line_ok || !planned) return null
  return (
    <span
      className="mt-0.5 block whitespace-nowrap text-body-sm font-medium text-sun-ink"
      title={`Awalnya line ${planned}, dikerjakan di line ${item.info?.worked_line ?? ''}`}
    >
      {planned} → {item.info?.worked_line}
    </span>
  )
}

/** MULAI / SELESAI as a chip (also in the Kirim ke ST5 pop-up). */

/** The worker's name; their ID only stands in while the name is unknown. */
function Worker({ item }: { item: ScanItem }) {
  const name = item.info?.operator_name
  return <span className="whitespace-nowrap">{name ?? `ID ${item.body.operator_badge}`}</span>
}

/** An edited scan, in the status colour of a warning so the leader sees it (the user, 2026-12-25), with the value
 * before on red and the value after on green, so neither runs into the words around them ("highilight sebelum dan
 * sesudahnya biar tidak nyatu dengan fontnya"), never struck through ("jangan dicoret"); the arrow says which is which. */
function EditNote({ parts, title }: { parts: EditParts; title: string }) {
  const value = 'whitespace-nowrap rounded px-1.5 py-px font-semibold'
  return (
    <span className="text-body-sm text-pretty break-words text-sun-ink leading-relaxed" title={title}>
      <span className="font-semibold">{parts.label}</span>
      {parts.from !== null && (
        <>
          {' '}
          <span className={`${value} bg-red-soft text-red`}>
            <span className="sr-only">sebelum </span>
            {parts.from}
          </span>
          <span aria-hidden="true" className="px-1 font-semibold text-muted">
            →
          </span>
          <span className={`${value} bg-kale-soft text-kale-ink`}>
            <span className="sr-only">sesudah </span>
            {parts.to}
          </span>
        </>
      )}
      {parts.reason && (
        <span className="text-muted">{parts.from !== null ? ` (${parts.reason})` : ` ${parts.reason}`}</span>
      )}
    </span>
  )
}

/** Label, then why it was rejected (or the warning) in full: next to the label when it fits, else
 * on a new line, wrapping (never cut off). A confirmed scan the server took has no label: every row of Sudah
 * Dikonfirmasi is one, so only what needs a look shows (the user, 2026-12-25: "tag Terkonfirmasi sebaiknya
 * dihilangkan"); a warning keeps its text after "!". Waiting, refused and drafts keep their label. */
function Status({ row }: { row: Row }) {
  const { state } = row
  const tone = CONFIRM_TONE[state.kind]
  const info = row.item.info
  const parts = editParts(info)
  const note = parts && <EditNote parts={parts} title={editNote(info) ?? ''} />
  const labelled = state.kind !== 'ok' && state.kind !== 'warn'
  if (!row.draft && row.qty === 0) {
    return (
      <div className="grid min-w-0 gap-0.5">
        <span className="font-semibold text-muted">{replaced(info) ? 'Diganti' : 'Dibatalkan'}</span>
        {note}
      </div>
    )
  }
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
      {note && <span className="order-last basis-full">{note}</span>}
      {labelled && (
        <span
          className={`inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-0.5 text-body-sm font-medium ${tone.className}`}
        >
          <span aria-hidden="true">{tone.mark}</span>
          {state.text}
        </span>
      )}
      {state.reason && (
        <span
          className={`min-w-0 text-body-sm text-pretty break-words ${state.kind === 'reject' ? 'text-red' : 'text-sun-ink'}`}
        >
          {!labelled && <span className="font-semibold">! </span>}
          {state.reason}
        </span>
      )}
    </div>
  )
}

/** Edit and Hapus of a draft; the draft being edited says so instead. */
function DraftActions({
  id,
  editingId,
  onEdit,
  onRemove,
}: {
  id: string
  editingId: string | null
  onEdit?: (id: string) => void
  onRemove?: (id: string) => void
}) {
  if (editingId === id) {
    return (
      <span className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-full bg-blue-soft px-2.5 py-0.5 text-body-sm font-medium text-blue">
        <span aria-hidden="true">✎</span> Sedang diedit
      </span>
    )
  }
  return (
    <span className="inline-flex items-center justify-end gap-1">
      {onEdit && (
        <button
          type="button"
          onClick={() => onEdit(id)}
          disabled={editingId !== null}
          className="h-9 rounded-lg px-3 text-body font-semibold text-blue enabled:hover:bg-blue-soft disabled:cursor-not-allowed disabled:opacity-40"
        >
          Edit
        </button>
      )}
      {onRemove && (
        <button
          type="button"
          onClick={() => onRemove(id)}
          disabled={editingId !== null}
          className="h-9 rounded-lg px-3 text-body font-semibold text-red enabled:hover:bg-red-soft disabled:cursor-not-allowed disabled:opacity-40"
        >
          Hapus
        </button>
      )}
    </span>
  )
}

/** Edit of a confirmed row (Daftar Produksi), the same button as /st5 "Sudah disimpan hari ini":
 * only rows the server counted, still with pieces, and not sent to ST5 yet. */
function CorrectButton({
  item,
  sent,
  onCorrect,
}: {
  item: ScanItem
  sent: ReadonlyMap<string, TransferOut>
  onCorrect?: (item: ScanItem) => void
}) {
  const r = item.response
  if (!onCorrect || item.state !== 'done' || r?.result !== 'OK' || r.qty === 0 || sent.has(item.id)) return null
  return (
    <button
      type="button"
      onClick={() => onCorrect(item)}
      className="h-9 rounded-lg border border-line bg-paper px-3 text-body-sm font-semibold text-blue hover:border-blue hover:bg-blue-soft"
    >
      Edit
    </button>
  )
}

/** One label and value of a card (narrow screens). */
function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <>
      <dt className="text-muted">{label}</dt>
      <dd className="min-w-0 break-words">{children}</dd>
    </>
  )
}

/** Text of the Line column: the working line, or "IMA → PARWATI" for a job of another line. */
function lineText(item: ScanItem): string {
  const planned = item.info?.planned_line
  if (item.body.other_line_ok && planned) return `${planned} → ${item.info?.worked_line ?? ''}`
  return item.info?.line_code ?? '–'
}

/** One filter per column (the sheet-style menu in ColumnFilter.tsx: sort, condition, values).
 * Menit/pcs and Total menit come from the work time of a SELESAI (minutesOf). */
const FILTERS: FilterColumn<Row>[] = [
  { key: 'tanggal', label: 'Tanggal', value: (r) => shortDate(r.item.body.scanned_at), sortBy: (r) => r.item.body.scanned_at },
  { key: 'jam', label: 'Jam', value: (r) => dayTime(r.item.body.scanned_at), sortBy: (r) => r.item.body.scanned_at },
  { key: 'so', label: 'SO', value: (r) => shortSo(soNumber(r.item)) ?? '–' },
  { key: 'jenis', label: 'Jenis', value: (r) => r.kind ?? '–' },
  { key: 'style', label: 'Style', value: (r) => r.item.info?.style ?? '–' },
  { key: 'warna', label: 'Warna', value: (r) => r.item.info?.color ?? '–' },
  { key: 'size', label: 'Size', value: (r) => r.item.info?.size ?? '–' },
  { key: 'qty', label: 'Qty', value: (r) => (r.qty === null ? 'sisa' : String(r.qty)) },
  { key: 'account', label: 'Account', value: (r) => r.item.info?.account ?? '–' },
  { key: 'line', label: 'Line', value: (r) => lineText(r.item) },
  { key: 'aksi', label: 'Aksi', value: (r) => r.item.body.action },
  { key: 'proses', label: 'Proses', value: (r) => r.process },
  { key: 'karyawan', label: 'Karyawan', value: (r) => r.item.info?.operator_name ?? `ID ${r.item.body.operator_badge}` },
  { key: 'menit', label: 'Menit/pcs', value: (r) => r.perPiece },
  { key: 'total_menit', label: 'Total menit', value: (r) => r.totalMinutes },
  { key: 'status', label: 'Status', value: (r) => r.state.text },
]

/** The station's scans of today, under the scan boxes, in two sections with the same columns:
 * "Baru di-scan" (variant new: a complete scan lands there by itself, the leader checks, edits or
 * removes it, then Konfirmasi) and "Daftar Produksi" (variant list: what was confirmed). The columns follow the line's scan sheet
 * (DATE, TIME as Jam: when the MULAI or SELESAI was scanned, SO, STYLE, COLOR, SIZE, QTY, ACCOUNT, LINE, STATUS, MINUTE PRODUCE, TOTAL
 * MINUTE) plus the process (with the sweater part its card names), the worker and whether the leader confirmed it. Konfirmasi sends every draft at
 * once; confirmed rows stay in the list (read-only), and a new scan of the same job (e.g. its
 * SELESAI) is a new row the leader confirms again. Qty and Hapus are only for drafts. */
export default function DraftList({
  variant,
  items,
  all,
  confirmCount = 0,
  confirming = false,
  problems = NO_PROBLEMS,
  onConfirm,
  onQty,
  onRemove,
  onEdit,
  editingId = null,
  sent = NO_SENT,
  onSend,
  onCorrect,
  loading = false,
  title: heading,
  empty,
}: DraftListProps) {
  const fresh = variant === 'new'
  const titleId = fresh ? 'new-scans-title' : 'drafts-title'
  // Newest scan first (the user, 2026-12-12), unless a column sort is chosen. Column filters and
  // the sort; Konfirmasi and Kirim ke ST5 still cover every row.
  // Worked out again only when the scans change (rowOf formats dates: slow for thousands of rows).
  // A scan an edit counted again on another row is left out: that row, at the same time, says what changed (the
  // user, 2026-12-25: "saat edit tidak menambah baris baru"); Transaksi keeps both.
  const allRows = useMemo(
    () =>
      [...items]
        .filter((item) => !standsReplaced(item))
        .sort((a, b) => b.body.scanned_at.localeCompare(a.body.scanned_at))
        .map((item) => rowOf(item, items, problems.get(item.id))),
    [items, problems],
  )
  const { rows, title, filtered, sorted, clear, key } = useColumnFilters(allRows, FILTERS)
  // Daftar Produksi draws a page of the day's scans (it reloads by itself and stays on that page);
  // Menunggu Konfirmasi shows every draft, all of which Konfirmasi sends.
  const paged = usePagination(rows, key, 'scan')
  const shown = fresh ? rows : paged.rows
  const countOf = (list: Row[]) =>
    list.reduce((sum, { item }) => {
      if (confirmation(item).kind === 'reject') return sum
      return sum + (item.response?.qty ?? item.body.qty ?? 0)
    }, 0)
  const pieces = countOf(allRows)
  const shownPieces = countOf(rows)
  // Finished rows (SELESAI at the send step, QC, confirmed) with pieces not sent yet: the count on Kirim ke ST5.
  const toSend = fresh || !onSend ? 0 : items.filter((item) => sendable(item) && leftToSend(item, sent) > 0).length
  // Jobs the line sent to ST5 today: barcode -> the last time.
  const jobs = sentJobs(sent)
  return (
    // overflow-hidden keeps the grey header row and footer inside the rounded corners; the shadow is
    // drawn outside the box, so it is not cut.
    <section
      aria-labelledby={titleId}
      className={panel}
    >
      {/* min-h keeps the header the same height when the button is hidden. */}
      <header className={panelHeader}>
        {/* Same font as the scan headline ("Siapa yang bekerja di stasiun ini?"), at the h2 size. */}
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <h2 id={titleId} className={panelTitle}>
            {heading ?? (fresh ? 'Menunggu Konfirmasi' : 'Sudah Dikonfirmasi')}
          </h2>
          <FilterSummary
            shown={rows.length}
            total={allRows.length}
            unit="scan"
            filtered={filtered}
            sorted={sorted}
            onClear={clear}
          />
        </div>
        <div className="flex flex-wrap items-center gap-3">
          {/* The rows on screen as an Excel file, with the column filters (drafts too: they live only on
              this device). Scan-safe: it never takes focus by itself, and useScanner cancels the
              scanner's keys, so a scan never presses it. */}
          {/* Kirim ke ST5, the primary action, left of Export Excel (the user, 2026-12-12). Always
              there; greyed out, with why, while nothing finished QC waits to be sent. */}
          {!fresh && onSend && (
            <>
              {toSend === 0 && <span className="text-body-sm text-muted">Belum ada yang selesai QC</span>}
              <button
                type="button"
                onClick={onSend}
                disabled={toSend === 0}
                className="h-10 whitespace-nowrap rounded-lg bg-blue px-4 text-body font-semibold text-paper shadow-sm enabled:hover:bg-blue-hover disabled:cursor-not-allowed disabled:opacity-50"
              >
                Kirim ke ST5 ({num(toSend)})
              </button>
            </>
          )}
          {!fresh && (
            <ExportButton
              fileName={excelFileName([heading ?? 'Sudah dikonfirmasi'], factoryToday())}
              sheets={() => [listSheet(rows.map((r) => r.item), all)]}
              disabled={rows.length === 0}
            />
          )}
          {/* The line leader confirms here, without an ID card; drafts stay on the device until then.
              Only shown while something waits for confirmation. */}
          {fresh && onConfirm && (confirmCount > 0 || confirming) && (
            <button
              type="button"
              onClick={onConfirm}
              disabled={confirming || editingId !== null}
              className="h-11 rounded-lg bg-blue px-6 text-body font-semibold text-paper shadow-sm enabled:hover:bg-blue-hover disabled:cursor-not-allowed disabled:opacity-50"
            >
              {confirming ? 'Menyimpan…' : `Konfirmasi (${confirmCount})`}
            </button>
          )}
        </div>
      </header>
      {loading && items.length === 0 ? (
        <Loading text={fresh ? 'Memuat scan baru…' : 'Memuat daftar produksi…'} size="sm" className="px-5 py-6" />
      ) : items.length === 0 ? (
        <p className="px-5 py-6 text-body text-muted">
          {empty ??
            (fresh
              ? 'Scan yang lengkap masuk ke sini. Cek dan edit bila perlu, lalu Konfirmasi.'
              : 'Scan yang sudah dikonfirmasi hari ini muncul di sini.')}
        </p>
      ) : (
        <>
          {/* The layout follows the screen width: from 1680px every field has its own column; from
              1280px (the scan boxes in a row) related fields share a cell: Jenis, Warna and Size under
              the style, Line under the account, Total menit under Menit/pcs. Below 1280px each scan is
              a card. Nothing is left out. The breakpoints go by the window, not the card (the sidebar
              and a zoomed page take width), so when the columns are still wider than the card it
              scrolls sideways instead of cutting off Status and Aksi; the filter menus are in a portal,
              so the scroll box does not clip them. */}
          <div ref={paged.top} className="relative hidden scroll-mt-24 overflow-x-auto xl:block">
            <table className="w-full border-collapse text-body">
              <thead className={panelThead}>
                <tr>
                  <th className={th}>{title('tanggal', 'Tanggal')}</th>
                  <th className={th}>{title('jam', 'Jam')}</th>
                  <th className={th}>{title('so', 'SO')}</th>
                  <th className={`${th} ${wide}`}>{title('jenis', 'Jenis')}</th>
                  <th className={th}>{title('style', 'Style')}</th>
                  <th className={`${th} ${wide}`}>{title('warna', 'Warna')}</th>
                  <th className={`${th} ${wide}`}>{title('size', 'Size')}</th>
                  <th className={th}>{title('qty', 'Qty')}</th>
                  <th className={th}>
                    {title('account', 'Account')}
                    <span className={compact}> / Line</span>
                  </th>
                  <th className={`${th} ${wide}`}>{title('line', 'Line')}</th>
                  {/* MULAI/SELESAI, called Aksi like its box on the scan screen; "Status" is the confirmation. */}
                  <th className={th}>{title('aksi', 'Aksi')}</th>
                  <th className={th}>{title('proses', 'Proses')}</th>
                  <th className={th}>{title('karyawan', 'Karyawan')}</th>
                  <th className={`${th} text-right`}>{title('menit', 'Menit/pcs')}</th>
                  <th className={`${th} ${wide} text-right`}>{title('total_menit', 'Total menit')}</th>
                  <th className={th}>{title('status', 'Status')}</th>
                  {/* Edit (and Hapus for a draft), like the Aksi column of /st5 "Sudah disimpan hari ini". */}
                  <th className={th}>Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {rows.length === 0 && (
                  <tr>
                    <td colSpan={17} className="px-5 py-6 text-body text-muted">
                      Tidak ada scan yang cocok dengan filter.
                    </td>
                  </tr>
                )}
                {shown.map((row) => {
                  const { item } = row
                  const info = item.info
                  return (
                    <tr key={item.id} className={editingId === item.id ? 'bg-blue-soft' : undefined}>
                      <td className={`${td} whitespace-nowrap tabular-nums`}>{shortDate(item.body.scanned_at)}</td>
                      <td className={`${td} whitespace-nowrap tabular-nums`}>{row.time}</td>
                      <td className={`${td} whitespace-nowrap tabular-nums`} title={soNumber(item) ?? undefined}>
                        {row.so}
                      </td>
                      <td className={`${td} ${wide}`}>{row.kind ?? '–'}</td>
                      <td className={td}>
                        {/* Style and colour each on one line (the user, 2026-12-18): easier to read. */}
                        <span className="font-semibold whitespace-nowrap">{info?.style ?? '–'}</span>
                        {row.details.length > 0 && (
                          <span className={`${compact} text-body-sm text-muted`}>
                            <Details parts={row.details} />
                          </span>
                        )}
                        <SentToSt5 item={item} sent={sent} jobs={jobs} />
                      </td>
                      <td className={`${td} ${wide} whitespace-nowrap`}>{info?.color ?? '–'}</td>
                      <td className={`${td} ${wide}`}>{info?.size ?? '–'}</td>
                      <td className={td}>
                        <Qty row={row} onQty={onQty} />
                      </td>
                      <td className={td}>
                        {info?.account ?? '–'}
                        {(info?.line_code || item.body.other_line_ok) && (
                          <span className={`${compact} text-body-sm text-muted`}>
                            <LineCell item={item} />
                          </span>
                        )}
                      </td>
                      <td className={`${td} ${wide}`}>
                        <LineCell item={item} />
                      </td>
                      <td className={td}>
                        <ActionChip action={item.body.action} />
                      </td>
                      <td className={`${td} font-semibold`}>{row.process}</td>
                      <td className={td}>
                        <Worker item={item} />
                      </td>
                      {/* The sheet's MINUTE PRODUCE and TOTAL MINUTE: the worker's actual time. */}
                      <td
                        className={`${td} text-right tabular-nums ${row.noMinutes ? 'text-muted' : ''}`}
                        title={row.noMinutes ?? undefined}
                      >
                        {row.perPiece}
                        <span className={`${compact} text-body-sm text-muted`}>Total {row.totalMinutes}</span>
                      </td>
                      <td
                        className={`${td} ${wide} text-right tabular-nums ${row.noMinutes ? 'text-muted' : ''}`}
                        title={row.noMinutes ?? undefined}
                      >
                        {row.totalMinutes}
                      </td>
                      <td className={td}>
                        <Status row={row} />
                      </td>
                      <td className={`${td} text-right`}>
                        {row.draft ? (
                          <DraftActions id={item.id} editingId={editingId} onEdit={onEdit} onRemove={onRemove} />
                        ) : (
                          <CorrectButton item={item} sent={sent} onCorrect={onCorrect} />
                        )}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
          <ul className="divide-y divide-line xl:hidden">
            {shown.map((row) => {
              const { item } = row
              const info = item.info
              return (
                <li key={item.id} className={`grid gap-3 px-5 py-4 ${editingId === item.id ? 'bg-blue-soft' : ''}`}>
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="font-semibold break-words">{info?.style ?? item.body.barcode}</p>
                      {row.details.length > 0 && (
                        <p className="text-body-sm text-muted">
                          <Details parts={row.details} />
                        </p>
                      )}
                      <SentToSt5 item={item} sent={sent} jobs={jobs} />
                    </div>
                    <Qty row={row} onQty={onQty} />
                  </div>
                  <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-body-sm sm:grid-cols-[auto_1fr_auto_1fr]">
                    <Fact label="Tanggal">{shortDate(item.body.scanned_at)}</Fact>
                    <Fact label="SO">{row.so}</Fact>
                    <Fact label="Jam">{row.time}</Fact>
                    <Fact label="Proses">{row.process}</Fact>
                    <Fact label="Karyawan">
                      <Worker item={item} />
                    </Fact>
                    <Fact label="Account">{info?.account ?? '–'}</Fact>
                    <Fact label="Line">
                      <LineCell item={item} />
                    </Fact>
                    <Fact label="Menit/pcs">{row.perPiece}</Fact>
                    <Fact label="Total menit">{row.totalMinutes}</Fact>
                  </dl>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex min-w-0 flex-wrap items-center gap-2">
                      <ActionChip action={item.body.action} />
                      <Status row={row} />
                    </div>
                    {row.draft ? (
                      <DraftActions id={item.id} editingId={editingId} onEdit={onEdit} onRemove={onRemove} />
                    ) : (
                      <CorrectButton item={item} sent={sent} onCorrect={onCorrect} />
                    )}
                  </div>
                </li>
              )
            })}
          </ul>
        </>
      )}
      {/* The totals sit under the rows, like the sum line of the scan sheet (rejected scans not
          counted); Daftar Produksi's pager on the same row (the user, 2026-12-14). */}
      {(pieces > 0 || (!fresh && rows.length > 0)) && (
        <footer className={panelFooter}>
          <p>
            Total <strong className="tabular-nums">{num(filtered ? shownPieces : pieces)} pcs</strong>
            {filtered && <span className="text-muted"> dari {num(pieces)} pcs</span>}
          </p>
          {!fresh && paged.inlinePager}
        </footer>
      )}
    </section>
  )
}
