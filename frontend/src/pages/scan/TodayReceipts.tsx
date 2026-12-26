import { useEffect, useRef, useState, useMemo, type ReactNode } from 'react'
import ExportButton from '../../components/ExportButton.tsx'
import type { StationReceipt } from '../../lib/api.ts'
import { excelFileName, factoryToday, sheet } from '../../lib/excel.ts'
import { hhmm, num, shortSo } from '../../lib/format.ts'
import { cellX, panel, panelBody, panelHeader, panelThead, panelTitle } from '../../components/panel.ts'
import { FilterSummary } from './ColumnFilter.tsx'
import { useColumnFilters, type FilterColumn } from './useColumnFilters.tsx'
import { Loading } from '../../components/ui/loading.tsx'
import { usePagination } from '../../components/usePagination.tsx'
import { dateFormat } from '../../lib/intl.ts'
import { groupReceipts, type ReceiptGroup } from './receiptGroups.ts'
import { StockText } from './ShipInfo.tsx'

const th = `${cellX} py-2 text-left text-caption font-semibold uppercase tracking-wide text-muted whitespace-nowrap`
const td = `${cellX} py-2`

const ROW_MARK = {
  repeat: 'bg-sun-soft font-semibold text-sun-ink',
  over: 'bg-red-soft font-semibold text-red',
  none: '',
} as const

const date = (iso: string) =>
  dateFormat({ day: '2-digit', month: '2-digit', year: 'numeric' }).format(new Date(iso))

/** A moment as factory wall time (WITA, UTC+8, no daylight saving): '2026-12-10T09:30:00.000Z'. */
const factoryAt = (iso: string) => new Date(Date.parse(iso) + 8 * 3_600_000).toISOString()

/** The receipts in the table's columns, without the barcode (the user, 2026-12-12): Date and Time in factory time, Qty after edits (0 =
 * cancelled) next to the qty first scanned. */
const receiptSheet = (items: StationReceipt[]) =>
  sheet<StationReceipt>(
    'Sudah disimpan',
    [
      { header: 'Date', value: (r) => factoryAt(r.scanned_at).slice(0, 10), kind: 'date' },
      { header: 'Time', value: (r) => factoryAt(r.scanned_at).slice(11, 16) },
      { header: 'SO', value: (r) => r.so_number },
      { header: 'Style', value: (r) => r.style },
      { header: 'Color', value: (r) => r.color },
      { header: 'Size', value: (r) => r.size },
      { header: 'Qty', value: (r) => r.qty, kind: 'number' },
      { header: 'Qty awal', value: (r) => r.original_qty, kind: 'number' },
      { header: 'Account', value: (r) => r.account },
      { header: 'Line', value: (r) => r.line },
      { header: 'Stock?', value: (r) => r.stock || '-' }, // never an empty cell (the user, 2026-12-26)
      { header: 'FCL/AIR', value: (r) => r.shipping ?? null },
      { header: 'Status', value: (r) => (r.qty === 0 ? 'Dibatalkan' : r.station) },
      { header: 'Catatan', value: (r) => r.note },
    ],
    items,
  )

const COLUMNS: FilterColumn<StationReceipt>[] = [
  { key: 'date', label: 'Date', value: (r) => date(r.scanned_at), sortBy: (r) => r.scanned_at },
  { key: 'time', label: 'Time', value: (r) => hhmm(r.scanned_at), sortBy: (r) => r.scanned_at },
  { key: 'so', label: 'SO', value: (r) => shortSo(r.so_number) ?? '–' },
  { key: 'style', label: 'Style', value: (r) => r.style ?? '–' },
  { key: 'color', label: 'Color', value: (r) => r.color ?? '–' },
  { key: 'size', label: 'Size', value: (r) => r.size ?? '–' },
  { key: 'qty', label: 'Qty', value: (r) => String(r.qty === 0 ? r.original_qty : r.qty) },
  { key: 'account', label: 'Account', value: (r) => r.account ?? '–' },
  { key: 'line', label: 'Line', value: (r) => r.line ?? '–' },
  { key: 'stock', label: 'Stock?', value: (r) => r.stock || '–' },
  { key: 'shipping', label: 'FCL/AIR', value: (r) => r.shipping ?? '–' },
  { key: 'status', label: 'Status', value: (r) => (r.qty === 0 ? 'Dibatalkan' : r.station) },
]

