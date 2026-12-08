import type { ReactNode } from 'react'
import type { StationConfig } from '../../lib/api.ts'
import type { Need, Slot, SlotStatus } from '../../lib/slot.ts'
import ProgressChips from './ProgressChips.tsx'

interface SlotPanelProps {
  slot: Slot
  status: SlotStatus
  station: StationConfig
  onQty: (qty: number | null) => void
  onAdd: () => void
  onCancel: () => void
}

function headline(slot: Slot, status: SlotStatus): { text: string; tone: 'ask' | 'problem' | 'ready' } {
  if (status.ready) return { text: 'Cek qty, lalu Tambah', tone: 'ready' }
  if (status.need === 'barcode') return { text: 'Scan barcode produk', tone: 'ask' }
  if (slot.lookup?.state === 'loading') return { text: 'Memuat produk…', tone: 'ask' }
  if (status.need === 'action') return { text: 'Scan kartu MULAI atau SELESAI', tone: 'ask' }
  if (status.need === 'card') return { text: status.problem ?? 'Scan kartu proses', tone: 'ask' }
  return { text: status.problem ?? 'Periksa scan ini', tone: 'problem' }
}

/** One box of the scan; the box the worker should scan next has a yellow border. */
function Field({ label, need, wanted, children }: { label: string; need: Need; wanted: Need; children: ReactNode }) {
  const active = need === wanted
  return (
    <div className={`grid content-start gap-2 rounded-2xl border-2 px-5 py-4 ${active ? 'border-sun' : 'border-navy-3'}`}>
      <p className={`text-lg font-semibold ${active ? 'text-sun' : 'text-navy-4'}`}>{label}</p>
      <div className="min-w-0">{children}</div>
    </div>
  )
}

/** The qty the worker takes or hands over; starts at what is left, − and + change it. */
function QtyPad({ status, onQty }: { status: SlotStatus; onQty: (qty: number | null) => void }) {
  const shown = status.qty
  const step = (delta: number) => onQty(Math.max(1, (shown ?? status.remaining ?? 0) + delta))
  const key = 'h-12 rounded-xl bg-navy-3 font-display text-3xl font-semibold active:bg-navy-4 disabled:opacity-40'
  return (
    <div className="flex items-center gap-3">
      <button type="button" className={`${key} w-16`} onClick={() => step(-1)} aria-label="Kurangi qty">
        −
      </button>
      <output
        className="flex h-16 min-w-28 items-center justify-center rounded-xl bg-snow px-4 font-display text-5xl font-bold tabular-nums text-navy"
        aria-label="Qty"
      >
        {shown ?? '–'}
      </output>
      <button type="button" className={`${key} w-16`} onClick={() => step(1)} aria-label="Tambah qty">
        +
      </button>
      <p className="text-lg leading-tight text-navy-4">
        {status.remaining !== null ? (
          <>
            pcs, sisa <strong className="text-snow tabular-nums">{status.remaining}</strong>
          </>
        ) : (
          'pcs, sisa dihitung server'
        )}
      </p>
    </div>
  )
}

/** The scan being built: product, MULAI/SELESAI and process card, all three scanned (in any order),
 * then qty. The boxes only show what was scanned; there is nothing to tap or pick. */
export default function SlotPanel(props: SlotPanelProps) {
  const { slot, status, station, onQty, onAdd, onCancel } = props
  const title = headline(slot, status)
  const lookup = slot.lookup?.state === 'found' ? slot.lookup.data : null
  const product = lookup?.product
  const facts = product ? [product.color, product.size, `${product.qty} pcs`, product.so_number].filter(Boolean) : []
  const actionCard = station.default_action ? `kartu ${station.default_action}` : 'kartu MULAI atau SELESAI'
  return (
    <section aria-labelledby="slot-title" className="flex flex-1 flex-col gap-4">
      <h2
        id="slot-title"
        aria-live="polite"
        className={`font-display text-5xl font-bold leading-none ${
          title.tone === 'problem' ? 'text-crit-on-dark' : title.tone === 'ready' ? 'text-ok-on-dark' : ''
        }`}
      >
        {title.text}
      </h2>
      {title.tone === 'ready' && (
        <p className="-mt-2 text-lg text-navy-4">Atau langsung scan barcode berikutnya: scan ini ikut masuk daftar.</p>
      )}

      {/* The three boxes fill the screen height that is left (the qty row takes its share when shown). */}
      <div className="grid min-h-48 flex-1 gap-4 md:grid-cols-3">
        <Field label="Produk" need={status.need} wanted="barcode">
          {!slot.barcode ? (
            <p className="text-xl text-navy-4">Scan barcode produk</p>
          ) : (
            <div className="grid gap-2">
              <p className="flex flex-wrap items-baseline gap-x-4">
                <span className="font-display text-3xl font-bold tabular-nums">{slot.barcode}</span>
                {product?.style && <span className="text-xl font-semibold">{product.style}</span>}
              </p>
              {facts.length > 0 && <p className="text-lg text-navy-4">{facts.join(', ')}</p>}
              {slot.lookup?.state === 'offline' && (
                <p className="text-lg text-sun">Detail produk tidak bisa dimuat (offline). Scan tetap bisa dicatat.</p>
              )}
              {product && (
                <ProgressChips steps={product.steps} qty={product.qty} current={status.process?.code ?? null} />
              )}
            </div>
          )}
        </Field>

        <Field label="Aksi" need={status.need} wanted="action">
          {slot.action ? (
            <p className="font-display text-4xl font-bold">{slot.action}</p>
          ) : (
            <p className="text-xl text-navy-4">Scan {actionCard}</p>
          )}
        </Field>

        <Field label="Proses" need={status.need} wanted="card">
          {slot.card ? (
            <p className="text-xl">
              <strong className="font-display text-4xl font-bold">{status.process?.label ?? slot.card.process_name}</strong>
              {slot.card.part && <span className="block font-semibold">{slot.card.part}</span>}
              <span className="block text-base text-navy-4">kartu {slot.card.code}</span>
            </p>
          ) : (
            <p className="text-xl text-navy-4">Scan kartu proses</p>
          )}
        </Field>
      </div>

      {slot.barcode && status.process && (
        <Field label="Qty" need={status.need} wanted={null}>
          <QtyPad key={`${slot.scannedAt}-${slot.action}-${slot.card?.code}`} status={status} onQty={onQty} />
        </Field>
      )}

      {slot.barcode && (
        <div className="flex flex-wrap gap-3">
          <button
            type="button"
            onClick={onAdd}
            disabled={!status.ready}
            className="rounded-xl bg-snow px-8 py-4 font-display text-3xl font-bold text-navy disabled:opacity-30"
          >
            Tambah ke daftar
          </button>
          <button
            type="button"
            onClick={onCancel}
            className="rounded-xl border-2 border-navy-3 px-6 py-4 text-xl font-semibold text-navy-4 hover:border-navy-4"
          >
            Batal
          </button>
        </div>
      )}
    </section>
  )
}
