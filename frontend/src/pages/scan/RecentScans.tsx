import { useEffect, useRef, useState } from 'react'
import { dayTime, num, salesforceSo } from '../../lib/format.ts'
import type { Shipping } from '../../lib/api.ts'
import type { Problem } from '../../lib/receiving.ts'
import { ShipLine, StockText } from './ShipInfo.tsx'
import { cellX, panel, panelBody, panelHeader, panelThead, panelTitle } from '../../components/panel.ts'

/** One line of /st5 "Baru di-scan": a tag waiting to be saved, or one the server held or refused. */
export interface ReceivingRow {
  id: string
  barcode: string
  at: string
  qty: number
  product: {
    so: string | null
    style: string | null
    color: string | null
    size: string | null
    /** The kanban's line of the job (`jobLine`). */
    line?: string | null
    /** The kanban's STOCK? column (ASAP, PRE PRODUCE, …). */
    stock?: string | null
    qty: number
    status: string | null
    /** The product's photo, small (from Dropbox, app/product_photos.py). */
    photo?: string | null
    /** FCL / AIR and the Est. Shipment ('01-06 FCL', for an FCL container's day) from Salesforce (the user,
     * 2026-12-22). */
    shipping?: Shipping | null
    est?: string | null
  } | null
  /** draft: not saved yet; held: saved but held by the server; rejected: refused by the server. */
  kind: 'draft' | 'held' | 'rejected'
  problem: Problem | null
  /** A repeat the operator already called another qty of the job (Terima). */
  confirmed: boolean
  reason: string | null
  /** The job's kanban barcode (the scanned code may be a UPC), to mark it in "Sudah disimpan". */
  kanban: string | null
  /** Pieces already received at ST5 (saved, without this tag) and the job's kanban qty; null when
   * unknown. The row shows received + earlier + qty of total. */
  received: number | null
  total: number | null
  /** Pieces of the same barcode earlier in this list, not saved yet. */
  earlier: number
  /** The most pieces this tag may carry (a draft's − qty +); null when unknown or not a draft. */
  max: number | null
  /** Beyond what the line sent (Kirim ke ST5): a warning only, Simpan stays open. */
  unsent?: boolean
  /** Pieces the line sent to ST5. */
  sent?: number | null
}

type Act = (row: ReceivingRow) => Promise<string | null>

const stepper =
  'grid size-9 place-items-center rounded-lg border border-line bg-paper font-display text-h3 shadow-sm hover:bg-subtle active:bg-line disabled:opacity-40'

// The cells of the other /st5 lists (Dikirim dari line, Sudah disimpan hari ini); no barcode
// column, like them (the user, 2026-12-12).
const th = `${cellX} py-2 text-left text-caption font-semibold uppercase tracking-wide text-muted whitespace-nowrap`
const td = `${cellX} py-2`

/** A tag scan takes what its job has left (receiveQty); − qty + changes a draft's pieces before Simpan (the user, 2026-12-10), up to what its job and
 * order have left. Held or refused tags show their qty only. */
function Qty({ row, onQty }: { row: ReceivingRow; onQty: (row: ReceivingRow, qty: number) => void }) {
  if (row.kind !== 'draft') return <span className="font-semibold tabular-nums">{num(row.qty)}</span>
  return (
    <div className="flex items-center justify-end gap-1.5" role="group" aria-label={`Qty ${row.barcode}`}>
      <button
        type="button"
        className={stepper}
        aria-label="Kurangi qty"
        disabled={row.qty <= 1}
        onClick={() => onQty(row, Math.max(1, row.qty - 1))}
      >
        −
      </button>
      <output className="min-w-7 text-center text-body-lg font-semibold tabular-nums">{num(row.qty)}</output>
      <button
        type="button"
        className={stepper}
        aria-label="Tambah qty"
        disabled={row.max !== null && row.qty >= row.max}
        onClick={() => onQty(row, row.qty + 1)}
      >
        +
      </button>
    </div>
  )
}

/** Where the job stands with this tag counted, in words: "Ke-1 dari 1", "Ke-2 dari 8". Over the
 * job's qty ("ke-5 dari 4") is red; a repeat to decide is yellow. Under it: how many pieces are
 * saved already and how many wait earlier in this list. */
