import type { ReactNode } from 'react'
import type { StationConfig } from '../../lib/api.ts'
import { countsPieces, type Need, type Slot, type SlotPart, type SlotStatus } from '../../lib/slot.ts'
import ProgressChips from './ProgressChips.tsx'

interface SlotPanelProps {
  /** Who is logged in at the station (from their ID card), or null. */
  operator: { name: string; badge: string } | null
  /** Wrong ID card: log this operator out; the scan in progress stays for the right one. */
  onRescanOperator: () => void
  slot: Slot
  status: SlotStatus
  station: StationConfig
  onQty: (qty: number | null) => void
  onAdd: () => void
  onCancel: () => void
  /** Clear one box after a wrong scan, so the worker scans it again. */
  onRescan: (part: SlotPart) => void
  /** The warehouse screen (/st5): only Karyawan and Produk; process and action are fixed. */
  receiving?: boolean
  /** /st5: pieces of the product on screen waiting in "Baru di-scan" (not saved yet). */
  pendingPieces?: number
  /** /st5: shown next to the Produk box, the same height (the output chart). */
  aside?: ReactNode
}

interface Headline {
  text: string
  tone: 'ask' | 'problem' | 'ready' | 'held'
  /** One line under the heading that says what to do or which code to use. */
  hint?: string
}

function headline(slot: Slot, status: SlotStatus, pieces: boolean, receiving: boolean): Headline {
  if (receiving) {
    return {
      text: 'Scan tag barang yang diterima',
      tone: 'ask',
      hint: 'Satu scan = 1 qty. Cek di Baru di-scan, lalu Simpan.',
    }
  }
  if (status.ready && status.held) {
    return { text: '! Barcode ini sudah pernah diterima', tone: 'held', hint: status.held }
  }
  if (status.ready) {
    return {
      text: 'Cek qty, lalu Tambah',
      tone: 'ready',
      hint: pieces
        ? 'Scan tag berikutnya dengan barcode yang sama untuk menambah qty.'
        : 'Atau langsung scan barcode berikutnya: scan ini ikut masuk daftar.',
    }
  }
  if (status.need === 'operator') {
    return {
      text: 'Siapa yang bekerja di stasiun ini?',
      tone: 'ask',
      hint: 'Scan kartu ID Karyawan untuk mulai.',
    }
  }
  if (status.need === 'barcode') {
    return {
      text: 'Scan barcode line',
      tone: 'ask',
      hint: 'Gunakan barcode pada label kanban produksi yang menempel di barang ini.',
    }
  }
  if (slot.lookup?.state === 'loading') return { text: 'Memuat produk…', tone: 'ask' }
  if (status.need === 'card') return { text: status.problem ?? 'Scan barcode proses', tone: 'ask' }
  if (status.need === 'action') return { text: 'Scan barcode MULAI atau SELESAI', tone: 'ask' }
  return { text: status.problem ?? 'Periksa scan ini', tone: 'problem' }
}

// Buttons, size lg of the design system: 18px text, 48px high, 12px 28px padding.
const btnLg = {
  primary:
    'h-12 rounded-lg bg-blue px-7 text-body-lg font-semibold text-paper shadow-sm enabled:hover:bg-blue-hover disabled:cursor-not-allowed disabled:opacity-50',
  ghost: 'h-12 rounded-lg px-7 text-body-lg font-semibold text-ink hover:bg-subtle',
}

/** What the box that is scanned now is called, for "Dapat di scan setelah … di-scan". */
const NEED_LABEL: Record<Exclude<Need, null>, string> = {
  operator: 'Karyawan',
  barcode: 'Produk',
  card: 'Proses',
  action: 'Aksi',
}

/** What an empty box is waiting for, in its middle: a barcode glyph and "Scan …". The box to scan
 * now has a blue glyph and dark text; a box that comes later says which box has
 * to be scanned first ("Dapat di scan setelah Karyawan di-scan"). */
