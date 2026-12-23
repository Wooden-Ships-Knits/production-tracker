import { useEffect, useEffectEvent, useRef, useState, type KeyboardEvent } from 'react'
import { panel, panelFooter, panelHeader, panelThead, panelTitle } from '../../components/panel.ts'
import { toast } from '../../components/ui/toast-manager.ts'
import { ApiError, yarnApi, type YarnBatch } from '../../lib/api.ts'
import { dayTime } from '../../lib/format.ts'
import { newScanId } from '../../lib/stationStore.ts'
import { formProblem, grams, isDirty, itemsOf, newRow, rowsFor, skipped, yarnName, type YarnFormRow } from '../../lib/yarn.ts'
import { field, right, td, th } from './yarnText.ts'

const gramCell = `${field} w-32 text-right tabular-nums max-sm:w-full`
// On a phone a yarn takes two lines (its name, then the numbers), so no box is off the screen.
const phoneRow = 'border-t border-line max-sm:grid max-sm:grid-cols-[1fr_1fr_auto] max-sm:items-center max-sm:pr-2.5'
const phoneName = 'max-sm:col-span-3'
const phoneLabel = 'text-muted sm:hidden'

/** Terima batch: one row per yarn of the delivery, with the estimate from the yarn warehouse's paper and the grams
 * received. No job is named: a batch is for many styles (the user, 2026-12-23). With `batch` the card takes the rest of
 * that batch: its yarns keep their estimate and only what is left of it can be received, anything more is Tambah
 * benang. The page gives it a new `key` for every batch and after every save. */