function Progress({ row }: { row: ReceivingRow }) {
  if (row.received === null || row.total === null) return <span className="text-muted">–</span>
  const withThis = row.received + row.earlier + row.qty
  const repeat = row.kind === 'held' || row.problem?.kind === 'repeat'
  const over = row.problem?.kind === 'over' || row.problem?.kind === 'limit' || withThis > row.total
  const tone = over ? 'text-red' : repeat ? 'text-sun-ink' : 'text-ink'
  // Pieces of the job in this list before this tag, and saved before it: in words, not a fraction.
  const detail = `${num(row.received)} tersimpan${row.earlier > 0 ? `, ${num(row.earlier)} di daftar` : ''}`
  return (
    <span className={`grid whitespace-nowrap ${tone}`}>
      <span className="font-semibold tabular-nums">
        {over && <span aria-hidden="true">✕ </span>}Ke-{num(withThis)} dari {num(row.total)}
      </span>
      <span className="text-caption text-muted">{detail}</span>
    </span>
  )
}

/** The row's colour: red when the tag goes over the job or was refused, yellow while a repeat
 * waits for Terima / Buang; the words in Keterangan say which (status is never colour alone). */
function rowMark(row: ReceivingRow): string {
  if (row.kind === 'rejected') return 'bg-red-soft'
  const kind = row.problem?.kind
  if (kind === 'over' || kind === 'limit' || kind === 'missing') return 'bg-red-soft'
  if (row.kind === 'held' || kind === 'repeat') return 'bg-sun-soft'
  return ''
}

/** A click on a tick box leaves no focus behind: keys aimed at an input are not read as a scan
 * (useScanner), so a focused box would swallow the next tag. */
const release = (e: { currentTarget: HTMLElement }) => e.currentTarget.blur()

/** The header's tick box: ticked when every row is, a dash when some are. */
function SelectAll({ all, some, onChange }: { all: boolean; some: boolean; onChange: () => void }) {
  const box = useRef<HTMLInputElement>(null)
  useEffect(() => {
    if (box.current) box.current.indeterminate = some && !all
  }, [all, some])
  return (
    <input
      ref={box}
      type="checkbox"
      className="size-5 cursor-pointer accent-blue align-middle"
      aria-label="Pilih semua baris"
      checked={all}
      onChange={onChange}
      onClick={release}
    />
  )
}

/** /st5: the tags just scanned, newest first, with "Simpan" for all of them. A tag with a problem
 * is solved in its row (Terima / Buang, or Hapus); Simpan opens only when nothing is left to solve.
 * Rows can be ticked (one by one or all in the header) and taken out together with "Hapus (N)"
 * (the user, 2026-12-19). */
