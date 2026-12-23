// The tables of Kapasitas line that hold typed cells (yellow, typed in with `edit`), all in the Kanban
// page's tab Kapasitas line: the sheet Menu of a day and its four extra groups, Data HR and QC samples
// (admin and gudang).
import { useState } from 'react'
import {
  capacityApi,
  type CapacityDay,
  type CapacityHrKey,
  type CapacityHrRow,
  type CapacityInputKey,
  type CapacityRow,
} from '../../../lib/api.ts'
import { num } from '../../../lib/format.ts'
import { panelBody } from '../../../components/panel.ts'
import { Card } from '../Card.tsx'
import HrUpload from './HrUpload.tsx'
import SheetGrid from './SheetGrid.tsx'
import {
  CAPACITY_COLUMNS,
  EXTRA_TABLES,
  fillColumns,
  groupsOf,
  longDate,
  oneDigit,
  ofLine,
  type MenuRow,
  type SheetColumn,
} from './capacityColumns.ts'

/** Saves one change: shows the day the server sends back (useCapacityDay `saved`). */
type Saved = (request: Promise<CapacityDay>) => Promise<void>

const HR_COLUMNS: SheetColumn<CapacityHrRow, CapacityHrKey>[] = [
  ...(
    [
      ['rajut', 'Rajut'],
      ['linking', 'Linking'],
      ['finishing', 'Finishing'],
      ['qc_leader', 'QC + leader'],
      ['total', 'Total'],
    ] as const
  ).map(([field, label]) => ({
    key: field,
    label,
    group: '',
    input: { field, max: 1000 },
    value: (r: CapacityHrRow) => r[field],
  })),
  {
    key: 'variance',
    label: 'Variance',
    group: '',
    value: (r) => r.variance,
    note: (r) => (r.variance === null ? null : r.variance === 0 ? 'sesuai' : r.variance > 0 ? 'lebih' : 'kurang'),
  },
  { key: 'mechanic', label: 'Mekanik', group: '', input: { field: 'mechanic', max: 1000 }, value: (r) => r.mechanic },
]

const QC_COLUMNS: SheetColumn<MenuRow, CapacityInputKey>[] = [
  {
    key: 'qc_sample_dev',
    label: 'QC sample dev',
    group: '',
    input: { field: 'qc_sample_dev', max: 100000 },
    value: (r) => r.inputs.qc_sample_dev,
  },
]

function LineHead({ row }: { row: CapacityRow }) {
  return (
    <span className="grid">
      <span>
        {row.line}
        {row.short_code && <span className="ml-1.5 font-code text-caption text-muted">{row.short_code}</span>}
      </span>
      {!row.filled && <span className="text-caption leading-4 font-semibold text-sun-ink">Belum diisi</span>}
    </span>
  )
}

const notEditable = () => Promise.resolve()

/** The sheet Menu of the day, with what the colours mean and the formulas under it: whole to read, only
 * what is filled in (`fillColumns`) with `edit`, so the two screens do not show the same table. No card of its
 * own (each screen has its own around it). A cell is saved on the day on screen (`data.date`). */
