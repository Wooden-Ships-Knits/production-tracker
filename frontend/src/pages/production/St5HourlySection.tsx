import type { St5Hourly } from '../../lib/api.ts'
import type { St5Report } from './useSt5Hourly.ts'
import ExportButton from '../../components/ExportButton.tsx'
import { panelBody } from '../../components/panel.ts'
import { Loading } from '../../components/ui/loading.tsx'
import { dateFormat } from '../../lib/intl.ts'
import { excelFileName, factoryToday, sheet } from '../../lib/excel.ts'
import { Card } from '../report/Card.tsx'
import St5HourlyChart from './St5HourlyChart.tsx'
import { ProductionProgress, ShipmentTodayCard } from './ProductionToday.tsx'
import { SERIES_COLORS, dayText, hourText, pcs, projectionNote } from './st5Hourly.ts'
import { StatCard } from './StatCard.tsx'

// Output per jam ST5 (the user, 2026-12-18: the infashion-v2 dashboard's cards and chart, from this app's
// data; spec 2026-12-18-st5-hourly-design.md). Part of Laporan produksi › Realtime since 2026-12-21, admin like the page.

const clock = dateFormat({ hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Makassar' })
/** Output per jam's Proyeksi output, next to the Target and Diterima ST5 cards (`HeadlineCards.tsx`). */
export function ProjectionCard({ report }: { report: St5Report }) {
  const data = report.data
  if (!data) return null
  const short = data.projection !== null && data.target_day !== null && data.projection < data.target_day
  return (
    <StatCard name="Proyeksi output" value={pcs(data.projection)} accent="amber" busy={report.busy} ratio={data.projection_ratio} ratioTitle="Proyeksi output ÷ target hari ini">
      <p className={`text-body-sm ${short ? 'font-semibold text-sun-ink' : data.projection !== null ? 'font-semibold text-kale-ink' : 'text-muted'}`}>
        {short ? '↓ ' : data.projection !== null && data.target_day !== null ? '✓ ' : ''}
        {projectionNote(data)}
      </p>
    </StatCard>
  )
}

function hourSheet(data: St5Hourly) {
  return sheet(
    'Output per jam',
    [
      { header: 'Jam', value: (h) => hourText(h) },
      { header: 'Diterima ST5', value: (h) => h.actual, kind: 'number' },
      { header: `Hari kerja sebelumnya${data.previous_day ? ` (${data.previous_day})` : ''}`, value: (h) => h.previous, kind: 'number' },
      { header: 'Selisih', value: (h) => h.change, kind: 'number' },
      { header: `Rata-rata ${data.week_from} – ${data.week_to}`, value: (h) => h.average, kind: 'number' },
    ],
    data.hours,
  )
}

/** Output per jam ST5 inside Realtime (the user, 2026-12-21: "combine the Realtime tab with the Output per jam
 * tab"; its own tab since 2026-12-18): the chart and the two tables under it. Its numbers are the cards above
 * it (`HeadlineCards.tsx`, `ProjectionCard`). */
export default function St5HourlySection({ report, date, line }: { report: St5Report; date: string; line: string }) {
  const today = factoryToday()
  const data = report.data
  const fileName = excelFileName(['Laporan produksi', 'Output per jam ST5', line && `Line ${line}`, date], today)
  const breaks = data?.work_breaks.map(([a, b]) => `${a}–${b}`).join(', ')

  if (report.error) {
    return (
      <p role="alert" className="rounded-lg bg-red-soft px-4 py-3 font-semibold text-red">
        Output per jam: {report.error}
      </p>
    )
  }
  if (!data) return <Loading size="sm" text="Memuat output per jam…" />
  return (
    <div className={report.busy ? 'pointer-events-none grid gap-[0.9375rem] opacity-50 transition-opacity' : 'grid gap-[0.9375rem] transition-opacity'} aria-busy={report.busy}>
      {data.no_capacity.length > 0 && (
        <p className="text-body-sm text-muted">
          Tanpa Kapasitas line (hanya dihitung di Diterima ST5):{' '}
          {data.no_capacity.map((l) => `${l.line} ${pcs(l.received)} pcs`).join(' · ')}
        </p>
      )}
      <Card
        title="Output per jam"
        note={<span className="text-body-sm text-muted">{line ? `Penerimaan ST5 line ${line}` : 'Seluruh penerimaan ST5'}</span>}
        aside={<ExportButton fileName={fileName} sheets={() => [hourSheet(data)]} disabled={data.hours.length === 0} />}
      >
        <div className={`${panelBody} grid gap-3`}>
          <p className="text-body-sm text-muted">
            Penerimaan terakhir {data.last_receipt_at ? `${clock.format(new Date(data.last_receipt_at))} WITA` : '—'} · diperbarui{' '}
            {clock.format(report.at)} WITA
          </p>
          <St5HourlyChart hours={data.hours} breaks={data.work_breaks} label={`Output per jam ST5 ${dayText(data.date)}`} />
          <ul className="flex flex-wrap gap-x-6 gap-y-1 text-body-sm text-muted">
            <li className="flex items-center gap-2">
              <span className="size-3 rounded-sm" style={{ background: SERIES_COLORS.actual }} aria-hidden="true" />
              Aktual · angka dalam pcs{data.today ? ' · * jam berjalan' : ''}
            </li>
            <li>
              <b className="text-kale-ink">↑</b> naik / <b className="text-red">↓</b> turun / = sama · selisih pcs vs{' '}
              {data.previous_day ? `hari kerja sebelumnya (${dayText(data.previous_day)})` : 'hari kerja sebelumnya belum ada'}
            </li>
            <li className="flex items-center gap-2">
              <span className="w-5 border-t-2 border-dashed" style={{ borderColor: SERIES_COLORS.average }} aria-hidden="true" />
              Rata-rata {dayText(data.week_from)} – {dayText(data.week_to)} ({data.week_days} hari kerja) · angka cokelat dibulatkan
              ke atas{data.hours.some((h) => h.average !== null) ? '' : ' · belum ada'}
            </li>
          </ul>
          {/* Under the legend (the user, 2026-12-21): the work day the chart and Target saat ini count with. */}
          <p className="text-body-sm text-muted">
            Jam kerja mulai {data.work_start}
            {breaks ? `, istirahat ${breaks}` : ''}
          </p>
        </div>
      </Card>
      {/* The infashion-v2 dashboard's tables under the chart (the user, 2026-12-18). */}
      <ProductionProgress data={data} line={line} tick={report.at} />
      {data.today && <ShipmentTodayCard line={line} tick={report.at} />}
    </div>
  )
}
