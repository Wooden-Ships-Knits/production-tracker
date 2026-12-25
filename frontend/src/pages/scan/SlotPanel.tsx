import { useState, type ReactNode } from 'react'
import type { ProductBrief, StationConfig } from '../../lib/api.ts'
import type { Need, Slot, SlotPart, SlotStatus } from '../../lib/slot.ts'
import { productTypeLabel, shortSo } from '../../lib/format.ts'
import { jobLine } from '../../lib/receiving.ts'
import JobStages, { JobParts } from '../../components/JobStages.tsx'
import { Loading } from '../../components/ui/loading.tsx'
import { ShipPills } from './ShipInfo.tsx'

interface SlotPanelProps {
  /** Who is logged in at the station (from their ID card), or null. */
  operator: { name: string; badge: string } | null
  /** Wrong ID card: log this operator out; the scan in progress stays for the right one. */
  onRescanOperator: () => void
  slot: Slot
  status: SlotStatus
  station: StationConfig
  /** Above the boxes: what is being edited (Edit in Baru di-scan), with its buttons. */
  banner?: ReactNode
  /** Clear one box after a wrong scan, so the worker scans it again. */
  onRescan: (part: SlotPart) => void
  /** Shown under the boxes: 20px (the scan list), on /st5 25px and 25px apart. */
  children?: ReactNode
  /** The warehouse screen (/st5): only the Produk box; no ID card, process card or MULAI/SELESAI. */
  receiving?: boolean
  /** /st5: under both columns, the whole width (Sudah disimpan hari ini; the user, 2026-12-19). */
  below?: ReactNode
}

/** Where /st5 keeps the Produk box folded ('small'); nothing = the whole box. */
const PRODUK_KEY = 'pt.st5.produk'

interface Headline {
  text: string
  tone: 'ask' | 'problem' | 'ready'
  /** One line under the heading that says what to do or which code to use. */
  hint?: string
}

function headline(slot: Slot, status: SlotStatus, receiving: boolean): Headline {
  if (receiving) {
    return {
      text: 'Scan tag barang yang diterima',
      tone: 'ask',
      hint: 'Qty terisi sisa qty data barang (ubah dengan − + di Daftar terima). Cek, lalu Simpan.',
    }
  }
  if (status.need === 'operator') {
    return {
      text: 'Siapa yang bekerja di stasiun ini?',
      tone: 'ask',
      hint: 'Scan barcode karyawan untuk mulai',
    }
  }
  // The product comes last: while it loads the scan is not complete yet.
  if (slot.barcode && slot.lookup?.state === 'loading') return { text: 'Memuat produk…', tone: 'ask' }
  if (status.ready) {
    return { text: 'Scan lengkap, masuk ke Menunggu Konfirmasi', tone: 'ready' }
  }
  if (status.need === 'barcode') {
    return {
      text: 'Scan barcode line',
      tone: 'ask',
      hint: 'Gunakan barcode pada label kanban produksi yang menempel di barang ini.',
    }
  }
  if (status.need === 'card') {
    // A card scanned for another product type (SWATCH-QC on a sweater): say why it is not taken.
    if (slot.card && status.problem) return { text: status.problem, tone: 'problem' }
    // "Pilih" is done by scanning: the hint says which card, the box only shows the scanner.
    return {
      text: 'Pilih proses',
      tone: 'ask',
      hint: 'Scan barcode proses sesuai pekerjaan yang sedang dikerjakan.',
    }
  }
  if (status.need === 'action') return { text: 'Scan barcode MULAI atau SELESAI', tone: 'ask' }
  return { text: status.problem ?? 'Periksa scan ini', tone: 'problem' }
}

/** What the box that is scanned now is called, for "Dapat di-scan setelah … di-scan". */
const NEED_LABEL: Record<Exclude<Need, null>, string> = {
  operator: 'Karyawan',
  barcode: 'Produk',
  card: 'Proses',
  action: 'Aksi',
}

/** What an empty box is waiting for, in its middle: a barcode glyph and "Scan …". The box to scan
 * now has a blue glyph and dark text; a box that comes later says which box has
 * to be scanned first ("Dapat di-scan setelah Karyawan di-scan"). */