function ScanPrompt({ text, need, wanted }: { text: string; need: Need; wanted: Need }) {
  const active = need === wanted
  const waitingFor = !active && need ? NEED_LABEL[need] : null
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-3 py-6">
      <svg
        viewBox="0 0 64 40"
        aria-hidden="true"
        className={`h-10 w-16 ${active ? 'text-blue' : 'text-line-strong'}`}
        fill="currentColor"
      >
        <rect x="2" y="2" width="3" height="36" />
        <rect x="8" y="2" width="1.5" height="36" />
        <rect x="12" y="2" width="4" height="36" />
        <rect x="19" y="2" width="1.5" height="36" />
        <rect x="23" y="2" width="3" height="36" />
        <rect x="29" y="2" width="1.5" height="36" />
        <rect x="33" y="2" width="4" height="36" />
        <rect x="40" y="2" width="1.5" height="36" />
        <rect x="44" y="2" width="3" height="36" />
        <rect x="50" y="2" width="1.5" height="36" />
        <rect x="54" y="2" width="4" height="36" />
        <rect x="61" y="2" width="1.5" height="36" />
      </svg>
      <p className={`text-body-lg ${active ? 'font-semibold text-ink' : 'text-muted'}`}>{text}</p>
      {waitingFor && (
        <p className="flex items-center gap-1.5 rounded-sm bg-subtle px-3 py-1 text-body-sm font-medium text-muted">
          <svg
            viewBox="0 0 16 16"
            aria-hidden="true"
            className="size-3.5"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.6"
          >
            <rect x="3" y="7" width="10" height="7" rx="1.5" />
            <path d="M5.5 7V5a2.5 2.5 0 0 1 5 0v2" />
          </svg>
          Dapat di scan setelah {waitingFor} di-scan
        </p>
      )}
    </div>
  )
}

/** Icons above what was scanned in each box (strokes in the style of lucide, ISC). */
const ICON_PATHS: Record<'operator' | 'product' | 'process' | 'start' | 'finish', ReactNode> = {
  operator: (
    <>
      <circle cx="12" cy="8" r="4" />
      <path d="M4 21v-1a6 6 0 0 1 6-6h4a6 6 0 0 1 6 6v1" />
    </>
  ),
  product: (
    <path d="M20.38 3.46 16 2a4 4 0 0 1-8 0L3.62 3.46a2 2 0 0 0-1.34 2.23l.58 3.47a1 1 0 0 0 .99.84H6v10c0 1.1.9 2 2 2h8a2 2 0 0 0 2-2V10h2.15a1 1 0 0 0 .99-.84l.58-3.47a2 2 0 0 0-1.34-2.23z" />
  ),
  process: (
    <>
      <path d="M12 20a8 8 0 1 0 0-16 8 8 0 0 0 0 16Z" />
      <path d="M12 14a2 2 0 1 0 0-4 2 2 0 0 0 0 4Z" />
      <path d="M12 2v2M12 22v-2M17 20.66l-1-1.73M11 10.27 7 3.34M20.66 17l-1.73-1M3.34 7l1.73 1M14 12h8M2 12h2M20.66 7l-1.73 1M3.34 17l1.73-1M17 3.34l-1 1.73M11 13.73l-4 6.93" />
    </>
  ),
  start: <path d="M7 4v16l13-8z" />,
  finish: (
    <>
      <circle cx="12" cy="12" r="10" />
      <path d="m8 12.5 3 3 5-6" />
    </>
  ),
}

/** What was scanned in a box: its icon in a soft blue circle, the item under it, both centred. */
function Scanned({ icon, children }: { icon: keyof typeof ICON_PATHS; children: ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-3">
      <span className="grid size-14 place-items-center rounded-full bg-blue-soft text-blue" aria-hidden="true">
        <svg
          viewBox="0 0 24 24"
          className="size-7"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          {ICON_PATHS[icon]}
        </svg>
      </span>
      <div className="w-full min-w-0">{children}</div>
    </div>
  )
}

