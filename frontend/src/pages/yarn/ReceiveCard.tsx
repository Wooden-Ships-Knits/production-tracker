import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react'
import { panelFooter, panelThead } from '../../components/panel.ts'
import { toast } from '../../components/ui/toast-manager.ts'
import { yarnApi, type YarnJob, type YarnScanReasonChoice } from '../../lib/api.ts'
import { dropDown, type Drop } from '../../lib/dropDown.ts'
import { hhmm } from '../../lib/format.ts'
import { numberFormat } from '../../lib/intl.ts'
import { formProblem, grams, isComplete, isDirty, itemsOf, newRow, overNeed, repeatOf, rowsFor, skipped, writesYarns, yarnName, type YarnFormRow } from '../../lib/yarn.ts'
import ItemHead from './ItemHead.tsx'
import RepeatScan from './RepeatScan.tsx'
import { failText, field, fullDate, gramCell, jobText, phoneLabel, phoneName, phoneRow, right, rowButton, td, th } from './yarnText.ts'

/** One kanban item at the yarn warehouse (the user, 2026-12-24): which yarns it needs, how many grams, what was given,
 * and "Diberikan sekarang" already filled in with what is left, so a hand-over as planned is one press on "Sudah
 * diberikan ke leader" (the user, 2026-12-25: that is the line's receipt too, the leader confirms nothing).
 * Without a list of materials its colours are shown and the need is typed. An item scanned again first asks why
 * (RepeatScan); its yarns show once that is answered. It stands in the scan's own card (ScanCard; the user,
 * 2026-12-24: one container) and drops down in it after a scan (the user, 2026-12-25). The page gives it a new `key`
 * for every item opened. */
