import { Fragment, useEffect, useRef, useState } from 'react'
import { ApiError, demoApi, type DemoHit, type DemoJob } from '../lib/api.ts'
import { classifyScan } from '../lib/classify.ts'
import { changed, flowOf, planOf, problemsOf, setPart, upTo, whereText, type Plan } from '../lib/demoPlan.ts'
import { createScanDetector } from '../lib/scanner.ts'
import { kioskScans, runKiosk, useDemoKiosk } from '../lib/demoKiosk.ts'
import { useDemoPage } from '../lib/demoPage.ts'
import { toast } from './ui/toast-manager.ts'
import { demoBand, DemoLabel } from './DemoLabel.tsx'

function fail(e: unknown) {
  toast.add({ title: 'Demo gagal', description: e instanceof ApiError ? e.message : 'Tidak terhubung', type: 'error' })
}

const JOB_KEY = 'pt.demo.job' // the chosen job, kept through navigation and a reload (sessionStorage)

const field = 'h-9 rounded-lg border border-line bg-paper px-2 text-body'
const stepper = 'size-7 rounded border border-line bg-paper text-body font-semibold hover:bg-subtle'

function Num({
  value,
  onChange,
  below,
  disabled = false,
}: {
  value: number
  onChange: (n: number) => void
  below: boolean
  disabled?: boolean
}) {
  return (
    <span className={`flex items-center gap-1 ${disabled ? 'opacity-40' : ''}`}>
      <button
        type="button"
        disabled={disabled}
        className={stepper}
        aria-label="Kurangi"
        onClick={() => onChange(Math.max(0, value - 1))}
      >
        −
      </button>
      <input
        inputMode="numeric"
        disabled={disabled}
        aria-invalid={below}
        className={`h-7 w-10 rounded border bg-paper text-center tabular-nums ${below ? 'border-red text-red' : 'border-line'}`}
        value={value}
        onChange={(e) => onChange(Number(e.target.value.replace(/\D/g, '')) || 0)}
      />
      <button type="button" disabled={disabled} className={stepper} aria-label="Tambah" onClick={() => onChange(value + 1)}>
        +
      </button>
    </span>
  )
}