export function CapacitySheet({
  data,
  edit,
  line,
  ownLine = false,
}: {
  data: CapacityDay
  edit?: Saved
  /** Only this line's row, without TOTAL, in blocks that fit the screen (a line leader fills in their
   * own line). */
  line?: string
  /** A line leader on their own line: its name and "Belum diisi" are left out (the user, 2026-12-14). */
  ownLine?: boolean
}) {
  const total = data.total
  const rows = ofLine(data.rows, line)
  const columns = edit ? fillColumns(ownLine) : CAPACITY_COLUMNS
  return (
    <>
      <SheetGrid<MenuRow & Partial<CapacityRow>, CapacityInputKey>
        label={`Kapasitas line ${longDate(data.date)}`}
        head="Line"
        columns={columns}
        groups={groupsOf(columns)}
        wrap={line !== undefined}
        fit={edit !== undefined}
        minWidth={edit ? '3.5rem' : undefined}
        rows={rows}
        rowKey={(r) => r.line ?? ''}
        rowHead={ownLine ? undefined : (r) => <LineHead row={r as CapacityRow} />}
        total={line ? undefined : { head: 'TOTAL', row: total }}
        canEdit={edit !== undefined}
        onSave={(r, field, value) =>
          edit ? edit(capacityApi.setCells(data.date, r.line!, { [field]: value })) : notEditable()
        }
      />
      <div className={`${panelBody} grid gap-2 border-t border-line text-body-sm text-muted`}>
        <p className="flex flex-wrap items-center gap-x-5 gap-y-1">
          <span className="flex items-center gap-2">
            <span
              className={`size-3 rounded-sm border ${edit ? 'border-yellow-ink/30 bg-yellow-soft' : 'border-line bg-paper'}`}
              aria-hidden="true"
            />
            {edit
              ? 'Kuning: diisi (klik, Enter atau ketik angka; Enter / Tab / panah pindah sel)'
              : 'Putih: diisi leader line, gudang atau admin di halaman Kanban'}
          </span>
          <span className="flex items-center gap-2">
            <span className="size-3 rounded-sm border border-line bg-subtle" aria-hidden="true" />
            Abu-abu: otomatis dari scan ST5 atau dihitung
          </span>
        </p>
        <p>
          Kapasitas = pembulatan ke atas (total MP × jam × 60) / {oneDigit(data.lines[0]?.divisors.main ?? 212.5)} +
          kapasitas tambahan (tanpa Finishing, yang sudah ada di total MP) − debt.{' '}
          {(!edit || ownLine) && 'Actual = service + SY + WH0 + sample + swatch + output sample rep. '}Debt =
          variance laporan terakhir line itu (tanpa debt-nya sendiri), kecuali diubah manual.
        </p>
        <p>
          Manpower Rajut, Linking, Finishing dan QC + leader terisi dari scan: setiap pekerja dihitung sekali sehari,
          di line dan bagian scan pertamanya hari itu (scan berikutnya di proses lain tidak mengubahnya). Jam kerja
          terisi dari scan juga: rata-rata pekerja itu, dari scan pertamanya (kartu ID atau produk) sampai scan
          PULANG, atau sampai scan terakhirnya bila belum PULANG, dikurangi jam istirahat. Operator yang scan
          PULANG sebelum jam kerja penuh masuk Tidak full time dengan jam kerjanya. Operator yang scan MULAI job
          sample (Account SAMPLE) pindah ke Sample rep / dev sampai scan SELESAI-nya; jam sisanya masuk bagian
          biasanya. Tabel Finishing mengikuti
          kolom Finishing dan Jam kerja Manpower selama tidak diketik.
          {edit &&
            ' Bagian dan jam kerja tiap operator bisa diubah di Detail operator. Angka yang diketik menggantikan semuanya; kosongkan sel untuk kembali ke hasil scan.'}
        </p>
        {!edit && total.no_minutes_qty > 0 && (
          <p className="font-semibold text-sun-ink">
            {num(total.no_minutes_qty)} pcs diterima tanpa menit standar (MINUTE PRODUCE): tidak masuk total menit
            dan efisiensi.
          </p>
        )}
      </div>
    </>
  )
}

/** NOT FULL TIME, FINISHING and SAMPLE REP/DEV: three tables of their own, as in the sheet (EXTRA_TABLES;
 * the user, 2026-12-14; SPECIAL PROJECT left out on 2026-12-23). Their capacity adds to the line's, except Finishing's. MP tersedia
 * and Jam kerja are typed in (`edit`) on the Kanban page (`inPanel`, inside its container: no cards of their
 * own); Finishing's follow Manpower until typed over (the user, 2026-12-22). */