/** /st5 "Sudah disimpan hari ini": the receipts of this station today, newest first, in the
 * columns of the OutputFinal sheet Menu (CODE, DATE, TIME, SO, STYLE, COLOR, SIZE, QTY, ACCOUNT,
 * LINE, STATUS; plus the kanban STOCK?, the user, 2026-12-19), the SO by its number ("73809") and style and colour on one line each. A product received more than once is one row with the pieces added up, and its
 * Detail lists each receipt with its time and Edit (`receiptGroups.ts`). */
export default function TodayReceipts({
  items,
  title = 'Sudah disimpan hari ini',
  highlight = new Map(),
  onEdit,
  loading = false,
}: {
  items: StationReceipt[]
  title?: string
  /** Barcodes with a problem in "Baru di-scan": their saved rows are marked, yellow for a repeat to
   * decide, red for a tag over the job's kanban qty. */
  highlight?: ReadonlyMap<string, 'repeat' | 'over'>
  /** Edit a saved receipt (cancel, qty, other barcode); absent = read only. */
  onEdit?: (receipt: StationReceipt) => void
  /** The first list is still on its way from the server: a loading ring instead of the empty text. */
  loading?: boolean
}) {
  const marks = new Set(items.map((r) => highlight.get(r.barcode)).filter(Boolean))
  const pieces = items.reduce((sum, i) => sum + i.qty, 0)
  // Newest scan first (the user, 2026-12-12), unless a column sort is chosen; a stable sort keeps
  // the server's order for scans of the same moment.
  const newest = useMemo(() => [...items].sort((a, b) => b.scanned_at.localeCompare(a.scanned_at)), [items])
  const { rows, title: column, filtered, sorted, clear, key } = useColumnFilters(newest, COLUMNS)
  // One row per product, its receipts behind Detail (the user, 2026-12-18); the filters and the
  // sort work on the receipts, so a group stands where its first receipt does.
  const groups = useMemo(() => groupReceipts(rows), [rows])
  const aksi = Boolean(onEdit) || groups.some((g) => g.rows.length > 1)
  const columns = aksi ? 13 : 12
  // Every receipt of the day is here; the table draws one page of products (Export takes every
  // filtered receipt, one row each, like the OutputFinal sheet).
  const paged = usePagination(groups, key, 'barang')
  return (
    // /st5 in two columns: the other half of the room under Output ST5 (see Daftar terima), the rows
    // scrolling inside, the pager under them (the user, 2026-12-18).
    <section aria-labelledby="today-title" className={`${panel} lg:flex lg:min-h-60 lg:flex-[1_1_0] lg:flex-col`}>
      <header className={panelHeader}>
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <h2 id="today-title" className={panelTitle}>
            {title}
          </h2>
          <FilterSummary shown={rows.length} total={items.length} unit="scan" filtered={filtered} sorted={sorted} onClear={clear} />
        </div>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <p className="text-body-lg">
            <strong className="tabular-nums">{num(pieces)} pcs</strong>
          </p>
          {/* The rows on screen, with the column filters. Scan-safe: never focused by itself, and
              useScanner cancels the scanner's keys. */}
          <ExportButton
            fileName={excelFileName(['ST5', title], factoryToday())}
            sheets={() => [receiptSheet(rows)]}
            disabled={rows.length === 0}
          />
        </div>
      </header>
      {marks.size > 0 && (
        <div className={`${panelBody} grid gap-1`}>
          {marks.has('repeat') && (
            <p className="text-body font-semibold text-sun-ink">
              ! Baris kuning: barcode yang sama dengan scan yang perlu diputuskan di Daftar terima
            </p>
          )}
          {marks.has('over') && (
            <p className="text-body font-semibold text-red">
              ✕ Baris merah: barcode yang qty kanbannya sudah terpenuhi, scan di Daftar terima melebihinya
            </p>
          )}
        </div>
      )}
      {loading && items.length === 0 ? (
        <Loading text="Memuat barang yang sudah disimpan…" className={panelBody} />
      ) : items.length === 0 ? (
        <p className={`${panelBody} text-body-lg text-muted`}>Belum ada barang disimpan hari ini.</p>
      ) : (
        <>
        <div ref={paged.top} className="scroll-mt-24 overflow-x-auto lg:min-h-0 lg:flex-1 lg:overflow-y-auto">
          <table className="w-full min-w-4xl border-collapse text-body">
            <thead className={`${panelThead} lg:sticky lg:top-0 lg:z-10`}>
              <tr>
                <th className={th}>{column('date', 'Date')}</th>
                <th className={th}>{column('time', 'Time')}</th>
                <th className={th}>{column('so', 'SO')}</th>
                <th className={th}>{column('style', 'Style')}</th>
                <th className={th}>{column('color', 'Color')}</th>
                <th className={th}>{column('size', 'Size')}</th>
                <th className={`${th} text-right`}>{column('qty', 'Qty')}</th>
                <th className={th}>{column('account', 'Account')}</th>
                <th className={th}>{column('line', 'Line')}</th>
                <th className={th}>{column('stock', 'Stock?')}</th>
                <th className={th}>{column('shipping', 'FCL/AIR')}</th>
                <th className={th}>{column('status', 'Status')}</th>
                {aksi && <th className={th}>Aksi</th>}
              </tr>
            </thead>
            <tbody>
              {rows.length === 0 && (
                <tr>
                  <td colSpan={columns} className={`${cellX} py-4 text-body text-muted`}>
                    Tidak ada scan yang cocok dengan filter.
                  </td>
                </tr>
              )}
              {paged.rows.map((g) =>
                g.rows.length === 1 ? (
                  <ReceiptRow key={g.key} r={g.head} highlight={highlight} onEdit={onEdit} aksi={aksi} />
                ) : (
                  <GroupRows key={g.key} group={g} highlight={highlight} onEdit={onEdit} />
                ),
              )}
            </tbody>
          </table>
        </div>
        {paged.pager}
        </>
      )}
    </section>
  )
}

