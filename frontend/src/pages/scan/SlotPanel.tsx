import { useState, type ReactNode } from 'react'
import type { StationConfig, StepProgress } from '../../lib/api.ts'
import type { Need, Slot, SlotPart, SlotStatus } from '../../lib/slot.ts'
import { productTypeLabel } from '../../lib/format.ts'
import { Loading } from '../../components/ui/loading.tsx'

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
  /** /st5: pieces of the product on screen waiting in "Baru di-scan" (not saved yet). */
  pendingPieces?: number
  /** /st5: shown next to the Produk box, the same height (the output chart). */
  aside?: ReactNode
}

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
      hint: 'Satu scan = 1 qty (ubah dengan − + di Daftar terima). Cek, lalu Simpan.',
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

/** /st5, above the product's name: its photo, or a box saying there is none (also when the
 * picture fails to load). Keyed by the URL where it is used, so a new product tries again. */
function ProductPhoto({ url }: { url: string | null | undefined }) {
  const [failed, setFailed] = useState(false)
  if (url && !failed) {
    return (
      <img
        src={url}
        alt="Foto produk"
        onError={() => setFailed(true)}
        className="size-40 rounded-lg border border-line bg-subtle object-contain"
      />
    )
  }
  return (
    <div className="grid size-40 content-center justify-items-center gap-2 rounded-lg border border-dashed border-line-strong bg-subtle px-3">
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

/** What was scanned in a box: its icon in a soft blue circle (or `media`, e.g. the product photo
 * on /st5, in its place), the item under it, both centred. */
function Scanned({
  icon,
  media,
  compact = false,
  children,
}: {
  icon: keyof typeof ICON_PATHS
  media?: ReactNode
  compact?: boolean
  children: ReactNode
}) {
  return (
    <div className={`flex flex-col items-center ${compact ? 'gap-2' : 'gap-3'}`}>
      {media ?? <span className={`grid place-items-center rounded-full bg-blue-soft text-blue ${compact ? 'size-10' : 'size-14'}`} aria-hidden="true">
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
      </span>}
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
  className?: string
  children: ReactNode
}) {
  const active = need === wanted
  const frame = active ? 'border-blue shadow-[inset_0_0_0_2px_var(--color-blue),var(--shadow-md)]' : 'border-line shadow-md'
  return (
    <div className={`flex flex-col items-center gap-1 rounded-xl border bg-paper px-5 text-center ${compact ? 'py-3' : 'py-4'} ${className} ${frame}`}>
      {/* Box titles use the headline's font and size ("Siapa yang bekerja di stasiun ini?": H1). */}
      <p className={`font-display ${compact ? 'text-h3' : 'text-h1'} ${active ? 'text-blue' : 'text-muted'}`}>{label}</p>
      {/* On /scan 5px more between the title and the icon under it (9px, not 4px; the user, 2026-12-18). */}
      <div className={`flex w-full min-w-0 flex-1 flex-col justify-center ${compact ? 'mt-[5px]' : ''}`}>{children}</div>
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

/** /st5, under the product: what the warehouse has of this job, in words, counting the tags still
 * waiting in "Baru di-scan": "ST5: 3 tersimpan +1 belum disimpan, dari 4". */
function ReceivedSoFar({ product, pending }: { product: { qty: number; steps: StepProgress[] }; pending: number }) {
  const last = product.steps.at(-1)
  if (!last) return null
  return (
    <p
      className={`justify-self-center rounded-sm px-3 py-1 text-body-sm ${
        pending > 0 ? 'bg-sun-soft text-sun-ink' : 'bg-subtle text-ink'
      }`}
    >
      <span className="font-semibold">{last.label}:</span> <span className="tabular-nums">{last.finished_qty}</span>{' '}
      tersimpan
      {pending > 0 && <span className="font-semibold tabular-nums"> +{pending} belum disimpan</span>}
      <span className="tabular-nums">, dari {product.qty}</span>
    </p>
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
    pendingPieces = 0,
    aside,
  } = props
  const title = headline(slot, status, receiving)

  const lookup = slot.lookup?.state === 'found' ? slot.lookup.data : null
  const product = lookup?.product
  const facts = product ? [product.color, product.size].filter(Boolean) : []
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
          and the /st5 lists 32px apart, so the md shadow (about 30px deep) fades out before the next card. The boxes are in scan order with arrows between them. On /st5, in a
          row (1024px and up) they take about half of the height under the header (50dvh - 7rem -
          5px) and grow when the content needs it. On /scan they are compact and only as tall as
          their content (the user, 2026-12-18: Menunggu Konfirmasi and Daftar Produksi get the
          height). Stacked on narrow screens, each box as tall as its content. */}
      <div className="flex flex-col">
        {banner}
        <p aria-live="polite" className="sr-only">
          {title.text}
          {title.hint ? `. ${title.hint}` : ''}
        </p>
        <div
          className={
            receiving
              ? 'flex flex-col gap-5 lg:min-h-[max(18rem,calc(50dvh_-_7rem_-_5px))] lg:flex-row lg:gap-8'
              : 'flex flex-col gap-[11px] xl:flex-row xl:gap-[15px]'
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
          <FlowArrow />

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
            className="min-h-28 min-w-0 flex-1"
            compact={!receiving}
            label="Produk"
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
              <ScanPrompt text="Scan barcode produk" need={status.need} wanted="barcode" compact={!receiving} />
            ) : (
              <Scanned
                icon="product"
                compact={!receiving}
                // /st5: the product's photo in place of the icon, once the barcode is a known product.
                media={
                  receiving && product ? (
                    <ProductPhoto key={product.image_url ?? ''} url={product.image_url} />
                  ) : undefined
                }
              >
                <div className="grid gap-2">
                  {/* Sweater or hanging swatch, as a word above the name (the same in Daftar Produksi). */}
                  {product && (
                    <p className="justify-self-center rounded-full border border-line bg-subtle px-3 py-0.5 text-body-sm font-semibold text-ink">
                      {productTypeLabel(product.product_type)}
                    </p>
                  )}
                  {/* The product's name only; the barcode stands in while the product is unknown. */}
                  {product?.style ? (
                    <p className="py-[3px] font-display text-h2">{product.style}</p>
                  ) : (
                    <p className="font-display text-h2 tabular-nums break-all">{slot.barcode}</p>
                  )}
                  {product && !receiving && <ProductQty total={product.qty} status={status} />}
                  {product && receiving && <ReceivedSoFar product={product} pending={pendingPieces} />}
                  {facts.length > 0 && <p className="text-body text-muted">{facts.join(', ')}</p>}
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
          {aside}
        </div>
        <div className={`${receiving ? 'mt-8' : 'mt-[27px]'} flex min-w-0 flex-col gap-8 empty:hidden`}>
          {children}
        </div>
      </div>
    </section>
  )
}