export default function RecentScans({
  rows,
  saving,
  onAccept,
  onDiscard,
  onDiscardMany,
  onQty,
  onSave,
}: {
  rows: ReceivingRow[]
  saving: boolean
  onAccept: Act
  onDiscard: Act
  /** Hapus on the ticked rows (asked first by the page). */
  onDiscardMany: (rows: ReceivingRow[]) => void
  onQty: (row: ReceivingRow, qty: number) => void
  onSave: () => void
}) {
  const [busy, setBusy] = useState<string | null>(null)
  // Ticked rows by id; a row that left the list simply drops out of `chosen`.
  const [ticked, setTicked] = useState<ReadonlySet<string>>(() => new Set())
  const chosen = rows.filter((r) => ticked.has(r.id))
  const allTicked = rows.length > 0 && chosen.length === rows.length
  const tick = (id: string) =>
    setTicked((current) => {
      const next = new Set(current)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  const tickAll = () => setTicked(allTicked ? new Set() : new Set(rows.map((r) => r.id)))
  const [errors, setErrors] = useState<Record<string, string>>({})
  const toSave = rows.filter((r) => r.kind === 'draft')
  const blocking = rows.filter((r) => r.kind !== 'draft' || r.problem).length
  const pieces = toSave.reduce((sum, r) => sum + r.qty, 0)

  async function run(row: ReceivingRow, act: Act) {
    setBusy(row.id)
    const error = await act(row)
    setBusy(null)
    setErrors((current) => {
      const next = { ...current }
      if (error) next[row.id] = error
      else delete next[row.id]
      return next
    })
  }

  const primary =
    'h-10 whitespace-nowrap rounded-lg bg-blue px-4 text-body font-semibold text-paper shadow-sm enabled:hover:bg-blue-hover disabled:cursor-not-allowed disabled:opacity-50'
  // Hapus on the ticked rows: Simpan's size, the row buttons' red outline.
  const danger =
    'h-10 whitespace-nowrap rounded-lg border border-line bg-paper px-4 text-body font-semibold text-red shadow-sm enabled:hover:border-red enabled:hover:bg-red-soft disabled:cursor-not-allowed disabled:opacity-50'
  // The small row buttons of the other lists (Edit in Sudah disimpan hari ini).
  const rowPrimary =
    'h-9 rounded-lg bg-blue px-3 text-body-sm font-semibold text-paper shadow-sm enabled:hover:bg-blue-hover disabled:cursor-not-allowed disabled:opacity-50'
  const rowDanger =
    'h-9 rounded-lg border border-line bg-paper px-3 text-body-sm font-semibold text-red enabled:hover:border-red enabled:hover:bg-red-soft disabled:cursor-not-allowed disabled:opacity-50'
  const rowPlain =
    'h-9 rounded-lg border border-line bg-paper px-3 text-body-sm font-semibold text-ink enabled:hover:bg-subtle disabled:cursor-not-allowed disabled:opacity-50'

  return (
    // /st5 in two columns: half of the room under Output ST5 (Sudah disimpan hari ini the other half),
    // the rows scrolling inside under a pinned header row (the user, 2026-12-18).
    <section aria-labelledby="recent-title" className={`${panel} lg:flex lg:min-h-60 lg:flex-[1_1_0] lg:flex-col`}>
      <header className={panelHeader}>
        <h2 id="recent-title" className={panelTitle}>
          Daftar terima
        </h2>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <p className="text-body-lg">
            <strong className="tabular-nums">{num(pieces)} pcs</strong>
          </p>
          {chosen.length > 0 && (
            <button
              type="button"
              className={danger}
              disabled={busy !== null || saving}
              onClick={(e) => {
                release(e)
                onDiscardMany(chosen)
              }}
            >
              Hapus ({num(chosen.length)})
            </button>
          )}
          <button
            type="button"
            className={primary}
            disabled={saving || toSave.length === 0 || blocking > 0}
            onClick={onSave}
          >
            {saving ? 'Menyimpan…' : `Simpan (${num(pieces)})`}
          </button>
        </div>
      </header>
      {rows.length === 0 ? (
        <p className={`${panelBody} text-body-lg text-muted`}>Scan tag barang: masuk ke sini dulu sebelum disimpan.</p>
      ) : (
        <>
          {/* What blocks Simpan, in the note band the other lists use for their row colours. */}
          {blocking > 0 && (
            <p className={`${panelBody} text-body font-semibold text-sun-ink`}>
              ! Selesaikan {num(blocking)} masalah dulu (baris merah atau kuning), baru bisa disimpan
            </p>
          )}
          <div className="overflow-x-auto lg:min-h-0 lg:flex-1 lg:overflow-y-auto">
            <table className="w-full min-w-4xl border-collapse text-body">
              <thead className={`${panelThead} lg:sticky lg:top-0 lg:z-10`}>
                <tr>
                  <th className={`${th} w-10 pr-0`}>
                    <SelectAll all={allTicked} some={chosen.length > 0} onChange={tickAll} />
                  </th>
                  <th className={th}>
                    <span className="sr-only">Foto</span>
                  </th>
                  <th className={th}>Time</th>
                  <th className={th}>SO</th>
                  <th className={th}>Style</th>
                  <th className={th}>Color</th>
                  <th className={th}>Size</th>
                  <th className={th}>Line</th>
                  <th className={th}>Stock?</th>
                  <th className={th}>Qty ke-</th>
                  <th className={`${th} text-right`}>Qty</th>
                  <th className={th}>Keterangan</th>
                  <th className={`${th} text-right`}>Aksi</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => {
                  const p = row.product
                  const solve = row.kind !== 'draft' || row.problem
                  const note =
                    row.kind === 'held'
                      ? (row.reason ?? 'Barcode ini sudah pernah diterima')
                      : row.kind === 'rejected'
                        ? (row.reason ?? 'Ditolak server')
                        : (row.problem?.text ?? (row.confirmed ? '✓ Qty lain job ini' : null))
                  const decide = row.kind === 'held' || row.problem?.kind === 'repeat'
                  const error = errors[row.id]
                  const red =
                    row.kind === 'rejected' ||
                    row.problem?.kind === 'missing' ||
                    row.problem?.kind === 'limit' ||
                    row.problem?.kind === 'over'
                  return (
                    <tr key={row.id} className={`border-t border-line ${rowMark(row)}`}>
                      <td className={`${td} w-10 pr-0`}>
                        <input
                          type="checkbox"
                          className="size-5 cursor-pointer accent-blue align-middle"
                          aria-label={`Pilih ${p?.style ?? row.barcode}`}
                          checked={ticked.has(row.id)}
                          onChange={() => tick(row.id)}
                          onClick={release}
                        />
                      </td>
                      <td className={`${td} w-14 py-1`}>
                        <Thumb key={p?.photo ?? ''} url={p?.photo} />
                      </td>
                      <td className={`${td} whitespace-nowrap tabular-nums`}>{dayTime(row.at)}</td>
                      {/* A Salesforce SO as its last 5 digits, the whole SO on hover (the user, 2026-12-19). */}
                      <td className={`${td} whitespace-nowrap tabular-nums`} title={p?.so ?? undefined}>
                        {salesforceSo(p?.so) ?? '–'}
                        {/* FCL / AIR and an FCL order's container under the SO, no column of their own (the user,
                            2026-12-22); STOCK? has its column. */}
                        <ShipLine shipping={p?.shipping} est={p?.est} />
                      </td>
                      <td className={td}>{p?.style ?? '–'}</td>
                      <td className={td}>{p?.color ?? '–'}</td>
                      <td className={td}>{p?.size ?? '–'}</td>
                      <td className={`${td} whitespace-nowrap`}>{p?.line ?? '–'}</td>
                      <td className={td}>
                        <StockText stock={p?.stock} />
                      </td>
                      <td className={td}>
                        <Progress row={row} />
                      </td>
                      <td className={`${td} text-right`}>
                        <Qty row={row} onQty={onQty} />
                      </td>
                      {/* Short notes, one line each (the user, 2026-12-19: "jangan panjang2"); the sentence on hover. */}
                      <td className={`${td} whitespace-nowrap`}>
                        {note ? (
                          <span
                            title={note}
                            className={`block max-w-64 truncate font-semibold ${red ? 'text-red' : solve ? 'text-sun-ink' : 'text-kale-ink'}`}
                          >
                            {red ? '✕ ' : solve ? '! ' : ''}
                            {note}
                          </span>
                        ) : (
                          !(row.kind === 'draft' && row.unsent) && <span className="text-kale-ink">✓ Siap disimpan</span>
                        )}
                        {row.kind === 'draft' && !row.problem && row.unsent && (
                          <span
                            className="block font-semibold text-sun-ink"
                            title={`Line baru mengirim ${num(row.sent ?? 0)} pcs ke ST5; tetap bisa disimpan`}
                          >
                            ! {row.sent ? `Melebihi kiriman (${num(row.sent)} pcs)` : 'Belum dikirim line'}
                          </span>
                        )}
                        {row.kind === 'held' && (
                          <span className="block text-caption text-muted">Ditahan, perlu keputusan</span>
                        )}
                        {error && (
                          <span title={error} className="block max-w-64 truncate font-semibold text-red">
                            ✕ {error}
                          </span>
                        )}
                      </td>
                      {/* One Aksi column (the user, 2026-12-18): the button that takes the row out (Buang,
                          Hapus or Tutup) always last, at the table's edge and one width, so every row's line up;
                          Terima left of it only on a row that waits for a decision. Nothing is reserved for
                          Terima, so the column is only as wide as the rows on screen need. */}
                      <td className={td}>
                        <div className="flex justify-end gap-2">
                          {decide ? (
                            <button
                              type="button"
                              className={`${rowPrimary} w-20`}
                              disabled={busy !== null || saving}
                              onClick={() => void run(row, onAccept)}
                            >
                              Terima
                            </button>
                          ) : null}
                          <button
                            type="button"
                            className={`${row.kind === 'rejected' ? rowPlain : rowDanger} w-20`}
                            disabled={busy !== null || saving}
                            onClick={() => void run(row, onDiscard)}
                          >
                            {decide ? 'Buang' : row.kind === 'rejected' ? 'Tutup' : 'Hapus'}
                          </button>
                        </div>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </>
      )}
    </section>
  )
}

/** The product's photo in a row (the user, 2026-12-18): a pulsing skeleton while it loads (the
 * first fetch from Dropbox takes a few seconds), an empty frame when there is none. */
function Thumb({ url }: { url: string | null | undefined }) {
  const [state, setState] = useState<'loading' | 'shown' | 'failed'>('loading')
  if (!url || state === 'failed') {
    return <div className="size-11 rounded-md border border-dashed border-line bg-subtle" aria-hidden="true" />
  }
  return (
    <div className="relative size-11">
      {state === 'loading' && (
        <div className="absolute inset-0 animate-pulse rounded-md bg-line" role="status" aria-label="Memuat foto" />
      )}
      <img
        src={url}
        alt="Foto produk"
        loading="lazy"
        onLoad={() => setState('shown')}
        onError={() => setState('failed')}
        className={`size-11 rounded-md border border-line bg-subtle object-cover transition-opacity ${state === 'shown' ? 'opacity-100' : 'opacity-0'}`}
      />
    </div>
  )
}
