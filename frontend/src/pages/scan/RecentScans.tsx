import { useState } from 'react'
import { dayTime, num } from '../../lib/format.ts'
import type { Problem } from '../../lib/receiving.ts'
import { panel, panelHeader, panelTitle } from '../../components/panel.ts'

/** One line of /st5 "Baru di-scan": a tag waiting to be saved, or one the server held or refused. */
export interface ReceivingRow {
  id: string
  barcode: string
  at: string
  qty: number
  product: {
    style: string | null
    color: string | null
    size: string | null
    qty: number
    status: string | null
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
  'grid size-10 place-items-center rounded-lg border border-line bg-paper font-display text-h3 shadow-sm hover:bg-subtle active:bg-line disabled:opacity-40'

/** A tag is one piece; − qty + changes a draft's pieces before Simpan (the user, 2026-12-10), up to what its job and
 * order have left. Held or refused tags show their qty only. */
function Qty({ row, onQty }: { row: ReceivingRow; onQty: (row: ReceivingRow, qty: number) => void }) {
  if (row.kind !== 'draft') return <span className="text-body-lg font-semibold tabular-nums">{num(row.qty)} pcs</span>
  return (
    <div className="flex items-center gap-1.5" role="group" aria-label={`Qty ${row.barcode}`}>
      <button
        type="button"
        className={stepper}
        aria-label="Kurangi qty"
        disabled={row.qty <= 1}
        onClick={() => onQty(row, Math.max(1, row.qty - 1))}
      >
        −
      </button>
      <output className="min-w-8 text-center font-display text-h3 tabular-nums">{num(row.qty)}</output>
      <button
        type="button"
        className={stepper}
        aria-label="Tambah qty"
        disabled={row.max !== null && row.qty >= row.max}
        onClick={() => onQty(row, row.qty + 1)}
      >
        +
      </button>
      <span className="text-body text-muted">pcs</span>
    </div>
  )
}

/** Where the job stands with this tag counted, in words: "Qty ke-1 dari 1", "Qty ke-2
 * dari 8". Over the job's qty ("ke-5 dari 4") is red; a repeat to decide is yellow. Under it: how
 * many pieces are saved already and how many wait earlier in this list. */
function Progress({ row }: { row: ReceivingRow }) {
  if (row.received === null || row.total === null) return <span className="text-body text-muted">–</span>
  const withThis = row.received + row.earlier + row.qty
  const repeat = row.kind === 'held' || row.problem?.kind === 'repeat'
  const over = row.problem?.kind === 'over' || row.problem?.kind === 'limit' || withThis > row.total
  const tone = over ? 'bg-red-soft text-red' : repeat ? 'bg-sun-soft text-sun-ink' : 'bg-subtle text-ink'
  // Pieces of the job in this list before this tag, and saved before it: in words, not a fraction.
  const detail = `${num(row.received)} tersimpan${row.earlier > 0 ? `, ${num(row.earlier)} di daftar` : ''}`
  return (
    <span className={`grid justify-items-center rounded-lg px-3 py-1.5 text-center ${tone}`}>
      <span className="font-display text-h3 leading-tight">
        Qty ke-<span className="text-h2 tabular-nums">{num(withThis)}</span> dari{' '}
        <span className="text-h2 tabular-nums">{num(row.total)}</span>
      </span>
      <span className="text-caption">{detail}</span>
    </span>
  )
}

/** /st5: the tags just scanned, newest first, with "Simpan" for all of them. A tag with a problem
 * is solved in its row (Terima / Buang, or Hapus); Simpan opens only when nothing is left to solve. */
export default function RecentScans({
  rows,
  saving,
  onAccept,
  onDiscard,
  onQty,
  onSave,
}: {
  rows: ReceivingRow[]
  saving: boolean
  onAccept: Act
  onDiscard: Act
  onQty: (row: ReceivingRow, qty: number) => void
  onSave: () => void
}) {
  const [busy, setBusy] = useState<string | null>(null)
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
    'h-12 rounded-lg bg-blue px-6 text-body-lg font-semibold text-paper shadow-sm enabled:hover:bg-blue-hover disabled:cursor-not-allowed disabled:opacity-50'
  const danger =
    'h-12 rounded-lg px-5 text-body-lg font-semibold text-red enabled:hover:bg-red-soft disabled:cursor-not-allowed disabled:opacity-50'

  return (
    <section
      aria-labelledby="recent-title"
      className={blocking ? panel.replace('border-line', 'border-sun') : panel}
    >
      {/* Nothing under the band while the list is empty: -mb-px tucks its line under the card's edge. */}
      <header className={rows.length ? panelHeader : `${panelHeader} -mb-px`}>
        <div>
          <h2 id="recent-title" className={panelTitle}>
            Daftar terima <span className="text-muted tabular-nums">({num(pieces)} pcs)</span>
          </h2>
          {/* Nothing under the title once tags are listed and ready (the user, 2026-12-11). */}
          {blocking ? (
            <p className="text-body font-semibold text-sun-ink">
              Selesaikan {num(blocking)} masalah dulu, baru bisa disimpan
            </p>
          ) : (
            !toSave.length && <p className="text-body text-muted">Scan tag barang: masuk ke sini dulu sebelum disimpan</p>
          )}
        </div>
        <button
          type="button"
          className={primary}
          disabled={saving || toSave.length === 0 || blocking > 0}
          onClick={onSave}
        >
          {saving ? 'Menyimpan…' : `Simpan (${num(pieces)})`}
        </button>
      </header>
      {rows.length > 0 && (
        <ol className="divide-y divide-line">
          {rows.map((row) => {
            const p = row.product
            const solve = row.kind !== 'draft' || row.problem
            const note =
              row.kind === 'held'
                ? (row.reason ?? 'Barcode ini sudah pernah diterima')
                : row.kind === 'rejected'
                  ? (row.reason ?? 'Ditolak server')
                  : (row.problem?.text ?? (row.confirmed ? '✓ Dikonfirmasi: qty lain dari job ini' : null))
            const decide = row.kind === 'held' || row.problem?.kind === 'repeat'
            const error = errors[row.id]
            return (
              <li
                key={row.id}
                className={`grid items-center gap-x-6 gap-y-2 px-5 py-3 md:grid-cols-[5rem_minmax(0,1fr)_11rem_10rem_15rem] ${
                  solve ? 'bg-sun-soft/40' : ''
                }`}
              >
                <span className="text-body tabular-nums text-muted">{dayTime(row.at)}</span>
                <div className="min-w-0">
                  <p className="truncate text-body-lg">
                    <span className="font-semibold tabular-nums">{row.barcode}</span>{' '}
                    {p ? [p.style, p.color, p.size].filter(Boolean).join(', ') : ''}
                    {p && <span className="text-muted"> ({num(p.qty)} pcs)</span>}
                  </p>
                  {note && (
                    <p
                      className={`text-body ${
                        row.kind === 'rejected' ||
                        row.problem?.kind === 'missing' ||
                        row.problem?.kind === 'limit' ||
                        row.problem?.kind === 'over'
                          ? 'font-semibold text-red'
                          : solve
                            ? 'font-semibold text-sun-ink'
                            : 'text-kale-ink'
                      }`}
                    >
                      {solve && (row.kind === 'held' || row.problem?.kind === 'repeat') ? `! ${note}` : note}
                    </p>
                  )}
                  {row.kind === 'draft' && !row.problem && row.unsent && (
                    <p className="text-body font-semibold text-sun-ink">
                      ! Belum dikirim dari line (dikirim {num(row.sent ?? 0)} pcs), tetap bisa disimpan
                    </p>
                  )}
                  {row.kind === 'held' && (
                    <p className="text-body-sm text-muted">Sudah tersimpan, ditahan sampai diputuskan</p>
                  )}
                  {error && <p className="text-body font-semibold text-red">✕ {error}</p>}
                </div>
                <Progress row={row} />
                <Qty row={row} onQty={onQty} />
                <div className="flex flex-wrap items-center gap-2 md:justify-end">
                  {decide ? (
                    <>
                      <button
                        type="button"
                        className={primary}
                        disabled={busy !== null || saving}
                        onClick={() => void run(row, onAccept)}
                      >
                        Terima
                      </button>
                      <button
                        type="button"
                        className={danger}
                        disabled={busy !== null || saving}
                        onClick={() => void run(row, onDiscard)}
                      >
                        Buang
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      className={
                        row.kind === 'rejected'
                          ? 'h-12 rounded-lg px-5 text-body-lg font-semibold text-ink hover:bg-subtle'
                          : danger
                      }
                      disabled={busy !== null || saving}
                      onClick={() => void run(row, onDiscard)}
                    >
                      {row.kind === 'rejected' ? 'Tutup' : 'Hapus'}
                    </button>
                  )}
                </div>
              </li>
            )
          })}
        </ol>
      )}
    </section>
  )
}