function ScanPrompt({
  text,
  need,
  wanted,
  compact = false,
}: {
  text: string
  need: Need
  wanted: Need
  /** /scan: a smaller glyph and less room, so the lists under the boxes get the height. */
  compact?: boolean
}) {
  const active = need === wanted
  const waitingFor = !active && need ? NEED_LABEL[need] : null
  return (
    <div className={`flex flex-1 flex-col items-center justify-center ${compact ? 'gap-2 py-1' : 'gap-3 py-6'}`}>
      <svg
        viewBox="0 0 64 40"
        aria-hidden="true"
        className={`${compact ? 'h-7 w-11' : 'h-10 w-16'} ${active ? 'text-blue' : 'text-line-strong'}`}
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
      <p className={`${compact ? 'text-body' : 'text-body-lg'} ${active ? 'font-semibold text-ink' : 'text-muted'}`}>{text}</p>
      {waitingFor && (
        <p className="flex items-center gap-1.5 rounded-sm bg-subtle px-3 py-1 text-body-sm font-medium text-muted">
          <svg
            viewBox="0 0 16 16"
            aria-hidden="true"
            className="size-3.5 shrink-0"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.6"
          >
            <rect x="3" y="7" width="10" height="7" rx="1.5" />
            <path d="M5.5 7V5a2.5 2.5 0 0 1 5 0v2" />
          </svg>
          Dapat di-scan setelah {waitingFor} di-scan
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

/** /st5, above the product's name: its photo from the shoot's Dropbox, "Foto warna lain"
 * when only the style was found (the user, 2026-12-18), or a box saying there is none (also when the picture fails to
 * load). Keyed by the URL where it is used, so a new product tries again. */
/** The photo fills the Produk box (the user, 2026-12-21: "perbesar lagi gambarnya mengikuti size divnya"): the
 * box's width, square, below 1024px; from 1024px, where the box is as tall as the top row, the height the name
 * and the facts under it leave. */
const PHOTO_BOX = 'aspect-square w-full max-h-96 lg:aspect-auto lg:max-h-none lg:min-h-40 lg:flex-1'

function ProductPhoto({ url, match }: { url: string | null | undefined; match?: 'color' | 'style' | null }) {
  const [state, setState] = useState<'loading' | 'shown' | 'failed'>('loading')
  if (url && state !== 'failed') {
    return (
      <figure className="flex min-h-0 w-full flex-1 flex-col items-center gap-1">
        {/* A pulsing skeleton while the photo loads (the first fetch from Dropbox takes a few seconds). */}
        <div className={`relative ${PHOTO_BOX}`}>
          {state === 'loading' && (
            <div className="absolute inset-0 animate-pulse rounded-lg bg-line" role="status" aria-label="Memuat foto" />
          )}
          {/* White around the garment once it is shown, like the photo's own background (the user, 2026-12-21). */}
          <img
            src={url}
            alt="Foto produk"
            onLoad={() => setState('shown')}
            onError={() => setState('failed')}
            className={`absolute inset-0 size-full rounded-lg border border-line bg-paper object-contain transition-opacity ${state === 'shown' ? 'opacity-100' : 'opacity-0'}`}
          />
        </div>
        {match === 'style' && state === 'shown' && <figcaption className="text-body-sm text-sun-ink">Foto warna lain</figcaption>}
      </figure>
    )
  }
  return (
    <div className={`grid content-center justify-items-center gap-2 rounded-lg border border-dashed border-line-strong bg-subtle px-3 ${PHOTO_BOX}`}>
      {/* image-off, lucide (ISC) */}
      <svg
        viewBox="0 0 24 24"
        className="size-8 text-muted"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <path d="M2 2l20 20M10.41 10.41a2 2 0 1 1-2.83-2.83M13.5 13.5 6 21M18 12l-6 6" />
        <path d="M3.59 3.59A1.99 1.99 0 0 0 3 5v14a2 2 0 0 0 2 2h14c.55 0 1.05-.22 1.41-.59M21 15V5a2 2 0 0 0-2-2H9" />
      </svg>
      <p className="text-body-sm text-muted">Tidak ada gambar produk tersedia</p>
    </div>
  )
}

/** What was scanned in a box: its icon in a soft blue circle, the item under it, both centred. */
function Scanned({
  icon,
  compact = false,
  children,
}: {
  icon: keyof typeof ICON_PATHS
  compact?: boolean
  children: ReactNode
}) {
  return (
    <div className={`flex flex-col items-center ${compact ? 'gap-2' : 'gap-3'}`}>
      <span className={`grid place-items-center rounded-full bg-blue-soft text-blue ${compact ? 'size-10' : 'size-14'}`} aria-hidden="true">
        <svg
          viewBox="0 0 24 24"
          className={compact ? 'size-5' : 'size-7'}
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

/** Between two scan boxes: the order of the scan (down when the boxes stack, right side by side). `turn`: between
 * the second and third box, which are on two rows in the 2 × 2, so there is no arrow there. */
function FlowArrow({ turn = false }: { turn?: boolean }) {
  return (
    <div
      aria-hidden="true"
      className={`grid shrink-0 place-items-center self-center text-muted ${turn ? '@2xl:hidden @5xl:grid' : ''}`}
    >
      <svg
        viewBox="0 0 24 24"
        className="size-8 @2xl:-rotate-90"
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

/** One box of the scan; the box the worker should scan next has a blue border. Centred (title,
 * what to scan, what was scanned) with "Scan ulang" at the bottom, and in the Produk box (scanned
 * last) why the scan cannot go into Menunggu Konfirmasi yet above it. */
function Field({
  label,
  need,
  wanted,
  onRescan,
  problem = null,
  note = null,
  compact = false,
  action,
  className = '',
  children,
}: {
  label: string
  need: Need
  wanted: Need
  /** Shown when the box is filled: clears it so the worker scans it again. */
  onRescan?: () => void
  /** Why the finished scan cannot go into Baru di-scan yet (shown above Scan ulang). */
  problem?: string | null
  /** Something to know about a scan that can go in (a SELESAI no MULAI covers). */
  note?: string | null
  /** /scan: a smaller title and padding, so Menunggu Konfirmasi and Daftar Produksi get the height. */
  compact?: boolean
  /** /st5: a button at the right of the title (Kecilkan). The title then sits in a 40px row 10px down,
   * level with the title of the cards next to it (their band: 10px padding around a 40px button). */
  action?: ReactNode
  className?: string
  children: ReactNode
}) {
  const active = need === wanted
  const frame = active ? 'border-blue shadow-[inset_0_0_0_2px_var(--color-blue),var(--shadow-md)]' : 'border-line shadow-md'
  return (
    <div
      className={`flex flex-col items-center gap-1 rounded-xl border bg-paper px-5 text-center ${action ? 'pt-2.5 pb-3' : compact ? 'py-3' : 'py-4'} ${className} ${frame}`}
    >
      {/* Box titles use the headline's font and size ("Siapa yang bekerja di stasiun ini?": H1). */}
      {action ? (
        <div className="relative flex h-10 w-full items-center justify-center">
          <p className={`font-display text-h3 ${active ? 'text-blue' : 'text-muted'}`}>{label}</p>
          <div className="absolute right-0">{action}</div>
        </div>
      ) : (
        <p className={`font-display ${compact ? 'text-h3' : 'text-h1'} ${active ? 'text-blue' : 'text-muted'}`}>{label}</p>
      )}
      {/* On /scan 5px more between the title and the icon under it (9px, not 4px; the user, 2026-12-18). */}
      <div className={`flex w-full min-w-0 flex-1 flex-col justify-center ${compact ? 'mt-[0.3125rem]' : ''}`}>{children}</div>
      {onRescan && (
        <div className={`mt-auto grid w-full gap-2 ${compact ? 'pt-2' : 'pt-3'}`}>
          {problem && (
            <p className="text-body font-semibold text-red">
              <span aria-hidden="true">! </span>
              {problem}
            </p>
          )}
          {!problem && note && (
            <p className="text-body font-semibold text-sun-ink">
              <span aria-hidden="true">i </span>
              {note}
            </p>
          )}
          <button
            type="button"
            onClick={onRescan}
            aria-label={`Scan ulang ${label.toLowerCase()}`}
            className="flex h-10 w-full shrink-0 items-center justify-center gap-1 whitespace-nowrap rounded-lg border border-line-strong bg-paper px-3 text-body-sm font-semibold text-ink shadow-sm hover:border-blue hover:text-blue"
          >
            <span aria-hidden="true">↺</span> Scan ulang
          </button>
        </div>
      )}
    </div>
  )
}

/** How many pieces are being made in this scan, right under the product name: what is left at
 * this process once the process and MULAI/SELESAI are known, else the job's qty. The worker changes
 * nothing here; the leader can change the qty when confirming. */
function ProductQty({ total, status }: { total: number; status: SlotStatus }) {
  return <p className="text-body-lg font-semibold tabular-nums">{status.qty ?? total} pcs</p>
}

/** /st5: the scanned job as bullet points (the user, 2026-12-19): type, colour, size, SO, account (SY,
 * WH0, …), the kanban's line, and what ST5 saved of it / its qty ("0/1"; the pieces not
 * saved yet show in Daftar terima, the user, 2026-12-19). Each fact is bullet · label · colon · value in
 * columns of its own, so the colons line up and a long value wraps under itself, never under its label
 * (the user, 2026-12-21: "masih berantakan"). Two equal columns from 320px, in pairs (Jenis / Size, SO /
 * Akun, Line / ST5) with Warna, the long one, across both, at most 512px wide in the middle; one column below
 * that. */
function ProductFacts({ product }: { product: ProductBrief }) {
  const last = product.steps.at(-1)
  const facts: { label: string; value: ReactNode; wide?: boolean }[] = [
    { label: 'Jenis', value: productTypeLabel(product.product_type) },
    { label: 'Size', value: product.size },
    { label: 'Warna', value: product.color, wide: true },
    {
      label: 'SO',
      value: product.so_number ? <span title={product.so_number}>{shortSo(product.so_number)}</span> : null,
    },
    { label: 'Akun', value: product.account ?? product.channel },
    { label: 'Line', value: jobLine(product) },
  ]
  if (last) {
    facts.push({
      label: last.label,
      value: (
        <span className="tabular-nums" title={`${last.finished_qty} dari ${product.qty} tersimpan`}>
          {last.finished_qty}/{product.qty}
        </span>
      ),
    })
  }
  return (
    <div className="@container w-full">
      <ul className="mx-auto grid max-w-lg grid-cols-1 gap-x-6 gap-y-1 text-left text-body @xs:grid-cols-2">
        {facts.map(({ label, value, wide }) => (
          <li key={label} className={`grid min-w-0 grid-cols-[0.75rem_2.75rem_0.75rem_1fr] ${wide ? '@xs:col-span-2' : ''}`}>
            <span className="text-muted" aria-hidden="true">
              •
            </span>
            <span className="text-muted">{label}</span>
            <span className="text-muted">:</span>
            <span className="min-w-0 font-semibold break-words text-ink">{value || '–'}</span>
          </li>
        ))}
      </ul>
    </div>
  )
}

/** The scan being built: the operator's ID card, then process card, MULAI/SELESAI and the product
 * last (asked in that order, accepted in any order).
 * The boxes only show what was scanned; nothing is picked by tapping, but a wrong scan can be
 * cleared with the box's "Scan ulang" button and scanned again. Once complete it goes into Baru
 * di-scan by itself (no qty to set: the leader changes it there before Konfirmasi). */
export default function SlotPanel(props: SlotPanelProps) {
  const {
    operator,
    onRescanOperator,
    slot,
    status,
    station,
    banner,
    onRescan,
    children,
    receiving = false,
    below,
  } = props
  const title = headline(slot, status, receiving)

  const lookup = slot.lookup?.state === 'found' ? slot.lookup.data : null
  const product = lookup?.product
  const facts = product ? [product.color, product.size].filter(Boolean) : []
  // /st5: the Produk box folded to a strip so the lists get the width (the user, 2026-12-18); kept on the
  // device like the sidebar, from 1024px only (stacked, the box is always whole).
  const [small, setSmall] = useState(() => receiving && localStorage.getItem(PRODUK_KEY) === 'small')
  const setProdukSmall = (next: boolean) => {
    setSmall(next)
    if (next) localStorage.setItem(PRODUK_KEY, 'small')
    else localStorage.removeItem(PRODUK_KEY)
  }
  const actionCode = station.default_action ? `barcode ${station.default_action}` : 'barcode MULAI atau SELESAI'
  // The process the worker is on (from the process card), for the sentences in Proses and Aksi.
  const processName = status.process?.label ?? slot.card?.process_name ?? null
  const processText = processName ? `proses ${processName}${slot.card?.part ? ` (${slot.card.part.toLowerCase()})` : ''}` : 'proses ini'
  const actionText = `${capitalize(processText)} ${slot.action === 'SELESAI' ? 'sudah selesai dikerjakan' : 'akan segera dikerjakan'}`
  return (
    <section aria-label="Scan" className="flex flex-1 flex-col gap-4">
      {/* No headline on screen: the boxes say what to scan next and a problem shows in the Produk box.
          Screen readers still hear each step. The scan list (children) is 32px under the boxes (on /scan
          27px, the tabs Produksi / Dikirim ke ST5; the user, 2026-12-18)
          and the /st5 lists 32px apart, so the md shadow (about 30px deep) fades out before the next card. The boxes are in scan order with arrows between them. They are
          compact and only as tall as their content (the user, 2026-12-18: Menunggu Konfirmasi and
          Daftar Produksi get the height); /st5's one Produk box is as tall as /scan's boxes (the user,
          2026-12-18). Stacked on narrow screens, each box as tall as its content. */}
      {/* /st5 from 1024px fills the window under the title bar (64px bar with its line + 24px above + 24px
          below): two columns on top, the Produk box on the left (20%) and Output ST5 with Daftar terima on the
          right (80%), and under them Sudah disimpan hari ini the whole width (`below`); the top row and that
          list half of the height each (the user, 2026-12-19). Kecilkan slides the left column to a 64px strip:
          only its width animates; the box keeps its width (20% of this row, `cqw`), clipped and faded, so
          nothing in it lays out again on every frame (the user, 2026-12-18: a grid change was choppy). */}
      <div className={receiving ? 'flex flex-col gap-8 lg:min-h-[calc(100dvh_-_7rem_-_var(--demo-bar-h))] lg:gap-[0.9375rem]' : 'contents'}>
      <div className={receiving ? '@container flex flex-col gap-8 lg:flex-[1_1_0] lg:flex-row lg:gap-[0.9375rem]' : '@container flex flex-col'}>
        <div
          className={
            receiving
              ? `relative flex min-w-0 flex-col lg:shrink-0 lg:overflow-clip lg:[overflow-clip-margin:1rem] lg:transition-[width] lg:duration-300 lg:ease-out ${
                  small ? 'lg:w-16' : 'lg:w-[calc((100cqw_-_0.9375rem)/5)]'
                }`
              : 'contents'
          }
        >
        {/* /st5 folded: a strip as tall as the box, "Produk" and the scanned style written upwards; a click
            opens the box again. */}
        {receiving && (
          <button
            type="button"
            onClick={() => setProdukSmall(false)}
            aria-label="Lebarkan kotak Produk"
            title="Lebarkan kotak Produk"
            className={`absolute inset-y-0 left-0 z-10 hidden w-16 flex-col items-center gap-3 overflow-hidden rounded-xl border border-blue bg-paper pt-2.5 pb-3 shadow-[inset_0_0_0_2px_var(--color-blue),var(--shadow-md)] transition-[opacity,visibility] duration-300 hover:bg-blue-soft lg:flex ${
              small ? 'visible opacity-100' : 'invisible opacity-0'
            }`}
          >
            <span className="grid h-10 place-items-center text-blue" aria-hidden="true">
              <svg viewBox="0 0 16 16" className="size-4" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
                <path d="m6 4 4 4-4 4" />
              </svg>
            </span>
            <span className="rotate-180 font-display text-h3 text-blue [writing-mode:vertical-rl]">Produk</span>
            {product?.style && (
              <span className="min-h-0 rotate-180 truncate text-body font-semibold text-ink [writing-mode:vertical-rl]">
                {product.style}
              </span>
            )}
          </button>
        )}
        {banner}
        <p aria-live="polite" className="sr-only">
          {title.text}
          {title.hint ? `. ${title.hint}` : ''}
        </p>
        <div
          className={
            receiving
              ? 'flex flex-1 flex-col'
              : // Four in a row where each still gets about 200px, 2 × 2 below that, stacked on a phone. By the
                // width of this row, not the window's: the open sidebar takes 200px (the user, 2026-12-23: at
                // 1270px they were stacked and Menunggu Konfirmasi was below the fold).
                'flex flex-col gap-[0.6875rem] @2xl:grid @2xl:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] @5xl:flex @5xl:flex-row @5xl:gap-[0.9375rem]'
          }
        >
          {/* /st5 needs no ID card: the product is scanned straight away. */}
          {!receiving && (
            <>
          <Field
            className="min-h-28 min-w-0 flex-1"
            compact
            label="Karyawan"
            need={status.need}
            wanted="operator"
            onRescan={operator ? onRescanOperator : undefined}
          >
            {operator ? (
              <Scanned icon="operator" compact>
                <p className="font-display text-h2">{operator.name}</p>
              </Scanned>
            ) : (
              <ScanPrompt text="Scan barcode karyawan untuk mulai" need={status.need} wanted="operator" compact />
            )}
          </Field>
          <FlowArrow />
            </>
          )}

          {/* Produksi: process card and MULAI/SELESAI before the product; /st5: both are implied (GUDANG, SELESAI). */}
          {!receiving && (
            <>
          <Field
            className="min-h-28 min-w-0 flex-1"
            compact
            label="Proses"
            need={status.need}
            wanted="card"
            onRescan={slot.card ? () => onRescan('card') : undefined}
            // A card that does not fit this product (SWATCH-QC on a sweater) is refused here.
            problem={slot.card && status.need === 'card' ? status.problem : null}
          >
            {slot.card ? (
              <Scanned icon="process" compact>
                <p className="text-body-lg">
                  <strong className="block font-display text-h2">
                    {status.process?.label ?? slot.card.process_name}
                  </strong>
                  {slot.card.part && <span className="block font-semibold">{slot.card.part}</span>}
                  {/* Description on one line, cut with "…" when it does not fit; the whole text on hover
                      (the user, 2026-12-18). */}
                  <span
                    className="mt-1 block truncate text-body text-muted"
                    title={`Saat ini akan mengerjakan ${processText}, kartu ${slot.card.code}`}
                  >
                    Saat ini akan mengerjakan {processText}, kartu {slot.card.code}
                  </span>
                </p>
              </Scanned>
            ) : (
              <ScanPrompt text="Scan barcode proses" need={status.need} wanted="card" compact />
            )}
          </Field>
          <FlowArrow turn />

          <Field
            className="min-h-28 min-w-0 flex-1"
            compact
            label="Aksi"
            need={status.need}
            wanted="action"
            onRescan={slot.action ? () => onRescan('action') : undefined}
          >
            {slot.action ? (
              <Scanned icon={slot.action === 'SELESAI' ? 'finish' : 'start'} compact>
                <p className="font-display text-h2">{slot.action}</p>
                {/* One line, like the Proses box's. */}
                <p className="mt-1 truncate text-body text-muted" title={actionText}>
                  {actionText}
                </p>
              </Scanned>
            ) : (
              <ScanPrompt text={`Scan ${actionCode}`} need={status.need} wanted="action" compact />
            )}
          </Field>
          <FlowArrow />
            </>
          )}

          <Field
            // /st5: the compact box of /scan; in two columns (1024px and up) as tall as the top row.
            className={
              receiving
                ? `min-h-[9.375rem] min-w-0 flex-1 lg:min-h-60 lg:w-[calc((100cqw_-_0.9375rem)/5)] lg:transition-[opacity,visibility] lg:duration-300 ${
                    small ? 'lg:invisible lg:opacity-0' : ''
                  }`
                : 'min-h-28 min-w-0 flex-1'
            }
            compact
            label="Produk"
            // /st5: Kecilkan folds the box to a strip (1024px and up, where the columns are side by side).
            action={
              receiving ? (
                <button
                  type="button"
                  onClick={() => setProdukSmall(true)}
                  aria-label="Kecilkan kotak Produk"
                  title="Kecilkan kotak Produk"
                  className="hidden size-8 place-items-center rounded-lg border border-line bg-paper text-muted hover:border-blue hover:text-blue lg:grid"
                >
                  <svg viewBox="0 0 16 16" className="size-4" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="m10 4-4 4 4 4" />
                  </svg>
                </button>
              ) : undefined
            }
            // /st5: the product box always waits for the next tag; it shows the last one scanned.
            // Scan ulang there only empties the box: the tag stays in Baru di-scan (Hapus removes it).
            need={receiving ? 'barcode' : status.need}
            wanted="barcode"
            onRescan={slot.barcode ? () => onRescan('barcode') : undefined}
            // The product is scanned last: why the scan cannot go into Menunggu Konfirmasi shows here.
            problem={!receiving && slot.barcode && title.tone === 'problem' && status.need !== 'card' ? title.text : null}
            // A SELESAI no MULAI covers still goes in; the note says so, under the problem's place.
            note={!receiving && slot.barcode ? status.note : null}
          >
            {!slot.barcode ? (
              <ScanPrompt text="Scan barcode produk" need={status.need} wanted="barcode" compact />
            ) : receiving ? (
              // /st5: no icon; the product's photo after every scan (no Sembunyikan gambar since 2026-12-19), the
              // name, then what to know about the job as bullet points (the user, 2026-12-19).
              <div className="flex min-h-0 w-full flex-1 flex-col items-center gap-2">
                {product && <ProductPhoto key={product.image_url ?? ''} url={product.image_url} match={product.image_match} />}
                {product?.style ? (
                  <p className="font-display text-h2">{product.style}</p>
                ) : (
                  <p className="font-display text-h2 tabular-nums break-all">{slot.barcode}</p>
                )}
                {/* The kanban's STOCK? and FCL / AIR from Salesforce, right under the name (the user, 2026-12-22). */}
                {product && <ShipPills stock={product.stock} shipping={product.shipping} est={product.est_shipment} />}
                {product && <ProductFacts product={product} />}
                {/* Where the job's pieces are, ST5's own place first: what is still to come (the user, 2026-12-23). */}
                {product && <JobStages stages={product.stages} />}
                {slot.lookup?.state === 'loading' && <Loading text="Memuat produk…" size="sm" />}
                {slot.lookup?.state === 'offline' && (
                  <p className="text-body text-sun-ink">
                    Detail produk tidak bisa dimuat (offline). Scan tetap bisa dicatat.
                  </p>
                )}
              </div>
            ) : (
              <Scanned icon="product" compact>
                <div className="grid gap-2">
                  {/* Sweater or hanging swatch, as a word above the name (the same in Daftar Produksi). */}
                  {product && (
                    <p className="justify-self-center rounded-full border border-line bg-subtle px-3 py-0.5 text-body-sm font-semibold text-ink">
                      {productTypeLabel(product.product_type)}
                    </p>
                  )}
                  {/* The product's name only; the barcode stands in while the product is unknown. */}
                  {product?.style ? (
                    <p className="py-[0.1875rem] font-display text-h2">{product.style}</p>
                  ) : (
                    <p className="font-display text-h2 tabular-nums break-all">{slot.barcode}</p>
                  )}
                  {product && <ProductQty total={product.qty} status={status} />}
                  {facts.length > 0 && <p className="text-body text-muted">{facts.join(', ')}</p>}
                  {/* Where the job's pieces are ("Antri linking 6"), the scanned process's places outlined
                      (the user, 2026-12-23). */}
                  {product && (
                    <JobStages
                      stages={product.stages}
                      process={status.process?.code ?? null}
                      received={product.steps.at(-1)?.done_qty ?? 0}
                    />
                  )}
                  {/* How far each part of a step being worked on is (the user, 2026-12-25). */}
                  {product && (
                    <JobParts
                      stages={product.stages}
                      steps={product.steps}
                      qty={product.qty}
                      process={status.process?.code ?? null}
                      part={status.process?.part ?? null}
                    />
                  )}
                  {slot.lookup?.state === 'loading' && (
                    <Loading text="Memuat produk…" size="sm" className="justify-self-center" />
                  )}
                  {slot.lookup?.state === 'offline' && (
                    <p className="text-body text-sun-ink">
                      Detail produk tidak bisa dimuat (offline). Scan tetap bisa dicatat.
                    </p>
                  )}
                </div>
              </Scanned>
            )}
          </Field>
        </div>
        </div>
        {/* /st5: the right column, as tall as the Produk box. */}
        <div className={`${receiving ? 'lg:flex-1' : 'mt-[1.6875rem]'} flex min-w-0 flex-col gap-8 empty:hidden`}>
          {children}
        </div>
      </div>
      {receiving && below}
      </div>
    </section>
  )
}