const capitalize = (text: string) => text.charAt(0).toUpperCase() + text.slice(1)

/** Between two scan boxes: the order of the scan (down when the boxes stack, right in a row). */
function FlowArrow() {
  return (
    <div aria-hidden="true" className="grid shrink-0 place-items-center self-center text-muted">
      <svg
        viewBox="0 0 24 24"
        className="size-8 xl:-rotate-90"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="M12 4v16M5 13l7 7 7-7" />
      </svg>
    </div>
  )
}

/** One box of the scan; the box the worker should scan next has a blue border. The four scan
 * boxes are centred (title, what to scan, what was scanned) with "Scan ulang" at the bottom;
 * the qty box stays left-aligned. */
function Field({
  label,
  need,
  wanted,
  onRescan,
  centered = false,
  className = '',
  children,
}: {
  label: string
  need: Need
  wanted: Need
  /** Shown when the box is filled: clears it so the worker scans it again. */
  onRescan?: () => void
  centered?: boolean
  className?: string
  children: ReactNode
}) {
  const active = need === wanted
  const frame = active ? 'border-blue shadow-[inset_0_0_0_2px_var(--color-blue)]' : 'border-line shadow-sm'
  // The scan boxes' titles are 20px bold (H3 size); the qty box keeps a small label.
  const size = centered ? 'text-h3 font-bold' : 'text-h4 font-bold'
  const title = <p className={`font-display ${size} ${active ? 'text-blue' : 'text-muted'}`}>{label}</p>
  const rescan = onRescan && (
    <button
      type="button"
      onClick={onRescan}
      aria-label={`Scan ulang ${label.toLowerCase()}`}
      className={`flex h-10 shrink-0 items-center justify-center gap-1 whitespace-nowrap rounded-lg border border-line-strong bg-paper px-3 text-body-sm font-semibold text-ink shadow-sm hover:border-blue hover:text-blue ${centered ? 'w-full' : ''}`}
    >
      <span aria-hidden="true">↺</span> Scan ulang
    </button>
  )
  if (centered) {
    return (
      <div
        className={`flex flex-col items-center gap-1 rounded-xl border bg-paper px-5 py-4 text-center ${className} ${frame}`}
      >
        {title}
        <div className="flex w-full min-w-0 flex-1 flex-col justify-center">{children}</div>
        {rescan && <div className="mt-auto w-full pt-3">{rescan}</div>}
      </div>
    )
  }
  return (
    <div
      className={`grid grid-cols-[minmax(0,1fr)] content-start gap-1 rounded-xl border bg-paper px-5 py-4 ${className} ${frame}`}
    >
      <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-2">
        {title}
        {rescan}
      </div>
      <div className="min-w-0">{children}</div>
    </div>
  )
}

/** The qty the worker takes or hands over; starts at what is left, − and + change it. */
function QtyPad({ status, onQty }: { status: SlotStatus; onQty: (qty: number | null) => void }) {
  const shown = status.qty
  const step = (delta: number) => onQty(Math.max(1, (shown ?? status.remaining ?? 0) + delta))
  const key =
    'size-12 rounded-lg border border-line bg-paper font-display text-h2 text-ink shadow-sm hover:bg-subtle active:bg-line disabled:opacity-50'
  return (
    <div className="flex items-center gap-3">
      <button type="button" className={key} onClick={() => step(-1)} aria-label="Kurangi qty">
        −
      </button>
      <output
        className="flex h-14 min-w-24 items-center justify-center rounded-lg border border-line bg-snow px-4 font-display text-display tabular-nums text-ink"
        aria-label="Jumlah"
      >
        {shown ?? '–'}
      </output>
      <button type="button" className={key} onClick={() => step(1)} aria-label="Tambah qty">
        +
      </button>
      <p className="text-body-lg text-muted">
        {status.remaining !== null ? (
          <>
            pcs, sisa <strong className="text-ink tabular-nums">{status.remaining}</strong>
          </>
        ) : (
          'pcs, sisa dihitung server'
        )}
      </p>
    </div>
  )
}