type Mark = 'repeat' | 'over'

const editButton = 'h-9 rounded-lg border border-line bg-paper px-3 text-body-sm font-semibold text-blue hover:border-blue hover:bg-blue-soft'

function MarkGlyph({ mark }: { mark: Mark | undefined }) {
  if (mark === 'repeat') return <span aria-hidden="true">! </span>
  if (mark === 'over') return <span aria-hidden="true">✕ </span>
  return null
}

function QtyText({ r }: { r: StationReceipt }) {
  return (
    <>
      <span className={`font-semibold ${r.qty === 0 ? 'line-through' : ''}`}>{num(r.qty === 0 ? r.original_qty : r.qty)}</span>
      {r.qty !== r.original_qty && r.qty > 0 && <span className="block text-caption text-muted">dari {num(r.original_qty)}</span>}
    </>
  )
}

/** `wrap`: the note over as many lines as it needs (Detail's receipts, which give their column no
 * width), else one line cut short with the whole note on hover. */
function StatusText({ r, wrap = false }: { r: StationReceipt; wrap?: boolean }) {
  return (
    <>
      {r.qty === 0 ? (
        <span className="font-semibold text-muted">Dibatalkan</span>
      ) : (
        <span className="font-semibold text-kale-ink">✓ {r.station}</span>
      )}
      {r.note && (
        <span
          className={`block text-caption text-muted ${wrap ? 'whitespace-normal break-words' : 'max-w-56 truncate'}`}
          title={r.note}
        >
          {r.note}
        </span>
      )}
    </>
  )
}

function QtyCell({ r }: { r: StationReceipt }) {
  return (
    <td className={`${td} text-right tabular-nums`}>
      <QtyText r={r} />
    </td>
  )
}

function StatusCell({ r }: { r: StationReceipt }) {
  return (
    <td className={`${td} whitespace-nowrap`}>
      <StatusText r={r} />
    </td>
  )
}

/** How long Detail takes to open or close. */
const FOLD_MS = 280

/** A detail cell's content, folded to no height while closed: the rows grow and shrink with it
 * (grid rows 0fr ↔ 1fr), so the table below slides instead of jumping. It adds no width to its
 * column (`w-0 min-w-full`: as wide as the column the product rows made, a long note truncated), so
 * opening Detail never shifts the columns (the user, 2026-12-21). */
