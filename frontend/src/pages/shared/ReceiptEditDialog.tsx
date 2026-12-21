import { useEffect, useEffectEvent, useRef, useState } from 'react'
import { ActionChip } from '../../components/ActionChip.tsx'
import { ApiError, logApi, receiptApi, type Action, type ScanCorrectionIn, type ScanEditChoices } from '../../lib/api.ts'
import { dayTime, num } from '../../lib/format.ts'
import { newScanId } from '../../lib/stationStore.ts'

/** The saved receipt being edited, as the list shows it. */
export interface EditableReceipt {
  scan_id: string
  barcode: string
  /** Pieces now (after earlier edits). */
  qty: number
  at: string
  /** Style color size, space separated ("DEMO CREW CHUNKY RED GINGER S/M"): what the operator recognises. */
  product: string
  /** A production scan: MULAI or SELESAI, shown as its chip after the product. */
  action?: Action
  /** A receipt: the most pieces Ubah qty may set (`editMaxQty`: the pieces scanned, or its qty now when higher; the
   * server refuses more). A send: its qty + its scan's pieces not sent yet (`LogRow.max_qty`). None: no limit here (a
   * production scan; the server keeps it to the job). */
  max_qty?: number
}

type Kind = ScanCorrectionIn['kind']

const REASONS = ['Salah scan', 'Tag salah tempel', 'Qty salah', 'Ter-scan dua kali'] as const
/** A production scan's own mistakes: the worker's ID card or the process card. */
const PRODUCTION_REASONS = ['Salah ID card', 'Salah kartu proses'] as const

const OTHER_NIK = '__other__'

const kinds = (cancelHint: string): { kind: Kind; title: string; hint: string }[] => [
  { kind: 'CANCEL', title: 'Batalkan scan ini', hint: cancelHint },
  { kind: 'QTY', title: 'Ubah qty', hint: 'Qty yang benar untuk scan ini' },
  { kind: 'BARCODE', title: 'Ganti barcode', hint: 'Barang ini sebenarnya milik barcode lain' },
]

/** A production scan also gets the worker, the process card and MULAI / SELESAI fixed: its pieces are counted
 * again with the right one (the worker's lots and reports follow). */
const productionKinds = (action: Action | undefined): { kind: Kind; title: string; hint: string }[] => [
  { kind: 'WORKER', title: 'Ganti pekerja', hint: 'Scan ini dikerjakan pekerja lain (salah ID card)' },
  { kind: 'PROCESS', title: 'Ganti proses', hint: 'Kartu proses yang di-scan salah' },
  {
    kind: 'ACTION',
    title: action ? `Ganti jadi ${action === 'MULAI' ? 'SELESAI' : 'MULAI'}` : 'Ganti MULAI/SELESAI',
    hint: 'Kartu MULAI/SELESAI yang di-scan salah',
  },
]

/** A Kirim ke ST5 (Transaksi): the same edits as a receipt at ST5 (the user, 2026-12-21). */
const TRANSFER_KINDS: { kind: Kind; title: string; hint: string }[] = [
  { kind: 'CANCEL', title: 'Batalkan pengiriman ini', hint: 'Semua qty kembali bisa dikirim dari Sudah Dikonfirmasi' },
  {
    kind: 'QTY',
    title: 'Ubah qty',
    hint: 'Qty yang benar-benar dikirim: kurang kembali bisa dikirim, lebih diambil dari sisa scan ini',
  },
  {
    kind: 'BARCODE',
    title: 'Ganti barcode',
    hint: 'Yang dikirim sebenarnya barang barcode lain: dikirim dari SELESAI barcode itu yang belum dikirim',
  },
]

/** Edit a saved receipt in case it was wrong: cancel it, change its qty, or move it to the right
 * barcode (a production scan also its worker, process card or MULAI / SELESAI), always with a reason. Nothing is overwritten: the server records each edit as a new
 * event, and the lists show the receipt with its new qty and why. Daftar Produksi on /scan edits a
 * confirmed production scan with the same dialog (`production`), and Transaksi a Kirim ke ST5
 * (`transfer`: the receipt's three edits, the pieces of the send instead). */
