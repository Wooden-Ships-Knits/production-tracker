import { useEffect, useEffectEvent, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { panelFooter, panelThead } from '../../components/panel.ts'
import { toast } from '../../components/ui/toast-manager.ts'
import { ApiError, yarnApi, type YarnJob, type YarnScanReasonChoice } from '../../lib/api.ts'
import { shortSo } from '../../lib/format.ts'
import { numberFormat } from '../../lib/intl.ts'
import { formProblem, grams, isDirty, itemsOf, newRow, repeatOf, rowsFor, skipped, yarnName, type YarnFormRow } from '../../lib/yarn.ts'
import { StockText } from '../scan/ShipInfo.tsx'
import RepeatScan from './RepeatScan.tsx'
import { field, jobText, right, rowButton, targetDay, td, th } from './yarnText.ts'

const gramCell = `${field} w-32 text-right tabular-nums max-sm:w-full`
// On a phone a yarn takes two lines (its name, then the numbers), so no box is off the screen.
const phoneRow = 'border-t border-line max-sm:grid max-sm:grid-cols-[1fr_1fr_auto] max-sm:items-center max-sm:pr-2.5'
const phoneName = 'max-sm:col-span-3'
const phoneLabel = 'text-muted sm:hidden'

const SOURCE = { KANBAN: 'Daftar bahan dari kanban', SALESFORCE: 'Daftar bahan dari Salesforce' }

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-caption text-muted">{label}</dt>
      <dd className="text-body font-semibold">{children}</dd>
    </div>
  )
}

/** One kanban item at the yarn warehouse (the user, 2026-12-24): which yarns it needs, how many grams, what was
 * received, and "Diterima sekarang" already filled in with what is left, so a hand-over as planned is only Simpan.
 * Without a list of materials its colours are shown and the need is typed. An item scanned again first asks why
 * (RepeatScan); its yarns show once that is answered. It stands in the scan's own card (ScanCard; the user,
 * 2026-12-24: one container). The page gives it a new `key` for every item opened. */