function Fold({
  open,
  className = '',
  bleed = false,
  children,
}: {
  open: boolean
  className?: string
  /** Let the content run out of the cell sideways (only its height folds). */
  bleed?: boolean
  children?: ReactNode
}) {
  return (
    <div
      style={{ transitionDuration: `${FOLD_MS}ms` }}
      className={`grid w-0 min-w-full transition-[grid-template-rows,opacity] ease-[cubic-bezier(0.4,0,0.2,1)] ${open ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0'}`}
    >
      <div className={`min-h-0 ${bleed ? 'overflow-x-visible overflow-y-clip' : 'overflow-hidden'}`}>
        <div className={`py-2 ${className}`}>{children}</div>
      </div>
    </div>
  )
}

/** A product received once: the receipt itself. */
function ReceiptRow({
  r,
  highlight,
  onEdit,
  aksi,
}: {
  r: StationReceipt
  highlight: ReadonlyMap<string, Mark>
  onEdit?: (receipt: StationReceipt) => void
  aksi: boolean
}) {
  const mark = highlight.get(r.barcode)
  return (
    <tr className={`border-t border-line ${r.qty === 0 ? 'text-muted' : ROW_MARK[mark ?? 'none']}`}>
      {/* No Code column (the operator does not need it); a marked row keeps its glyph here. */}
      <td className={`${td} tabular-nums whitespace-nowrap`}>
        <MarkGlyph mark={mark} />
        {date(r.scanned_at)}
      </td>
      <td className={`${td} tabular-nums`}>{hhmm(r.scanned_at)}</td>
      <td className={`${td} whitespace-nowrap tabular-nums`} title={r.so_number ?? undefined}>
        {shortSo(r.so_number) ?? '–'}
      </td>
      <td className={`${td} whitespace-nowrap`}>{r.style ?? '–'}</td>
      <td className={`${td} whitespace-nowrap`}>{r.color ?? '–'}</td>
      <td className={td}>{r.size ?? '–'}</td>
      <QtyCell r={r} />
      <td className={td}>{r.account ?? '–'}</td>
      <td className={td}>{r.line ?? '–'}</td>
      <td className={td}>
        <StockText stock={r.stock} />
      </td>
      <td className={td}>{r.shipping ?? '–'}</td>
      <StatusCell r={r} />
      {aksi && (
        <td className={td}>
          {onEdit && r.qty > 0 && (
            <button type="button" onClick={() => onEdit(r)} className={editButton}>
              Edit
            </button>
          )}
        </td>
      )}
    </tr>
  )
}

/** A product received more than once: one row with the pieces added up and the latest time, then,
 * opened, each receipt with its time, qty and Edit. Opening and closing fold the receipts' height
 * (the user, 2026-12-18: smooth, also when closing). */
