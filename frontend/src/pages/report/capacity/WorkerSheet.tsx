import { useEffect, useEffectEvent, useState } from 'react'
import { ApiError, capacityApi, type CapacityDay, type CapacityWorker, type CapacityWorkers } from '../../../lib/api.ts'
import { cellX, panelThead } from '../../../components/panel.ts'
import ExportButton from '../../../components/ExportButton.tsx'
import { Loading } from '../../../components/ui/loading.tsx'
import { toast } from '../../../components/ui/toast-manager.ts'
import { factoryTime } from '../../../lib/workerPerformance.ts'
import {
  WORKER_GROUPS,
  groupEdit,
  groupLabel,
  hoursEdit,
  hoursText,
  parseHours,
  statusText,
  workerFileName,
  workerSheets,
} from './workerDetail.ts'

interface Props {
  day: string
  /** "hari ini" or the day, as in the title of Kapasitas line. */
  dayText: string
  today: boolean
  /** The page's Line filter (a leader always gets their own line from the server). */
  line?: string
  /** Moves whenever the day's sheet is loaded again (a save, the stream): the list is read again. */
  version: string
  /** Saves one change and shows the day the server sends back (useCapacityDay `saved`). */
  edit: (request: Promise<CapacityDay>) => Promise<void>
  onClose: () => void
}

/** Detail operator (the user, 2026-12-21): every worker of the day as Kapasitas line counts them in one list,
 * those in Tidak full time first and labelled so, Sample rep / dev labelled too (the user, 2026-12-23). Bagian HR is their
 * section in the HR data, which puts them in that column whatever they scan (the user, 2026-12-24). The leader
 * changes a worker's Bagian or Jam kerja here; a value equal to the automatic one follows it again. Escape, Tutup or a click outside closes it. */
