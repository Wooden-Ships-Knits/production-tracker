import { useEffect, useEffectEvent, useState, type ReactNode } from 'react'
import { useSearchParams } from 'react-router-dom'
import {
  ApiError,
  readApi,
  type AnalysisOptions,
  type AnalysisOutput,
  type AnalysisProcess,
  type AnalysisProducts,
  type AnalysisWorkers,
} from '../../lib/api.ts'
import { Card } from '../report/Card.tsx'
import { period } from './chartData.ts'
import { CumulativeLines, Heatmap, HBars, StackedBars } from './charts.tsx'
import { agoText, typeName } from './format.ts'

const PANELS = [
  { key: 'tren', label: 'Tren output' },
  { key: 'proses', label: 'Kinerja proses' },
  { key: 'barang', label: 'Barang, SO & tipe' },
  { key: 'worker', label: 'Worker' },
] as const
type Panel = (typeof PANELS)[number]['key']
const PRESETS = [7, 14, 30]

const pcs = (n: number) => n.toLocaleString('id-ID')
const todayIso = () => new Date(Date.now() + 8 * 3_600_000).toISOString().slice(0, 10) // factory day (WITA)
const dayLabel = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`

/** Load one panel's data whenever its inputs (or the stream's tick) change. */
function usePanel<T>(load: () => Promise<T>, key: string, onAuth: () => void) {
  const [state, setState] = useState<{ data: T | null; error: string | null; at: number }>({ data: null, error: null, at: 0 })
  const run = useEffectEvent(load)
  const auth = useEffectEvent(onAuth)
  useEffect(() => {
    let current = true
    run().then(
      (data) => current && setState({ data, error: null, at: Date.now() }),
      (e: unknown) => {
        if (!current) return
        if (e instanceof ApiError && e.status === 401) auth()
        else setState((s) => ({ ...s, error: e instanceof ApiError ? e.message : 'Server tidak bisa dihubungi' }))
      },
    )
    return () => {
      current = false
    }
  }, [key])
  return state
}

function Loading({ state, children }: { state: { data: unknown; error: string | null }; children: ReactNode }) {
  if (state.error) return <p role="alert" className="rounded-lg bg-red-soft px-4 py-3 font-semibold text-red">{state.error}</p>
  if (!state.data) return <p className="text-muted">Memuat…</p>
  return <>{children}</>
}

function Select({ label, value, options, onChange, all = 'Semua' }: { label: string; value: string; options: { value: string; label: string }[]; onChange: (v: string) => void; all?: string }) {
  return (
    <label className="grid gap-1 text-body-sm font-semibold text-muted">
      {label}
      <select className="rounded-lg border border-line bg-paper px-3 py-2 text-body font-normal text-ink" value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">{all}</option>
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </label>
  )
}

const asOptions = (values: string[]) => values.map((v) => ({ value: v, label: v }))

function TrenPanel({ data }: { data: AnalysisOutput }) {
  const columns = data.days.map((d) => ({ key: d, label: dayLabel(d) }))
  return (
    <div className="grid gap-6">
      <Card title="Pcs selesai per proses per hari" aside={<p className="text-body-sm text-muted">Makin gelap makin banyak · ST5 sudah dikurangi koreksi</p>}>
        <Heatmap caption="Pcs selesai per proses per hari" columns={columns} rows={data.rows.map((r) => ({ key: r.process_code, label: r.label, values: r.per_day, total: r.total }))} />
      </Card>
      <Card title="Diterima ST5 vs rencana harian">
        {data.plan ? (
          <CumulativeLines days={data.days} actual={data.plan.map((p) => p.cum_actual)} plan={data.plan.map((p) => p.cum_plan)} />
        ) : (
          <p className="text-muted">Rencana harian dibuat per tipe produk: pilih Sweater atau Swatch di filter.</p>
        )}
      </Card>
    </div>
  )
}

function ProsesPanel({ processes }: { processes: AnalysisProcess[] }) {
  return (
    <div className="grid gap-6">
      <div className="grid gap-6 xl:grid-cols-2">
        <Card title="Menit kerja per pcs" aside={<p className="text-body-sm text-muted">Dari lot yang selesai dalam periode</p>}>
          <HBars
            items={processes.map((p) => ({ key: p.process_code, label: p.label, value: p.work_minutes_per_pcs, note: `${p.lots} lot` }))}
            format={(v) => `${v.toLocaleString('id-ID')} mnt`}
            empty="belum ada lot selesai"
          />
        </Card>
        <Card title="Waktu tunggu sebelum proses (median)" aside={<p className="text-body-sm text-muted">Dari pcs pertama selesai di tahap sebelumnya</p>}>
          <HBars
            items={processes.map((p) => ({ key: p.process_code, label: p.label, value: p.wait_hours_median, note: `${p.wait_jobs} job` }))}
            format={(v) => `${v.toLocaleString('id-ID')} jam`}
            empty="tidak ada / tahap pertama"
          />
        </Card>
      </div>
      <Card title="Per proses">
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-body-sm">
            <thead>
              <tr className="text-left text-muted">
                {['Proses', 'Pcs selesai', 'Lot selesai', 'Menit / pcs', 'Median tunggu (jam)', 'Job'].map((h, i) => (
                  <th key={h} className={`border-b border-line px-2 py-2 font-semibold ${i ? 'text-right' : ''}`}>
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {processes.map((p) => (
                <tr key={p.process_code}>
                  <td className="border-b border-line px-2 py-2 font-semibold">{p.label}</td>
                  <td className="border-b border-line px-2 py-2 text-right tabular-nums">{pcs(p.pcs)}</td>
                  <td className="border-b border-line px-2 py-2 text-right tabular-nums">{pcs(p.lots)}</td>
                  <td className="border-b border-line px-2 py-2 text-right tabular-nums">{p.work_minutes_per_pcs ?? '–'}</td>
                  <td className="border-b border-line px-2 py-2 text-right tabular-nums">{p.wait_hours_median ?? '–'}</td>
                  <td className="border-b border-line px-2 py-2 text-right tabular-nums">{pcs(p.wait_jobs)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  )
}

function BarangPanel({ data, now }: { data: AnalysisProducts; now: number }) {
  return (
    <div className="grid gap-6">
      <p className="text-body-sm text-muted">Posisi saat ini: filter periode tidak berlaku di panel ini.</p>
      <Card
        title="Per style: belum mulai / di line / diterima"
        aside={<p className="text-body-sm text-muted">{data.by_style.length} dari {data.styles_total} style, pcs belum diterima terbanyak</p>}
      >
        <StackedBars groups={data.by_style} />
      </Card>
      <div className="grid gap-6 xl:grid-cols-2">
        <Card title="Per tipe produk">
          <StackedBars groups={data.by_type.map((g) => ({ ...g, key: typeName(g.key) }))} percent />
        </Card>
        <Card title="Per ACCOUNT (kanban)">
          <StackedBars groups={data.by_account} percent />
        </Card>
      </div>
      <Card title="SO dengan pcs belum diterima terbanyak">
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-body-sm">
            <thead>
              <tr className="text-left text-muted">
                {['SO', 'Target', 'Diterima', 'Belum diterima', 'Mulai dikerjakan'].map((h, i) => (
                  <th key={h} className={`border-b border-line px-2 py-2 font-semibold ${i && i < 4 ? 'text-right' : ''}`}>
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {data.top_sos.map((so) => (
                <tr key={so.so_number}>
                  <td className="border-b border-line px-2 py-2 font-semibold whitespace-nowrap">{so.so_number}</td>
                  <td className="border-b border-line px-2 py-2 text-right tabular-nums">{pcs(so.target)}</td>
                  <td className="border-b border-line px-2 py-2 text-right tabular-nums">{pcs(so.received)}</td>
                  <td className="border-b border-line px-2 py-2 text-right font-semibold tabular-nums">{pcs(so.left)}</td>
                  <td className="border-b border-line px-2 py-2 text-muted">{agoText(so.first_at, now) ?? 'belum mulai'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  )
}

function WorkerPanel({ data, now }: { data: AnalysisWorkers; now: number }) {
  return (
    <div className="grid gap-6">
      <Card title="Sedang dikerjakan sekarang" aside={<p className="text-body-sm text-muted">Lot MULAI yang belum SELESAI, live</p>}>
        {data.open_lots.length === 0 ? (
          <p className="text-muted">Tidak ada pekerjaan terbuka.</p>
        ) : (
          <div className="max-h-[28rem] overflow-auto">
            <table className="w-full border-collapse text-body-sm">
              <thead className="sticky top-0 bg-paper">
                <tr className="text-left text-muted">
                  {['Worker', 'Proses', 'SO', 'Produk', 'Pcs terbuka', 'Sejak'].map((h) => (
                    <th key={h} className="border-b border-line px-2 py-2 font-semibold">
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {data.open_lots.map((lot) => (
                  <tr key={`${lot.barcode}-${lot.process_code}-${lot.operator_badge}-${lot.started_at}`}>
                    <td className="border-b border-line px-2 py-2 font-semibold">{lot.operator_name ?? lot.operator_badge ?? '–'}</td>
                    <td className="border-b border-line px-2 py-2">{lot.process_label}</td>
                    <td className="border-b border-line px-2 py-2 whitespace-nowrap">{lot.so_number ?? '–'}</td>
                    <td className="border-b border-line px-2 py-2 text-muted">{lot.product || lot.barcode}</td>
                    <td className="border-b border-line px-2 py-2 text-right tabular-nums">{pcs(lot.open_qty)}</td>
                    <td className="border-b border-line px-2 py-2 whitespace-nowrap">
                      {agoText(lot.started_at, now)}
                      {lot.paused && <span className="ml-2 font-semibold text-sun-ink">· tertunda semalam</span>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      <Card title="Pcs selesai: worker × proses" aside={<p className="text-body-sm text-muted">Dalam periode · makin gelap makin banyak</p>}>
        {data.workers.length === 0 ? (
          <p className="text-muted">Belum ada pcs selesai dalam periode ini.</p>
        ) : (
          <Heatmap
            caption="Pcs selesai per worker per proses"
            columns={data.processes.map((p) => ({ key: p.process_code, label: p.label }))}
            rows={data.workers.map((w) => ({
              key: w.badge,
              label: w.name,
              values: data.processes.map((p) => w.by_process[p.process_code] ?? 0),
              total: w.pcs,
            }))}
          />
        )}
      </Card>
      <Card title="Per worker">
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-body-sm">
            <thead>
              <tr className="text-left text-muted">
                {['Worker', 'ID', 'Pcs selesai', 'Lot selesai', 'Jam kerja', 'Menit / pcs'].map((h, i) => (
                  <th key={h} className={`border-b border-line px-2 py-2 font-semibold ${i > 1 ? 'text-right' : ''}`}>
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {data.workers.map((w) => (
                <tr key={w.badge}>
                  <td className="border-b border-line px-2 py-2 font-semibold">{w.name}</td>
                  <td className="border-b border-line px-2 py-2 font-mono text-muted">{w.badge}</td>
                  <td className="border-b border-line px-2 py-2 text-right tabular-nums">{pcs(w.pcs)}</td>
                  <td className="border-b border-line px-2 py-2 text-right tabular-nums">{pcs(w.lots)}</td>
                  <td className="border-b border-line px-2 py-2 text-right tabular-nums">{w.work_hours}</td>
                  <td className="border-b border-line px-2 py-2 text-right tabular-nums">{w.minutes_per_pcs ?? '–'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  )
}

/** Dashboard laporan, tab Analisis: four panels, each loading its own data; `tick` moves on every
 * change of the stream, so the open panel reloads (spec 2026-12-10-production-analysis-design.md). */
export default function AnalysisView({ apiKey, tick, onAuth }: { apiKey?: string; tick: number; onAuth: () => void }) {
  const [params, setParams] = useSearchParams()
  const panel: Panel = PANELS.find((p) => p.key === params.get('panel'))?.key ?? 'tren'
  const preset = Number(params.get('hari')) || 14
  const fallback = period(preset, todayIso())
  const from = params.get('dari') || fallback.from
  const to = params.get('sampai') || fallback.to
  const type = params.get('atipe') ?? ''
  const line = params.get('line') ?? ''
  const season = params.get('season') ?? ''
  const account = params.get('account') ?? ''
  const [options, setOptions] = useState<AnalysisOptions | null>(null)

  const set = (changes: Record<string, string>) => {
    const next = new URLSearchParams(params)
    for (const [k, v] of Object.entries(changes)) {
      if (v) next.set(k, v)
      else next.delete(k)
    }
    setParams(next, { replace: true })
  }

  useEffect(() => {
    readApi.analysisOptions(apiKey).then(setOptions, () => undefined)
  }, [apiKey])

  const filters = { product_type: type || null, line: line || null, season: season || null, account: account || null }
  const ranged = { ...filters, from, to }
  const key = `${panel}|${JSON.stringify(ranged)}|${apiKey ?? ''}|${tick}`

  return (
    <div className="grid gap-6">
      <div className="flex flex-wrap items-end gap-4 rounded-xl border border-line bg-paper px-5 py-4 shadow-sm" aria-label="Filter analisis">
        <fieldset className="grid gap-1">
          <legend className="text-body-sm font-semibold text-muted">Periode</legend>
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex gap-1 rounded-lg bg-subtle p-1">
              {PRESETS.map((n) => {
                const on = !params.get('dari') && preset === n
                return (
                  <button
                    key={n}
                    type="button"
                    aria-pressed={on}
                    onClick={() => set({ hari: n === 14 ? '' : String(n), dari: '', sampai: '' })}
                    className={`rounded-md px-3 py-1.5 text-body font-semibold ${on ? 'bg-paper text-ink shadow-sm' : 'text-muted hover:text-ink'}`}
                  >
                    {n} hari
                  </button>
                )
              })}
            </div>
            <input type="date" aria-label="Dari tanggal" value={from} max={to} onChange={(e) => e.target.value && set({ dari: e.target.value, sampai: to })} className="rounded-lg border border-line bg-paper px-3 py-2 text-body" />
            <span className="text-muted">–</span>
            <input type="date" aria-label="Sampai tanggal" value={to} min={from} onChange={(e) => e.target.value && set({ dari: from, sampai: e.target.value })} className="rounded-lg border border-line bg-paper px-3 py-2 text-body" />
          </div>
        </fieldset>
        <Select label="Tipe produk" value={type} options={(options?.product_types ?? []).map((t) => ({ value: t, label: typeName(t) }))} onChange={(v) => set({ atipe: v })} />
        <Select label="Line" value={line} options={asOptions(options?.lines ?? [])} onChange={(v) => set({ line: v })} />
        <Select label="Season" value={season} options={asOptions(options?.seasons ?? [])} onChange={(v) => set({ season: v })} />
        <Select label="Account (kanban)" value={account} options={asOptions(options?.accounts ?? [])} onChange={(v) => set({ account: v })} />
      </div>

      <nav aria-label="Panel analisis" className="flex flex-wrap gap-2">
        {PANELS.map((p) => (
          <button
            key={p.key}
            type="button"
            aria-current={panel === p.key ? 'page' : undefined}
            onClick={() => set({ panel: p.key === 'tren' ? '' : p.key })}
            className={`rounded-full px-4 py-2 text-body font-semibold ${panel === p.key ? 'bg-blue text-paper' : 'bg-paper text-muted ring-1 ring-line hover:text-ink'}`}
          >
            {p.label}
          </button>
        ))}
      </nav>

      {panel === 'tren' && <TrenSection params={ranged} apiKey={apiKey} k={key} onAuth={onAuth} />}
      {panel === 'proses' && <ProsesSection params={ranged} apiKey={apiKey} k={key} onAuth={onAuth} />}
      {panel === 'barang' && <BarangSection params={filters} apiKey={apiKey} k={key} onAuth={onAuth} />}
      {panel === 'worker' && <WorkerSection params={ranged} apiKey={apiKey} k={key} onAuth={onAuth} />}
    </div>
  )
}

type SectionProps = { params: Record<string, string | null>; apiKey?: string; k: string; onAuth: () => void }

function TrenSection({ params, apiKey, k, onAuth }: SectionProps) {
  const state = usePanel(() => readApi.analysisOutput(params, apiKey), k, onAuth)
  return <Loading state={state}>{state.data && <TrenPanel data={state.data} />}</Loading>
}

function ProsesSection({ params, apiKey, k, onAuth }: SectionProps) {
  const state = usePanel(() => readApi.analysisProcesses(params, apiKey), k, onAuth)
  return <Loading state={state}>{state.data && <ProsesPanel processes={state.data.processes} />}</Loading>
}

function BarangSection({ params, apiKey, k, onAuth }: SectionProps) {
  const state = usePanel(() => readApi.analysisProducts(params, apiKey), k, onAuth)
  return <Loading state={state}>{state.data && <BarangPanel data={state.data} now={state.at} />}</Loading>
}

function WorkerSection({ params, apiKey, k, onAuth }: SectionProps) {
  const state = usePanel(() => readApi.analysisWorkers(params, apiKey), k, onAuth)
  return <Loading state={state}>{state.data && <WorkerPanel data={state.data} now={state.at} />}</Loading>
}
