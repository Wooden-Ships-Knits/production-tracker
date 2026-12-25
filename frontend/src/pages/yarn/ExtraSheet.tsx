import { useRef, useState, type ReactNode } from 'react'
import { ApiError, yarnApi, type YarnJob, type YarnReason, type YarnWorker } from '../../lib/api.ts'
import { classifyScan } from '../../lib/classify.ts'
import { dayTime } from '../../lib/format.ts'
import { newScanId } from '../../lib/stationStore.ts'
import { OTHER_REASON, extraProblem, grams, gramsOf, yarnName } from '../../lib/yarn.ts'
import { useScanner } from '../scan/useScanner.ts'
import YarnDialog from './YarnDialog.tsx'
import { field, ghost, jobSub, jobText, primary } from './yarnText.ts'

/** One choice of a group. A button, not a radio input: it gives its focus back, so an ID card scanned next is read. */
function Choice({ on, onPick, wide = false, children }: { on: boolean; onPick: () => void; wide?: boolean; children: ReactNode }) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={on}
      className={`flex min-h-9 items-center gap-2.5 rounded-lg border px-3 py-1 text-left text-body ${wide ? 'w-full' : ''} ${
        on ? 'border-blue bg-blue-soft font-semibold' : 'border-line hover:border-blue hover:bg-snow'
      }`}
      onClick={(e) => {
        e.currentTarget.blur()
        onPick()
      }}
    >
      <span
        aria-hidden="true"
        className={`grid size-4 shrink-0 place-items-center rounded-full border ${on ? 'border-blue' : 'border-line-strong'}`}
      >
        {on && <span className="size-2 rounded-full bg-blue" />}
      </span>
      <span>{children}</span>
    </button>
  )
}

function Group({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <div role="radiogroup" aria-label={label} className="grid gap-2">
      <span className="text-body font-semibold">
        {label} {hint && <span className="font-normal text-muted">{hint}</span>}
      </span>
      {children}
    </div>
  )
}

/** Tambah benang (the user, 2026-12-23): more yarn for the job where some was spoiled or the estimate was short. Always
 * with a reason from the list; when it was a worker's mistake, that worker (one who scanned the job, an ID card scanned
 * here, or a NIK). The explanation is free text, required only for Lainnya. */