export default function WorkerSheet({ day, dayText, today, line, version, edit, onClose }: Props) {
  const [data, setData] = useState<CapacityWorkers | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)

  const close = useEffectEvent(onClose)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [])

  async function load() {
    try {
      const fresh = await capacityApi.workers(day, line)
      setData(fresh)
      setProblem(null)
    } catch (e) {
      setProblem(e instanceof ApiError ? e.message : 'Server tidak bisa dihubungi.')
    }
  }
  const loadNow = useEffectEvent(() => void load())
  useEffect(() => {
    const first = setTimeout(() => loadNow(), 0)
    return () => clearTimeout(first)
  }, [day, line, version])

  async function save(worker: CapacityWorker, body: Parameters<typeof capacityApi.setWorker>[2]) {
    setBusy(worker.badge)
    try {
      await edit(capacityApi.setWorker(day, worker.badge, body))
      await load()
    } catch (e) {
      toast.add({
        title: `Gagal menyimpan ${worker.name ?? worker.badge}`,
        description: e instanceof Error ? e.message : undefined,
        type: 'error',
      })
    } finally {
      setBusy(null)
    }
  }

  const workers = data?.workers ?? []
  const lines = new Set(workers.map((w) => w.line)).size > 1
  return (
    <div
      className="fixed inset-0 z-50 grid place-items-center bg-ink/30 p-4 backdrop-blur-sm animate-[backdrop-in_180ms_ease-out] sm:p-8"
      onClick={(e) => e.target === e.currentTarget && onClose()}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="worker-detail-title"
        className="flex max-h-full w-full max-w-6xl flex-col overflow-hidden rounded-lg bg-paper text-ink shadow-lg animate-[pop-in_220ms_cubic-bezier(0.2,0.9,0.3,1.1)]"
      >
        {/* No intro under the title (the user, 2026-12-21). */}
        <header className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-6 py-4">
          <h2 id="worker-detail-title" className="min-w-0 font-display text-h2">
            Detail operator {dayText}
          </h2>
          <div className="flex flex-wrap items-center gap-2">
            {/* The list as on screen (the user, 2026-12-21). */}
            <ExportButton
              disabled={workers.length === 0}
              fileName={workerFileName(day, line)}
              sheets={() => workerSheets(workers, today)}
            />
            <button
              type="button"
              onClick={(e) => {
                e.currentTarget.blur()
                onClose()
              }}
              className="h-10 rounded-lg border border-line bg-paper px-5 text-body font-semibold hover:bg-subtle"
            >
              Tutup
            </button>
          </div>
        </header>
        <div className="min-h-0 overflow-auto">
          {problem && (
            <p role="alert" className="bg-red-soft px-6 py-3 font-semibold text-red">
              {problem}
            </p>
          )}
          {!data && !problem && <Loading text="Memuat operator…" className="px-6 py-4" />}
          {data && workers.length === 0 && <p className="px-6 py-4 text-muted">Belum ada operator yang scan.</p>}
          {data && workers.length > 0 && (
            <table className="w-full text-body">
              <thead className={panelThead}>
                <tr className="text-left text-body-sm text-muted">
                  <th className={`${cellX} py-2 pl-6 font-semibold`}>Operator</th>
                  {lines && <th className={`${cellX} py-2 font-semibold`}>Line</th>}
                  <th className={`${cellX} py-2 font-semibold`}>Bagian HR</th>
                  <th className={`${cellX} py-2 font-semibold`}>Scan pertama</th>
                  <th className={`${cellX} py-2 font-semibold`}>Mulai</th>
                  <th className={`${cellX} py-2 font-semibold`}>Pulang</th>
                  <th className={`${cellX} py-2 font-semibold`}>Status</th>
                  <th className={`${cellX} py-2 font-semibold`}>Jam kerja</th>
                  <th className={`${cellX} py-2 pr-6 font-semibold`}>Bagian</th>
                </tr>
              </thead>
              <tbody>
                {workers.map((w) => (
                  <WorkerRow
                    key={`${w.badge}|${w.group}|${w.hours}`}
                    worker={w}
                    today={today}
                    showLine={lines}
                    busy={busy === w.badge}
                    save={(body) => void save(w, body)}
                  />
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </div>
  )
}

function WorkerRow({
  worker: w,
  today,
  showLine,
  busy,
  save,
}: {
  worker: CapacityWorker
  today: boolean
  showLine: boolean
  busy: boolean
  save: (body: Parameters<typeof capacityApi.setWorker>[2]) => void
}) {
  const [hours, setHours] = useState(hoursText(w.hours))
  const parsed = parseHours(hours)
  const bad = parsed === undefined

  function saveHours() {
    if (bad) return
    const value = parsed ?? w.auto_hours
    if (Math.abs(value - w.hours) < 0.005) {
      setHours(hoursText(w.hours))
      return
    }
    save(hoursEdit(w, parsed))
  }

  return (
    <tr className={`border-b border-line align-top last:border-b-0 ${busy ? 'opacity-60' : ''}`}>
      <td className={`${cellX} py-2.5 pl-6`}>
        <span className="block font-semibold">{w.name ?? 'Tidak terdaftar'}</span>
        <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span className="font-code text-caption text-muted">{w.badge}</span>
          {/* One list, those not full time marked (the user, 2026-12-21: "jangan dipisah tab-nya"). */}
          {w.group === 'nft' && (
            <span className="rounded-full bg-sun-soft px-2 py-0.5 text-caption font-semibold text-sun-ink">
              Tidak full time
            </span>
          )}
          {w.group === 'rep' && (
            <span className="rounded-full bg-subtle px-2 py-0.5 text-caption font-semibold">Sample rep / dev</span>
          )}
        </span>
      </td>
      {showLine && <td className={`${cellX} py-2.5`}>{w.line}</td>}
      <td className={`${cellX} py-2.5`}>
        {w.specialty ? groupLabel(w.specialty) : <span className="text-muted">–</span>}
        {w.position && <span className="block text-caption text-muted">{w.position}</span>}
      </td>
      <td className={`${cellX} py-2.5`}>
        {w.process_name ?? w.process_code}
      </td>
      <td className={`${cellX} py-2.5 tabular-nums`}>{w.first_at ? factoryTime(w.first_at) : '–'}</td>
      <td className={`${cellX} py-2.5 tabular-nums`}>{w.pulang_at ? factoryTime(w.pulang_at) : '–'}</td>
      <td className={`${cellX} py-2.5`}>
        <span className={w.status === 'home_early' ? 'font-semibold text-sun-ink' : ''}>
          {w.status === 'home_early' && <span aria-hidden="true">↩ </span>}
          {statusText(w, today)}
        </span>
      </td>
      <td className={`${cellX} py-2.5`}>
        <input
          aria-label={`Jam kerja ${w.name ?? w.badge}`}
          inputMode="decimal"
          disabled={busy}
          value={hours}
          onChange={(e) => setHours(e.target.value.replace(/[^\d.,]/g, ''))}
          onBlur={saveHours}
          onKeyDown={(e) => {
            if (e.key === 'Enter') e.currentTarget.blur()
          }}
          aria-invalid={bad}
          className={`h-10 w-20 rounded-lg border bg-paper px-2.5 text-right tabular-nums ${
            bad ? 'border-red' : 'border-line'
          }`}
        />
        {bad && <span className="mt-1 block text-caption text-red">0–24 jam</span>}
        {/* The hours of the day on sample jobs, which count in Sample rep / dev (the user, 2026-12-23). */}
        {!bad && w.sample && (
          <span className="mt-1 block text-caption text-muted">sample: {hoursText(w.sample_hours)} jam</span>
        )}
        {!bad && Math.abs(w.hours - w.auto_hours) >= 0.005 && (
          <span className="mt-1 block text-caption text-muted">scan: {hoursText(w.auto_hours)} jam</span>
        )}
      </td>
      <td className={`${cellX} py-2.5 pr-6`}>
        {/* No "(otomatis)" on the automatic Bagian (the user, 2026-12-24); an edited one names it below. */}
        <select
          aria-label={`Bagian ${w.name ?? w.badge}`}
          disabled={busy}
          value={w.group}
          onChange={(e) => save(groupEdit(w, e.target.value as CapacityWorker['group']))}
          className="h-10 rounded-lg border border-line bg-paper pr-8 pl-2.5"
        >
          {WORKER_GROUPS.map((g) => (
            <option key={g.value} value={g.value}>
              {g.label}
            </option>
          ))}
        </select>
        {w.edited && (
          <span className="mt-1 flex flex-wrap items-center gap-x-2 text-caption text-muted">
            <span>
              Diubah {w.updated_by}
              {w.group !== w.auto_group && ` · otomatis: ${groupLabel(w.auto_group)}`}
            </span>
            <button
              type="button"
              disabled={busy}
              onClick={(e) => {
                e.currentTarget.blur()
                save({ group: null, hours: null })
              }}
              className="font-semibold text-blue hover:underline"
            >
              Kembalikan ke otomatis
            </button>
          </span>
        )}
      </td>
    </tr>
  )
}