export default function ReceiveCard({
  line,
  needLine,
  batch,
  names,
  onDirty,
  onSaved,
  onClose,
}: {
  /** An admin's line for a new batch (a leader: null, always their own). */
  line: string | null
  /** An admin looks at every line: a new batch needs one first. */
  needLine: boolean
  batch: YarnBatch | null
  /** Yarn names to choose from while typing. */
  names: string[]
  onDirty: (dirty: boolean) => void
  onSaved: (batch: YarnBatch) => void
  onClose: () => void
}) {
  // Both ids are made here and kept until the save succeeds, so pressing Simpan again after a network error stores
  // the batch and its yarns once.
  const [batchId] = useState(() => batch?.batch_id ?? newScanId())
  const [rows, setRows] = useState<YarnFormRow[]>(() => rowsFor(batch))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const form = useRef<HTMLFormElement>(null)
  const saveButton = useRef<HTMLButtonElement>(null)
  // The yarn just added, whose name gets the focus once its row is on screen.
  const added = useRef<string | null>(null)

  const dirty = isDirty(rows)
  const tellDirty = useEffectEvent((now: boolean) => onDirty(now))
  useEffect(() => tellDirty(dirty), [dirty])

  const boxes = () => [...(form.current?.querySelectorAll('input') ?? [])]
  // The rest of a batch was asked for: start at its first yarn. (A new batch takes no focus by itself: a job scanned
  // on this page opens Tambah benang.)
  const resumed = batch !== null
  useEffect(() => {
    if (!resumed) return
    form.current?.querySelector('input')?.focus({ preventScroll: true })
    form.current?.scrollIntoView({ block: 'center' })
  }, [resumed])
  useEffect(() => {
    if (added.current === null) return
    form.current?.querySelector<HTMLInputElement>(`[data-name="${added.current}"]`)?.focus()
    added.current = null
  }, [rows])

  const problem = needLine && !batch ? 'Pilih line di kanan atas dulu' : formProblem(batch, rows)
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

  /** Enter goes to the next box and, after the last one, to a new yarn; on a yarn left without a name to Simpan. */
  function onKeyDown(e: KeyboardEvent<HTMLFormElement>) {
    if (e.key !== 'Enter' || e.repeat) return
    // The page listens for scans, which takes Enter away from every button (useScanner): press Simpan here.
    if (e.target === saveButton.current) void save()
    if (!(e.target instanceof HTMLInputElement)) return
    e.preventDefault()
    if (e.target.dataset.name && !e.target.value.trim() && dirty) {
      saveButton.current?.focus()
      return
    }
    const all = boxes()
    const next = all[all.indexOf(e.target) + 1]
    if (next) next.focus()
    else if (batch) saveButton.current?.focus()
    else addRow()
  }

  async function save() {
    if (busy || problem) return
    setBusy(true)
    setError(null)
    const items = itemsOf(rows)
    try {
      const saved = await yarnApi.receive({ batch_id: batchId, line, items })
      const total = items.reduce((sum, i) => sum + i.qty_g, 0)
      toast.add({
        title: `Batch ${saved.number} diterima: ${grams(total)}`,
        description: `Line ${saved.line} · ${items.length} benang`,
        type: 'success',
      })
      // No box keeps the focus, so the next scan is read.
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
      onSaved(saved)
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Tidak terhubung ke server, coba lagi')
      setBusy(false)
    }
  }

  function reset() {
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
    onClose()
  }

  const colSpan = batch ? 5 : 4
  return (
    <section aria-labelledby="receive-title" className={panel}>
      <header className={panelHeader}>
        <h2 id="receive-title" className={panelTitle}>
          {batch ? `Terima sisa batch ${batch.number}` : 'Terima batch'}
        </h2>
        <p className="text-body text-muted">
          {batch ? `Line ${batch.line} · batch dari ${dayTime(batch.at)}` : `${line ? `Line ${line}. ` : ''}Satu batch untuk banyak style; isi per benang, dalam gram`}
        </p>
      </header>

      <form
        ref={form}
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
                <th className={`${th} text-right`}>Estimasi (g)</th>
                {batch && <th className={`${th} text-right`}>Sudah diterima</th>}
                <th className={`${th} text-right`}>{batch ? 'Diterima sekarang (g)' : 'Diterima (g)'}</th>
                <th className={`${th} w-full`} aria-label="Hapus" />
              </tr>
            </thead>
            <tbody className="max-sm:block">
              {batch?.yarns.map((y) => {
                const row = rows.find((r) => r.left !== null && r.yarn === y.yarn)
                return (
                  <tr key={y.yarn} className={phoneRow}>
                    <td className={`${td} ${phoneName} font-semibold`}>{y.yarn}</td>
                    <td className={`${td} ${right} max-sm:pl-5 max-sm:text-left`}>
                      <span className={phoneLabel}>estimasi </span>
                      {grams(y.estimate_g)}
                    </td>
                    <td className={`${td} ${right}`}>
                      <span className={phoneLabel}>ada </span>
                      {grams(y.received_g)}
                    </td>
                    <td className={`${td} text-right ${row ? 'max-sm:col-span-3 max-sm:pl-5' : ''}`}>
                      {row ? (
                        <input
                          aria-label={`${y.yarn}: diterima sekarang, dalam gram`}
                          inputMode="numeric"
                          autoComplete="off"
                          className={gramCell}
                          placeholder={`sisa ${y.left_g}`}
                          value={row.qty}
                          onChange={(e) => change(row.id, { qty: e.target.value })}
                        />
                      ) : (
                        <span className="font-semibold text-kale-ink">✓ Lengkap</span>
                      )}
                    </td>
                    <td className="max-sm:hidden" />
                  </tr>
                )
              })}
              {rows
                .filter((r) => r.left === null)
                .map((r) => (
                  <tr key={r.id} className={phoneRow}>
                    <td className={`${td} ${phoneName}`}>
                      <input
                        aria-label="Nama benang"
                        data-name={r.id}
                        list="yarn-names"
                        autoComplete="off"
                        maxLength={80}
                        className={`${field} w-72 font-semibold uppercase max-sm:w-full placeholder:font-normal placeholder:normal-case`}
                        placeholder="Nama atau warna"
                        value={r.yarn}
                        onChange={(e) => change(r.id, { yarn: e.target.value })}
                      />
                    </td>
                    <td className={`${td} text-right max-sm:pl-5`}>
                      <input
                        placeholder="estimasi"
                        aria-label={`${yarnName(r.yarn) || 'Benang baru'}: estimasi, dalam gram`}
                        inputMode="numeric"
                        autoComplete="off"
                        className={gramCell}
                        value={r.estimate}
                        onChange={(e) => change(r.id, { estimate: e.target.value })}
                      />
                    </td>
                    {batch && <td className={`${td} ${right} text-muted max-sm:hidden`}>–</td>}
                    <td className={`${td} text-right`}>
                      <input
                        placeholder="diterima"
                        aria-label={`${yarnName(r.yarn) || 'Benang baru'}: diterima, dalam gram`}
                        inputMode="numeric"
                        autoComplete="off"
                        className={gramCell}
                        value={r.qty}
                        onChange={(e) => change(r.id, { qty: e.target.value })}
                      />
                    </td>
                    <td className={td}>
                      {(batch !== null || rows.length > 1) && (
                        <button
                          type="button"
                          aria-label={`Hapus ${yarnName(r.yarn) || 'benang baru'}`}
                          className="h-9 rounded-lg px-3 text-body-sm font-semibold text-muted hover:bg-subtle hover:text-ink"
                          onClick={() => setRows((list) => list.filter((x) => x.id !== r.id))}
                        >
                          Hapus
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              <tr className="border-t border-line max-sm:block">
                <td colSpan={colSpan} className="px-2.5 py-1.5 max-sm:block">
                  <button type="button" className="h-9 text-body font-semibold text-blue hover:underline" onClick={addRow}>
                    + Benang lain
                  </button>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <footer className={panelFooter}>
          <p role="status" className={`min-w-0 flex-1 basis-60 ${error ? 'font-semibold text-red' : 'text-muted'}`}>
            {error
              ? `✕ ${error}`
              : (dirty || (needLine && !batch)) && problem
                ? problem
                : dirty && left.length > 0
                  ? `Belum diisi, tidak ikut disimpan: ${left.join(', ')}`
                  : ''}
          </p>
          <div className="flex gap-2">
            {(dirty || batch) && (
              <button type="button" disabled={busy} className="h-10 rounded-lg px-4 text-body font-semibold hover:bg-subtle" onClick={reset}>
                {dirty ? 'Batal' : 'Tutup'}
              </button>
            )}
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
    </section>
  )
}