export default function ExtraSheet({
  job,
  reasons,
  names,
  demo,
  onClose,
  onDone,
}: {
  job: YarnJob
  reasons: YarnReason[]
  /** Yarn names to choose from while typing one that is not a colour of the job. */
  names: string[]
  /** The demo bar gave this job: the addition is marked, so Reset job ini finds it. */
  demo: boolean
  onClose: () => void
  onDone: (yarn: string, qty: number) => void
}) {
  // One id per addition: sending it again after a network error stores it once.
  const [entryId] = useState(newScanId)
  const only = job.suggested.length === 1 ? job.suggested[0]! : null
  const [picked, setPicked] = useState<string | null>(only)
  const [typedYarn, setTypedYarn] = useState('')
  const [other, setOther] = useState(job.suggested.length === 0)
  const [qty, setQty] = useState('')
  const [reason, setReason] = useState<string | null>(null)
  // What was chosen for "Kesalahan worker?"; until then the reason's own answer holds.
  const [answered, setAnswered] = useState<boolean | null>(null)
  const [worker, setWorker] = useState<YarnWorker | null>(null)
  const [nik, setNik] = useState('')
  const [nikProblem, setNikProblem] = useState<string | null>(null)
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const gramBox = useRef<HTMLInputElement>(null)
  const nikAsked = useRef(0)

  const yarn = other ? typedYarn : (picked ?? '')
  const fault = answered ?? reasons.find((r) => r.code === reason)?.worker ?? null
  const filled =
    picked !== only || [typedYarn, qty, nik, note].some((t) => t.trim() !== '') || reason !== null || answered !== null || worker !== null
  const problem = extraProblem({ yarn, qty, reason, fault, worker: worker?.badge ?? null, note })

  async function findWorker(badge: string) {
    const code = badge.trim()
    if (!code) return
    const mine = ++nikAsked.current
    setAnswered(true)
    setNikProblem(null)
    try {
      const found = await yarnApi.worker(code)
      if (mine !== nikAsked.current) return
      setWorker(found)
      setNik('')
    } catch (e) {
      if (mine === nikAsked.current) setNikProblem(e instanceof ApiError ? e.message : 'Tidak terhubung ke server, coba lagi')
    }
  }
  useScanner((code) => {
    if (busy) return
    const what = classifyScan(code)
    if (what.kind === 'operator') void findWorker(what.badge)
    else setNikProblem(`${code}: di sini hanya kartu ID worker yang bisa di-scan`)
  })

  async function save() {
    const amount = gramsOf(qty)
    if (busy || problem || amount === null || reason === null) return
    setBusy(true)
    setError(null)
    try {
      await yarnApi.addExtra({
        entry_id: entryId,
        barcode: job.product.barcode,
        line: job.line,
        yarn: yarnName(yarn),
        qty_g: amount,
        reason_code: reason,
        note: note.trim() || null,
        operator_badge: fault ? (worker?.badge ?? null) : null,
        demo,
      })
      onDone(yarnName(yarn), amount)
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Tidak terhubung ke server, coba lagi')
      setBusy(false)
    }
  }

  const p = job.product
  const planned = p.planned_line && p.planned_line.toUpperCase() !== job.line.toUpperCase() ? p.planned_line : null
  const pickYarn = (name: string | null) => {
    setOther(name === null)
    if (name !== null) setPicked(name)
    if (name !== null && !qty) gramBox.current?.focus()
  }
  const pickWorker = (w: YarnWorker) => {
    nikAsked.current++
    setNikProblem(null)
    setWorker(w)
  }
  const outside = worker && !job.workers.some((w) => w.badge === worker.badge) ? worker : null

  return (
    <YarnDialog
      wide
      title="Tambah benang"
      sub={
        <div className="flex items-center gap-4">
          {p.image_thumb_url && (
            <img src={p.image_thumb_url} alt="" className="size-14 shrink-0 rounded-lg border border-line bg-snow object-cover" />
          )}
          <div className="min-w-0">
            <p className="font-semibold">{jobText(p)}</p>
            <p className="text-body text-muted">
              {jobSub(p)} · barcode <span className="font-mono">{p.barcode}</span> · dicatat di line {job.line}
            </p>
          </div>
        </div>
      }
      busy={busy}
      filled={filled}
      onClose={onClose}
      footer={
        <>
          <p role="status" className={`min-w-0 flex-1 basis-60 text-body ${error ? 'font-semibold text-red' : 'text-muted'}`}>
            {error ? `✕ ${error}` : problem}
          </p>
          <div className="flex gap-2">
            <button type="button" className={ghost} disabled={busy} onClick={onClose}>
              Batal
            </button>
            <button type="button" className={primary} disabled={busy || problem !== null} onClick={() => void save()}>
              {busy ? 'Menyimpan…' : 'Simpan tambahan'}
            </button>
          </div>
        </>
      }
    >
      <div className="grid gap-5">
        {(planned || job.extras.length > 0) && (
          <div className="grid gap-1 rounded-lg bg-sun-soft px-4 py-3 text-body text-sun-ink">
            {planned && (
              <p>
                <strong>! Job line {planned}.</strong> Tambahannya dicatat di line {job.line}.
              </p>
            )}
            {job.extras.map((x) => (
              <p key={x.entry_id}>
                ! Sudah ditambah {x.yarn} {grams(x.qty_g)}, {dayTime(x.at)}: {x.reason}
              </p>
            ))}
          </div>
        )}

        <div className="grid items-start gap-x-8 gap-y-5 md:grid-cols-2">
          <div className="grid gap-5">
            <Group label="Benang">
              <div className="flex flex-wrap gap-2">
                {job.suggested.map((name) => (
                  <Choice key={name} on={!other && picked === name} onPick={() => pickYarn(name)}>
                    {name}
                  </Choice>
                ))}
                {job.suggested.length > 0 && (
                  <Choice on={other} onPick={() => pickYarn(null)}>
                    Benang lain
                  </Choice>
                )}
              </div>
              {other && (
                <>
                  <input
                    aria-label="Nama benang"
                    list="extra-yarn-names"
                    autoFocus
                    autoComplete="off"
                    maxLength={80}
                    className={`${field} w-full font-semibold uppercase placeholder:font-normal placeholder:normal-case`}
                    placeholder="Nama atau warna benang"
                    value={typedYarn}
                    onChange={(e) => setTypedYarn(e.target.value)}
                    onKeyDown={(e) => e.key === 'Enter' && gramBox.current?.focus()}
                  />
                  <datalist id="extra-yarn-names">
                    {names.map((n) => (
                      <option key={n} value={n} />
                    ))}
                  </datalist>
                </>
              )}
            </Group>

            <label className="grid justify-items-start gap-2 text-body font-semibold">
              Jumlah tambahan (g)
              <input
                ref={gramBox}
                autoFocus={only !== null}
                inputMode="numeric"
                autoComplete="off"
                className={`${field} w-40 text-right tabular-nums`}
                placeholder="mis. 60"
                value={qty}
                onChange={(e) => setQty(e.target.value)}
                // Enter leaves the box, so an ID card scanned next is not typed into it.
                onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
              />
            </label>

            <Group label="Alasan">
              <div className="grid gap-1">
                {reasons.map((r) => (
                  <Choice key={r.code} wide on={reason === r.code} onPick={() => setReason(r.code)}>
                    {r.label}
                  </Choice>
                ))}
              </div>
            </Group>
          </div>

          <div className="grid gap-5">
            <Group label="Kesalahan worker?">
              <div className="flex gap-2">
                <Choice on={fault === true} onPick={() => setAnswered(true)}>
                  Ya
                </Choice>
                <Choice on={fault === false} onPick={() => setAnswered(false)}>
                  Bukan
                </Choice>
              </div>
            </Group>

            {fault && (
              <Group label="Worker yang melakukan kesalahan">
                {job.workers.length > 0 && <p className="text-body-sm text-muted">Yang mengerjakan job ini:</p>}
                <div className="grid gap-1">
                  {job.workers.map((w) => (
                    <Choice key={w.badge} wide on={worker?.badge === w.badge} onPick={() => pickWorker(w)}>
                      {w.name}{' '}
                      <span className="font-normal text-muted">
                        NIK {w.badge} · {w.processes.join(', ')}
                      </span>
                    </Choice>
                  ))}
                  {outside && (
                    <Choice wide on onPick={() => undefined}>
                      {outside.name} <span className="font-normal text-muted">NIK {outside.badge}</span>
                    </Choice>
                  )}
                </div>
                <div className="flex gap-2">
                  <input
                    aria-label="NIK worker"
                    list="extra-workers"
                    autoComplete="off"
                    maxLength={64}
                    className={`${field} min-w-0 flex-1`}
                    placeholder={job.workers.length > 0 ? 'Worker lain: scan kartu ID atau ketik NIK' : 'Scan kartu ID atau ketik NIK'}
                    value={nik}
                    onChange={(e) => {
                      setNik(e.target.value)
                      setNikProblem(null)
                      // A name chosen from the list is a finished NIK; typing one is not.
                      const how = (e.nativeEvent as InputEvent).inputType
                      if (how === undefined || how === 'insertReplacementText') void findWorker(e.target.value)
                    }}
                    onKeyDown={(e) => {
                      if (e.key !== 'Enter') return
                      e.preventDefault()
                      void findWorker(nik)
                    }}
                  />
                  <button
                    type="button"
                    disabled={!nik.trim()}
                    className="h-10 rounded-lg border border-blue bg-paper px-4 text-body font-semibold text-blue enabled:hover:bg-blue-soft disabled:cursor-not-allowed disabled:opacity-50"
                    onClick={() => void findWorker(nik)}
                  >
                    Pilih
                  </button>
                </div>
                <datalist id="extra-workers">
                  {job.line_workers.map((w) => (
                    <option key={w.badge} value={w.badge}>
                      {w.name}
                    </option>
                  ))}
                </datalist>
              </Group>
            )}
            {nikProblem && (
              <p role="alert" className="font-semibold text-red">
                ✕ {nikProblem}
              </p>
            )}

            <label className="grid gap-2 text-body font-semibold">
              <span>
                Penjelasan{' '}
                <span className="font-normal text-muted">{reason === OTHER_REASON ? '(wajib untuk Lainnya)' : '(boleh kosong)'}</span>
              </span>
              <textarea
                rows={3}
                maxLength={500}
                className={`${field} h-auto py-2 font-normal`}
                placeholder="Apa yang terjadi dan di bagian mana"
                value={note}
                onChange={(e) => setNote(e.target.value)}
              />
            </label>
          </div>
        </div>
      </div>
    </YarnDialog>
  )
}
