// The Analisis tab's tables as Excel sheets, one builder per panel (spec 2026-12-10-excel-export-design.md).
import type { AnalysisGroup, AnalysisOutput, AnalysisProcess, AnalysisProducts, AnalysisWorkers } from '../../lib/api.ts'
import { sheet, type ExcelSheet } from '../../lib/excel.ts'
import { typeName } from './format.ts'

const dayLabel = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`
const pct = (part: number, whole: number) => (whole ? Math.round((part * 1000) / whole) / 10 : null)

export function trenSheets(data: AnalysisOutput): ExcelSheet[] {
  type Row = AnalysisOutput['rows'][number]
  type Plan = NonNullable<AnalysisOutput['plan']>[number]
  const sheets = [
    sheet<Row>(
      'Pcs per proses per hari',
      [
        { header: 'Proses', value: (r) => r.label },
        ...data.days.map((d, i) => ({ header: dayLabel(d), value: (r: Row) => r.per_day[i] ?? 0, kind: 'number' as const })),
        { header: 'Total', value: (r) => r.total, kind: 'number' },
      ],
      data.rows,
    ),
  ]
  if (data.plan)
    sheets.push(
      sheet<Plan>(
        'Diterima vs rencana',
        [
          { header: 'Tanggal', value: (p) => p.date, kind: 'date' },
          { header: 'Rencana', value: (p) => p.plan, kind: 'number' },
          { header: 'Diterima', value: (p) => p.actual, kind: 'number' },
          { header: 'Rencana kumulatif', value: (p) => p.cum_plan, kind: 'number' },
          { header: 'Diterima kumulatif', value: (p) => p.cum_actual, kind: 'number' },
          { header: 'Selisih kumulatif', value: (p) => p.cum_actual - p.cum_plan, kind: 'number' },
        ],
        data.plan,
      ),
    )
  return sheets
}

export function prosesSheets(processes: AnalysisProcess[]): ExcelSheet[] {
  return [
    sheet<AnalysisProcess>(
      'Per proses',
      [
        { header: 'Proses', value: (p) => p.label },
        { header: 'Pcs selesai', value: (p) => p.pcs, kind: 'number' },
        { header: 'Lot selesai', value: (p) => p.lots, kind: 'number' },
        { header: 'Menit kerja / pcs', value: (p) => p.work_minutes_per_pcs, kind: 'number' },
        { header: 'Median tunggu (jam)', value: (p) => p.wait_hours_median, kind: 'number' },
        { header: 'Job (tunggu)', value: (p) => p.wait_jobs, kind: 'number' },
      ],
      processes,
    ),
  ]
}

const groupSheet = (name: string, label: string, groups: AnalysisGroup[]) =>
  sheet<AnalysisGroup>(
    name,
    [
      { header: label, value: (g) => g.key },
      { header: 'Target', value: (g) => g.target, kind: 'number' },
      { header: 'Belum mulai', value: (g) => g.not_started, kind: 'number' },
      { header: 'Di line', value: (g) => g.in_line, kind: 'number' },
      { header: 'Diterima', value: (g) => g.received, kind: 'number' },
      { header: '% diterima', value: (g) => pct(g.received, g.target), kind: 'number' },
    ],
    groups,
  )

export function barangSheets(data: AnalysisProducts): ExcelSheet[] {
  type So = AnalysisProducts['top_sos'][number]
  return [
    groupSheet('Per style', 'Style', data.by_style),
    groupSheet('Per tipe', 'Tipe', data.by_type.map((g) => ({ ...g, key: typeName(g.key) }))),
    groupSheet('Per account', 'Account', data.by_account),
    sheet<So>(
      'SO tertinggal',
      [
        { header: 'SO', value: (s) => s.so_number },
        { header: 'Target', value: (s) => s.target, kind: 'number' },
        { header: 'Diterima', value: (s) => s.received, kind: 'number' },
        { header: 'Belum diterima', value: (s) => s.left, kind: 'number' },
        { header: '% diterima', value: (s) => pct(s.received, s.target), kind: 'number' },
        { header: 'Mulai dikerjakan', value: (s) => s.first_at, kind: 'datetime' },
      ],
      data.top_sos,
    ),
  ]
}

export function workerSheets(data: AnalysisWorkers): ExcelSheet[] {
  type Lot = AnalysisWorkers['open_lots'][number]
  type Worker = AnalysisWorkers['workers'][number]
  return [
    sheet<Lot>(
      'Sedang dikerjakan',
      [
        { header: 'Worker', value: (l) => l.operator_name ?? l.operator_badge },
        { header: 'ID', value: (l) => l.operator_badge },
        { header: 'Proses', value: (l) => l.process_label },
        { header: 'SO', value: (l) => l.so_number },
        { header: 'Produk', value: (l) => l.product },
        { header: 'Barcode', value: (l) => l.barcode },
        { header: 'Pcs terbuka', value: (l) => l.open_qty, kind: 'number' },
        { header: 'Mulai', value: (l) => l.started_at, kind: 'datetime' },
        { header: 'Tertunda semalam', value: (l) => (l.paused ? 'Ya' : 'Tidak') },
      ],
      data.open_lots,
    ),
    sheet<Worker>(
      'Worker x proses',
      [
        { header: 'Worker', value: (w) => w.name },
        { header: 'ID', value: (w) => w.badge },
        ...data.processes.map((p) => ({ header: p.label, value: (w: Worker) => w.by_process[p.process_code] ?? 0, kind: 'number' as const })),
        { header: 'Total', value: (w) => w.pcs, kind: 'number' },
      ],
      data.workers,
    ),
    sheet<Worker>(
      'Per worker',
      [
        { header: 'Worker', value: (w) => w.name },
        { header: 'ID', value: (w) => w.badge },
        { header: 'Pcs selesai', value: (w) => w.pcs, kind: 'number' },
        { header: 'Lot selesai', value: (w) => w.lots, kind: 'number' },
        { header: 'Jam kerja', value: (w) => w.work_hours, kind: 'number' },
        { header: 'Menit / pcs', value: (w) => w.minutes_per_pcs, kind: 'number' },
      ],
      data.workers,
    ),
  ]
}
