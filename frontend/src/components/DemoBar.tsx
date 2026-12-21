import { useEffect, useRef, useState } from 'react'
import { ApiError, demoApi, type DemoHit, type DemoJob } from '../lib/api.ts'
import { classifyScan } from '../lib/classify.ts'
import { changed, flowOf, planOf, problemsOf, upTo, whereText, type Plan } from '../lib/demoPlan.ts'
import { createScanDetector } from '../lib/scanner.ts'
import { toast } from './ui/toast-manager.ts'

function fail(e: unknown) {
  toast.add({ title: 'Demo gagal', description: e instanceof ApiError ? e.message : 'Tidak terhubung', type: 'error' })
}

const JOB_KEY = 'pt.demo.job' // the chosen job, kept through navigation and a reload (sessionStorage)

const field = 'h-9 rounded-lg border border-line bg-paper px-2 text-body'
const stepper = 'size-7 rounded border border-line bg-paper text-body font-semibold hover:bg-subtle'

function Num({ value, onChange, below }: { value: number; onChange: (n: number) => void; below: boolean }) {
  return (
    <span className="flex items-center gap-1">
      <button type="button" className={stepper} aria-label="Kurangi" onClick={() => onChange(Math.max(0, value - 1))}>
        −
      </button>
      <input
        inputMode="numeric"
        aria-invalid={below}
        className={`h-7 w-10 rounded border bg-paper text-center tabular-nums ${below ? 'border-red text-red' : 'border-line'}`}
        value={value}
        onChange={(e) => onChange(Number(e.target.value.replace(/\D/g, '')) || 0)}
      />
      <button type="button" className={stepper} aria-label="Tambah" onClick={() => onChange(value + 1)}>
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
        steps: plan.steps.map(({ process_code, started, finished }) => ({ process_code, started, finished })),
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

  const problems = job && plan ? problemsOf(plan, job) : []
  const workers = job ? [...job.workers, ...scanned.filter((w) => !job.workers.some((x) => x.badge === w.badge))] : []
  const chosen = workers.find((w) => w.badge === worker)
  const flow = job && plan ? flowOf(plan, job, chosen ? `${chosen.name} (${chosen.badge})` : null) : []
  const setStep = (i: number, key: 'started' | 'finished', n: number) =>
    plan && setPlan({ ...plan, steps: plan.steps.map((s, j) => (j === i ? { ...s, [key]: n } : s)) })
  const shown = searching ? hits : []

  return (
    <div className="relative z-40 border-b border-sun/40 bg-sun-soft text-ink">
      <div className="flex flex-wrap items-center gap-3 px-6 py-2.5">
        <span className="rounded bg-sun px-2 py-0.5 text-caption font-bold tracking-wide text-paper">MODE DEMO</span>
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
            </p>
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
                  <th className="pr-4" />
                  {plan.steps.map((s) => (
                    <th key={s.process_code} className="px-2 font-semibold">
                      {s.label}
                    </th>
                  ))}
                  <th className="border-l border-line px-3 font-semibold">Dikirim ST5</th>
                  <th className="px-3 font-semibold">Diterima ST5</th>
                </tr>
              </thead>
              <tbody>
                {(['started', 'finished'] as const).map((key) => (
                  <tr key={key}>
                    <th className="pr-4 text-left font-semibold">{key === 'started' ? 'Mulai' : 'Selesai'}</th>
                    {plan.steps.map((s, i) => (
                      <td key={s.process_code} className="px-2 py-1">
                        <Num value={s[key]} below={s[key] < (job.steps[i]?.[key] ?? 0)} onChange={(n) => setStep(i, key, n)} />
                      </td>
                    ))}
                    {key === 'started' ? (
                      <>
                        <td className="border-l border-line px-3 py-1">
                          <Num value={plan.sent} below={plan.sent < job.sent} onChange={(n) => setPlan({ ...plan, sent: n })} />
                        </td>
                        <td className="px-3 py-1">
                          <Num
                            value={plan.received}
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
                    <td key={s.process_code} className="px-2 pt-1">
                      <button
                        type="button"
                        className="text-body-sm font-semibold text-blue hover:underline"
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
              onClick={() => void apply()}
              className="h-9 rounded-lg bg-blue px-4 text-body font-semibold text-paper enabled:hover:bg-blue-hover disabled:opacity-50"
            >
              {busy ? 'Menerapkan…' : 'Terapkan'}
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