export default function ReceiveCard({
  job,
  scan,
  names,
  demo,
  onExplained,
  onDirty,
  onSaving,
  onSaved,
  onExtra,
  onClose,
}: {
  job: YarnJob
  /** The scan that opened it; null = opened with Terima sisa. */
  scan: string | null
  /** Yarn names to choose from while typing. */
  names: string[]
  /** The demo bar gave this item: its receipts are marked, so Reset job ini finds them. */
  demo: boolean
  /** Why it was scanned again is saved (or was already): the item as it is now. */
  onExplained: (job: YarnJob, next: YarnScanReasonChoice['next']) => void
  onDirty: (dirty: boolean) => void
  onSaving: (saving: boolean) => void
  onSaved: () => void
  /** Tambah benang for this item. */
  onExtra: () => void
  onClose: () => void
}) {
  // The rows' ids are kept until the save succeeds, so pressing Simpan again after a network error stores them once.
  const [rows, setRows] = useState<YarnFormRow[]>(() => rowsFor(job))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const card = useRef<HTMLDivElement>(null)
  const form = useRef<HTMLFormElement>(null)
  const saveButton = useRef<HTMLButtonElement>(null)
  // The yarn just added, whose name gets the focus once its row is on screen.
  const added = useRef<string | null>(null)

  const dirty = isDirty(rows)
  const tellDirty = useEffectEvent((now: boolean) => onDirty(now))
  useEffect(() => {
    tellDirty(dirty)
  }, [dirty])
  // Opened from the list below: bring it into view. No box takes the focus, so the next item can be scanned at once.
  // In braces: newer Chrome's scrollIntoView returns a promise, which React would call as the effect's cleanup.
  useEffect(() => {
    card.current?.scrollIntoView({ block: 'nearest' })
  }, [])
  useEffect(() => {
    if (added.current === null) return
    form.current?.querySelector<HTMLInputElement>(`[data-name="${added.current}"]`)?.focus()
    added.current = null
  }, [rows])

  const { product } = job
  const asking = repeatOf(job, scan)
  const problem = formProblem(job, rows)
  const complete = job.yarns.length > 0 && job.yarns.every((y) => y.left_g === 0)
  const left = skipped(rows)
  const change = (id: string, part: Partial<YarnFormRow>) => {
    setError(null)
    setRows((list) => list.map((r) => (r.id === id ? { ...r, ...part } : r)))
  }
  function addRow() {
    const row = newRow()
    added.current = row.id
    setRows((list) => [...list, row])
  }

  /** Enter goes to the next box and, after the last one, to Simpan. */
  function onKeyDown(e: KeyboardEvent<HTMLFormElement>) {
    if (e.key !== 'Enter' || e.repeat) return
    // The page listens for scans, which takes Enter away from every button (useScanner): press Simpan here.
    if (e.target === saveButton.current) void save()
    if (!(e.target instanceof HTMLInputElement)) return
    e.preventDefault()
    const boxes = [...(form.current?.querySelectorAll('input') ?? [])]
    const next = boxes[boxes.indexOf(e.target) + 1]
    if (next) next.focus()
    else saveButton.current?.focus()
  }

  async function save() {
    if (busy || problem) return
    setBusy(true)
    onSaving(true)
    setError(null)
    const items = itemsOf(rows)
    try {
      await yarnApi.receive({ barcode: product.barcode, line: job.line, items, ...(demo && { demo }) })
      const total = items.reduce((sum, i) => sum + i.qty_g, 0)
      toast.add({
        title: `Benang diterima: ${grams(total)}`,
        description: `${jobText(product)} · Line ${job.line} · ${items.length} benang`,
        type: 'success',
      })
      // No box keeps the focus, so the next scan is read.
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
      onSaving(false)
      onSaved()
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Tidak terhubung ke server, coba lagi')
      setBusy(false)
      onSaving(false)
    }
  }

  const estimateBox = (r: YarnFormRow) => (
    <input
      placeholder="permintaan"
      aria-label={`${yarnName(r.yarn) || 'Benang baru'}: permintaan, dalam gram`}
      inputMode="numeric"
      autoComplete="off"
      className={gramCell}
      value={r.estimate}
      onChange={(e) => change(r.id, { estimate: e.target.value })}
    />
  )
  const qtyBox = (r: YarnFormRow) => (
    <input
      placeholder="diterima"
      aria-label={`${yarnName(r.yarn) || 'Benang baru'}: diterima sekarang, dalam gram`}
      inputMode="numeric"
      autoComplete="off"
      className={gramCell}
      value={r.qty}
      onChange={(e) => change(r.id, { qty: e.target.value })}
    />
  )
  const other = product.planned_line && product.planned_line !== job.line ? product.planned_line : null

  return (
    <div ref={card} role="group" aria-labelledby="receive-title" className="scroll-mt-32 border-t border-line">
      <div className="flex flex-wrap items-center gap-x-5 gap-y-3 px-5 py-4">
        {product.image_thumb_url && (
          <img src={product.image_thumb_url} alt="" className="size-20 shrink-0 rounded-lg border border-line object-cover" />
        )}
        <div className="grid min-w-0 flex-1 basis-72 gap-3">
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
            <h3 id="receive-title" className="text-h3 font-semibold">
              {[product.style, product.color].filter(Boolean).join(' · ') || product.barcode}
            </h3>
            {!asking && (
              <button
                type="button"
                className={rowButton}
                disabled={busy}
                onClick={(e) => {
                  e.currentTarget.blur()
                  onExtra()
                }}
              >
                Tambah benang
              </button>
            )}
          </div>
          <dl className="flex flex-wrap gap-x-7 gap-y-2">
            <Fact label="SO">{shortSo(product.so_number) ?? '–'}</Fact>
            <Fact label="Size">{product.size ?? '–'}</Fact>
            <Fact label="Qty">{product.qty} pcs</Fact>
            <Fact label="Akun">{product.account ?? '–'}</Fact>
            <Fact label="Stock?">
              <StockText stock={product.stock} />
            </Fact>
            <Fact label="HARI">{targetDay(product.target_date)}</Fact>
            <Fact label="Line penerima">{job.line}</Fact>
            <Fact label="Barcode">
              <span className="tabular-nums">{product.barcode}</span>
            </Fact>
          </dl>
        </div>
      </div>
      <RepeatScan job={job} asking={asking} onExplained={onExplained} />
      {!asking && (other || job.problem) && (
        <div className="grid gap-2 px-5 pb-4">
          {other && (
            <p className="rounded-lg bg-sun-soft px-4 py-2.5 text-body text-sun-ink">
              ! Kanban ini direncanakan untuk line <strong>{other}</strong>, benangnya dicatat ke line <strong>{job.line}</strong>.
            </p>
          )}
          {job.problem && (
            <p className="rounded-lg bg-sun-soft px-4 py-2.5 text-body text-sun-ink">
              ! {job.problem}
              {job.yarns.some((y) => y.estimate_g === null) || job.yarns.length === 0
                ? '. Isi permintaan dan jumlahnya sendiri, dalam gram.'
                : '.'}
            </p>
          )}
        </div>
      )}

      {!asking && (
        <form
          ref={form}
          className="border-t border-line"
          onKeyDown={onKeyDown}
          onSubmit={(e) => {
            e.preventDefault()
            void save()
          }}
        >
          <datalist id="yarn-names">
            {names.map((n) => (
              <option key={n} value={n} />
            ))}
          </datalist>
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-body max-sm:block">
              <thead className={`${panelThead} max-sm:hidden`}>
                <tr>
                  <th className={th}>Benang</th>
                  <th className={`${th} text-right`}>Permintaan (g)</th>
                  <th className={`${th} text-right`}>Sudah diterima</th>
                  <th className={`${th} text-right`}>Diterima sekarang (g)</th>
                  <th className={`${th} w-full`} aria-label="Hapus" />
                </tr>
              </thead>
              <tbody className="max-sm:block">
                {job.yarns.map((y) => {
                  const row = rows.find((r) => r.of !== null && r.yarn === y.yarn)
                  return (
                    <tr key={y.yarn} className={phoneRow}>
                      <td className={`${td} ${phoneName} font-semibold`}>
                        {y.yarn}
                        {job.source && !y.needed && <span className="font-normal text-muted"> · di luar daftar</span>}
                      </td>
                      <td className={`${td} ${right} max-sm:pl-5 max-sm:text-left`}>
                        {y.estimate_g === null && row ? (
                          estimateBox(row)
                        ) : (
                          <>
                            <span className={phoneLabel}>permintaan </span>
                            <span className="font-semibold">{y.estimate_g === null ? '–' : grams(y.estimate_g)}</span>
                          </>
                        )}
                      </td>
                      <td className={`${td} ${right}`}>
                        <span className={phoneLabel}>ada </span>
                        {grams(y.received_g)}
                      </td>
                      <td className={`${td} text-right ${row ? 'max-sm:col-span-3 max-sm:pl-5' : ''}`}>
                        {row ? qtyBox(row) : <span className="font-semibold text-kale-ink">✓ Lengkap</span>}
                      </td>
                      <td className="max-sm:hidden" />
                    </tr>
                  )
                })}
                {rows
                  .filter((r) => r.of === null)
                  .map((r) => (
                    <tr key={r.id} className={phoneRow}>
                      <td className={`${td} ${phoneName}`}>
                        <input
                          aria-label="Nama benang"
                          data-name={r.id}
                          list="yarn-names"
                          autoComplete="off"
                          maxLength={200}
                          className={`${field} w-72 font-semibold uppercase max-sm:w-full placeholder:font-normal placeholder:normal-case`}
                          placeholder="Nama atau warna"
                          value={r.yarn}
                          onChange={(e) => change(r.id, { yarn: e.target.value })}
                        />
                      </td>
                      <td className={`${td} text-right max-sm:pl-5`}>{estimateBox(r)}</td>
                      <td className={`${td} ${right} text-muted max-sm:hidden`}>–</td>
                      <td className={`${td} text-right`}>{qtyBox(r)}</td>
                      <td className={td}>
                        <button
                          type="button"
                          aria-label={`Hapus ${yarnName(r.yarn) || 'benang baru'}`}
                          className="h-9 rounded-lg px-3 text-body-sm font-semibold text-muted hover:bg-subtle hover:text-ink"
                          onClick={(e) => {
                            e.currentTarget.blur()
                            setRows((list) => list.filter((x) => x.id !== r.id))
                          }}
                        >
                          Hapus
                        </button>
                      </td>
                    </tr>
                  ))}
                <tr className="border-t border-line max-sm:block">
                  <td colSpan={5} className="px-2.5 py-1.5 max-sm:block">
                    <button type="button" className="h-9 text-body font-semibold text-blue hover:underline" onClick={addRow}>
                      + Benang lain
                    </button>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
          {(job.source || job.extras.length > 0) && (
            <div className="grid gap-1 border-t border-line px-5 py-3 text-body-sm text-muted">
              {job.extras.length > 0 && (
                <p>
                  Tambah benang yang sudah dicatat:{' '}
                  <span className="text-ink">{job.extras.map((x) => `${x.yarn} ${grams(x.qty_g)} (${x.reason})`).join(', ')}</span>
                </p>
              )}
              {job.others.length > 0 && (
                <p>
                  Bahan lain di daftar, tidak diterima di sini:{' '}
                  <span className="text-ink">
                    {job.others
                      .map((o) => (o.qty === null ? o.name : `${o.name} × ${numberFormat({ maximumFractionDigits: 2 }).format(o.qty)}`))
                      .join(', ')}
                  </span>
                </p>
              )}
              {job.source && <p>{SOURCE[job.source]}, dihitung untuk {product.qty} pcs</p>}
            </div>
          )}
          <footer className={panelFooter}>
            <p
              role="status"
              className={`min-w-0 flex-1 basis-60 ${error ? 'font-semibold text-red' : complete && !dirty ? 'font-semibold text-kale-ink' : 'text-muted'}`}
            >
              {error
                ? `✕ ${error}`
                : complete && !dirty
                  ? `✓ ${problem}`
                  : dirty && problem
                    ? problem
                    : dirty && left.length > 0
                      ? `Belum diisi, tidak ikut disimpan: ${left.join(', ')}`
                      : 'Ubah jumlahnya kalau yang diterima berbeda'}
            </p>
            <div className="flex gap-2">
              <button
                type="button"
                disabled={busy}
                className="h-10 rounded-lg px-4 text-body font-semibold hover:bg-subtle"
                onClick={(e) => {
                  e.currentTarget.blur()
                  onClose()
                }}
              >
                {dirty ? 'Batal' : 'Tutup'}
              </button>
              <button
                ref={saveButton}
                type="submit"
                aria-disabled={busy || problem !== null}
                className="h-10 rounded-lg bg-blue px-6 text-body font-semibold text-paper shadow-sm hover:bg-blue-hover aria-disabled:cursor-not-allowed aria-disabled:opacity-50 aria-disabled:hover:bg-blue"
              >
                {busy ? 'Menyimpan…' : 'Simpan'}
              </button>
            </div>
          </footer>
        </form>
      )}
    </div>
  )
}
