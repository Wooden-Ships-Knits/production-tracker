import { useEffect, useEffectEvent, useRef, useState, type KeyboardEvent } from 'react'
import { panel, panelBody, panelFooter, panelHeader, panelThead, panelTitle } from '../../components/panel.ts'
import { toast } from '../../components/ui/toast-manager.ts'
import { ApiError, yarnApi, type YarnJob } from '../../lib/api.ts'
import { classifyScan } from '../../lib/classify.ts'
import { registerDemoPage } from '../../lib/demoPage.ts'
import { formProblem, grams, isDirty, itemsOf, newRow, rowsFor, skipped, type YarnFormRow } from '../../lib/yarn.ts'
import { useScanner } from '../scan/useScanner.ts'
import type { ExtraSubject } from './ExtraSheet.tsx'
import { field, jobSub, right, rowButton, td, th } from './yarnText.ts'

const cell = `${field} w-32 text-right tabular-nums max-sm:w-24`

/** The scan card of Terima benang: a job's barcode (scanned with no box focused, or typed), then one row per yarn
 * with the estimate from the yarn warehouse's paper and the grams received. A job received before shows what it has:
 * only the rest of an estimate can be received again, anything more is Tambah benang. */
export default function ReceiveCard({
  line,
  paused,
  refresh,
  onDirty,
  onSaved,
  onExtra,
}: {
  /** An admin's line; null = the job's planned line (a leader: always their own). */
  line: string | null
  /** A pop-up or the other tab is in front: scans are not for this card. */
  paused: boolean
  /** The last yarn change on the feed: the open job is read again when it is about this one. */
  refresh: { barcode: string; seq: number } | null
  onDirty: (dirty: boolean) => void
  onSaved: () => void
  onExtra: (subject: ExtraSubject, demo: boolean) => void
}) {
  const [typed, setTyped] = useState('')
  const [job, setJob] = useState<YarnJob | null>(null)
  const [rows, setRows] = useState<YarnFormRow[]>([])
  // The demo bar gave this job: what is saved for it is marked, so Reset job ini finds it.
  const [demo, setDemo] = useState(false)
  const [loading, setLoading] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const form = useRef<HTMLFormElement>(null)
  const dirty = job !== null && isDirty(job, rows)

  const tellDirty = useEffectEvent((now: boolean) => onDirty(now))
  useEffect(() => tellDirty(dirty), [dirty])

  function show(next: YarnJob) {
    setJob(next)
    setRows(rowsFor(next))
    setError(null)
  }

  function clear() {
    setJob(null)
    setRows([])
    setError(null)
    setDemo(false)
    // No box keeps the focus, so the next scan is read.
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
  }

  async function open(raw: string, fromDemo = false) {
    const what = classifyScan(raw)
    if (what.kind !== 'product') {
      toast.add({ title: 'Bukan barcode job', description: `${raw}: scan barcode produk dari kanban`, type: 'error' })
      return
    }
    if (dirty) {
      toast.add({
        title: 'Benang job ini belum disimpan',
        description: 'Tekan Simpan atau Batal dulu, lalu scan job berikutnya',
        type: 'error',
      })
      return
    }
    setLoading(true)
    try {
      show(await yarnApi.job(what.barcode, line))
      setDemo(fromDemo)
      setTyped('')
    } catch (e) {
      toast.add({
        title: 'Job tidak bisa dibuka',
        description: e instanceof ApiError ? `${what.barcode}: ${e.message}` : 'Tidak terhubung ke server, coba lagi',
        type: 'error',
      })
    } finally {
      setLoading(false)
    }
  }

  useScanner((code) => {
    if (!paused && !loading && !busy) void open(code)
  })
  const scanDemo = useEffectEvent((barcode: string) => void open(barcode, true))
  useEffect(() => {
    if (paused) return
    return registerDemoPage({ label: 'Terima benang', scan: (barcode) => scanDemo(barcode) })
  }, [paused])

  // Added to or cancelled in a pop-up, or by someone else: read the job again, unless numbers are being typed.
  const reread = useEffectEvent((barcode: string) => {
    if (!job || job.product.barcode !== barcode || dirty || busy) return
    yarnApi
      .job(barcode, job.line)
      .then((next) => show(next))
      .catch(() => undefined)
  })
  useEffect(() => {
    if (refresh) reread(refresh.barcode)
  }, [refresh])

  // The first box still to fill, once a job is on screen.
  const opened = job?.product.barcode
  useEffect(() => {
    if (!opened) return
    const boxes = [...(form.current?.querySelectorAll('input') ?? [])]
    boxes.find((i) => !i.value)?.focus()
  }, [opened])

  const problem = job ? formProblem(job, rows) : null
  const left = skipped(rows)
  const change = (id: string, part: Partial<YarnFormRow>) =>
    setRows((list) => list.map((r) => (r.id === id ? { ...r, ...part } : r)))

  /** Enter goes to the next box, and saves from the last one. */
  function onKeyDown(e: KeyboardEvent<HTMLFormElement>) {
    if (e.key !== 'Enter' || !(e.target instanceof HTMLInputElement)) return
    e.preventDefault()
    const boxes = [...(form.current?.querySelectorAll('input') ?? [])]
    const next = boxes[boxes.indexOf(e.target) + 1]
    if (next) next.focus()
    else form.current?.requestSubmit()
  }

  async function save() {
    if (!job || busy) return
    if (problem) {
      setError(problem)
      return
    }
    setBusy(true)
    setError(null)
    const items = itemsOf(rows)
    try {
      await yarnApi.receive({ barcode: job.product.barcode, line: job.line, items, demo })
      toast.add({
        title: `Benang diterima: ${grams(items.reduce((sum, i) => sum + i.qty_g, 0))}`,
        description: `${job.product.style ?? job.product.barcode} · ${items.map((i) => i.yarn).join(', ')}`,
        type: 'success',
      })
      clear()
      onSaved()
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Tidak terhubung ke server, coba lagi')
    } finally {
      setBusy(false)
    }
  }

  if (!job) {
    return (
      <section aria-labelledby="receive-title" className={panel}>
        <header className={panelHeader}>
          <h2 id="receive-title" className={panelTitle}>
            Terima benang
          </h2>
        </header>
        <form
          className={`${panelBody} flex flex-wrap items-center gap-x-4 gap-y-3`}
          onSubmit={(e) => {
            e.preventDefault()
            if (typed.trim()) void open(typed)
          }}
        >
          <p className="text-body-lg">Scan barcode job yang benangnya datang</p>
          <span className="text-body text-muted">atau</span>
          <div className="flex min-w-0 items-center gap-2 max-sm:w-full">
            <input
              aria-label="Barcode job"
              className={`${field} w-60 min-w-0 tabular-nums max-sm:flex-1`}
              placeholder="ketik barcode"
              autoComplete="off"
              value={typed}
              onChange={(e) => setTyped(e.target.value)}
            />
            <button
              type="submit"
              disabled={loading || !typed.trim()}
              className="h-10 rounded-lg border border-blue bg-paper px-4 text-body font-semibold text-blue enabled:hover:bg-blue-soft disabled:cursor-not-allowed disabled:opacity-50"
            >
              {loading ? 'Membuka…' : 'Buka'}
            </button>
          </div>
        </form>
      </section>
    )
  }

  const p = job.product
  const other = p.planned_line && p.planned_line.toUpperCase() !== job.line.toUpperCase() ? p.planned_line : null
  const complete = job.yarns.length > 0 && rows.length === 0
  return (
    <section aria-labelledby="receive-title" className={panel}>
      <header className={panelHeader}>
        <div className="flex min-w-0 items-center gap-4">
          {p.image_thumb_url && (
            <img src={p.image_thumb_url} alt="" className="size-14 shrink-0 rounded-lg border border-line bg-snow object-cover" />
          )}
          <div className="min-w-0">
            <h2 id="receive-title" className={panelTitle}>
              {p.style ?? p.barcode}{' '}
              <span className="font-sans text-body-lg font-normal text-muted">{[p.color, p.size].filter(Boolean).join(' · ')}</span>
            </h2>
            <p className="text-body text-muted">
              {jobSub(p)} · barcode <span className="font-mono">{p.barcode}</span>
            </p>
          </div>
        </div>
        <p className="text-body">
          Diterima di line <strong>{job.line}</strong>
        </p>
      </header>

      {(other || job.other_lines.length > 0) && (
        <div className="grid gap-1 border-b border-line bg-sun-soft px-5 py-3 text-body text-sun-ink">
          {other && (
            <p>
              <strong>! Job line {other}.</strong> Benangnya dicatat di line {job.line}.
            </p>
          )}
          {job.other_lines.map((o) => (
            <p key={o.line}>
              ! Line {o.line} sudah mencatat {grams(o.total_g)} benang untuk job ini.
            </p>
          ))}
        </div>
      )}

      <form
        ref={form}
        onKeyDown={onKeyDown}
        onSubmit={(e) => {
          e.preventDefault()
          void save()
        }}
      >
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-body">
            <thead className={panelThead}>
              <tr>
                <th className={th}>Benang</th>
                <th className={`${th} text-right`}>Estimasi (g)</th>
                <th className={`${th} text-right`}>Sudah diterima</th>
                <th className={`${th} text-right`}>Tambahan</th>
                <th className={`${th} text-right`}>Diterima sekarang (g)</th>
                <th className={`${th} w-full`} />
              </tr>
            </thead>
            <tbody>
              {job.yarns.map((y) => {
                const row = rows.find((r) => r.left !== null && r.yarn === y.yarn)
                return (
                  <tr key={y.yarn} className="border-t border-line">
                    <td className={`${td} font-semibold`}>{y.yarn}</td>
                    <td className={`${td} ${right}`}>{grams(y.estimate_g)}</td>
                    <td className={`${td} ${right}`}>{grams(y.received_g)}</td>
                    <td className={`${td} ${right}`}>{grams(y.extra_g)}</td>
                    <td className={`${td} text-right`}>
                      {row ? (
                        <input
                          aria-label={`${y.yarn}: diterima sekarang, dalam gram`}
                          inputMode="numeric"
                          autoComplete="off"
                          className={cell}
                          placeholder={`sisa ${y.left_g}`}
                          value={row.qty}
                          onChange={(e) => change(row.id, { qty: e.target.value })}
                        />
                      ) : (
                        <span className="font-semibold text-kale-ink">✓ Lengkap</span>
                      )}
                    </td>
                    <td className={`${td} text-right`}>
                      <button
                        type="button"
                        className={rowButton}
                        onClick={() => onExtra({ ...p, line: job.line, ...y }, demo)}
                      >
                        Tambah benang
                      </button>
                    </td>
                  </tr>
                )
              })}
              {rows
                .filter((r) => r.left === null)
                .map((r) => (
                  <tr key={r.id} className="border-t border-line">
                    <td className={td}>
                      <input
                        aria-label="Nama benang"
                        autoComplete="off"
                        maxLength={80}
                        className={`${field} w-72 font-semibold uppercase max-sm:w-44 placeholder:font-normal placeholder:normal-case`}
                        placeholder="Nama atau warna benang"
                        value={r.yarn}
                        onChange={(e) => change(r.id, { yarn: e.target.value })}
                      />
                    </td>
                    <td className={`${td} text-right`}>
                      <input
                        aria-label={`${r.yarn || 'Benang baru'}: estimasi, dalam gram`}
                        inputMode="numeric"
                        autoComplete="off"
                        className={cell}
                        value={r.estimate}
                        onChange={(e) => change(r.id, { estimate: e.target.value })}
                      />
                    </td>
                    <td className={`${td} ${right} text-muted`}>–</td>
                    <td className={`${td} ${right} text-muted`}>–</td>
                    <td className={`${td} text-right`}>
                      <input
                        aria-label={`${r.yarn || 'Benang baru'}: diterima sekarang, dalam gram`}
                        inputMode="numeric"
                        autoComplete="off"
                        className={cell}
                        value={r.qty}
                        onChange={(e) => change(r.id, { qty: e.target.value })}
                      />
                    </td>
                    <td className={`${td} text-right`}>
                      <button
                        type="button"
                        className="h-9 rounded-lg px-3 text-body-sm font-semibold text-muted hover:bg-subtle hover:text-ink"
                        onClick={() => setRows((list) => list.filter((x) => x.id !== r.id))}
                      >
                        Hapus
                      </button>
                    </td>
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
        <div className="border-t border-line px-5 py-2">
          <button
            type="button"
            className="h-9 text-body font-semibold text-blue hover:underline"
            onClick={() => setRows((list) => [...list, newRow()])}
          >
            + Benang lain
          </button>
          <span className="ml-3 text-body-sm text-muted">Estimasi untuk seluruh {p.qty} pcs, sesuai kertas gudang benang</span>
        </div>
        <footer className={panelFooter}>
          <p role="status" className={`min-w-0 flex-1 basis-60 ${error ? 'font-semibold text-red' : 'text-muted'}`}>
            {error
              ? `✕ ${error}`
              : complete
                ? 'Benang job ini sudah lengkap. Kalau masih kurang, tekan Tambah benang.'
                : dirty && problem
                  ? problem
                  : dirty && left.length > 0
                    ? `Belum diisi, tidak ikut disimpan: ${left.join(', ')}`
                    : ''}
          </p>
          <div className="flex gap-2">
            <button type="button" disabled={busy} className="h-10 rounded-lg px-4 text-body font-semibold hover:bg-subtle" onClick={clear}>
              {dirty ? 'Batal' : 'Tutup'}
            </button>
            <button
              type="submit"
              disabled={busy || problem !== null}
              className="h-10 rounded-lg bg-blue px-6 text-body font-semibold text-paper shadow-sm enabled:hover:bg-blue-hover disabled:cursor-not-allowed disabled:opacity-50"
            >
              {busy ? 'Menyimpan…' : 'Simpan'}
            </button>
          </div>
        </footer>
      </form>
    </section>
  )
}