export default function ReceiptEditDialog({
  receipt,
  scannedCode = null,
  scannedWorker = null,
  scannedCard = null,
  production = false,
  transfer = false,
  onClose,
  onDone,
}: {
  receipt: EditableReceipt
  /** /st5 and /scan: a product code the scanner read while this is open (fills "Ganti barcode"). */
  scannedCode?: string | null
  /** /scan: an ID card read while this is open (fills "Ganti pekerja"). */
  scannedWorker?: string | null
  /** /scan: a process card read while this is open (fills "Ganti proses"). */
  scannedCard?: string | null
  /** A MULAI / SELESAI in Daftar Produksi instead of a receipt at ST5. */
  production?: boolean
  /** A Kirim ke ST5 (Transaksi; `scan_id` is its transfer_id): cancel it, change its qty or its barcode. */
  transfer?: boolean
  onClose: () => void
  /** The pieces after the edit (0 = cancelled, or moved to `barcode`). */
  onDone: (result: { qty: number; barcode?: string }) => void
}) {
  // One id per edit, so sending it again after a network error changes nothing twice.
  const correctionId = useRef(newScanId())
  const [kind, setKind] = useState<Kind>('CANCEL')
  const [qty, setQty] = useState(Math.max(1, receipt.qty - 1))
  const [barcode, setBarcode] = useState('')
  const [worker, setWorker] = useState('')
  // "NIK lain…": a worker outside the line's list, typed in.
  const [typing, setTyping] = useState(false)
  const [card, setCard] = useState('')
  const [choices, setChoices] = useState<ScanEditChoices | null>(null)
  const [reason, setReason] = useState<string>(REASONS[0])
  const [other, setOther] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // A tag scanned while this is open (on /st5) switches to "Ganti barcode" and fills it in.
  const [seenCode, setSeenCode] = useState(scannedCode)
  if (scannedCode !== seenCode) {
    setSeenCode(scannedCode)
    if (scannedCode) {
      setKind('BARCODE')
      setBarcode(scannedCode)
    }
  }

  // An ID card or a process card scanned meanwhile (on /scan) picks that edit and fills it in.
  const [seenWorker, setSeenWorker] = useState(scannedWorker)
  if (scannedWorker !== seenWorker) {
    setSeenWorker(scannedWorker)
    if (scannedWorker && production) {
      setKind('WORKER')
      setTyping(false)
      setWorker(scannedWorker)
    }
  }
  const [seenCard, setSeenCard] = useState(scannedCard)
  if (scannedCard !== seenCard) {
    setSeenCard(scannedCard)
    if (scannedCard && production) {
      setKind('PROCESS')
      setCard(scannedCard)
    }
  }

  // The workers and process cards to pick from, once, when Ganti pekerja or Ganti proses is chosen.
  const needsChoices = production && (kind === 'WORKER' || kind === 'PROCESS') && choices === null
  useEffect(() => {
    if (!needsChoices) return
    let live = true
    receiptApi
      .editChoices(receipt.scan_id)
      .then((data) => live && setChoices(data))
      .catch(() => live && setChoices({ operators: [], cards: [] }))
    return () => {
      live = false
    }
  }, [needsChoices, receipt.scan_id])

  const close = useEffectEvent(() => onClose())
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [])

  const finalReason = reason === 'Lainnya' ? other.trim() : reason
  const most = receipt.max_qty ?? null
  const problem =
    finalReason.length < 5
      ? 'Tulis alasan (minimal 5 huruf)'
      : kind === 'QTY' && (qty < 1 || qty === receipt.qty)
        ? `Qty baru harus beda dari ${receipt.qty}`
        : kind === 'QTY' && most !== null && qty > most
          ? transfer
            ? `Qty tidak boleh lebih dari ${most} (qty scan yang belum dikirim)`
            : `Qty tidak boleh lebih dari qty scan (${most})`
          : kind === 'BARCODE' && !barcode.trim()
            ? 'Isi atau scan barcode yang benar'
            : kind === 'WORKER' && !worker.trim()
              ? 'Pilih atau isi NIK pekerja yang benar'
              : kind === 'PROCESS' && !card
                ? 'Pilih kartu proses yang benar'
                : null

  async function save() {
    if (problem) return
    setBusy(true)
    setError(null)
    try {
      if (transfer) {
        const result = await logApi.correctTransfer(receipt.scan_id, {
          correction_id: correctionId.current,
          kind: kind === 'QTY' || kind === 'BARCODE' ? kind : 'CANCEL',
          qty: kind === 'QTY' ? qty : null,
          barcode: kind === 'BARCODE' ? barcode.trim() : null,
          reason: finalReason,
        })
        onDone({ ...result, barcode: kind === 'BARCODE' ? barcode.trim().toUpperCase() : undefined })
        return
      }
      const common = {
        correction_id: correctionId.current,
        qty: kind === 'QTY' ? qty : null,
        barcode: kind === 'BARCODE' ? barcode.trim() : null,
        reason: finalReason,
      }
      const result = production
        ? await receiptApi.correctScan(receipt.scan_id, {
            ...common,
            kind,
            operator_badge: kind === 'WORKER' ? worker.trim() : null,
            process_card: kind === 'PROCESS' ? card : null,
          })
        : await receiptApi.correct(receipt.scan_id, {
            ...common,
            kind: kind === 'QTY' || kind === 'BARCODE' ? kind : 'CANCEL',
          })
      onDone({ ...result, barcode: kind === 'BARCODE' ? barcode.trim().toUpperCase() : undefined })
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Tidak terhubung ke server, coba lagi')
    } finally {
      setBusy(false)
    }
  }

  const field = 'h-12 rounded-lg border border-line bg-paper px-3 text-body-lg'
  const stepper = 'size-12 rounded-lg border border-line bg-paper font-display text-h2 shadow-sm hover:bg-subtle'
  return (
    <div
      className="fixed inset-0 z-50 grid place-items-center bg-ink/30 p-4 backdrop-blur-sm animate-[backdrop-in_180ms_ease-out] sm:p-8"
      onClick={(e) => e.target === e.currentTarget && onClose()}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="edit-title"
        className="flex max-h-full w-full max-w-2xl flex-col overflow-hidden rounded-lg bg-paper text-ink shadow-lg animate-[pop-in_220ms_cubic-bezier(0.2,0.9,0.3,1.1)]"
      >
        <header className="border-b border-line px-6 py-4">
          <h2 id="edit-title" className="font-display text-h2">
            {transfer ? 'Edit kirim ke ST5' : production ? 'Edit produksi' : 'Edit penerimaan'}
          </h2>
          <p className="mt-1 text-body-lg">
            {/* Daftar Produksi shows no barcode column, so the production edit names the job without it. */}
            {!production && <span className="font-semibold tabular-nums">{receipt.barcode} </span>}
            {receipt.product}
            {receipt.action && (
              <>
                {' '}
                {/* 5px more than the space before the chip. */}
                <span className="ml-[0.3125rem]">
                  <ActionChip action={receipt.action} />
                </span>
              </>
            )}
          </p>
          <p className="text-body text-muted">
            {num(receipt.qty)} pcs {transfer ? 'dikirim' : 'tersimpan, di-scan'} pada {dayTime(receipt.at)}
          </p>
        </header>

        <div className="grid min-h-0 gap-5 overflow-y-auto px-6 py-5">
          <fieldset className="grid gap-2">
            {/* A legend is not a grid item: its own margin gives the 12px Alasan gets from mb-1 + gap-2. */}
            <legend className="mb-3 text-body font-semibold">Aksi</legend>
            {(transfer
              ? TRANSFER_KINDS
              : production
                ? [...kinds('Semua qty dari scan ini dikeluarkan dari produksi'), ...productionKinds(receipt.action)]
                : kinds('Semua qty dari scan ini dikeluarkan dari penerimaan')
            ).map((k) => (
              <label
                key={k.kind}
                className={`flex cursor-pointer items-start gap-3 rounded-lg border px-4 py-3 ${
                  kind === k.kind ? 'border-blue bg-blue-soft' : 'border-line hover:bg-snow'
                }`}
              >
                <input
                  type="radio"
                  name="edit-kind"
                  className="mt-1 size-5"
                  checked={kind === k.kind}
                  onChange={() => setKind(k.kind)}
                />
                <span className="grid gap-0.5">
                  <span className="text-body-lg font-semibold">{k.title}</span>
                  <span className="text-body text-muted">{k.hint}</span>
                  {k.kind === 'QTY' && kind === 'QTY' && (
                    <span className="mt-2 flex items-center gap-2">
                      <button
                        type="button"
                        className={stepper}
                        aria-label="Kurangi qty"
                        onClick={() => setQty((q) => Math.max(1, q - 1))}
                      >
                        −
                      </button>
                      <input
                        aria-label="Qty yang benar"
                        inputMode="numeric"
                        className={`${field} w-24 text-center font-display text-h2 tabular-nums`}
                        value={qty}
                        onChange={(e) => setQty(Math.max(0, Number(e.target.value.replace(/\D/g, '')) || 0))}
                      />
                      <button
                        type="button"
                        className={`${stepper} disabled:cursor-not-allowed disabled:opacity-40`}
                        aria-label="Tambah qty"
                        disabled={most !== null && qty >= most}
                        onClick={() => setQty((q) => (most === null ? q + 1 : Math.min(most, q + 1)))}
                      >
                        +
                      </button>
                      <span className="text-body text-muted">
                        dari {num(receipt.qty)} sekarang
                        {most !== null && <>, paling banyak {num(most)}</>}
                      </span>
                    </span>
                  )}
                  {k.kind === 'BARCODE' && kind === 'BARCODE' && (
                    <span className="mt-2 grid gap-1">
                      <input
                        aria-label="Barcode yang benar"
                        className={`${field} font-semibold tabular-nums`}
                        placeholder="Barcode yang benar"
                        value={barcode}
                        onChange={(e) => setBarcode(e.target.value)}
                      />
                      <span className="text-body-sm text-muted">Bisa diketik, atau scan tag yang benar.</span>
                    </span>
                  )}
                  {k.kind === 'WORKER' && kind === 'WORKER' && (
                    <span className="mt-2 grid gap-1">
                      <select
                        aria-label="Pekerja yang benar"
                        className={`${field} text-ink focus:border-blue focus:outline-none`}
                        value={typing ? OTHER_NIK : worker}
                        onChange={(e) => {
                          const value = e.target.value
                          setTyping(value === OTHER_NIK)
                          setWorker(value === OTHER_NIK ? '' : value)
                        }}
                      >
                        <option value="">{choices === null ? 'Memuat pekerja…' : 'Pilih pekerja'}</option>
                        {choices?.operators.map((o) => (
                          <option key={o.badge} value={o.badge}>
                            {o.name} ({o.badge})
                          </option>
                        ))}
                        {!typing && worker && choices && !choices.operators.some((o) => o.badge === worker) && (
                          <option value={worker}>{worker}</option>
                        )}
                        <option value={OTHER_NIK}>NIK lain…</option>
                      </select>
                      {typing && (
                        <input
                          aria-label="NIK pekerja yang benar"
                          inputMode="numeric"
                          className={`${field} font-semibold tabular-nums`}
                          placeholder="Ketik NIK pekerja"
                          autoFocus
                          value={worker}
                          onChange={(e) => setWorker(e.target.value)}
                        />
                      )}
                      <span className="text-body-sm text-muted">Pilih dari pekerja line ini, ketik NIK lain, atau scan ID card.</span>
                    </span>
                  )}
                  {k.kind === 'PROCESS' && kind === 'PROCESS' && (
                    <span className="mt-2 grid gap-1">
                      <select
                        aria-label="Kartu proses yang benar"
                        className={`${field} text-ink focus:border-blue focus:outline-none`}
                        value={card}
                        onChange={(e) => setCard(e.target.value)}
                      >
                        <option value="">{choices === null ? 'Memuat kartu proses…' : 'Pilih kartu proses'}</option>
                        {choices?.cards.map((c) => (
                          <option key={c.code} value={c.code}>
                            {c.label} ({c.code})
                          </option>
                        ))}
                        {card && choices && !choices.cards.some((c) => c.code === card) && (
                          <option value={card}>{card}</option>
                        )}
                      </select>
                      <span className="text-body-sm text-muted">Pilih, atau scan kartu proses yang benar.</span>
                    </span>
                  )}
                </span>
              </label>
            ))}
          </fieldset>

          <div className="grid gap-2">
            <label htmlFor="receipt-reason" className="mb-1 text-body font-semibold">
              Alasan
            </label>
            <select
              id="receipt-reason"
              className={`${field} text-ink focus:border-blue focus:outline-none`}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            >
              {[...REASONS, ...(production ? PRODUCTION_REASONS : []), 'Lainnya'].map((r) => (
                <option key={r} value={r}>
                  {r}
                </option>
              ))}
            </select>
            {/* "Lainnya": the reason is typed; Simpan koreksi stays off until it is filled in. */}
            {reason === 'Lainnya' && (
              <input
                aria-label="Alasan lain"
                className={field}
                placeholder="Tulis alasannya"
                autoFocus
                value={other}
                onChange={(e) => setOther(e.target.value)}
              />
            )}
          </div>

          {error && (
            <p role="alert" className="rounded-lg bg-red-soft px-4 py-3 font-semibold text-red">
              ✕ {error}
            </p>
          )}
        </div>

        <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-line bg-snow px-6 py-4">
          <p className="text-body text-muted">
            {problem}
          </p>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={onClose}
              className="h-12 rounded-lg px-5 text-body-lg font-semibold hover:bg-subtle"
            >
              Batal
            </button>
            <button
              type="button"
              disabled={busy || problem !== null}
              onClick={() => void save()}
              className="h-12 rounded-lg bg-blue px-6 text-body-lg font-semibold text-paper shadow-sm enabled:hover:bg-blue-hover disabled:cursor-not-allowed disabled:opacity-50"
            >
              {busy ? 'Menyimpan…' : 'Simpan koreksi'}
            </button>
          </div>
        </footer>
      </div>
    </div>
  )
}