/** Demo bar (spec 2026-12-21-demo-bar-design.md): search a job, then move it forward from here on any page. */
export default function DemoBar() {
  const [q, setQ] = useState('')
  const [hits, setHits] = useState<DemoHit[]>([])
  const [job, setJob] = useState<DemoJob | null>(null)
  const [plan, setPlan] = useState<Plan | null>(null)
  const [open, setOpen] = useState(false)
  const [worker, setWorker] = useState('')
  const [busy, setBusy] = useState(false)
  // Workers picked by scanning their ID card who never scanned at the job's line.
  const [scanned, setScanned] = useState<{ badge: string; name: string }[]>([])
  const timer = useRef<number | undefined>(undefined)
  // On /scan or /st5 the bar scans into the kiosk by default (the user, 2026-12-21: Menunggu Konfirmasi must
  // fill as with a scanner); "Langsung" writes the transactions at once, as on every other page.
  const kiosk = useDemoKiosk()
  const [direct, setDirect] = useState(false)
  // A page that takes a job's barcode alone (Terima benang): the chosen job is scanned into it.
  const page = useDemoPage()
  // Pinned at the top of the window (the user, 2026-12-21): its height goes to --demo-bar-h, so the
  // pages' own pinned title bars sit under it (index.css top-page / h-page). It wraps on a narrow window.
  const bar = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const el = bar.current
    if (!el) return
    const root = document.documentElement.style
    const observer = new ResizeObserver(() => root.setProperty('--demo-bar-h', `${el.offsetHeight}px`))
    observer.observe(el)
    return () => {
      observer.disconnect()
      root.removeProperty('--demo-bar-h')
    }
  }, [])
  const [progress, setProgress] = useState<string | null>(null)
  const viaKiosk = kiosk !== null && !direct

  const show = (j: DemoJob) => {
    setJob(j)
    setPlan(planOf(j))
    setWorker((w) => w || (j.workers[0]?.badge ?? ''))
    sessionStorage.setItem(JOB_KEY, j.barcode)
  }

  const load = (barcode: string) =>
    demoApi
      .job(barcode)
      .then(show)
      .catch(() => sessionStorage.removeItem(JOB_KEY))

  useEffect(() => {
    const kept = sessionStorage.getItem(JOB_KEY)
    if (kept) void load(kept)
    // Once, on mount: the job chosen on another page.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const searching = q.trim().length >= 2
  useEffect(() => {
    window.clearTimeout(timer.current)
    if (!searching) return
    timer.current = window.setTimeout(() => {
      demoApi
        .search(q)
        .then(setHits)
        .catch(() => setHits([]))
    }, 200)
    return () => window.clearTimeout(timer.current)
  }, [q, searching])

  // Scan karyawan (the user, 2026-12-21): while the panel is open an ID card scanned with the scanner picks
  // the worker, as on /scan. Captured before the page's own scanner (the /scan kiosk), so a scan meant for
  // the demo never becomes a kiosk scan; keys typed into a field are left alone.
  useEffect(() => {
    if (!open) return
    const detector = createScanDetector({
      minLength: 1,
      onScan: (code) => {
        const what = classifyScan(code)
        if (what.kind !== 'operator') {
          toast.add({ title: 'Bukan kartu karyawan', description: `${code}: scan kartu ID (NIK)`, type: 'error' })
          return
        }
        demoApi
          .worker(what.badge)
          .then((w) => {
            setScanned((list) => (list.some((x) => x.badge === w.badge) ? list : [...list, w]))
            setWorker(w.badge)
            toast.add({ title: `Pekerja: ${w.name} (${w.badge})`, type: 'success' })
          })
          .catch(fail)
      },
    })
    const onKey = (event: KeyboardEvent) => {
      if (event.ctrlKey || event.metaKey || event.altKey) return
      const target = event.target
      if (target instanceof Element && target.closest('input, textarea, select, [contenteditable="true"]')) return
      if (detector.handleKey(event.key, event.timeStamp)) {
        event.preventDefault()
        event.stopImmediatePropagation()
      }
    }
    document.addEventListener('keydown', onKey, true)
    return () => document.removeEventListener('keydown', onKey, true)
  }, [open])

  const choose = (barcode: string) => {
    setQ('')
    setHits([])
    void load(barcode)
  }


  async function apply() {
    if (!job || !plan) return
    setBusy(true)
    try {
      const out = await demoApi.apply(job.barcode, {
        operator_badge: worker || null,
        steps: plan.steps.map(({ process_code, started, finished, parts }) => ({ process_code, started, finished, parts })),
        sent: plan.sent,
        received: plan.received,
      })
      show(out.job)
      toast.add({ title: `Diterapkan: ${out.written} transaksi`, type: 'success' })
    } catch (e) {
      fail(e)
      void load(job.barcode)
    } finally {
      setBusy(false)
    }
  }

  async function scanIntoKiosk() {
    if (!job || !plan || !kiosk) return
    const { scans } = kioskScans(plan, job, kiosk.kind, worker || null)
    setBusy(true)
    setOpen(false)
    try {
      await runKiosk(kiosk, job.barcode, scans, (i) => setProgress(`Scan ${i + 1}/${scans.length}: ${scans[i]?.label}`))
      setPlan(planOf(job))
      toast.add({
        title: `${scans.length} scan masuk ${kiosk.kind === 'receiving' ? 'Daftar terima' : 'Menunggu Konfirmasi'}`,
        description: kiosk.kind === 'receiving' ? 'Tekan Simpan di kiosk' : 'Tekan Konfirmasi di kiosk',
        type: 'success',
      })
    } catch (e) {
      toast.add({ title: 'Demo berhenti', description: e instanceof Error ? e.message : String(e), type: 'error' })
    } finally {
      setBusy(false)
      setProgress(null)
    }
  }

  async function reset() {
    if (!job || !window.confirm('Batalkan semua transaksi demo job ini?')) return
    setBusy(true)
    try {
      const out = await demoApi.reset(job.barcode)
      show(out.job)
      toast.add({ title: `Reset: ${out.cancelled} transaksi dibatalkan`, type: 'success' })
    } catch (e) {
      fail(e)
      void load(job.barcode)
    } finally {
      setBusy(false)
    }
  }

  const workers = job ? [...job.workers, ...scanned.filter((w) => !job.workers.some((x) => x.badge === w.badge))] : []
  const chosen = workers.find((w) => w.badge === worker)
  const who = chosen ? `${chosen.name} (${chosen.badge})` : null
  const atKiosk = viaKiosk && job && plan ? kioskScans(plan, job, kiosk.kind, worker || null) : null
  const problems = job && plan ? [...problemsOf(plan, job), ...(atKiosk?.problems ?? [])] : []
  const flow =
    job && plan
      ? atKiosk && kiosk
        ? atKiosk.scans.length === 0
          ? []
          : kiosk.kind === 'receiving'
            ? [...atKiosk.scans.map((s) => `Scan tag ${job.barcode}, ${s.label.toLowerCase()}`), 'Simpan di Daftar terima']
            : [
                `Scan kartu karyawan${who ? ` ${who}` : ''}`,
                ...atKiosk.scans.map((s) => s.label),
                'Konfirmasi di Menunggu Konfirmasi',
              ]
        : flowOf(plan, job, who)
      : []
  // What the kiosk on this page takes: a line kiosk the line's processes, /st5 the receipt.
  const stepsOff = viaKiosk && kiosk.kind === 'receiving'
  const sentOff = viaKiosk
  const receivedOff = viaKiosk && kiosk.kind === 'production'
  const otherLine = viaKiosk && kiosk.kind === 'production' && job?.line && job.line !== kiosk.line ? job.line : null
  const setStep = (i: number, key: 'started' | 'finished', n: number) =>
    plan && setPlan({ ...plan, steps: plan.steps.map((s, j) => (j === i ? { ...s, [key]: n } : s)) })
  // A step with parts (KNIT) spans a column per part and Hasil, what the parts make: its Selesai is the slowest part.
  const anyParts = plan?.steps.some((s) => s.parts.length > 0) ?? false
  const span = (s: Plan['steps'][number]) => (s.parts.length ? s.parts.length + 1 : 1)
  const shown = searching ? hits : []

  return (
    // z-50: above the sidebar (z-40, later in the page), so the Terapkan panel opens over it; dialogs
    // (z-50, portals at the end of the page) still cover the bar.
    <div
      ref={bar}
      className={`sticky top-0 z-50 ${demoBand}`}
    >
      <div className="flex flex-wrap items-center gap-3 px-6 py-2.5">
        <DemoLabel />
        <div className="relative w-80 max-sm:w-full">
          <input
            aria-label="Cari job untuk demo"
            className={`${field} w-full`}
            placeholder="Cari barcode / SO / style / warna / line…"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && shown[0]) choose(shown[0].barcode)
              if (e.key === 'Escape') setQ('')
            }}
          />
          {shown.length > 0 && (
            <ul className="absolute top-10 z-50 max-h-[60vh] w-[28rem] max-w-[90vw] overflow-y-auto rounded-lg border border-line bg-paper shadow-lg">
              {shown.map((h) => (
                <li key={h.barcode}>
                  <button type="button" className="w-full px-3 py-2 text-left hover:bg-snow" onClick={() => choose(h.barcode)}>
                    <span className="font-semibold tabular-nums">{h.barcode}</span> {h.style} · {h.color} · {h.size}
                    <span className="block text-body-sm text-muted">
                      {h.so_number ?? '–'} · {h.qty} pcs · {h.line ?? 'tanpa line'}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
        {job ? (
          <div className="flex min-w-0 flex-1 items-center justify-between gap-3">
            <p className="min-w-0 truncate text-body">
              <span className="tabular-nums">{job.barcode}</span> · <span className="font-semibold">{job.style}</span> ·{' '}
              {job.color} · {job.size} · {job.qty} pcs
              <span className="text-muted"> · {job.line ?? 'tanpa line'} · </span>
              <span className="font-semibold">{whereText(job)}</span>
              {progress && <span className="ml-2 font-semibold text-blue">· {progress}</span>}
            </p>
            <div className="flex shrink-0 gap-2">
              {page && (
                <button
                  type="button"
                  className="h-9 shrink-0 rounded-lg bg-blue px-3 text-body font-semibold text-paper hover:bg-blue-hover"
                  onClick={(e) => {
                    e.currentTarget.blur()
                    setOpen(false)
                    page.scan(job.barcode)
                  }}
                >
                  Scan ke {page.label}
                </button>
              )}
              <button
                type="button"
                className="h-9 shrink-0 rounded-lg border border-line bg-paper px-3 text-body font-semibold hover:bg-snow"
                aria-expanded={open}
                onClick={() => {
                  // Opening reads the job again: real scans or a Kirim ke ST5 since may have moved it.
                  if (!open) void load(job.barcode)
                  setOpen(!open)
                }}
              >
                Ubah status {open ? '▴' : '▾'}
              </button>
            </div>
          </div>
        ) : (
          <p className="text-body text-muted">Cari job, lalu ubah statusnya tanpa scan. Hanya di staging dan dev-demo.</p>
        )}
      </div>

      {open && job && plan && (
        <div className="absolute inset-x-0 top-full border-b border-line bg-paper px-6 py-4 shadow-lg max-sm:fixed max-sm:inset-0 max-sm:overflow-y-auto">
          <div className="overflow-x-auto">
            <table className="text-body">
              <thead>
                <tr className="text-left text-muted">
                  <th className="pr-4" rowSpan={anyParts ? 2 : 1} />
                  {plan.steps.map((s) => (
                    <th
                      key={s.process_code}
                      colSpan={span(s)}
                      rowSpan={anyParts && !s.parts.length ? 2 : 1}
                      className={`px-2 align-bottom font-semibold ${s.parts.length ? 'border-x border-line text-center' : ''}`}
                    >
                      {s.label}
                      {s.parts.length > 0 && <span className="font-normal"> · per bagian</span>}
                    </th>
                  ))}
                  <th rowSpan={anyParts ? 2 : 1} className="border-l border-line px-3 align-bottom font-semibold">
                    Dikirim ST5
                  </th>
                  <th rowSpan={anyParts ? 2 : 1} className="px-3 align-bottom font-semibold">
                    Diterima ST5
                  </th>
                </tr>
                {anyParts && (
                  <tr className="text-left text-body-sm text-muted">
                    {plan.steps.map((s) =>
                      s.parts.length ? (
                        <Fragment key={s.process_code}>
                          {s.parts.map((p, k) => (
                            <th
                              key={p.part}
                              className={`whitespace-nowrap px-2 font-normal ${k === 0 ? 'border-l border-line' : ''}`}
                            >
                              {p.part}
                            </th>
                          ))}
                          <th
                            className="border-r border-line px-2 font-semibold"
                            title="Dihitung dari bagiannya: Selesai = bagian yang paling lambat"
                          >
                            Hasil
                          </th>
                        </Fragment>
                      ) : null,
                    )}
                  </tr>
                )}
              </thead>
              <tbody>
                {(['started', 'finished'] as const).map((key) => (
                  <tr key={key}>
                    <th className="pr-4 text-left font-semibold">{key === 'started' ? 'Mulai' : 'Selesai'}</th>
                    {plan.steps.map((s, i) =>
                      s.parts.length ? (
                        <Fragment key={s.process_code}>
                          {s.parts.map((p, k) => (
                            <td key={p.part} className={`px-2 py-1 ${k === 0 ? 'border-l border-line' : ''}`}>
                              <Num
                                value={p[key]}
                                disabled={stepsOff}
                                below={p[key] < (job.steps[i]?.parts[k]?.[key] ?? 0)}
                                onChange={(n) => setPlan(setPart(plan, job, i, k, key, n))}
                              />
                            </td>
                          ))}
                          <td className="border-r border-line px-2 py-1 text-center font-semibold tabular-nums">
                            {s[key]}
                          </td>
                        </Fragment>
                      ) : (
                        <td key={s.process_code} className="px-2 py-1">
                          <Num
                            value={s[key]}
                            disabled={stepsOff}
                            below={s[key] < (job.steps[i]?.[key] ?? 0)}
                            onChange={(n) => setStep(i, key, n)}
                          />
                        </td>
                      ),
                    )}
                    {key === 'started' ? (
                      <>
                        <td className="border-l border-line px-3 py-1">
                          <Num
                            value={plan.sent}
                            disabled={sentOff}
                            below={plan.sent < job.sent}
                            onChange={(n) => setPlan({ ...plan, sent: n })}
                          />
                        </td>
                        <td className="px-3 py-1">
                          <Num
                            value={plan.received}
                            disabled={receivedOff}
                            below={plan.received < job.received}
                            onChange={(n) => setPlan({ ...plan, received: n })}
                          />
                        </td>
                      </>
                    ) : (
                      <td colSpan={2} className="border-l border-line" />
                    )}
                  </tr>
                ))}
                <tr>
                  <td />
                  {plan.steps.map((s, i) => (
                    <td
                      key={s.process_code}
                      colSpan={span(s)}
                      className={`px-2 pt-1 ${s.parts.length ? 'border-x border-line' : ''}`}
                    >
                      <button
                        type="button"
                        disabled={stepsOff}
                        className="text-body-sm font-semibold text-blue hover:underline disabled:opacity-40"
                        onClick={() => setPlan(upTo(plan, job, i))}
                      >
                        ↳ Sampai sini
                      </button>
                    </td>
                  ))}
                  <td colSpan={2} className="border-l border-line" />
                </tr>
              </tbody>
            </table>
          </div>
          {kiosk && (
            <div role="radiogroup" aria-label="Cara menerapkan" className="mt-3 flex flex-wrap items-center gap-4 text-body">
              <label className="flex items-center gap-1.5">
                <input
                  type="radio"
                  name="demo-via"
                  checked={!direct}
                  onChange={() => {
                    setDirect(false)
                    setPlan(planOf(job))
                  }}
                />
                Scan ke kiosk ({kiosk.kind === 'receiving' ? 'Daftar terima' : 'Menunggu Konfirmasi'})
              </label>
              <label className="flex items-center gap-1.5">
                <input type="radio" name="demo-via" checked={direct} onChange={() => setDirect(true)} />
                Langsung tercatat
              </label>
              {viaKiosk && (
                <span className="text-body-sm text-muted">
                  {kiosk.kind === 'receiving'
                    ? 'Kiosk ST5 hanya menerima: ubah Diterima ST5.'
                    : 'Kirim ke ST5 dari kiosk setelah Konfirmasi; Diterima di /st5.'}
                </span>
              )}
              {otherLine && (
                <span className="text-body-sm font-semibold text-sun-ink">
                  Job line {otherLine}, kiosk line {kiosk.line}: jawab Ya di kiosk.
                </span>
              )}
            </div>
          )}
          {flow.length > 0 && (
            <ol aria-label="Alur yang dibuat" className="mt-3 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-body-sm">
              <span className="mr-1 font-semibold text-muted">Alur:</span>
              {flow.map((f, i) => (
                <li key={f} className="flex items-center gap-1.5">
                  {i > 0 && <span className="text-muted">→</span>}
                  <span className="rounded border border-line bg-snow px-1.5 py-0.5">
                    {i + 1}. {f}
                  </span>
                </li>
              ))}
            </ol>
          )}
          <div className="mt-4 flex flex-wrap items-center gap-3">
            <label className="flex items-center gap-2 text-body">
              Pekerja
              <select className={field} value={worker} onChange={(e) => setWorker(e.target.value)}>
                {workers.length === 0 && <option value="">Scan kartu karyawan</option>}
                {workers.map((w) => (
                  <option key={w.badge} value={w.badge}>
                    {w.name} ({w.badge})
                  </option>
                ))}
              </select>
              <span className="text-body-sm text-muted">atau scan kartu karyawan</span>
            </label>
            <p className="min-w-0 flex-1 text-body text-red">{problems.join(' · ')}</p>
            <button
              type="button"
              disabled={busy || job.demo_rows === 0}
              onClick={() => void reset()}
              className="h-9 rounded-lg px-3 text-body font-semibold text-red hover:bg-red-soft disabled:opacity-40"
            >
              Reset job ini{job.demo_rows ? ` (${job.demo_rows})` : ''}
            </button>
            <button
              type="button"
              className="h-9 rounded-lg px-3 text-body font-semibold hover:bg-subtle"
              onClick={() => {
                setPlan(planOf(job))
                setOpen(false)
              }}
            >
              Batal
            </button>
            <button
              type="button"
              disabled={busy || problems.length > 0 || !changed(plan, job)}
              onClick={() => void (viaKiosk ? scanIntoKiosk() : apply())}
              className="h-9 rounded-lg bg-blue px-4 text-body font-semibold text-paper enabled:hover:bg-blue-hover disabled:opacity-50"
            >
              {busy ? 'Menerapkan…' : viaKiosk ? 'Scan ke kiosk' : 'Terapkan'}
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
