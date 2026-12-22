import { useEffect, useEffectEvent, useMemo, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { useSearchParams } from 'react-router-dom'
import {
  ApiError,
  readApi,
  type AnalysisGroup,
  type AnalysisOptions,
  type AnalysisOutput,
  type AnalysisProcess,
  type AnalysisProducts,
  type AnalysisWorkers,
} from '../../lib/api.ts'
import ExportButton from '../../components/ExportButton.tsx'
import { useCardSearch } from '../../components/useCardSearch.tsx'
import { Loading as Spinner } from '../../components/ui/loading.tsx'
import { excelFileName, factoryToday, type ExcelSheet } from '../../lib/excel.ts'
import { Card } from '../report/Card.tsx'
import { cellX, panel, panelBody, panelThead } from '../../components/panel.ts'
import { barangSheets, prosesSheets, trenSheets, workerSheets } from './analysisExport.ts'
import { agoText, period, share, signed, typeName } from './format.ts'
import { Chip, ChartCard, DetailSection, FlowStrip, Icon, LegendItem, ProgressBar, Sparkline, StatTile } from './AnalysisParts.tsx'
import FilterSelect from '../../components/FilterSelect.tsx'
import { usePagination } from '../../components/usePagination.tsx'
import { idNumber } from '../../lib/intl.ts'
import { shortSo } from '../../lib/format.ts'
import BarList from '../../components/charts/BarList.tsx'
import CumulativeChart from '../../components/charts/CumulativeChart.tsx'
import Heatmap, { HeatLegend } from '../../components/charts/Heatmap.tsx'
import StackedBars, { type StackRow } from '../../components/charts/StackedBars.tsx'
import { STAGE_COLORS } from '../../components/charts/colors.ts'
import {
  cumulative,
  openLotsByProcess,
  processBars,
  processTiles,
  productTiles,
  topSos,
  topStyles,
  topWorkers,
  trendTiles,
  workerTiles,
} from './analysisCharts.ts'

const PANELS = [
  { key: 'tren', label: 'Tren output' },
  { key: 'proses', label: 'Kinerja proses' },
  { key: 'barang', label: 'Barang, SO & tipe' },
  { key: 'worker', label: 'Worker' },
] as const
type Panel = (typeof PANELS)[number]['key']
const PRESETS = [7, 14, 30]

const pcs = (n: number) => idNumber(n)
const todayIso = () => new Date(Date.now() + 8 * 3_600_000).toISOString().slice(0, 10) // factory day (WITA)
const dayLabel = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`

type PanelState<T> = { data: T | null; error: string | null; at: number; stale: boolean }

/** Load one panel's data whenever its inputs (`key`: period and filters) or the stream's tick change.
 * `stale` while the data on screen is of other inputs (a new period or filter is loading); a tick's reload
 * keeps the data as it is, so a scan never makes the panel blink. */
function usePanel<T>(load: () => Promise<T>, key: string, tick: number, onAuth: () => void): PanelState<T> {
  const [state, setState] = useState<{ data: T | null; error: string | null; at: number; dataKey: string }>({
    data: null,
    error: null,
    at: 0,
    dataKey: '',
  })
  const run = useEffectEvent(load)
  const auth = useEffectEvent(onAuth)
  useEffect(() => {
    let current = true
    run().then(
      (data) => current && setState({ data, error: null, at: Date.now(), dataKey: key }),
      (e: unknown) => {
        if (!current) return
        if (e instanceof ApiError && e.status === 401) auth()
        else setState((s) => ({ ...s, error: e instanceof ApiError ? e.message : 'Server tidak bisa dihubungi' }))
      },
    )
    return () => {
      current = false
    }
  }, [key, tick])
  return { data: state.data, error: state.error, at: state.at, stale: state.data !== null && state.dataKey !== key }
}

/** The panel's error, a spinner until its first data, and while another period or filter loads (the user,
 * 2026-12-18) the spinner above the panel's last data, dimmed. */
function Loading({ state, children }: { state: PanelState<unknown>; children: ReactNode }) {
  if (state.error) return <p role="alert" className="rounded-lg bg-red-soft px-4 py-3 font-semibold text-red">{state.error}</p>
  if (!state.data) return <Spinner size="sm" text="Memuat data…" />
  return (
    <div className="grid gap-[0.9375rem]" aria-busy={state.stale}>
      {state.stale && <Spinner size="sm" text="Memuat data…" />}
      <div className={state.stale ? 'pointer-events-none opacity-50 transition-opacity' : 'transition-opacity'}>{children}</div>
    </div>
  )
}

const asOptions = (values: string[]) => values.map((v) => ({ value: v, label: v }))
const ALL = { value: '', label: 'Semua' }

/** A plain table inside a Card, edge to edge: the header, then one row per item; numbers right-aligned.
 * A long list (every style, every SO with pieces left, every worker) is drawn a page at a time; the
 * foot still totals every row. */
function Table<T>({
  columns,
  rows,
  rowKey,
  empty = 'Tidak ada data.',
  foot,
  resetKey,
}: {
  columns: { header: string; numeric?: boolean; cell: (row: T) => ReactNode }[]
  rows: T[]
  rowKey: (row: T) => string
  empty?: string
  foot?: ReactNode[]
  /** Back to page 1 when it changes (a search). */
  resetKey?: string
}) {
  const paged = usePagination(rows, resetKey)
  if (rows.length === 0) return <p className={`${panelBody} text-muted`}>{empty}</p>
  return (
    <>
    <div ref={paged.top} className="max-h-[36rem] scroll-mt-24 overflow-auto">
      <table className="w-full border-collapse text-body-sm">
        <thead className={`sticky top-0 ${panelThead}`}>
          <tr className="text-left text-muted">
            {columns.map((c) => (
              <th key={c.header} className={`${cellX} py-2 font-semibold whitespace-nowrap ${c.numeric ? 'text-right' : ''}`}>
                {c.header}
              </th>
            ))}
          </tr>
        </thead>
        {/* No line under the last row when the card's edge follows it. */}
        <tbody className={foot ? undefined : '[&>tr:last-child>td]:border-b-0'}>
          {paged.rows.map((row) => (
            <tr key={rowKey(row)} className="hover:bg-snow">
              {columns.map((c, i) => (
                <td key={c.header} className={`border-b border-line ${cellX} py-2 ${c.numeric ? 'text-right tabular-nums' : ''} ${i === 0 ? 'font-semibold whitespace-nowrap' : ''}`}>
                  {c.cell(row)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
        {foot && (
          <tfoot className="bg-snow">
            <tr className="font-semibold">
              {foot.map((cell, i) => (
                <td key={columns[i]?.header ?? i} className={`${cellX} py-2 ${columns[i]?.numeric ? 'text-right tabular-nums' : ''}`}>
                  {cell}
                </td>
              ))}
            </tr>
          </tfoot>
        )}
      </table>
    </div>
    {paged.pager}
    </>
  )
}

const num = (n: number) => (n ? pcs(n) : <span className="text-muted">0</span>)
const orDash = (n: number | null) => (n === null ? <span className="text-muted">–</span> : idNumber(n))

// The Analisis tab in the look of its Stitch mock-ups (the user, 2026-12-21: charts on top as the summary, then
// "redesign pakai stitch dari google"; spec 2026-12-21-analysis-charts-design.md): number tiles, charts, and the
// tables folded into "Tabel detail" for the detail and Export Excel.
const tiles = (n: 3 | 4) => `grid gap-[0.9375rem] sm:grid-cols-2 ${n === 4 ? 'xl:grid-cols-4' : 'xl:grid-cols-3'}`
const two = 'grid gap-[0.9375rem] xl:grid-cols-2'
const dash = <span className="text-muted">–</span>
const oneDecimal = (n: number) => idNumber(Math.round(n * 10) / 10)

/** Under or over the plan as a chip: a glyph and words, never the colour alone. */
function PlanChip({ ahead }: { ahead: boolean }) {
  return ahead ? <Chip tone="kale">▲ di atas rencana</Chip> : <Chip tone="red">▼ di bawah rencana</Chip>
}

const STAGES = [
  { key: 'not_started', label: 'Belum mulai', color: STAGE_COLORS.not_started },
  { key: 'in_line', label: 'Di line', color: STAGE_COLORS.in_line },
  { key: 'received', label: 'Diterima ST5', color: STAGE_COLORS.received },
] as const
const STAGE_LEGEND = STAGES.map((st) => ({ label: st.label, color: st.color }))

/** A group's pieces as the three stages, with its target and share received at the end. */
const stageRow = (g: AnalysisGroup, label = g.key): StackRow => ({
  key: g.key,
  label,
  segments: STAGES.map((st) => ({ key: st.key, label: st.label, value: g[st.key], color: st.color })),
  end: (
    <>
      {pcs(g.target)} <span className="text-muted">· {share(g.received, g.target)} diterima</span>
    </>
  ),
})

/** The small grey text after a card's title: how many rows a search leaves, and what the card is. */
function CardNote({ count, text }: { count?: string | null; text?: string }) {
  const parts = [count, text].filter(Boolean)
  return parts.length ? <p className="text-body-sm text-muted">{parts.join(' · ')}</p> : null
}

function TrenPanel({ data }: { data: AnalysisOutput }) {
  const totals = data.days.map((_, i) => data.rows.reduce((n, r) => n + (r.per_day[i] ?? 0), 0))
  // A few dozen days at most: the React Compiler keeps these between renders.
  const t = trendTiles(data)
  const points = cumulative(data)
  const heat = data.rows.map((r) => ({ key: r.process_code, label: r.label, values: r.per_day, total: r.total }))
  const heatMax = Math.max(0, ...data.rows.flatMap((r) => r.per_day))
  const lastDay = data.days.at(-1)
  const noPlan = 'Pilih satu tipe produk'
  return (
    <div className="grid gap-[0.9375rem]">
      <div className={tiles(4)}>
        <StatTile
          label="Diterima ST5"
          icon="check"
          value={pcs(t.received)}
          unit="pcs"
          below={<Sparkline values={points.map((p) => p.receivedDay)} />}
          foot={`rata-rata ${oneDecimal(t.perDay)} pcs/hari`}
        />
        <StatTile
          label="Rencana"
          icon="calendar"
          iconTone="neutral"
          value={t.plan === null ? dash : pcs(t.plan)}
          unit={t.plan === null ? undefined : 'pcs'}
          foot={t.plan === null ? noPlan : `pcs job jatuh tempo, ${data.days.length} hari`}
        />
        <StatTile
          label="Pencapaian"
          icon="target"
          iconTone={t.achieved === null ? 'neutral' : t.achieved >= 1 ? 'kale' : 'red'}
          chip={t.achieved === null ? undefined : <PlanChip ahead={t.achieved >= 1} />}
          value={t.achieved === null ? dash : `${Math.round(t.achieved * 100)}%`}
          below={t.achieved === null ? undefined : <ProgressBar value={t.achieved} label={`Pencapaian ${Math.round(t.achieved * 100)}% dari rencana`} />}
          foot={t.achieved === null ? (t.plan === null ? noPlan : 'tidak ada rencana di periode ini') : 'diterima dibagi rencana periode'}
        />
        <StatTile
          label="Selisih kumulatif"
          icon="trendDown"
          iconTone={t.gap === null ? 'neutral' : t.gap >= 0 ? 'kale' : 'red'}
          value={t.gap === null ? dash : signed(t.gap)}
          unit={t.gap === null ? undefined : 'pcs'}
          valueTone={t.gap !== null && t.gap < 0 ? 'red' : undefined}
          chip={t.gap === null ? undefined : <PlanChip ahead={t.gap >= 0} />}
          foot={t.gap === null ? noPlan : `per ${lastDay ? dayLabel(lastDay) : ''}, termasuk sebelum periode`}
        />
      </div>
      <ChartCard
        title={data.plan ? 'Diterima ST5 vs rencana, kumulatif' : 'Diterima ST5, kumulatif'}
        subtitle={data.plan ? 'Akumulasi diterima ST5 terhadap rencana dari kanban (HARI)' : 'Pilih satu tipe produk untuk melihat rencana'}
        aside={
          <>
            <LegendItem line color="var(--color-blue)" label="Diterima ST5" />
            {data.plan && <LegendItem line dashed color="var(--color-muted)" label="Rencana" />}
            {data.plan && <LegendItem color="var(--color-red-soft)" label="Selisih" />}
          </>
        }
      >
        <CumulativeChart points={points} label="Diterima ST5 kumulatif per hari dibanding rencana kumulatif" />
      </ChartCard>
      <ChartCard
        title="Pcs selesai per proses per hari"
        subtitle="Pcs garmen per proses, makin gelap makin banyak; repair tidak dihitung"
        aside={<HeatLegend max={heatMax} />}
      >
        <Heatmap rows={heat} days={data.days} label="Pcs selesai per proses per hari" />
      </ChartCard>
      <DetailSection count={`${data.days.length} hari`}>
        <Card title="Pcs selesai per proses per hari">
          <Table
            columns={[
              { header: 'Proses', cell: (r: AnalysisOutput['rows'][number]) => r.label },
              ...data.days.map((d, i) => ({ header: dayLabel(d), numeric: true, cell: (r: AnalysisOutput['rows'][number]) => num(r.per_day[i] ?? 0) })),
              { header: 'Total', numeric: true, cell: (r: AnalysisOutput['rows'][number]) => <strong>{pcs(r.total)}</strong> },
            ]}
            rows={data.rows}
            rowKey={(r) => r.process_code}
            foot={['Total', ...totals.map((n) => pcs(n)), pcs(totals.reduce((a, b) => a + b, 0))]}
          />
        </Card>
        <Card title="Diterima ST5 vs rencana harian">
          {data.plan ? (
            <Table
              columns={[
                { header: 'Tanggal', cell: (p: NonNullable<AnalysisOutput['plan']>[number]) => dayLabel(p.date) },
                { header: 'Rencana', numeric: true, cell: (p) => num(p.plan) },
                { header: 'Diterima', numeric: true, cell: (p) => num(p.actual) },
                { header: 'Rencana kumulatif', numeric: true, cell: (p) => pcs(p.cum_plan) },
                { header: 'Diterima kumulatif', numeric: true, cell: (p) => pcs(p.cum_actual) },
                {
                  header: 'Selisih kumulatif',
                  numeric: true,
                  cell: (p) => (
                    <span className={p.cum_actual >= p.cum_plan ? 'text-kale-ink' : 'font-semibold text-sun-ink'}>
                      {p.cum_actual >= p.cum_plan ? '' : '! '}
                      {signed(p.cum_actual - p.cum_plan)}
                    </span>
                  ),
                },
              ]}
              rows={data.plan}
              rowKey={(p) => p.date}
            />
          ) : (
            <p className={`${panelBody} text-muted`}>
              Rencana harian (pcs yang HARI-nya jatuh di tanggal itu, dari kanban) dihitung per tipe produk: pilih Sweater atau Swatch di filter.
            </p>
          )}
        </Card>
      </DetailSection>
    </div>
  )
}

function ProsesPanel({ processes }: { processes: AnalysisProcess[] }) {
  const t = useMemo(() => processTiles(processes), [processes])
  const byValue = (rows: ReturnType<typeof processBars>) => [...rows].sort((a, b) => b.value - a.value)
  const minutes = useMemo(() => byValue(processBars(processes, 'work_minutes_per_pcs')), [processes])
  const waits = useMemo(() => byValue(processBars(processes, 'wait_hours_median')), [processes])
  const steps = useMemo(
    () => processes.map((p) => ({ key: p.process_code, label: p.label, pcs: p.pcs, minutes: p.work_minutes_per_pcs, wait: p.wait_hours_median })),
    [processes],
  )
  const bottleneck = minutes[0]?.key ?? null
  return (
    <div className="grid gap-[0.9375rem]">
      <div className={tiles(3)}>
        <StatTile
          label="Proses paling lama per pcs"
          icon="clock"
          iconTone={t.slowest ? 'sun' : 'neutral'}
          value={t.slowest?.label ?? dash}
          chip={t.slowest && <Chip tone="sun">{oneDecimal(t.slowest.value)} menit/pcs</Chip>}
          foot={t.slowest ? 'menit kerja per pcs garmen' : 'belum ada lot selesai'}
        />
        <StatTile
          label="Tunggu paling lama"
          icon="hourglass"
          iconTone={t.longestWait ? 'sun' : 'neutral'}
          value={t.longestWait?.label ?? dash}
          foot={t.longestWait ? `median ${oneDecimal(t.longestWait.value)} jam sebelum mulai` : 'belum ada data tunggu'}
        />
        <StatTile label="Lot selesai" icon="box" value={pcs(t.lots)} foot="dalam periode" />
      </div>
      <ChartCard title="Alur proses" subtitle="Urut rute: pcs selesai, menit kerja per pcs dan median tunggu sebelum mulai" aside="Paling lama per pcs disorot">
        <FlowStrip steps={steps} bottleneck={bottleneck} format={oneDecimal} />
      </ChartCard>
      <div className={two}>
        <ChartCard title="Menit kerja per pcs garmen" subtitle="Dari lot yang selesai dalam periode, repair ikut" aside="Satuan: menit">
          <BarList rows={minutes} format={oneDecimal} emphasizeMax label="Menit kerja per pcs garmen per proses" />
        </ChartCard>
        <ChartCard title="Median waktu tunggu sebelum proses" subtitle="Dari pcs pertama selesai di tahap sebelumnya" aside="Satuan: jam">
          <BarList rows={waits} format={(n) => `${oneDecimal(n)} jam`} emphasizeMax label="Median jam tunggu sebelum proses dimulai" />
        </ChartCard>
      </div>
      <DetailSection count={`${processes.length} proses`}>
        <Card title="Per proses" note={<CardNote text="Menit kerja dari lot yang selesai dalam periode (repair ikut) per pcs garmen, bukan per bagian; tunggu dari pcs pertama selesai di tahap sebelumnya" />}>
          <Table
            columns={[
              { header: 'Proses', cell: (p: AnalysisProcess) => p.label },
              { header: 'Pcs selesai', numeric: true, cell: (p) => num(p.pcs) },
              { header: 'Lot selesai', numeric: true, cell: (p) => num(p.lots) },
              { header: 'Menit kerja / pcs', numeric: true, cell: (p) => orDash(p.work_minutes_per_pcs) },
              { header: 'Median tunggu (jam)', numeric: true, cell: (p) => orDash(p.wait_hours_median) },
              { header: 'Job (tunggu)', numeric: true, cell: (p) => num(p.wait_jobs) },
            ]}
            rows={processes}
            rowKey={(p) => p.process_code}
          />
        </Card>
      </DetailSection>
    </div>
  )
}

// What each card's search looks in.
const styleText = (g: AnalysisGroup) => [g.key]
// 74104 finds SO-261119-0074104.
const soText = (so: AnalysisProducts['top_sos'][number]) => [so.so_number]
const lotText = (lot: AnalysisWorkers['open_lots'][number]) => [
  lot.operator_name,
  lot.operator_badge,
  lot.process_label,
  lot.process_code,
  lot.so_number,
  lot.product,
  lot.barcode,
]
const workerText = (w: AnalysisWorkers['workers'][number]) => [w.name, w.badge]

function GroupTable({ groups, label, empty, resetKey }: { groups: AnalysisGroup[]; label: string; empty?: string; resetKey?: string }) {
  return (
    <Table
      columns={[
        { header: label, cell: (g: AnalysisGroup) => g.key },
        { header: 'Target', numeric: true, cell: (g) => pcs(g.target) },
        { header: 'Belum mulai', numeric: true, cell: (g) => num(g.not_started) },
        { header: 'Di line', numeric: true, cell: (g) => num(g.in_line) },
        { header: 'Diterima', numeric: true, cell: (g) => num(g.received) },
        { header: '% diterima', numeric: true, cell: (g) => share(g.received, g.target) },
      ]}
      rows={groups}
      rowKey={(g) => g.key}
      empty={empty}
      resetKey={resetKey}
    />
  )
}

/** Every job's pieces as one 100% bar of the three stages, the target as the headline. */
function PositionCard({ target, stages }: { target: number; stages: { label: string; color: string; value: number }[] }) {
  return (
    <section className={`${panel} grid gap-4 px-5 pt-4 pb-5`}>
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div className="grid gap-0.5">
          <h2 className="font-display text-h3">Posisi semua job</h2>
          <p className="text-body-sm text-muted">Pcs target dibagi menurut tahapnya sekarang</p>
        </div>
        <p className="flex items-baseline gap-2 text-body text-muted">
          Target <span className="font-display text-display leading-none text-ink tabular-nums">{pcs(target)}</span> pcs
        </p>
      </header>
      <span className="flex h-5 gap-[2px] overflow-hidden rounded-[6px] bg-subtle" role="img" aria-label={stages.map((s) => `${s.label} ${pcs(s.value)} pcs`).join(', ')}>
        {stages
          .filter((s) => s.value > 0)
          .map((s) => (
            <span key={s.label} className="h-full min-w-1" style={{ flexGrow: s.value, flexBasis: 0, background: s.color }} title={`${s.label}: ${pcs(s.value)} pcs`} />
          ))}
      </span>
      <ul className="flex flex-wrap gap-x-8 gap-y-2 text-body">
        {stages.map((s) => (
          <li key={s.label} className="flex items-center gap-2">
            <span aria-hidden="true" className="size-3 rounded-sm" style={{ background: s.color }} />
            <span className="text-muted">{s.label}:</span>
            <span className="font-semibold text-ink tabular-nums">
              {pcs(s.value)} ({share(s.value, target)})
            </span>
          </li>
        ))}
      </ul>
    </section>
  )
}

function BarangPanel({ data, now }: { data: AnalysisProducts; now: number }) {
  const styles = useCardSearch(data.by_style, styleText, 'Cari style', 'style')
  const sos = useCardSearch(data.top_sos, soText, 'Cari SO', 'SO')
  const t = useMemo(() => productTiles(data), [data])
  const charts = useMemo(
    () => ({
      types: data.by_type.map((g) => stageRow(g, typeName(g.key))),
      accounts: data.by_account.map((g) => stageRow(g)),
      styles: topStyles(data, 12).map((g) => stageRow(g)),
      sos: topSos(data, 10).map(
        (so): StackRow => ({
          key: so.so_number,
          label: shortSo(so.so_number) ?? so.so_number,
          title: so.so_number,
          total: so.target,
          segments: [{ key: 'received', label: 'Diterima ST5', value: so.received, color: STAGE_COLORS.received }],
          end: (
            <span className="inline-flex items-center gap-2">
              {pcs(so.left)} <span className="text-muted">belum dari {pcs(so.target)}</span>
              {so.first_at ? <Chip tone="blue">dikerjakan</Chip> : <Chip>belum mulai</Chip>}
            </span>
          ),
        }),
      ),
    }),
    [data],
  )
  return (
    <div className="grid gap-[0.9375rem]">
      <p className="flex items-center gap-2 text-body-sm text-muted">
        <Icon name="info" className="size-4" /> Posisi saat ini: filter periode tidak berlaku di panel ini.
      </p>
      <PositionCard
        target={t.target}
        stages={STAGES.map((st) => ({ label: st.label, color: st.color, value: t[st.key] }))}
      />
      <div className={two}>
        <ChartCard title="Posisi per tipe produk">
          <StackedBars rows={charts.types} legend={STAGE_LEGEND} label="Pcs belum mulai, di line dan diterima per tipe produk" />
        </ChartCard>
        <ChartCard title="Posisi per ACCOUNT (kanban)">
          <StackedBars rows={charts.accounts} legend={STAGE_LEGEND} label="Pcs belum mulai, di line dan diterima per account" />
        </ChartCard>
      </div>
      <div className={two}>
        <ChartCard title="Style dengan pcs belum diterima terbanyak" subtitle={`${charts.styles.length} dari ${data.styles_total} style; semuanya di Tabel detail`}>
          <StackedBars rows={charts.styles} legend={STAGE_LEGEND} label="Style dengan pcs belum diterima terbanyak, per tahap" labelWidth="13rem" />
        </ChartCard>
        <ChartCard title="Progres SO dengan sisa terbanyak" subtitle={`${charts.sos.length} SO teratas; nomor lengkap saat kursor diarahkan`} aside={<LegendItem color={STAGE_COLORS.received} label="Diterima ST5" />}>
          <StackedBars rows={charts.sos} legend={[]} relative label="Pcs diterima dari target per SO" labelWidth="4rem" empty="Semua SO sudah diterima penuh." />
        </ChartCard>
      </div>
      <DetailSection count={`${data.styles_total} style`}>
        <Card
          title="Per style"
          note={<CardNote text={`${styles.count ?? `${data.styles_total} style`}, pcs belum diterima terbanyak dulu`} />}
          aside={styles.box}
        >
          <GroupTable groups={styles.rows} label="Style" empty={styles.searching ? 'Tidak ada style yang cocok.' : undefined} resetKey={styles.resetKey} />
        </Card>
        <div className={two}>
          <Card title="Per tipe produk">
            <GroupTable groups={data.by_type.map((g) => ({ ...g, key: typeName(g.key) }))} label="Tipe" />
          </Card>
          <Card title="Per ACCOUNT (kanban)">
            <GroupTable groups={data.by_account} label="Account" />
          </Card>
        </div>
        <Card title="SO dengan pcs belum diterima terbanyak" note={<CardNote count={sos.count} />} aside={sos.box}>
          <Table
            columns={[
              { header: 'SO', cell: (so: AnalysisProducts['top_sos'][number]) => so.so_number },
              { header: 'Target', numeric: true, cell: (so) => pcs(so.target) },
              { header: 'Diterima', numeric: true, cell: (so) => num(so.received) },
              { header: 'Belum diterima', numeric: true, cell: (so) => <strong>{pcs(so.left)}</strong> },
              { header: '% diterima', numeric: true, cell: (so) => share(so.received, so.target) },
              { header: 'Mulai dikerjakan', cell: (so) => <span className="text-muted">{agoText(so.first_at, now) ?? 'belum mulai'}</span> },
            ]}
            rows={sos.rows}
            rowKey={(so) => so.so_number}
            empty={sos.searching ? 'Tidak ada SO yang cocok.' : 'Semua SO sudah diterima penuh.'}
            resetKey={sos.resetKey}
          />
        </Card>
      </DetailSection>
    </div>
  )
}

function WorkerPanel({ data, now }: { data: AnalysisWorkers; now: number }) {
  type Worker = AnalysisWorkers['workers'][number]
  type Lot = AnalysisWorkers['open_lots'][number]
  // A search per card (the user, 2026-12-18): the worker (name or NIK), in the open lots also process, SO,
  // product and barcode.
  const lots = useCardSearch(data.open_lots, lotText, 'Cari worker, proses, SO, produk', 'lot')
  const byProcess = useCardSearch(data.workers, workerText, 'Cari worker', 'worker')
  const perWorker = useCardSearch(data.workers, workerText, 'Cari worker', 'worker')
  const noMatch = 'Tidak ada yang cocok.'
  const t = useMemo(() => workerTiles(data), [data])
  const charts = useMemo(() => {
    const top = topWorkers(data, 12)
    return {
      lots: openLotsByProcess(data).map(
        (r): StackRow => ({
          key: r.key,
          label: r.label,
          segments: [
            { key: 'today', label: 'Hari ini', value: r.today, color: 'var(--color-blue)' },
            { key: 'paused', label: 'Tertunda semalam', value: r.paused, color: 'var(--color-sun)' },
          ],
          end: (
            <>
              {r.lots} lot <span className="text-muted">· {pcs(r.pcs)} pcs</span>
            </>
          ),
        }),
      ),
      workers: top.rows.map((w): StackRow => ({ key: w.key, label: w.label, segments: w.segments, end: `${pcs(w.total)} pcs` })),
      legend: top.legend,
    }
  }, [data])
  return (
    <div className="grid gap-[0.9375rem]">
      <div className={tiles(3)}>
        <StatTile label="Worker dengan hasil" icon="users" value={pcs(t.active)} foot="pcs selesai dalam periode" />
        <StatTile label="Lot terbuka sekarang" icon="box" value={pcs(t.openLots)} foot={`${pcs(t.openPcs)} pcs belum SELESAI`} />
        <StatTile
          label="Tertunda semalam"
          icon="clock"
          iconTone={t.paused ? 'sun' : 'neutral'}
          value={pcs(t.paused)}
          below={t.paused ? <span><Chip tone="sun">⚠ lot dari hari sebelumnya</Chip></span> : undefined}
          foot={t.paused ? undefined : 'tidak ada'}
        />
      </div>
      <div className="grid gap-[0.9375rem] xl:grid-cols-[2fr_3fr]">
        <ChartCard title="Lot terbuka per proses" aside={<Chip tone="kale">● Live</Chip>}>
          <StackedBars
            rows={charts.lots}
            legend={[
              { label: 'Hari ini', color: 'var(--color-blue)' },
              { label: 'Tertunda semalam', color: 'var(--color-sun)' },
            ]}
            label="Lot MULAI yang belum SELESAI per proses"
            unit="lot"
            layout="above"
            empty="Tidak ada pekerjaan terbuka."
          />
        </ChartCard>
        <ChartCard title="Worker dengan pcs terbanyak" aside="Top 12 · dalam periode" subtitle="Per proses; pcs bagian (badan depan dan belakang masing-masing)">
          <StackedBars rows={charts.workers} legend={charts.legend} label="Pcs selesai per worker, per proses" labelWidth="12rem" numbered empty="Belum ada pcs selesai dalam periode ini." />
        </ChartCard>
      </div>
      <Card
        title={
          <span className="flex items-center gap-3">
            Sedang dikerjakan sekarang <Chip>{pcs(data.open_lots.length)} lot aktif</Chip>
          </span>
        }
        note={<CardNote count={lots.count} text="Lot MULAI yang belum SELESAI, live" />}
        aside={lots.box}
      >
        <Table
          columns={[
            { header: 'Worker', cell: (lot: Lot) => lot.operator_name ?? lot.operator_badge ?? '–' },
            { header: 'Proses', cell: (lot) => <Chip tone="blue">{lot.process_label}</Chip> },
            { header: 'SO', cell: (lot) => lot.so_number ?? '–' },
            { header: 'Produk', cell: (lot) => <span className="text-muted">{lot.product || lot.barcode}</span> },
            { header: 'Pcs terbuka', numeric: true, cell: (lot) => pcs(lot.open_qty) },
            {
              header: 'Sejak',
              cell: (lot) => (
                <span className="flex items-center gap-2 whitespace-nowrap">
                  {agoText(lot.started_at, now)}
                  {lot.paused && <Chip tone="sun">tertunda semalam</Chip>}
                </span>
              ),
            },
          ]}
          rows={lots.rows}
          rowKey={(lot) => `${lot.barcode}-${lot.process_code}-${lot.operator_badge}-${lot.started_at}`}
          empty={lots.searching ? noMatch : 'Tidak ada pekerjaan terbuka.'}
          resetKey={lots.resetKey}
        />
      </Card>
      <DetailSection count={`${data.workers.length} worker`}>
        <Card
          title="Pcs selesai per worker dan proses"
          note={<CardNote count={byProcess.count} text="Dalam periode; tiap bagian dihitung seperti pivot Excel, repair tidak" />}
          aside={byProcess.box}
        >
          <Table
            columns={[
              { header: 'Worker', cell: (w: Worker) => w.name },
              ...data.processes.map((p) => ({ header: p.label, numeric: true, cell: (w: Worker) => num(w.by_process[p.process_code] ?? 0) })),
              { header: 'Total', numeric: true, cell: (w: Worker) => <strong>{pcs(w.pcs)}</strong> },
            ]}
            rows={byProcess.rows}
            rowKey={(w) => w.badge}
            empty={byProcess.searching ? noMatch : 'Belum ada pcs selesai dalam periode ini.'}
            resetKey={byProcess.resetKey}
          />
        </Card>
        <Card
          title="Per worker"
          note={<CardNote count={perWorker.count} text="Usaha worker: menit / pcs per pcs bagian yang di-scan (badan depan dan belakang masing-masing), repair ikut" />}
          aside={perWorker.box}
        >
          <Table
            columns={[
              { header: 'Worker', cell: (w: Worker) => w.name },
              { header: 'Pcs selesai', numeric: true, cell: (w) => num(w.pcs) },
              { header: 'Lot selesai', numeric: true, cell: (w) => num(w.lots) },
              { header: 'Jam kerja', numeric: true, cell: (w) => idNumber(w.work_hours) },
              { header: 'Menit / pcs', numeric: true, cell: (w) => orDash(w.minutes_per_pcs) },
            ]}
            rows={perWorker.rows}
            rowKey={(w) => w.badge}
            empty={perWorker.searching ? noMatch : 'Belum ada pcs selesai dalam periode ini.'}
            resetKey={perWorker.resetKey}
          />
        </Card>
      </DetailSection>
    </div>
  )
}

/** Dashboard laporan, tab Analisis: four panels, each loading its own data, with tiles and charts above its tables
 * (the user, 2026-12-21; they were plain tables, 2026-12-10); `tick` moves on every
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
  // Right of the panel buttons: where a panel puts its Export Excel (the user, 2026-12-11).
  const [exportSlot, setExportSlot] = useState<HTMLElement | null>(null)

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
  // File names: the panel, its filters and (except the "now" panel) the period.
  const label = PANELS.find((p) => p.key === panel)?.label ?? panel
  const named = [
    'Laporan',
    'Analisis',
    label,
    type ? typeName(type) : 'Semua tipe',
    line && `line ${line}`,
    season && `season ${season}`,
    account && `account ${account}`,
  ]
  const fileName = excelFileName(panel === 'barang' ? named : [...named, `${from} sd ${to}`], factoryToday())
  const key = `${panel}|${JSON.stringify(ranged)}|${apiKey ?? ''}`

  return (
    <div className="grid gap-[0.9375rem]">
      {/* Which panel first, above the filters (the user, 2026-12-11). */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <nav aria-label="Panel analisis" className="flex flex-wrap gap-1 rounded-xl border border-line bg-paper p-1 shadow-sm">
          {PANELS.map((p) => (
            <button
              key={p.key}
              type="button"
              aria-current={panel === p.key ? 'page' : undefined}
              onClick={() => set({ panel: p.key === 'tren' ? '' : p.key })}
              className={`rounded-lg px-4 py-2 text-body font-semibold ${panel === p.key ? 'bg-blue text-paper shadow-sm' : 'text-muted hover:bg-snow hover:text-ink'}`}
            >
              {p.label}
            </button>
          ))}
        </nav>
        <div ref={setExportSlot} className="flex" />
      </div>

      <div className="flex flex-wrap items-end gap-4 rounded-xl border border-line bg-paper px-5 py-4 shadow-sm" aria-label="Filter analisis">
        {/* A group with a plain title like PeriodFilter's: a fieldset's legend is laid out outside the grid
            (no gap under it), so it sat 2px lower than the selects' labels (the user, 2026-12-18). Every
            box is 40px: the presets fill one (4px padding + 32px buttons). */}
        <div role="group" aria-labelledby="analysis-period" className="grid gap-1">
          <span id="analysis-period" className="text-body-sm font-semibold text-muted">
            Periode
          </span>
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex h-10 gap-1 rounded-lg bg-subtle p-1">
              {PRESETS.map((n) => {
                const on = !params.get('dari') && preset === n
                return (
                  <button
                    key={n}
                    type="button"
                    aria-pressed={on}
                    onClick={() => set({ hari: n === 14 ? '' : String(n), dari: '', sampai: '' })}
                    className={`h-8 rounded-md px-3 text-body font-semibold ${on ? 'bg-paper text-ink shadow-sm' : 'text-muted hover:text-ink'}`}
                  >
                    {n} hari
                  </button>
                )
              })}
            </div>
            <input type="date" aria-label="Dari tanggal" value={from} max={to} onChange={(e) => e.target.value && set({ dari: e.target.value, sampai: to })} className="h-10 rounded-lg border border-line bg-paper px-3 text-body" />
            <span className="text-muted">–</span>
            <input type="date" aria-label="Sampai tanggal" value={to} min={from} onChange={(e) => e.target.value && set({ dari: from, sampai: e.target.value })} className="h-10 rounded-lg border border-line bg-paper px-3 text-body" />
          </div>
        </div>
        <FilterSelect label="Tipe produk" value={type} options={[ALL, ...(options?.product_types ?? []).map((t) => ({ value: t, label: typeName(t) }))]} onChange={(v) => set({ atipe: v })} />
        <FilterSelect label="Line" value={line} options={[ALL, ...asOptions(options?.lines ?? [])]} onChange={(v) => set({ line: v })} />
        <FilterSelect label="Season" value={season} options={[ALL, ...asOptions(options?.seasons ?? [])]} onChange={(v) => set({ season: v })} />
        <FilterSelect label="Account (kanban)" value={account} options={[ALL, ...asOptions(options?.accounts ?? [])]} onChange={(v) => set({ account: v })} />
      </div>

      {panel === 'tren' && <TrenSection params={ranged} apiKey={apiKey} k={key} tick={tick} onAuth={onAuth} fileName={fileName} slot={exportSlot} />}
      {panel === 'proses' && <ProsesSection params={ranged} apiKey={apiKey} k={key} tick={tick} onAuth={onAuth} fileName={fileName} slot={exportSlot} />}
      {panel === 'barang' && <BarangSection params={filters} apiKey={apiKey} k={key} tick={tick} onAuth={onAuth} fileName={fileName} slot={exportSlot} />}
      {panel === 'worker' && <WorkerSection params={ranged} apiKey={apiKey} k={key} tick={tick} onAuth={onAuth} fileName={fileName} slot={exportSlot} />}
    </div>
  )
}

type SectionProps = { params: Record<string, string | null>; apiKey?: string; k: string; tick: number; onAuth: () => void; fileName: string; slot?: HTMLElement | null }

/** The panel, with its "Export Excel" (every table of the panel, one sheet each) put right of the
 * panel buttons through `slot`. */
function WithExport({ fileName, sheets, slot, children }: { fileName: string; sheets: () => ExcelSheet[]; slot?: HTMLElement | null; children: ReactNode }) {
  return (
    <>
      {slot && createPortal(<ExportButton fileName={fileName} sheets={sheets} />, slot)}
      {children}
    </>
  )
}

function TrenSection({ params, apiKey, k, tick, onAuth, fileName, slot }: SectionProps) {
  const state = usePanel(() => readApi.analysisOutput(params, apiKey), k, tick, onAuth)
  const data = state.data
  return (
    <Loading state={state}>
      {data && (
        <WithExport fileName={fileName} slot={slot} sheets={() => trenSheets(data)}>
          <TrenPanel data={data} />
        </WithExport>
      )}
    </Loading>
  )
}

function ProsesSection({ params, apiKey, k, tick, onAuth, fileName, slot }: SectionProps) {
  const state = usePanel(() => readApi.analysisProcesses(params, apiKey), k, tick, onAuth)
  const data = state.data
  return (
    <Loading state={state}>
      {data && (
        <WithExport fileName={fileName} slot={slot} sheets={() => prosesSheets(data.processes)}>
          <ProsesPanel processes={data.processes} />
        </WithExport>
      )}
    </Loading>
  )
}

function BarangSection({ params, apiKey, k, tick, onAuth, fileName, slot }: SectionProps) {
  const state = usePanel(() => readApi.analysisProducts(params, apiKey), k, tick, onAuth)
  const data = state.data
  return (
    <Loading state={state}>
      {data && (
        <WithExport fileName={fileName} slot={slot} sheets={() => barangSheets(data)}>
          <BarangPanel data={data} now={state.at} />
        </WithExport>
      )}
    </Loading>
  )
}

function WorkerSection({ params, apiKey, k, tick, onAuth, fileName, slot }: SectionProps) {
  const state = usePanel(() => readApi.analysisWorkers(params, apiKey), k, tick, onAuth)
  const data = state.data
  return (
    <Loading state={state}>
      {data && (
        <WithExport fileName={fileName} slot={slot} sheets={() => workerSheets(data)}>
          <WorkerPanel data={data} now={state.at} />
        </WithExport>
      )}
    </Loading>
  )
}