export function ExtraTables({
  data,
  edit,
  line,
  ownLine = false,
  inPanel = false,
}: {
  data: CapacityDay
  edit?: Saved
  line?: string
  ownLine?: boolean
  /** Inside the Kanban page's container: sections divided by lines instead of cards. */
  inPanel?: boolean
}) {
  const rows = ofLine(data.rows, line)
  const tables = EXTRA_TABLES.map((t) => {
    const grid = (
      <SheetGrid<MenuRow & Partial<CapacityRow>, CapacityInputKey>
        label={`${t.title} per line`}
        head="Line"
        columns={t.columns}
        wrap={line !== undefined}
        fit={inPanel}
        rows={rows}
        rowKey={(r) => r.line ?? ''}
        rowHead={ownLine ? undefined : (r) => r.line}
        canEdit={edit !== undefined}
        onSave={(r, field, value) =>
          edit ? edit(capacityApi.setCells(data.date, r.line!, { [field]: value })) : notEditable()
        }
      />
    )
    return inPanel ? (
      <section key={t.key} aria-label={t.title} className="min-w-0 bg-paper">
        <h3 className="px-5 pt-3 pb-2 text-body font-semibold">{t.title}</h3>
        {grid}
      </section>
    ) : (
      <Card key={t.key} title={t.title}>
        {grid}
      </Card>
    )
  })
  return inPanel ? (
    <div className="grid gap-px border-t border-line bg-line md:grid-cols-2 xl:grid-cols-3">{tables}</div>
  ) : (
    <div className="grid gap-[15px] md:grid-cols-2 xl:grid-cols-3">{tables}</div>
  )
}

/** Data HR and QC samples, side by side on a wide screen. `upload` (admin): Upload Data HR in Data HR's header,
 * the HR manpower per line from an Excel file or pasted cells (the user, 2026-12-23). */
export function HrAndQc({ data, edit, upload = false }: { data: CapacityDay; edit?: Saved; upload?: boolean }) {
  const [uploading, setUploading] = useState(false)
  return (
    <div className="grid shrink-0 gap-[15px] xl:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
      {uploading && edit && (
        <HrUpload day={data.date} current={data.hr} edit={edit} onClose={() => setUploading(false)} />
      )}
      <Card
        title="Data HR"
        aside={
          upload &&
          edit && (
            <button
              type="button"
              onClick={(e) => {
                e.currentTarget.blur()
                setUploading(true)
              }}
              className="inline-flex h-10 items-center rounded-lg border border-blue bg-paper px-4 font-semibold text-blue shadow-sm hover:bg-blue-soft"
            >
              Upload Data HR
            </button>
          )
        }
      >
        <SheetGrid<CapacityHrRow, CapacityHrKey>
          label="Data HR per line"
          head="Line"
          columns={HR_COLUMNS}
          rows={data.hr}
          rowKey={(r) => r.line}
          rowHead={(r) => r.line}
          canEdit={edit !== undefined}
          onSave={(r, field, value) =>
            edit ? edit(capacityApi.setHr(r.line, data.date, { [field]: value })) : notEditable()
          }
        />
        <p className={`${panelBody} border-t border-line text-body-sm text-muted`}>
          Manpower menurut HR per line. Variance = semua MP yang diisi hari ini (termasuk absen / bantu dan
          kelompok tambahan selain Finishing) dikurangi total HR.
        </p>
      </Card>
      <Card title="QC samples">
        <SheetGrid<MenuRow & Partial<CapacityRow>, CapacityInputKey>
          label="QC samples per line"
          head="Line"
          columns={QC_COLUMNS}
          rows={data.rows}
          rowKey={(r) => r.line ?? ''}
          rowHead={(r) => r.line}
          total={{ head: 'TOTAL', row: data.total }}
          canEdit={edit !== undefined}
          onSave={(r, field, value) =>
            edit ? edit(capacityApi.setCells(data.date, r.line!, { [field]: value })) : notEditable()
          }
        />
      </Card>
    </div>
  )
}
