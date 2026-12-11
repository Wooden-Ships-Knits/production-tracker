import { Fragment, useEffect, useEffectEvent, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import ExportButton from '../../components/ExportButton.tsx'
import {
  ApiError,
  readApi,
  type ProductionProblem,
  type ProductionReport,
  type ProductionSo,
  type ProductionStage,
} from '../../lib/api.ts'
import { excelFileName, factoryToday, sheet } from '../../lib/excel.ts'
import { useEventStream } from '../../lib/useEventStream.ts'
import AppMenu from '../shared/AppMenu.tsx'
import KeyPrompt from '../shared/KeyPrompt.tsx'
import { useReadKey } from '../shared/useReadKey.ts'
import { Card, Kpi } from '../report/Card.tsx'
import AnalysisView from './AnalysisView.tsx'
import { agoText, PROBLEM_LABEL, typeName } from './format.ts'

const pcs = (n: number) => n.toLocaleString('id-ID')
const pct = (part: number, whole: number) => (whole ? Math.round((part * 100) / whole) : 0)

function Select({
  label,
  value,
  options,
  onChange,
}: {
  label: string
  value: string
  options: string[]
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
        <option value="">Semua</option>
        {options.map((o) => (
          <option key={o} value={o}>
            {o}
          </option>
        ))}
      </select>
    </label>
  )
}

/** One step of the route: pieces past it against the kanban target, and what is at it now. */
function StageCard({ stage }: { stage: ProductionStage }) {
  const share = pct(stage.done, stage.target)
  return (
    <div className="grid min-w-36 content-start gap-1.5 rounded-xl border border-line bg-paper px-4 py-3 shadow-sm">
      <p className="flex items-center justify-between gap-2 text-body-sm font-semibold text-muted">
        {stage.label}
        {stage.is_optional && <span className="rounded bg-subtle px-1.5 text-caption font-medium">opsional</span>}
      </p>
      <p className="font-display text-h1 tabular-nums">
        {pcs(stage.done)}
        <span className="ml-1 text-body font-medium text-muted">/ {pcs(stage.target)}</span>
      </p>
      <div className="h-2 overflow-hidden rounded-full bg-subtle" aria-hidden="true">
        <div className={`h-full rounded-full ${share >= 100 ? 'bg-kale' : 'bg-blue'}`} style={{ width: `${Math.min(share, 100)}%` }} />
      </div>
      <p className="text-caption text-muted">
        {share}% target · {pcs(stage.in_progress)} dikerjakan · {pcs(stage.waiting)} menunggu
      </p>
    </div>
  )
}

/** Between the last step before ST5 and ST5: the pieces finished there that have not arrived. */
function TransitArrow({ problems }: { problems: ProductionProblem[] }) {
  const transit = problems.filter((p) => p.kind === 'transit')
  const qty = transit.reduce((n, p) => n + p.qty, 0)
  if (!qty) return <span className="self-center px-1 text-h3 text-muted" aria-hidden="true">→</span>
  const late = transit.some((p) => p.level === 'red')
  return (
    <span className={`grid max-w-28 self-center px-1 text-center text-caption font-semibold ${late ? 'text-red' : 'text-sun-ink'}`}>
      <span aria-hidden="true">→</span>
      {late ? '! ' : ''}
      {pcs(qty)} pcs belum sampai
    </span>
  )
}

function ProblemItem({ problem, now }: { problem: ProductionProblem; now: number }) {
  const red = problem.level === 'red'
  return (
    <li className={`grid gap-1 rounded-lg border-l-4 bg-snow px-3 py-2 ${red ? 'border-red' : 'border-sun'}`}>
      <p className="flex flex-wrap items-center gap-x-2 text-body-sm font-semibold">
        <span className={red ? 'text-red' : 'text-sun-ink'}>{red ? '! Perlu tindakan' : 'Perhatikan'}</span>
        <span className="text-muted">·</span>
        <span>{PROBLEM_LABEL[problem.kind]}</span>
        {problem.since && <span className="font-normal text-muted">· {agoText(problem.since, now)}</span>}
      </p>
      <p className="text-body">{problem.text}</p>
      <p className="text-body-sm text-muted">
        {problem.so_number ?? 'Tanpa SO'} · {problem.product || problem.barcode} · <span className="font-mono">{problem.barcode}</span>
      </p>
    </li>
  )
}

/** The Realtime view as one workbook, for the filters on screen: the headline figures, the steps,
 * the SOs, the problems. */
function realtimeSheets(data: ProductionReport) {
  const t = data.totals
  const figures: [string, number | null][] = [
    ['Target kanban', t.target],
    ['Belum mulai', t.not_started],
    ['Di line (WIP)', t.in_line],
    [`Diterima ${data.stages.at(-1)?.label ?? 'ST5'}`, t.received],
    ['% diterima dari target', pct(t.received, t.target)],
    ['Masalah', t.problems],
    ['Perlu tindakan', data.problems.filter((p) => p.level === 'red').length],
  ]
  return [
    sheet<[string, number | null]>(
      'Ringkasan',
      [
        { header: typeName(data.product_type), value: (r) => r[0] },
        { header: 'Pcs', value: (r) => r[1], kind: 'number' },
      ],
      figures,
    ),
    sheet<ProductionStage>(
      'Per tahap',
      [
        { header: 'Tahap', value: (s) => s.label },
        { header: 'Opsional', value: (s) => (s.is_optional ? 'Ya' : 'Tidak') },
        { header: 'Target', value: (s) => s.target, kind: 'number' },
        { header: 'Aktual', value: (s) => s.done, kind: 'number' },
        { header: '% target', value: (s) => pct(s.done, s.target), kind: 'number' },
        { header: 'Dikerjakan', value: (s) => s.in_progress, kind: 'number' },
        { header: 'Menunggu', value: (s) => s.waiting, kind: 'number' },
      ],
      data.stages,
    ),
    sheet<ProductionSo>(
      'Per SO',
      [
        { header: 'SO', value: (so) => so.so_number },
        { header: 'Style', value: (so) => so.styles.join(', ') },
        { header: 'Account', value: (so) => so.accounts.join(', ') },
        { header: 'Job', value: (so) => so.jobs, kind: 'number' },
        { header: 'Target', value: (so) => so.target, kind: 'number' },
        ...data.stages.map((s) => ({
          header: s.label,
          value: (so: ProductionSo) => so.stages[s.process_code] ?? 0,
          kind: 'number' as const,
        })),
        { header: 'Diterima', value: (so) => so.received, kind: 'number' },
        { header: '%', value: (so) => so.pct, kind: 'number' },
        { header: 'Masalah', value: (so) => so.problems, kind: 'number' },
      ],
      data.sos,
    ),
    sheet<ProductionProblem>(
      'Masalah',
      [
        { header: 'Tingkat', value: (p) => (p.level === 'red' ? 'Perlu tindakan' : 'Perhatikan') },
        { header: 'Jenis', value: (p) => PROBLEM_LABEL[p.kind] },
        { header: 'SO', value: (p) => p.so_number ?? 'Tanpa SO' },
        { header: 'Barcode', value: (p) => p.barcode },
        { header: 'Produk', value: (p) => p.product },
        { header: 'Qty', value: (p) => p.qty, kind: 'number' },
        { header: 'Keterangan', value: (p) => p.text },
        { header: 'Sejak', value: (p) => p.since, kind: 'datetime' },
      ],
      data.problems,
    ),
  ]
}

/** Dashboard laporan, section 1: the kanban's target against the pieces at each step, per SO, and
 * the problems, live (spec 2026-12-10-production-report-design.md). */
export default function ProductionReportPage() {
  const [params, setParams] = useSearchParams()
  const { apiKey, needKey, askForKey, acceptKey } = useReadKey()
  const productType = params.get('tipe') || 'SWEATER'
  const line = params.get('line') ?? ''
  const season = params.get('season') ?? ''
  const account = params.get('account') ?? ''
  const view = params.get('view') === 'analisis' ? 'analisis' : 'realtime'
  // Moves on every change of the stream while Analisis is open, so its panel reloads.
  const [tick, setTick] = useState(0)
  const [data, setData] = useState<ProductionReport | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [now, setNow] = useState(() => Date.now())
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
    try {
      const body = await readApi.production(
        { product_type: productType, line: line || null, season: season || null, account: account || null },
        apiKey,
      )
      setData(body)
      setNow(Date.now())
      setProblem(null)
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) askForKey()
      else setProblem(e instanceof ApiError ? e.message : 'Server tidak bisa dihubungi. Angka di layar adalah data terakhir.')
    }
  }
  const loadNow = useEffectEvent(() => void load())
  useEffect(() => {
    if (view !== 'realtime') return
    const first = setTimeout(() => loadNow(), 0)
    // "x mnt lalu" keeps counting between changes.
    const clock = setInterval(() => setNow(Date.now()), 60_000)
    return () => {
      clearTimeout(first)
      clearInterval(clock)
    }
  }, [productType, line, season, account, apiKey, view])

  // Every scan, receipt, correction or import at the factory: load again a second later.
  function scheduleLoad() {
    if (reload.current) clearTimeout(reload.current)
    reload.current = setTimeout(() => (view === 'realtime' ? void load() : setTick((n) => n + 1)), 1000)
  }
  const stream = useEventStream(needKey ? null : readApi.streamUrl(line || null, apiKey), {
    scan: scheduleLoad,
    change: scheduleLoad,
    reconnect: scheduleLoad,
  })

  if (needKey) return <KeyPrompt title="Dashboard laporan" onKey={acceptKey} />

  const totals = data?.totals
  const stages = data?.stages ?? []
  const redCount = data?.problems.filter((p) => p.level === 'red').length ?? 0

  return (
    <div className="min-h-full bg-snow text-ink">
      <header className="sticky top-0 z-30 border-b border-line bg-paper px-4 py-5 shadow-sm sm:px-6 lg:px-10">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-4">
            <AppMenu />
            <div>
              <h1 className="font-display text-h2">Dashboard laporan</h1>
              <p className="text-body text-muted">Target kanban vs produksi di line, realtime</p>
            </div>
          </div>
          <p className="flex items-center gap-2 rounded-full bg-snow px-3 py-1 text-body-sm font-semibold">
            <span className={`size-2.5 rounded-full ${stream === 'live' ? 'bg-kale' : 'bg-sun'}`} aria-hidden="true" />
            {stream === 'live' ? 'Update otomatis' : 'Menyambung…'}
          </p>
        </div>
        <nav aria-label="Bagian dashboard" className="mt-4 -mb-5 flex gap-1">
          {(['realtime', 'analisis'] as const).map((v) => (
            <button
              key={v}
              type="button"
              aria-current={view === v ? 'page' : undefined}
              onClick={() => set({ view: v === 'realtime' ? '' : v })}
              className={`rounded-t-lg border-b-2 px-4 py-3 text-body-lg font-semibold ${
                view === v ? 'border-blue bg-blue-soft text-blue' : 'border-transparent text-muted hover:bg-snow hover:text-ink'
              }`}
            >
              {v === 'realtime' ? 'Realtime: target vs WIP' : 'Analisis'}
            </button>
          ))}
        </nav>
      </header>

      {view === 'analisis' ? (
        <main className="grid min-w-0 gap-6 px-4 py-6 sm:px-6 lg:px-10">
          <AnalysisView apiKey={apiKey} tick={tick} onAuth={askForKey} />
        </main>
      ) : (
      <main className="grid min-w-0 gap-6 px-4 py-6 sm:px-6 lg:px-10">
        <div className="flex flex-wrap items-end gap-4 rounded-xl border border-line bg-paper px-5 py-4 shadow-sm" aria-label="Filter">
          <fieldset className="grid gap-1">
            <legend className="text-body-sm font-semibold text-muted">Tipe produk</legend>
            <div className="flex gap-1 rounded-lg bg-subtle p-1">
              {(data?.product_types ?? [productType]).map((type) => (
                <button
                  key={type}
                  type="button"
                  aria-pressed={type === productType}
                  onClick={() => set({ tipe: type === 'SWEATER' ? '' : type })}
                  className={`rounded-md px-4 py-1.5 text-body font-semibold ${
                    type === productType ? 'bg-paper text-ink shadow-sm' : 'text-muted hover:text-ink'
                  }`}
                >
                  {typeName(type)}
                </button>
              ))}
            </div>
          </fieldset>
          <Select label="Line" value={line} options={data?.lines ?? []} onChange={(v) => set({ line: v })} />
          <Select label="Season" value={season} options={data?.seasons ?? []} onChange={(v) => set({ season: v })} />
          <Select label="Account (kanban)" value={account} options={data?.accounts ?? []} onChange={(v) => set({ account: v })} />
          <div className="ml-auto">
            <ExportButton
              fileName={excelFileName(
                [
                  'Dashboard laporan',
                  'Realtime',
                  typeName(productType),
                  line && `Line ${line}`,
                  season && `Season ${season}`,
                  account && `Account ${account}`,
                ],
                factoryToday(),
              )}
              sheets={() => (data ? realtimeSheets(data) : [])}
              disabled={!data}
            />
          </div>
        </div>

        {problem && (
          <p role="alert" className="rounded-lg bg-red-soft px-4 py-3 font-semibold text-red">
            {problem}
          </p>
        )}
        {!data && !problem && <p className="text-muted">Memuat…</p>}

        {totals && (
          <section aria-label="Angka utama" className="grid gap-4 sm:grid-cols-2 xl:grid-cols-5">
            <Kpi label="Target kanban" value={pcs(totals.target)} unit="pcs" hint={`${data?.sos.length ?? 0} SO`} />
            <Kpi label="Belum mulai" value={pcs(totals.not_started)} unit="pcs" hint={`${pct(totals.not_started, totals.target)}% dari target`} />
            <Kpi label="Di line (WIP)" value={pcs(totals.in_line)} unit="pcs" hint={`${pct(totals.in_line, totals.target)}% dari target`} />
            <Kpi
              label={`Diterima ${stages.at(-1)?.label ?? 'ST5'}`}
              value={pcs(totals.received)}
              unit="pcs"
              tone="kale"
              hint={`${pct(totals.received, totals.target)}% dari target`}
            />
            <Kpi
              label="Masalah"
              value={pcs(totals.problems)}
              tone={totals.problems ? 'sun' : 'ink'}
              hint={redCount ? `${redCount} perlu tindakan` : totals.problems ? 'perlu diperhatikan' : 'tidak ada'}
            />
          </section>
        )}

        {data && (
          <Card title={`Alur ${typeName(data.product_type)}: aktual vs target kanban`}>
            <div className="flex gap-1 overflow-x-auto pb-1">
              {stages.map((stage, i) => (
                <Fragment key={stage.process_code}>
                  {i > 0 &&
                    (i === stages.length - 1 ? (
                      <TransitArrow problems={data.problems} />
                    ) : (
                      <span className="self-center px-1 text-h3 text-muted" aria-hidden="true">
                        →
                      </span>
                    ))}
                  <StageCard stage={stage} />
                </Fragment>
              ))}
            </div>
          </Card>
        )}

        {data && (
          <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,2fr)_minmax(20rem,1fr)]">
            <Card title="Per SO" aside={<p className="text-body-sm text-muted">Pcs yang sudah melewati tiap tahap / target</p>}>
              {data.sos.length === 0 ? (
                <p className="text-muted">Tidak ada job untuk filter ini.</p>
              ) : (
                <div className="max-h-[38rem] overflow-auto">
                  <table className="w-full border-collapse text-body-sm">
                    <thead className="sticky top-0 bg-paper">
                      <tr className="text-left text-muted">
                        <th className="border-b border-line px-2 py-2 font-semibold">SO</th>
                        <th className="border-b border-line px-2 py-2 font-semibold">Style</th>
                        <th className="border-b border-line px-2 py-2 font-semibold">Account</th>
                        <th className="border-b border-line px-2 py-2 text-right font-semibold">Target</th>
                        {stages.map((s) => (
                          <th key={s.process_code} className="border-b border-line px-2 py-2 text-right font-semibold whitespace-nowrap">
                            {s.label}
                          </th>
                        ))}
                        <th className="border-b border-line px-2 py-2 text-right font-semibold">%</th>
                        <th className="border-b border-line px-2 py-2 font-semibold">Masalah</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.sos.map((so) => (
                        <tr key={so.so_number} className="align-top">
                          <td className="border-b border-line px-2 py-2 font-semibold whitespace-nowrap">{so.so_number}</td>
                          <td className="border-b border-line px-2 py-2">{so.styles.join(', ') || '–'}</td>
                          <td className="border-b border-line px-2 py-2 text-muted">{so.accounts.join(', ') || '–'}</td>
                          <td className="border-b border-line px-2 py-2 text-right tabular-nums">{pcs(so.target)}</td>
                          {stages.map((s) => {
                            const done = so.stages[s.process_code] ?? 0
                            const full = done >= so.target
                            return (
                              <td
                                key={s.process_code}
                                className={`border-b border-line px-2 py-2 text-right tabular-nums ${
                                  full ? 'bg-kale-soft text-kale-ink' : done > 0 ? 'bg-sun-soft text-sun-ink' : 'text-muted'
                                }`}
                              >
                                {pcs(done)}
                              </td>
                            )
                          })}
                          <td className="border-b border-line px-2 py-2 text-right font-semibold tabular-nums">{so.pct}%</td>
                          <td className="border-b border-line px-2 py-2 whitespace-nowrap">
                            {so.problems ? <span className="font-semibold text-sun-ink">! {so.problems}</span> : <span className="text-muted">–</span>}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </Card>

            <Card title="Masalah" aside={<p className="text-body-sm text-muted">Merah dulu</p>}>
              {data.problems.length === 0 ? (
                <p className="text-kale-ink">✓ Tidak ada masalah untuk filter ini.</p>
              ) : (
                <ul className="grid max-h-[38rem] gap-2 overflow-auto">
                  {data.problems.map((p) => (
                    <ProblemItem key={`${p.kind}-${p.barcode}`} problem={p} now={now} />
                  ))}
                </ul>
              )}
            </Card>
          </div>
        )}
      </main>
      )}
    </div>
  )
}