function GroupRows({
  group,
  highlight,
  onEdit,
}: {
  group: ReceiptGroup
  highlight: ReadonlyMap<string, Mark>
  onEdit?: (receipt: StationReceipt) => void
}) {
  const { head } = group
  const marks = group.rows.map((r) => highlight.get(r.barcode))
  const mark = marks.includes('over') ? 'over' : marks.includes('repeat') ? 'repeat' : undefined
  const cancelled = group.qty === 0
  // `open` is what the button says; the receipts stay in the table while they fold shut
  // (`mounted`), and an opening first draws them folded, then unfolds them on the next frame.
  const [open, setOpen] = useState(false)
  const [mounted, setMounted] = useState(false)
  const timer = useRef<number | undefined>(undefined)
  const frame = useRef<number | undefined>(undefined)
  const stop = () => {
    window.clearTimeout(timer.current)
    if (frame.current !== undefined) cancelAnimationFrame(frame.current)
  }
  useEffect(() => stop, [])
  const toggle = () => {
    stop()
    if (open) {
      setOpen(false)
      timer.current = window.setTimeout(() => setMounted(false), FOLD_MS)
      return
    }
    setMounted(true)
    // Two frames: the first draws the receipts folded, the second unfolds them (a change made
    // before the folded rows were ever styled would not animate).
    frame.current = requestAnimationFrame(() => {
      frame.current = requestAnimationFrame(() => setOpen(true))
    })
  }
  const cell = `${cellX} py-0`
  return (
    <>
      <tr className={`border-t border-line ${cancelled ? 'text-muted' : ROW_MARK[mark ?? 'none']}`}>
        <td className={`${td} tabular-nums whitespace-nowrap`}>
          <MarkGlyph mark={mark} />
          {date(group.last)}
        </td>
        {/* The latest receipt (the user, 2026-12-18); each one's time is in Detail. */}
        <td className={`${td} tabular-nums`}>{hhmm(group.last)}</td>
        <td className={`${td} whitespace-nowrap tabular-nums`} title={head.so_number ?? undefined}>
          {shortSo(head.so_number) ?? '–'}
        </td>
        <td className={`${td} whitespace-nowrap`}>{head.style ?? '–'}</td>
        <td className={`${td} whitespace-nowrap`}>{head.color ?? '–'}</td>
        <td className={td}>{head.size ?? '–'}</td>
        <td className={`${td} text-right tabular-nums`}>
          <span className="font-semibold">{num(group.qty)}</span>
        </td>
        <td className={td}>{head.account ?? '–'}</td>
        <td className={td}>{head.line ?? '–'}</td>
        <td className={td}>
          <StockText stock={head.stock} />
        </td>
        <td className={td}>{head.shipping ?? '–'}</td>
        <td className={`${td} whitespace-nowrap`}>
          {cancelled ? (
            <span className="font-semibold text-muted">Dibatalkan</span>
          ) : (
            <span className="font-semibold text-kale-ink">✓ {head.station}</span>
          )}
        </td>
        <td className={td}>
          <button
            type="button"
            onClick={toggle}
            aria-expanded={open}
            className={`${editButton} whitespace-nowrap`}
          >
            <span
              aria-hidden="true"
              style={{ transitionDuration: `${FOLD_MS}ms` }}
              className={`inline-block transition-transform ease-[cubic-bezier(0.4,0,0.2,1)] ${open ? 'rotate-90' : ''}`}
            >
              ▸
            </span>{' '}
            {/* Both words in one grid cell, the hidden one keeping the button as wide as the longer. */}
            <span className="inline-grid">
              <span aria-hidden={open} className={`col-start-1 row-start-1 ${open ? 'invisible' : ''}`}>Detail</span>
              <span aria-hidden={!open} className={`col-start-1 row-start-1 ${open ? '' : 'invisible'}`}>Tutup</span>
            </span>
          </button>
        </td>
      </tr>
      {mounted &&
        group.rows.map((r) => (
          <tr key={r.scan_id} className={`bg-snow ${r.qty === 0 ? 'text-muted' : ''}`}>
            {/* "Diterima pada" before each receipt's time (the user, 2026-12-18: no "Penerimaan ke-N"),
                drawn over the cell, so the Date column keeps the width of its dates. */}
            <td className={cell}>
              <Fold open={open} bleed className="relative">
                <span aria-hidden="true" className="invisible">
                  &nbsp;
                </span>
                <span className="absolute inset-y-2 right-0 flex items-center whitespace-nowrap text-body-sm text-muted">
                  <MarkGlyph mark={highlight.get(r.barcode)} />
                  Diterima pada
                </span>
              </Fold>
            </td>
            <td className={`${cell} tabular-nums`}>
              <Fold open={open}>{hhmm(r.scanned_at)}</Fold>
            </td>
            <td colSpan={4} className={cell} />
            <td className={`${cell} text-right tabular-nums`}>
              <Fold open={open}>
                <QtyText r={r} />
              </Fold>
            </td>
            <td colSpan={4} className={cell} />
            <td className={`${cell} whitespace-nowrap`}>
              <Fold open={open}>
                <StatusText r={r} wrap />
              </Fold>
            </td>
            <td className={cell}>
              <Fold open={open}>
                {onEdit && r.qty > 0 && (
                  <button type="button" tabIndex={open ? undefined : -1} onClick={() => onEdit(r)} className={editButton}>
                    Edit
                  </button>
                )}
              </Fold>
            </td>
          </tr>
        ))}
    </>
  )
}
