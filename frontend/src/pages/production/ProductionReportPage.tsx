import { useDeferredValue, useEffect, useEffectEvent, useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import ExportButton from '../../components/ExportButton.tsx'
import SearchInput from '../../components/SearchInput.tsx'
import { searchRows, searchWords } from '../../lib/search.ts'
import {
  ApiError,
  readApi,
  type ProductionProblem,
  type ProductionReport,
  type ProductionSo,
  type ProductionStage,
} from '../../lib/api.ts'
import { excelFileName, factoryToday, sheet, type ExcelStyle } from '../../lib/excel.ts'
import { useEventStream } from '../../lib/useEventStream.ts'
import KeyPrompt from '../shared/KeyPrompt.tsx'
import { useReadKey } from '../shared/useReadKey.ts'
import { Card, KpiGroup } from '../report/Card.tsx'
import { cellX, panel, panelBody, panelThead } from '../../components/panel.ts'
import AnalysisView from './AnalysisView.tsx'
import ChannelCards from './ChannelCards.tsx'
import ProblemList from './ProblemList.tsx'
import St5HourlySection, { ProjectionCard } from './St5HourlySection.tsx'
import { ReceivedCard, TargetCard } from './HeadlineCards.tsx'
import useSt5Hourly from './useSt5Hourly.ts'
import useCardChoice from './useCardChoice.ts'
import { useAuth } from '../../lib/auth.ts'
import { hariChange, hariRange, hariText, orZero, percent, PROBLEM_LABEL, soRowKey, typeName } from './format.ts'
import FilterPanel from '../../components/FilterPanel.tsx'
import FilterSelect from '../../components/FilterSelect.tsx'
import { filterSummary, rangeText } from '../../components/filterText.ts'
import PageTabs from '../../components/PageTabs.tsx'
import { PRODUKSI_TABS, produksiTabChange, type ProduksiTab } from '../report/laporanTabs.ts'
import { FilterSummary } from '../scan/ColumnFilter.tsx'
import { useColumnFilters, type FilterColumn } from '../scan/useColumnFilters.tsx'
import { usePagination } from '../../components/usePagination.tsx'
import { pageX } from '../../components/page.ts'
import { idNumber } from '../../lib/intl.ts'

// NaN never reaches the screen or the Excel file: a missing number shows as 0.
const pcs = (n: number | null | undefined) => idNumber(orZero(n))
const pct = percent

/** Target to ST5 of a row: yellow while any piece is not received at the last step yet, light gray
 * once all are (the % column says it in words: 100%). */
const finished = (so: ProductionSo) => so.target > 0 && so.received >= so.target
const rangeBg = (so: ProductionSo) => (finished(so) ? 'bg-subtle' : 'bg-yellow-soft text-yellow-ink')
/** The same in the Excel file (colours of --color-subtle, --color-yellow-soft / -ink). */
const rangeExcel = (so: ProductionSo): ExcelStyle =>
  finished(so) ? { backgroundColor: '#f3f4f6' } : { backgroundColor: '#fef9c3', textColor: '#a16207' }

/** A job another line worked on: "{Line Kanban} -> {Line Actual}". */
const moveText = (m: { planned: string; actual: string }) => `${m.planned} -> ${m.actual}`

/** The line shown for a row: the line that actually worked on it when another line took the job
 * over, else the kanban's line. */
const shownLines = (so: ProductionSo) => [
  ...new Set(
    so.lines.flatMap((line) => {
      const moved = so.line_moves.filter((m) => m.planned === line).map((m) => m.actual)
      return moved.length ? moved : [line]
    }),
  ),
]

const orDash = (values: string[]) => (values.length ? values : ['–'])

/** The columns of Per SO with the sheet-style filter menu of Daftar Produksi. An order's jobs can be
 * at several lines: each line is its own choice, and the row shows when one of them is ticked. */
const COLUMNS: FilterColumn<ProductionSo>[] = [
  { key: 'so', label: 'SO', value: (so) => so.so_number },
  { key: 'style', label: 'Style', value: (so) => so.style || '–' },
  { key: 'color', label: 'Warna', value: (so) => so.color || '–' },
  { key: 'size', label: 'Ukuran', value: (so) => so.size || '–' },
  { key: 'line', label: 'Line', value: (so) => orDash(shownLines(so)).join(', '), parts: (so) => orDash(shownLines(so)) },
  { key: 'account', label: 'Account', value: (so) => orDash(so.accounts).join(', '), parts: (so) => orDash(so.accounts) },
]
const NO_SOS: ProductionSo[] = []

/** A filter's values with "Semua" (no filter) first. */
const withAll = (values: string[] | undefined) => [
  { value: '', label: 'Semua' },
  ...(values ?? []).map((v) => ({ value: v, label: v })),
]

type Operator = ProductionReport['operators'][number]

/** The Operator filter's choices by name, with the NIK only where two share a name; one chosen that
 * is not among them (another product type's worker) stays, by NIK. */
function operatorOptions(operators: Operator[] | undefined, chosen: string) {
  const list = operators ?? []
  const names = new Map<string, number>()
  for (const o of list) names.set(o.name, (names.get(o.name) ?? 0) + 1)
  const options = list.map((o) => ({ value: o.badge, label: (names.get(o.name) ?? 0) > 1 ? `${o.name} (${o.badge})` : o.name }))
  if (chosen && !list.some((o) => o.badge === chosen)) options.push({ value: chosen, label: chosen })
  return [{ value: '', label: 'Semua' }, ...options]
}

/** The Realtime view as one workbook, for the filters on screen: the headline figures, the steps,
 * the SOs, the problems. `sos` are the Per SO rows on screen, after the column filters; the other
 * sheets follow the filters above the cards only, like the cards. */
function realtimeSheets(data: ProductionReport, sos: ProductionSo[]) {
  const t = data.totals
  const figures: [string, number | null][] = [
    ['Target kanban', orZero(t.target)],
    ['Belum mulai', orZero(t.not_started)],
    ['Di line (WIP)', orZero(t.in_line)],
    ['Kirim ke ST5', orZero(t.sent)],
    [`Diterima ${data.stages.at(-1)?.label ?? 'ST5'}`, orZero(t.received)],
    ['% diterima dari target', pct(t.received, t.target)],
    ...(data.channels ?? []).flatMap((c): [string, number][] => [
      [`${c.channel} target kanban`, orZero(c.target)],
      [`${c.channel} diterima`, orZero(c.received)],
    ]),
    ['Masalah', orZero(t.problems)],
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
        { header: 'Target', value: (s) => orZero(s.target), kind: 'number' },
        { header: 'Actual', value: (s) => orZero(s.done), kind: 'number' },
        { header: '% target', value: (s) => pct(s.done, s.target), kind: 'number' },
        { header: 'Dikerjakan', value: (s) => orZero(s.in_progress), kind: 'number' },
        { header: 'Menunggu', value: (s) => orZero(s.waiting), kind: 'number' },
      ],
      data.stages,
    ),
    sheet<ProductionSo>(
      'Per SO',
      // As the Per SO table: the line that worked on it with "IMA -> PARWATI" under it, and Target
      // to ST5 yellow while not all received, light gray once all are.
      [
        { header: 'SO', value: (so) => so.so_number },
        { header: 'Style', value: (so) => so.style },
        { header: 'Warna', value: (so) => so.color },
        { header: 'Ukuran', value: (so) => so.size },
        {
          header: 'Line',
          value: (so) => [shownLines(so).join(', '), ...so.line_moves.map(moveText)].join('\n'),
          style: (so) => (so.line_moves.length ? { wrap: true, alignVertical: 'top' } : undefined),
        },
        { header: 'Account', value: (so) => so.accounts.join(', ') },
        { header: 'Target', value: (so) => orZero(so.target), kind: 'number', style: rangeExcel },
        ...data.stages.map((s) => ({
          header: s.label,
          value: (so: ProductionSo) => orZero(so.stages[s.process_code]),
          kind: 'number' as const,
          style: rangeExcel,
        })),
        { header: '%', value: (so) => orZero(so.pct), kind: 'number' },
      ],
      sos,
    ),
    sheet<ProductionProblem>(
      'Masalah',
      [
        { header: 'Jenis', value: (p) => PROBLEM_LABEL[p.kind] },
        { header: 'SO', value: (p) => p.so_number ?? 'Tanpa SO' },
        { header: 'Line', value: (p) => p.line },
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

/** Laporan produksi (/laporan-produksi, its own menu entry since the user's 2026-12-14 ask; it was the
 * Dashboard laporan, then a group of one Laporan screen): Realtime, the kanban's target against the pieces at each step, per SO, and the problems,
 * live (spec 2026-12-10-production-report-design.md); and Analisis. */
export default function ProductionReportPage({ view }: { view: 'realtime' | 'analisis' }) {
  const [params, setParams] = useSearchParams()
  const { apiKey, needKey, askForKey, acceptKey } = useReadKey()
  const { user } = useAuth()
  const productType = params.get('tipe') || 'SWEATER'
  const line = params.get('line') ?? ''
  const season = params.get('season') ?? ''
  const account = params.get('account') ?? ''
  // Operator (the user, 2026-12-18): only the jobs that worker scanned, by NIK.
  const operator = params.get('operator') ?? ''
  // HARI range (spec 2026-12-15-production-report-hari-filter-design.md): not Analisis' dari / sampai,
  // which are scan days. Today by default (the user, 2026-12-15); `hari=semua` = every job.
  const today = factoryToday()
  const { from: hariFrom, to: hariTo, all: allDays } = hariRange(params, today)
  const hariToday = !allDays && hariFrom === today && hariTo === today
  // Output per jam's day (its own tab until 2026-12-21): receipts at ST5 on that factory date, today by default.
  const outputDate = params.get('tanggal') || today
  // Realtime and Analisis keep the filters; a Performa produksi tab opens on its own dates.
  const selectTab = (next: ProduksiTab) => set(produksiTabChange(view, next))
  // Moves on every change of the stream, so Analisis and Realtime's Output per jam reload.
  const [tick, setTick] = useState(0)
  const [data, setData] = useState<ProductionReport | null>(null)
  // Output per jam (a session only: a TV on a read key cannot read it) feeds the Target card and its own
  // cards and chart; which targets the card shows is kept on this device (the user, 2026-12-21).
  const hourly = useSt5Hourly(outputDate, line, tick, !!user && view === 'realtime')
  const targetChoice = useCardChoice('target')
  const receivedChoice = useCardChoice('received')
  const [problem, setProblem] = useState<string | null>(null)
  const reload = useRef<ReturnType<typeof setTimeout> | null>(null)
  // Cari in Per SO: SO, style, warna, ukuran, line or account (deferred: quick typing on a low-spec PC).
  const [search, setSearch] = useState('')
  const query = useDeferredValue(search)
  const sos = data?.sos ?? NO_SOS
  const found = useMemo(
    () => searchRows(sos, query, (so) => [so.so_number, so.style, so.color, so.size, ...shownLines(so), ...so.accounts]),
    [sos, query],
  )
  const { rows, title, filtered, sorted, clear, key } = useColumnFilters(found, COLUMNS)
  // Every row of the filters is loaded (Export takes them all); the table draws a page.
  const paged = usePagination(rows, `${key}|${productType}|${line}|${season}|${account}|${operator}|${query}`)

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
        {
          product_type: productType,
          line: line || null,
          season: season || null,
          account: account || null,
          operator: operator || null,
          target_from: hariFrom || null,
          target_to: hariTo || null,
        },
        apiKey,
      )
      setData(body)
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
    return () => clearTimeout(first)
  }, [productType, line, season, account, operator, hariFrom, hariTo, apiKey, view])

  // Every scan, receipt, correction or import at the factory: load again a second later.
  function scheduleLoad() {
    if (reload.current) clearTimeout(reload.current)
    reload.current = setTimeout(() => {
      if (view === 'realtime') void load()
      setTick((n) => n + 1)
    }, 1000)
  }
  // Every line's changes, also with a Line filter: a receipt at ST5 is recorded on the ST5 station's line, not
  // the job's, so a line's stream would miss the receipts of its own jobs (Diterima ST5, Output per jam).
  const stream = useEventStream(needKey ? null : readApi.streamUrl(null, apiKey), {
    scan: scheduleLoad,
    change: scheduleLoad,
    reconnect: scheduleLoad,
  })

  if (needKey) return <KeyPrompt title="Laporan" onKey={acceptKey} />

  const totals = data?.totals
  const stages = data?.stages ?? []
  // Nothing due in the days shown: a message with the way out instead of a row of zeros (the user, 2026-12-23).
  const nothingDue = data !== null && !allDays && data.sos.length === 0 && !orZero(data.totals.target) && !orZero(data.totals.problems)
  // One row per order (style + color + size): count the SOs themselves.
  const soCount = new Set(data?.sos.map((so) => so.so_number)).size
  // Target and Diterima ST5 each show one number, picked from their title (the user, 2026-12-21).
  const hourlyProps = {
    hourly: hourly.data,
    hourlyNote: hourly.error ? 'Tidak bisa dimuat' : 'Memuat…',
    busy: hourly.busy,
    kanbanOnly: !user,
  }
  const targetCard = totals && (
    <TargetCard {...hourlyProps} choice={targetChoice.choice} onChoose={targetChoice.choose} kanban={totals.target} soCount={soCount} />
  )
  const receivedCard = totals && (
    <ReceivedCard {...hourlyProps} choice={receivedChoice.choice} onChoose={receivedChoice.choose} received={totals.received} target={totals.target} />
  )
  return (
    // Realtime scrolls inside this box under its title bar; Per SO is as tall as its page of rows (the user,
    // 2026-12-21: no scroll box of its own) and scrolls only sideways.
    // relative: anything absolutely placed inside scrolls with this box and never stretches the window.
    <div className={view !== 'analisis' ? 'relative flex h-page flex-col overflow-y-auto bg-snow text-ink' : 'min-h-full bg-snow text-ink'}>
      {/* Analisis scrolls the window: its title bar sits under the demo bar (top-page); the other views
          scroll inside this box, where top-0 is its top. */}
      <header
        className={`sticky ${view !== 'analisis' ? 'top-0' : 'top-page'} z-30 shrink-0 border-b border-line bg-paper pt-2 pb-[0.4375rem] shadow-sm ${pageX}`}
      >
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex min-h-12 items-center gap-4">
            <h1 className="font-display text-h2">Laporan produksi</h1>
          </div>
          {/* Live; who is logged in is at the bottom of the sidebar. */}
          <div className="flex shrink-0 items-center gap-6">
            <p className="flex items-center gap-2 rounded-full bg-snow px-3 py-1 text-body-sm font-semibold">
              <span className={`size-2.5 rounded-full ${stream === 'live' ? 'bg-kale' : 'bg-sun'}`} aria-hidden="true" />
              {stream === 'live' ? 'Live' : 'Menyambung…'}
            </p>
          </div>
        </div>
        <div className="-mb-[0.4375rem]">
          <PageTabs label="Laporan produksi" tabs={PRODUKSI_TABS} current={view} onSelect={selectTab} />
        </div>
      </header>

      {view === 'analisis' ? (
        <main className={`grid min-w-0 gap-6 py-6 ${pageX}`}>
          <AnalysisView apiKey={apiKey} tick={tick} onAuth={askForKey} />
        </main>
      ) : (
      // grow, never shrink: shrunk to the scroll box, its content ran past its bottom padding (the user, 2026-12-21).
      <main className={`flex min-w-0 shrink-0 grow flex-col gap-[0.9375rem] py-6 ${pageX}`}>
        {/* Masalah right under the title, as an alert (the user, 2026-12-21), then filter, cards and Per SO
            15px apart, like Menunggu Konfirmasi and Daftar Produksi on /scan. */}
        {data && (
          <ProblemList
            key={`${productType}|${line}|${season}|${account}|${operator}|${hariFrom}|${hariTo}`}
            problems={data.problems}
            detail={Boolean(user)}
          />
        )}
        <FilterPanel
          label="Filter"
          summary={filterSummary([
            typeName(productType),
            rangeText(hariFrom, hariTo, today),
            line && `Line ${line}`,
            season,
            account,
            operator && (data?.operators.find((o) => o.badge === operator)?.name ?? operator),
            outputDate !== today && `Output ${rangeText(outputDate, outputDate, today)}`,
          ])}
        >
          {/* One type at a time (no "Semua"): each has its own route. */}
          <FilterSelect
            label="Tipe produk"
            value={productType}
            options={(data?.product_types ?? [productType]).map((type) => ({ value: type, label: typeName(type) }))}
            onChange={(v) => set({ tipe: v === 'SWEATER' ? '' : v })}
          />
          <FilterSelect label="Line" value={line} options={withAll(data?.lines)} onChange={(v) => set({ line: v })} />
          <FilterSelect label="Season" value={season} options={withAll(data?.seasons)} onChange={(v) => set({ season: v })} />
          <FilterSelect label="Account (kanban)" value={account} options={withAll(data?.accounts)} onChange={(v) => set({ account: v })} />
          <FilterSelect
            label="Operator"
            value={operator}
            options={operatorOptions(data?.operators, operator)}
            onChange={(v) => set({ operator: v })}
          />
          {/* A group with a plain title like PeriodFilter's, so it sits level with the selects' labels. */}
          <div role="group" aria-labelledby="realtime-hari" className="grid gap-1">
            <span id="realtime-hari" className="text-body-sm font-semibold text-muted">
              HARI
            </span>
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="date"
                aria-label="HARI dari tanggal"
                value={hariFrom}
                max={hariTo || undefined}
                onChange={(e) => set(hariChange('from', e.target.value, { from: hariFrom, to: hariTo }))}
                className="h-10 rounded-lg border border-line bg-paper px-3 text-body hover:border-blue"
              />
              <span className="text-muted">–</span>
              <input
                type="date"
                aria-label="HARI sampai tanggal"
                value={hariTo}
                min={hariFrom || undefined}
                onChange={(e) => set(hariChange('to', e.target.value, { from: hariFrom, to: hariTo }))}
                className="h-10 rounded-lg border border-line bg-paper px-3 text-body hover:border-blue"
              />
              {!hariToday && (
                <button
                  type="button"
                  onClick={() => set({ hari: '', hari_dari: '', hari_sampai: '' })}
                  className="h-10 rounded-lg px-2 text-body-sm font-semibold text-blue hover:underline"
                >
                  Hari ini
                </button>
              )}
              {!allDays && (
                <button
                  type="button"
                  onClick={() => set({ hari: 'semua', hari_dari: '', hari_sampai: '' })}
                  className="h-10 rounded-lg px-2 text-body-sm font-semibold text-blue hover:underline"
                >
                  Semua tanggal
                </button>
              )}
            </div>
          </div>
          {/* Output per jam's day: receipts at ST5, not the jobs' HARI. */}
          <label className="grid gap-1">
            <span className="text-body-sm font-semibold text-muted">Tanggal output</span>
            <input
              type="date"
              value={outputDate}
              max={today}
              onChange={(e) => set({ tanggal: e.target.value && e.target.value !== today ? e.target.value : '' })}
              className="h-10 rounded-lg border border-line bg-paper px-3 text-body hover:border-blue"
            />
          </label>
        </FilterPanel>

        {problem && (
          <p role="alert" className="rounded-lg bg-red-soft px-4 py-3 font-semibold text-red">
            {problem}
          </p>
        )}
        {!data && !problem && <p className="text-muted">Memuat…</p>}

        {totals && (user || !nothingDue) && (
          <section aria-label="Angka utama" className="grid gap-[0.9375rem]">
            {/* Target and Diterima ST5 show one number each, picked from their title (the user, 2026-12-21:
                "just show 1 data, and user can choose"), with Output per jam's projection. A TV on a read key
                has no Output per jam: both lead the row under it with the kanban's numbers, as before. */}
            {user && (
              <div className="grid gap-[0.9375rem] sm:grid-cols-2 xl:grid-cols-3">
                {targetCard}
                {receivedCard}
                <div className="sm:col-span-2 xl:col-span-1">
                  <ProjectionCard report={hourly} />
                </div>
              </div>
            )}
            {/* The job's way to ST5 in one card (the user, 2026-12-21: "combine these data into one container"). */}
            {!nothingDue && (
              <div className={user ? 'grid' : 'grid gap-[0.9375rem] sm:grid-cols-2 xl:grid-cols-5'}>
                {!user && targetCard}
                <KpiGroup
                  label="Alur job"
                  className={user ? '' : 'sm:col-span-2 xl:col-span-3'}
                  items={[
                    { label: 'Belum mulai', value: pcs(totals.not_started), unit: 'pcs', hint: `${pct(totals.not_started, totals.target)}% dari target kanban` },
                    { label: 'Di line (WIP)', value: pcs(totals.in_line), unit: 'pcs', hint: `${pct(totals.in_line, totals.target)}% dari target kanban` },
                    // Between the line and the warehouse: what the lines sent (Kirim ke ST5), received or not.
                    { label: 'Kirim ke ST5', value: pcs(totals.sent), unit: 'pcs', hint: `${pct(totals.sent, totals.target)}% dari target kanban` },
                  ]}
                />
                {!user && receivedCard}
                {/* No Masalah card (the user, 2026-12-21): the list of problems under Per SO says it. */}
              </div>
            )}
          </section>
        )}

        {nothingDue && (
          <section aria-labelledby="nothing-due" className={`${panel} grid justify-items-center gap-3 px-5 py-12 text-center`}>
            <h2 id="nothing-due" className="font-display text-h2">
              Tidak ada job dengan HARI {hariToday ? 'hari ini' : 'di tanggal ini'}
            </h2>
            <p className="max-w-lg text-body text-muted">
              {line || season || account || operator
                ? 'Filter lain juga masih aktif, jadi job di luar pilihan itu tidak ikut dihitung.'
                : 'HARI adalah hari job harus selesai menurut kanban.'}
            </p>
            <button
              type="button"
              onClick={() => set({ hari: 'semua', hari_dari: '', hari_sampai: '' })}
              className="h-10 rounded-lg border border-blue bg-paper px-5 text-body font-semibold text-blue shadow-sm hover:bg-blue-soft"
            >
              Lihat semua tanggal
            </button>
          </section>
        )}

        {data?.channels && !nothingDue && <ChannelCards channels={data.channels} today={hariToday} />}

        {/* Output per jam (the user, 2026-12-21: one tab with Realtime). A session only: a TV on a read key
            cannot read its reports. */}
        {user && <St5HourlySection report={hourly} date={outputDate} line={line} />}

        {data && !nothingDue && (
          <Card
            className="shrink-0"
            title="Per SO"
            note={
              <FilterSummary
                shown={rows.length}
                total={data.sos.length}
                unit="baris"
                filtered={filtered || found !== sos}
                sorted={sorted}
                onClear={() => {
                  clear()
                  setSearch('')
                }}
              />
            }
            aside={
              <div className="flex w-full max-w-lg items-center justify-end gap-2 sm:w-auto">
                <SearchInput label="Cari di Per SO" value={search} onChange={setSearch} />
                <ExportButton
                  fileName={excelFileName(
                    [
                      'Laporan',
                      'Realtime',
                      typeName(productType),
                      line && `Line ${line}`,
                      season && `Season ${season}`,
                      account && `Account ${account}`,
                      operator && `Operator ${data?.operators.find((o) => o.badge === operator)?.name ?? operator}`,
                      hariText(hariFrom, hariTo),
                      searchWords(query).length ? `cari ${searchWords(query).join(' ')}` : null,
                    ],
                    factoryToday(),
                  )}
                  sheets={() => (data ? realtimeSheets(data, rows) : [])}
                  disabled={!data}
                />
              </div>
            }
          >
            {data.sos.length === 0 ? (
              <p className={`${panelBody} text-muted`}>Tidak ada job untuk filter ini.</p>
            ) : (
              <>
              {/* scroll-mt: another page of rows brings the table's top back below the pinned title bar. */}
              <div ref={paged.top} className="scroll-mt-32 overflow-x-auto">
                <table className="w-full border-collapse text-body-sm">
                  <thead className={panelThead}>
                    <tr className="text-left text-muted">
                      <th className={`${cellX} py-2 font-semibold whitespace-nowrap`}>{title('so', 'SO')}</th>
                      <th className={`${cellX} py-2 font-semibold whitespace-nowrap`}>{title('style', 'Style')}</th>
                      <th className={`${cellX} py-2 font-semibold whitespace-nowrap`}>{title('color', 'Warna')}</th>
                      <th className={`${cellX} py-2 font-semibold whitespace-nowrap`}>{title('size', 'Ukuran')}</th>
                      <th className={`${cellX} py-2 font-semibold whitespace-nowrap`}>{title('line', 'Line')}</th>
                      <th className={`${cellX} py-2 font-semibold whitespace-nowrap`}>{title('account', 'Account')}</th>
                      <th className={`${cellX} py-2 text-right font-semibold`}>Target</th>
                      {stages.map((s) => (
                        <th key={s.process_code} className={`${cellX} py-2 text-right font-semibold whitespace-nowrap`}>
                          {s.label}
                        </th>
                      ))}
                      <th className={`${cellX} py-2 text-right font-semibold`}>%</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.length === 0 && (
                      <tr>
                        <td colSpan={COLUMNS.length + stages.length + 2} className={`${cellX} py-4 text-body text-muted`}>
                          {found.length === 0 ? `Tidak ada SO yang cocok dengan “${query.trim()}”.` : 'Tidak ada baris yang cocok dengan filter.'}
                        </td>
                      </tr>
                    )}
                    {paged.rows.map((so) => (
                      <tr key={soRowKey(so)} className="align-top">
                        <td className={`border-b border-line ${cellX} py-2 font-semibold whitespace-nowrap`}>{so.so_number}</td>
                        <td className={`border-b border-line ${cellX} py-2`}>{so.style || '–'}</td>
                        <td className={`border-b border-line ${cellX} py-2`}>{so.color || '–'}</td>
                        <td className={`border-b border-line ${cellX} py-2 whitespace-nowrap`}>{so.size || '–'}</td>
                        <td className={`border-b border-line ${cellX} py-2 whitespace-nowrap`}>
                          {shownLines(so).join(', ') || '–'}
                          {so.line_moves.map((m) => (
                            <span key={`${m.planned}|${m.actual}`} className="block text-caption text-sun-ink">
                              {moveText(m)}
                            </span>
                          ))}
                        </td>
                        <td className={`border-b border-line ${cellX} py-2 text-muted`}>{so.accounts.join(', ') || '–'}</td>
                        <td className={`border-b border-line ${cellX} py-2 text-right tabular-nums ${rangeBg(so)}`}>{pcs(so.target)}</td>
                        {stages.map((s) => {
                          const done = so.stages[s.process_code] ?? 0
                          return (
                            <td key={s.process_code} className={`border-b border-line ${cellX} py-2 text-right tabular-nums ${rangeBg(so)}`}>
                              {pcs(done)}
                            </td>
                          )
                        })}
                        <td className={`border-b border-line ${cellX} py-2 text-right font-semibold tabular-nums`}>{orZero(so.pct)}%</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {paged.pager}
              </>
            )}
          </Card>
        )}
      </main>
      )}
    </div>
  )
}
