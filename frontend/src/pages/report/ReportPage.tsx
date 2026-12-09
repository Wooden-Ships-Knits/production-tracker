import { useEffect, useEffectEvent, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { ApiError, readApi, type Report, type ReportGroup } from '../../lib/api.ts'
import { num } from '../../lib/format.ts'
import { useEventStream } from '../../lib/useEventStream.ts'
import KeyPrompt from '../shared/KeyPrompt.tsx'
import AppMenu from '../shared/AppMenu.tsx'
import { useReadKey } from '../shared/useReadKey.ts'
import DailyColumns from './DailyColumns.tsx'
import GroupMeters from './GroupMeters.tsx'
import PartialTable from './PartialTable.tsx'

const PRESETS = [7, 14, 30] as const
const EMPTY = '(kosong)'

function isoDay(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

function daysAgo(n: number): string {
  const d = new Date()
  d.setDate(d.getDate() - n)
  return isoDay(d)
}

const longDate = (iso: string) =>
  new Date(`${iso}T00:00:00`).toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric' })

/** SY first, then Wholesale, then anything else the kanban ACCOUNT column holds. */
function channelOrder(rows: ReportGroup[]): ReportGroup[] {
  const rank = (key: string) => (key === 'SY' ? 0 : key === 'Wholesale' ? 1 : key === EMPTY ? 3 : 2)
  return [...rows].sort((a, b) => rank(a.key) - rank(b.key) || a.key.localeCompare(b.key))
}

function Select({
  label,
  value,
  options,
  onChange,
}: {
  label: string
  value: string
  options: { value: string; label: string }[]
  onChange: (value: string) => void
}) {
  return (
    <label className="grid gap-1 text-body-sm font-semibold text-muted">
      {label}
      <select
        className="rounded-lg border border-line bg-paper px-3 py-2 text-body font-normal text-ink"
        value={value}
        onChange={(e) => onChange(e.target.value)}
      >
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </label>
  )
}

/** Warehouse report: what reached ST5 against the kanban, per channel, line, collection, day. */
export default function ReportPage() {
  const [params, setParams] = useSearchParams()
  const { apiKey, needKey, askForKey, acceptKey } = useReadKey()
  const to = params.get('to') ?? daysAgo(0)
  const from = params.get('from') ?? daysAgo(13)
  const channel = params.get('channel') ?? ''
  const line = params.get('line') ?? ''
  const season = params.get('season') ?? ''
  const [report, setReport] = useState<Report | null>(null)
  const [loading, setLoading] = useState(true)
  const [problem, setProblem] = useState<string | null>(null)
  const [lines, setLines] = useState<string[]>([])
  const reload = useRef<ReturnType<typeof setTimeout> | null>(null)

  const set = (changes: Record<string, string>) => {
    const next = new URLSearchParams(params)
    for (const [k, v] of Object.entries(changes)) {
      if (v) next.set(k, v)
      else next.delete(k)
    }
    setParams(next, { replace: true })
  }

  async function load() {
    setLoading(true)
    try {
      const data = await readApi.report(
        { from, to, channel: channel || null, line: line || null, season: season || null },
        apiKey,
      )
      setReport(data)
      setLines((seen) => [...new Set([...seen, ...data.by_line.map((r) => r.key)])].filter((k) => k !== EMPTY).sort())
      setProblem(null)
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) askForKey()
      else setProblem(e instanceof ApiError ? e.message : 'Server tidak bisa dihubungi. Angka di layar adalah data terakhir.')
    } finally {
      setLoading(false)
    }
  }
  const loadNow = useEffectEvent(() => void load())
  useEffect(() => {
    const first = setTimeout(() => loadNow(), 0)
    return () => clearTimeout(first)
  }, [from, to, channel, line, season, apiKey])

  // New warehouse scans arrive over the stream: refresh a moment later.
  const stream = useEventStream(needKey ? null : readApi.streamUrl(line || null, apiKey), {
    scan: () => {
      if (reload.current) clearTimeout(reload.current)
      reload.current = setTimeout(() => void load(), 1500)
    },
  })

  if (needKey) return <KeyPrompt title="Laporan gudang" onKey={acceptKey} />

  const span = Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000) + 1
  const preset = to === daysAgo(0) ? PRESETS.find((n) => n === span) : undefined
  const total = report?.total

  return (
    <div className="min-h-full bg-snow text-ink">
      <header className="border-b border-line bg-paper px-4 py-6 text-ink shadow-sm sm:px-6 lg:px-10">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="flex items-start gap-4">
            <AppMenu />
            <div>
              <h1 className="font-display text-h2">Laporan gudang</h1>
              <p className="mt-2 text-body-lg text-muted">
                Barang yang sudah diterima ST5 dibanding qty kanban, per kanal SY dan Wholesale, line, koleksi dan hari.
              </p>
            </div>
          </div>
          <p className="flex items-center gap-2 text-body">
            <span
              className={`size-2.5 rounded-full ${stream === 'live' ? 'bg-kale' : 'bg-sun'}`}
              aria-hidden="true"
            />
            {stream === 'live' ? 'Update otomatis' : 'Menyambung…'}
          </p>
        </div>
      </header>

      <main className="grid min-w-0 gap-10 px-4 py-6 sm:px-6 lg:px-10">
        <div className="flex flex-wrap items-end gap-4" aria-label="Filter laporan">
          <fieldset className="grid gap-1">
            <legend className="text-body-sm font-semibold text-muted">Periode diterima</legend>
            <div className="flex flex-wrap items-center gap-2">
              {PRESETS.map((n) => (
                <button
                  key={n}
                  type="button"
                  aria-pressed={preset === n}
                  onClick={() => set({ from: daysAgo(n - 1), to: '' })}
                  className={`rounded-lg border px-3 py-2 font-semibold ${
                    preset === n ? 'border-blue bg-blue text-paper shadow-sm' : 'border-line bg-paper hover:border-blue'
                  }`}
                >
                  {n} hari
                </button>
              ))}
              <label className="sr-only" htmlFor="report-from">
                Dari tanggal
              </label>
              <input
                id="report-from"
                type="date"
                className="rounded-lg border border-line bg-paper px-3 py-2"
                value={from}
                max={to}
                onChange={(e) => e.target.value && set({ from: e.target.value })}
              />
              <span className="text-muted">sampai</span>
              <label className="sr-only" htmlFor="report-to">
                Sampai tanggal
              </label>
              <input
                id="report-to"
                type="date"
                className="rounded-lg border border-line bg-paper px-3 py-2"
                value={to}
                min={from}
                onChange={(e) => e.target.value && set({ to: e.target.value })}
              />
            </div>
          </fieldset>
          <Select
            label="Kanal"
            value={channel}
            onChange={(v) => set({ channel: v })}
            options={[
              { value: '', label: 'SY dan Wholesale' },
              { value: 'SY', label: 'SY' },
              { value: 'Wholesale', label: 'Wholesale' },
            ]}
          />
          <Select
            label="Line"
            value={line}
            onChange={(v) => set({ line: v })}
            options={[{ value: '', label: 'Semua line' }, ...lines.map((l) => ({ value: l, label: l }))]}
          />
          <label className="grid gap-1 text-body-sm font-semibold text-muted">
            Season
            <input
              className="w-28 rounded-lg border border-line bg-paper px-3 py-2 text-body font-normal text-ink"
              defaultValue={season}
              placeholder="Semua"
              onBlur={(e) => set({ season: e.target.value.trim().toUpperCase() })}
              onKeyDown={(e) => {
                if (e.key === 'Enter') set({ season: e.currentTarget.value.trim().toUpperCase() })
              }}
            />
          </label>
        </div>

        {problem && (
          <p role="alert" className="rounded-lg bg-red-soft px-4 py-3 font-semibold text-red">
            {problem}
          </p>
        )}

        {!report || !total ? (
          <p className="text-body-lg text-muted">{loading ? 'Memuat laporan…' : 'Belum ada data.'}</p>
        ) : (
          // While a new slice loads, the previous numbers stay on screen, dimmed.
          <div className={`grid min-w-0 gap-10 transition-opacity ${loading ? 'opacity-60' : ''}`}>
            <section aria-label="Ringkasan" className="grid gap-6 border-b border-line pb-8 md:grid-cols-[1.4fr_1fr_1fr_1fr]">
              <div>
                <p className="text-body font-semibold text-muted">Diterima gudang</p>
                <p className="font-display text-display tabular-nums">
                  {num(report.received_in_period)} <span className="text-body-lg font-medium text-muted">pcs</span>
                </p>
                <p className="mt-1 text-muted">
                  {longDate(report.from)} sampai {longDate(report.to)}
                </p>
              </div>
              <div>
                <p className="text-body font-semibold text-muted">Terpenuhi dari kanban</p>
                <p className="font-display text-h1 tabular-nums">{total.received_pct}%</p>
                <p className="text-muted tabular-nums">
                  {num(total.received_qty)} dari {num(total.kanban_qty)} pcs
                </p>
              </div>
              <div>
                <p className="text-body font-semibold text-muted">Barcode lengkap</p>
                <p className="font-display text-h1 tabular-nums">{num(total.complete)}</p>
                <p className="text-muted">semua pcs sudah di gudang</p>
              </div>
              <div>
                <p className="text-body font-semibold text-muted">Barcode belum lengkap</p>
                <p className="font-display text-h1 tabular-nums">
                  {total.partial > 0 && (
                    <span className="mr-2 align-middle text-h3 text-sun-ink" aria-hidden="true">
                      ◐
                    </span>
                  )}
                  {num(total.partial)}
                </p>
                <p className="text-muted">sebagian sudah diterima, mis. 4/8</p>
              </div>
            </section>

            <div className="grid min-w-0 gap-10 xl:grid-cols-2">
              <GroupMeters
                title="SY dan Wholesale"
                rows={channelOrder(report.by_channel)}
                nameOf={(k) => (k === EMPTY ? 'Tanpa kanal' : k)}
              />
              <section aria-labelledby="daily-title" className="min-w-0">
                <h2 id="daily-title" className="font-display text-h2">
                  Diterima per hari (pcs)
                </h2>
                <div className="mt-2">
                  <DailyColumns days={report.by_day} />
                </div>
              </section>
              <GroupMeters title="Per line" rows={report.by_line} nameOf={(k) => (k === EMPTY ? 'Tanpa line' : k)} />
              <GroupMeters title="Per koleksi" rows={report.by_collection} />
            </div>

            <PartialTable items={report.partial} total={total.partial} />
            <p className="text-body-sm text-muted">
              Angka kanban (terpenuhi, lengkap, belum lengkap) dihitung sampai saat ini; periode hanya mengatur
              diterima gudang dan grafik per hari. Data per{' '}
              {new Date(report.as_of).toLocaleString('id-ID', { dateStyle: 'medium', timeStyle: 'short' })}.
            </p>
          </div>
        )}
      </main>
    </div>
  )
}