/** The scan being built: the operator's ID card, then product, process card and MULAI/SELESAI (in any order),
 * then qty. The boxes only show what was scanned; nothing is picked by tapping, but a wrong scan
 * can be cleared with the box's "Scan ulang" button and scanned again. */
export default function SlotPanel(props: SlotPanelProps) {
  const {
    operator,
    onRescanOperator,
    slot,
    status,
    station,
    onQty,
    onAdd,
    onCancel,
    onRescan,
    receiving = false,
    pendingPieces = 0,
    aside,
  } = props
  const title = headline(slot, status, countsPieces(station), receiving)
  const lookup = slot.lookup?.state === 'found' ? slot.lookup.data : null
  const product = lookup?.product
  const facts = product ? [product.color, product.size, `${product.qty} pcs`, product.so_number].filter(Boolean) : []
  const actionCode = station.default_action ? `barcode ${station.default_action}` : 'barcode MULAI atau SELESAI'
  // The process the worker is on (from the process card), for the sentences in Proses and Aksi.
  const processName = status.process?.label ?? slot.card?.process_name ?? null
  const processText = processName ? `proses ${processName}${slot.card?.part ? ` (${slot.card.part.toLowerCase()})` : ''}` : 'proses ini'
  return (
    <section aria-labelledby="slot-title" className="flex flex-1 flex-col gap-4">
      {/* The headline (centred) sits right above the four boxes, and together with the qty and
          buttons under them they sit in the middle of the free height on wide screens, 54px apart. The boxes are in scan order with arrows between
          them; in a row (1280px and up) they take about half of the height under the header
          (50dvh - 7rem) and grow when the content needs it. Stacked on narrow screens, each box as
          tall as its content. */}
      <div className="flex flex-col gap-[54px] xl:flex-1 xl:justify-center xl:pt-5">
        <div className="grid gap-1 text-center">
          <h2
            id="slot-title"
            aria-live="polite"
            className={`font-display text-h1 ${
              { problem: 'text-red', ready: 'text-kale-ink', held: 'text-sun-ink', ask: '' }[title.tone]
            }`}
          >
            {title.text}
          </h2>
          {title.hint && <p className="text-body-lg text-muted">{title.hint}</p>}
        </div>
        <div
          className={
            receiving
              ? 'flex flex-col gap-5 lg:min-h-[max(18rem,calc(50dvh_-_7rem))] lg:flex-row lg:gap-8'
              : 'flex flex-col gap-[11px] xl:min-h-[max(12rem,calc(50dvh_-_7rem))] xl:flex-row xl:gap-[15px]'
          }
        >
          {/* /st5 needs no ID card: the product is scanned straight away. */}
          {!receiving && (
            <>
              <Field
                centered
                className="min-h-28 min-w-0 flex-1"
                label="Karyawan"
                need={status.need}
                wanted="operator"
                onRescan={operator ? onRescanOperator : undefined}
              >
                {operator ? (
                  <Scanned icon="operator">
                    <p className="font-display text-h2">{operator.name}</p>
                  </Scanned>
                ) : (
                  <ScanPrompt text="Scan barcode ID Karyawan untuk mulai" need={status.need} wanted="operator" />
                )}
              </Field>
              <FlowArrow />
            </>
          )}

          <Field
            centered
            className="min-h-28 min-w-0 flex-1"
            label="Produk"
            // /st5: the product box always waits for the next tag; it shows the last one scanned.
            need={receiving ? 'barcode' : status.need}
            wanted="barcode"
            onRescan={slot.barcode && !receiving ? () => onRescan('barcode') : undefined}
          >
            {!slot.barcode ? (
              <ScanPrompt text="Scan barcode produk" need={status.need} wanted="barcode" />
            ) : (
              <Scanned icon="product">
                <div className="grid gap-2">
                  <p className="flex flex-wrap items-baseline justify-center gap-x-4">
                    <span className="font-display text-h2 tabular-nums break-all">{slot.barcode}</span>
                    {product?.style && <span className="text-body-lg font-semibold">{product.style}</span>}
                  </p>
                  {facts.length > 0 && <p className="text-body text-muted">{facts.join(', ')}</p>}
                  {slot.lookup?.state === 'offline' && (
                    <p className="text-body text-sun-ink">
                      Detail produk tidak bisa dimuat (offline). Scan tetap bisa dicatat.
                    </p>
                  )}
                  {product && (
                    <ProgressChips
                      steps={product.steps}
                      qty={product.qty}
                      current={status.process?.code ?? null}
                      pending={
                        receiving && product.steps.length
                          ? { code: product.steps[product.steps.length - 1]!.process_code, qty: pendingPieces }
                          : undefined
                      }
                      className="justify-center"
                    />
                  )}
                </div>
              </Scanned>
            )}
          </Field>
          {/* /st5 receives at ST5 every time: no process card or SELESAI to scan. */}
          {!receiving && (
            <>
              <FlowArrow />

              <Field
                centered
                className="min-h-28 min-w-0 flex-1"
                label="Proses"
                need={status.need}
                wanted="card"
                onRescan={slot.card ? () => onRescan('card') : undefined}
              >
                {slot.card ? (
                  <Scanned icon="process">
                    <p className="text-body-lg">
                      <strong className="block font-display text-h2">
                        {status.process?.label ?? slot.card.process_name}
                      </strong>
                      {slot.card.part && <span className="block font-semibold">{slot.card.part}</span>}
                      <span className="mt-1 block text-body text-muted">Saat ini akan mengerjakan {processText}</span>
                      <span className="block text-body-sm text-muted">kartu {slot.card.code}</span>
                    </p>
                  </Scanned>
                ) : (
                  <ScanPrompt text="Scan barcode proses" need={status.need} wanted="card" />
                )}
              </Field>
              <FlowArrow />

              <Field
                centered
                className="min-h-28 min-w-0 flex-1"
                label="Aksi"
                need={status.need}
                wanted="action"
                onRescan={slot.action ? () => onRescan('action') : undefined}
              >
                {slot.action ? (
                  <Scanned icon={slot.action === 'SELESAI' ? 'finish' : 'start'}>
                    <p className="font-display text-h2">{slot.action}</p>
                    <p className="mt-1 text-body text-muted">
                      {slot.action === 'SELESAI'
                        ? `${capitalize(processText)} sudah selesai dikerjakan`
                        : `${capitalize(processText)} akan segera dikerjakan`}
                    </p>
                  </Scanned>
                ) : (
                  <ScanPrompt text={`Scan ${actionCode}`} need={status.need} wanted="action" />
                )}
              </Field>
            </>
          )}
          {aside}
        </div>

        {/* Qty and buttons belong to the same centred group, so the gap above them is the same
            54px as between the headline and the boxes, whatever the screen height. */}
        {slot.barcode && !receiving && (
          <div className="flex flex-col gap-4">
            {status.process && (
              <Field label="Jumlah" need={status.need} wanted={null}>
                <QtyPad key={`${slot.scannedAt}-${slot.action}-${slot.card?.code}`} status={status} onQty={onQty} />
              </Field>
            )}
            <div className="flex flex-wrap gap-3">
              <button type="button" onClick={onAdd} disabled={!status.ready} className={btnLg.primary}>
                Tambah ke daftar
              </button>
              <button type="button" onClick={onCancel} className={btnLg.ghost}>
                Batal
              </button>
            </div>
          </div>
        )}
      </div>
    </section>
  )
}