export default function ReceiveCard({
  job,
  scan,
  names,
  lines,
  demo,
  drop,
  onLine,
  onExplained,
  onScanCancelled,
  onDirty,
  onSaving,
  onSaved,
  onExtra,
  onClose,
}: {
  job: YarnJob
  /** The scan that opened it; null = opened with Beri sisa or Berikan. */
  scan: string | null
  /** Yarn names to choose from while typing. */
  names: string[]
  /** The lines that can get yarn. */
  lines: string[]
  /** The demo bar gave this item: its receipts are marked, so Reset job ini finds them. */
  demo: boolean
  /** How it slides open; null = shown at once (read again because something changed elsewhere). */
  drop: Drop | null
  /** The yarn goes to this line; what was typed stays. */
  onLine: (line: string) => void
  /** Why it was scanned again is saved (or was already): the item as it is now. */
  onExplained: (job: YarnJob, next: YarnScanReasonChoice['next']) => void
  /** Batal there: the scan counts no more, the item as it is now. */
  onScanCancelled: (job: YarnJob) => Promise<void>
  onDirty: (dirty: boolean) => void
  onSaving: (saving: boolean) => void
  onSaved: () => void
  /** Tambah benang for this item; its button is not there while the yarns are written down here (`writesYarns`). */
  onExtra: () => void
  onClose: () => void
}) {
  // The rows' ids are kept until the save succeeds, so pressing the button again after a network error stores them once.
  const [rows, setRows] = useState<YarnFormRow[]>(() => rowsFor(job))
  const [busy, setBusy] = useState(false)
  // Set at once: a second click before the next draw sends nothing.
  const sending = useRef(false)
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
  // Before it slides open: at its full height, the scroll lands where the whole item is on screen.
  useLayoutEffect(() => {
    card.current?.scrollIntoView({ block: 'nearest' })
  }, [])
  useLayoutEffect(() => (drop && card.current ? dropDown(card.current, drop) : undefined), [drop])
  useEffect(() => {
    if (added.current === null) return
    form.current?.querySelector<HTMLInputElement>(`[data-name="${added.current}"]`)?.focus()
    added.current = null
  }, [rows])

  const { product } = job
  const asking = repeatOf(job, scan)
  const writing = writesYarns(job)
  const problem = formProblem(job, rows)
  const complete = isComplete(job)
  const left = skipped(rows)
  const over = overNeed(rows)
  const change = (id: string, part: Partial<YarnFormRow>) => {
    setError(null)
    setRows((list) => list.map((r) => (r.id === id ? { ...r, ...part } : r)))
  }
  function addRow() {
    const row = newRow()
    added.current = row.id
    setRows((list) => [...list, row])
  }

  /** Enter goes to the next box and, after the last one, to the button. */
  function onKeyDown(e: KeyboardEvent<HTMLFormElement>) {
    if (e.key !== 'Enter' || e.repeat) return
    // The page listens for scans, which takes Enter away from every button (useScanner): press it here.
    if (e.target === saveButton.current) void save()
    if (!(e.target instanceof HTMLInputElement)) return
    e.preventDefault()
    const boxes = [...(form.current?.querySelectorAll('input') ?? [])]
    const next = boxes[boxes.indexOf(e.target) + 1]
    if (next) next.focus()
    else saveButton.current?.focus()
  }

  async function save() {
    if (sending.current || problem) return
    sending.current = true
    setBusy(true)
    onSaving(true)
    setError(null)
    const items = itemsOf(rows)
    try {
      await yarnApi.receive({ barcode: product.barcode, line: job.line, items, ...(demo && { demo }) })
      const total = items.reduce((sum, i) => sum + i.qty_g, 0)
      toast.add({
        title: 'Tersimpan',
        description: `${jobText(product)}: ${grams(total)} (${items.length} benang) sudah diberikan ke line ${job.line}`,
        type: 'success',
      })
      // No box keeps the focus, so the next scan is read.
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
      onSaving(false)
      onSaved()
    } catch (e) {
      setError(failText(e, 'Belum tersimpan: server tidak terhubung. Isian tetap ada, tekan tombolnya lagi'))
      sending.current = false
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
      placeholder="diberikan"
      aria-label={`${yarnName(r.yarn) || 'Benang baru'}: diberikan sekarang, dalam gram`}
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
      <ItemHead
        product={product}
        titleId="receive-title"
        line={{
          label: 'Line penerima',
          value: asking ? (
            job.line
          ) : (
            <select
              aria-label="Line penerima"
              className="-ml-2 h-9 rounded-lg border border-line bg-paper pl-2 text-body font-semibold text-ink"
              value={job.line}
              disabled={busy}
              onChange={(e) => {
                // It keeps no focus, so the scanner's next Enter never changes it.
                e.target.blur()
                onLine(e.target.value)
              }}
            >
              {(lines.includes(job.line) ? lines : [job.line, ...lines]).map((code) => (
                <option key={code} value={code}>
                  {code}
                </option>
              ))}
            </select>
          ),
        }}
        aside={
          !asking &&
          !writing && (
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
          )
        }
      />
      <RepeatScan job={job} asking={asking} onExplained={onExplained} onCancelled={onScanCancelled} />
      {!asking && (other || job.problem || job.ready || !complete) && (
        <div className="grid gap-2 px-5 pb-4">
          {job.ready ? (
            <p className="rounded-lg bg-kale-soft px-4 py-2.5 text-body text-kale-ink">
              <strong>✓ Sudah disiapkan</strong> oleh {job.ready.actor}, {fullDate(job.ready.at)} {hhmm(job.ready.at)}
            </p>
          ) : (
            !complete && (
              <p className="rounded-lg bg-sun-soft px-4 py-2.5 text-body text-sun-ink">
                ! Belum ditandai siap di Persiapan Benang. Benangnya tetap bisa diberikan.
              </p>
            )
          )}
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
                  <th className={`${th} text-right`}>Sudah diberikan</th>
                  <th className={`${th} text-right`}>Diberikan sekarang (g)</th>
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
                        <span className={phoneLabel}>sudah diberikan </span>
                        {grams(y.received_g)}
                      </td>
                      <td className={`${td} text-right max-sm:col-span-3 max-sm:pl-5 ${row ? '' : 'max-sm:pt-0 max-sm:text-left'}`}>
                        {row && <span className={`${phoneLabel} mb-1 block text-left`}>Diberikan sekarang (g)</span>}
                        {row ? (
                          qtyBox(row)
                        ) : y.received_g < (y.estimate_g ?? 0) ? (
                          // Part of it was given, then the kanban became another item: the rest is not asked for.
                          <span className="font-semibold text-muted">Tidak diminta lagi</span>
                        ) : (
                          <span className="font-semibold text-kale-ink">✓ Lengkap</span>
                        )}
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
                {writing && (
                  <tr className="border-t border-line max-sm:block">
                    <td colSpan={5} className="px-2.5 py-1.5 max-sm:block">
                      <button type="button" className="h-9 text-body font-semibold text-blue hover:underline" onClick={addRow}>
                        + Benang lain
                      </button>
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          {(job.extras.length > 0 || job.others.length > 0) && (
            <div className="grid gap-1 border-t border-line px-5 py-3 text-body-sm text-muted">
              {job.extras.length > 0 && (
                <p>
                  Tambah benang yang sudah dicatat:{' '}
                  <span className="text-ink">{job.extras.map((x) => `${x.yarn} ${grams(x.qty_g)} (${x.reason})`).join(', ')}</span>
                </p>
              )}
              {job.others.length > 0 && (
                <p>
                  Bahan lain di daftar, tidak dicatat di sini:{' '}
                  <span className="text-ink">
                    {job.others
                      .map((o) => (o.qty === null ? o.name : `${o.name} × ${numberFormat({ maximumFractionDigits: 2 }).format(o.qty)}`))
                      .join(', ')}
                  </span>
                </p>
              )}
            </div>
          )}
          <footer className={panelFooter}>
            <div role="status" className="grid min-w-0 flex-1 basis-60 gap-0.5">
              {error ? (
                <p className="font-semibold text-red">✕ {error}</p>
              ) : complete && !dirty ? (
                <p className="font-semibold text-kale-ink">✓ {problem}</p>
              ) : problem ? (
                <p className={dirty ? 'font-semibold text-sun-ink' : 'text-muted'}>
                  {dirty && '! '}
                  {problem}
                </p>
              ) : over.length === 0 && !(dirty && left.length > 0) ? (
                <p className="text-muted">Ubah jumlahnya kalau yang diberikan berbeda</p>
              ) : (
                <>
                  {over.length > 0 && (
                    <p className="font-semibold text-sun-ink">! {over.join(', ')} lebih banyak dari permintaan. Periksa lagi.</p>
                  )}
                  {dirty && left.length > 0 && (
                    <p className="font-semibold text-sun-ink">! Belum diisi, tidak ikut disimpan: {left.join(', ')}</p>
                  )}
                </>
              )}
            </div>
            <div className="flex gap-2 max-sm:w-full max-sm:flex-col-reverse">
              <button
                type="button"
                disabled={busy}
                className="h-12 rounded-lg px-4 text-body font-semibold hover:bg-subtle"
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
                className="h-12 rounded-lg bg-blue px-6 text-body-lg font-semibold text-paper shadow-sm hover:bg-blue-hover aria-disabled:cursor-not-allowed aria-disabled:opacity-50 aria-disabled:hover:bg-blue"
              >
                {busy ? 'Menyimpan…' : 'Sudah diberikan ke leader'}
              </button>
            </div>
          </footer>
        </form>
      )}
    </div>
  )
}
