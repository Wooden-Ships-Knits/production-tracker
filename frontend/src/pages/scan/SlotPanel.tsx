import { useState, type ReactNode } from 'react'
import type { Action, CardOut, StationConfig } from '../../lib/api.ts'
import type { Need, Slot, SlotStatus } from '../../lib/slot.ts'
import ProgressChips from './ProgressChips.tsx'

interface SlotPanelProps {
  slot: Slot
  status: SlotStatus
  station: StationConfig
  cards: CardOut[]
  onAction: (action: Action) => void
  onCard: (card: CardOut | null) => void
  onQty: (qty: number | null) => void
  onAdd: () => void
  onCancel: () => void
}

const SOURCE: Record<string, string> = {
  card: 'dari kartu',
  'open-work': 'dari pekerjaan Anda yang belum selesai',
  station: 'bawaan stasiun',
  server: 'ditentukan server saat online',
}

function headline(slot: Slot, status: SlotStatus): { text: string; tone: 'ask' | 'problem' | 'ready' } {
  if (status.ready) return { text: 'Cek qty, lalu Tambah', tone: 'ready' }
  if (status.need === 'barcode') return { text: 'Scan barcode produk', tone: 'ask' }
  if (slot.lookup?.state === 'loading') return { text: 'Memuat produk…', tone: 'ask' }
  if (status.need === 'action') return { text: 'Scan kartu MULAI atau SELESAI', tone: 'ask' }
  if (status.need === 'card') return { text: status.problem ?? 'Scan kartu proses', tone: 'ask' }
  return { text: status.problem ?? 'Periksa scan ini', tone: 'problem' }
}

function Field({ label, need, wanted, children }: { label: string; need: Need; wanted: Need; children: ReactNode }) {
  const active = need === wanted
  return (
    <div
      className={`grid gap-1 rounded-2xl border-2 px-5 py-3 sm:grid-cols-[6rem_1fr] sm:items-start sm:gap-4 ${
        active ? 'border-sun' : 'border-navy-3'
      }`}
    >
      <p className={`pt-1 text-lg font-semibold ${active ? 'text-sun' : 'text-navy-4'}`}>{label}</p>
      <div className="min-w-0">{children}</div>
    </div>
  )
}

/** The qty the worker takes or hands over; starts at what is left, the numpad overrides it. */
function QtyPad({ status, onQty }: { status: SlotStatus; onQty: (qty: number | null) => void }) {
  const [typed, setTyped] = useState('')
  const shown = status.qty
  const type = (next: string) => {
    const clean = next.replace(/^0+/, '').slice(0, 4)
    setTyped(clean)
    onQty(clean ? Number(clean) : null)
  }
  const step = (delta: number) => {
    const next = Math.max(1, (shown ?? status.remaining ?? 0) + delta)
    setTyped(String(next))
    onQty(next)
  }
  const key = 'h-12 rounded-xl bg-navy-3 font-display text-3xl font-semibold active:bg-navy-4 disabled:opacity-40'
  return (
    <div className="grid gap-3">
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
      <div className="grid max-w-md grid-cols-6 gap-2" aria-label="Ketik qty">
        {['1', '2', '3', '4', '5'].map((digit) => (
          <button key={digit} type="button" className={key} onClick={() => type(typed + digit)}>
            {digit}
          </button>
        ))}
        <button type="button" className={`${key} text-lg`} onClick={() => type(typed.slice(0, -1))}>
          Hapus
        </button>
        {['6', '7', '8', '9', '0'].map((digit) => (
          <button key={digit} type="button" className={key} onClick={() => type(typed + digit)}>
            {digit}
          </button>
        ))}
        <button type="button" className={`${key} text-lg`} onClick={() => type('')}>
          Sisa
        </button>
      </div>
    </div>
  )
}

/** The scan being built: product, MULAI/SELESAI, process card and qty, in any order. */
export default function SlotPanel(props: SlotPanelProps) {
  const { slot, status, station, cards, onAction, onCard, onQty, onAdd, onCancel } = props
  const title = headline(slot, status)
  const lookup = slot.lookup?.state === 'found' ? slot.lookup.data : null
  const product = lookup?.product
  const facts = product ? [product.color, product.size, `${product.qty} pcs`, product.so_number].filter(Boolean) : []
  const fixedAction = station.default_action
  return (
    <section aria-labelledby="slot-title" className="grid gap-4">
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

      <Field label="Produk" need={status.need} wanted="barcode">
        {!slot.barcode ? (
          <p className="text-xl text-navy-4">Belum ada barcode</p>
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
        <div role="radiogroup" aria-label="Aksi" className="flex flex-wrap gap-3">
          {(['MULAI', 'SELESAI'] as const).map((value) => {
            const active = slot.action === value
            const locked = fixedAction !== null && value !== fixedAction
            return (
              <button
                key={value}
                type="button"
                role="radio"
                aria-checked={active}
                disabled={locked}
                onClick={() => onAction(value)}
                className={`rounded-xl border-2 px-6 py-2 font-display text-3xl font-bold disabled:opacity-30 ${
                  active ? 'border-snow bg-snow text-navy' : 'border-navy-3 text-navy-4'
                }`}
              >
                {value}
              </button>
            )
          })}
        </div>
      </Field>

      <Field label="Proses" need={status.need} wanted="card">
        <div className="flex flex-wrap items-center justify-between gap-3">
          {status.process ? (
            <p className="text-xl">
              <strong className="font-display text-3xl font-semibold">{status.process.label}</strong>
              {status.process.part && <span className="font-semibold"> {status.process.part}</span>}
              <span className="block text-base text-navy-4">{SOURCE[status.process.source]}</span>
            </p>
          ) : (
            <p className="text-xl text-navy-4">{status.need === 'card' ? 'Scan kartu proses' : 'Belum ditentukan'}</p>
          )}
          <label className="text-base text-navy-4">
            <span className="sr-only">Pilih kartu proses tanpa scan</span>
            <select
              className="rounded-lg border-2 border-navy-3 bg-navy px-3 py-2 text-lg text-snow"
              value={slot.card?.code ?? ''}
              onChange={(e) => onCard(cards.find((c) => c.code === e.target.value) ?? null)}
            >
              <option value="">Tanpa kartu</option>
              {cards.map((card) => (
                <option key={card.code} value={card.code}>
                  {card.code}
                </option>
              ))}
            </select>
          </label>
        </div>
      </Field>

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
