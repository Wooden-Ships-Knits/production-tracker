// /laporan "Kapasitas line": the OutputFinal sheet Menu of one factory date (spec
// docs/superpowers/specs/2026-12-14-line-capacity-design.md). Per line the manpower and hours typed
// in (light blue, the warehouse and admins), the ST5 receipts and what the server works out (grey):
// capacity, actual, variance, debt. Under it Data HR, QC samples, the line codes and, for admins,
// the divisors per line and the MINUTE PRODUCE import.
import { useEffect, useEffectEvent, useRef, useState } from 'react'
import {
  ApiError,
  capacityApi,
  readApi,
  type CapacityDay,
  type CapacityHrKey,
  type CapacityHrRow,
  type CapacityInputKey,
  type CapacityLine,
  type CapacityLineDivisorKey,
  type CapacityRow,
  type MinutesAdminStatus,
} from '../../../lib/api.ts'
import { num } from '../../../lib/format.ts'
import { Card, Kpi } from '../Card.tsx'
import { panelBody } from '../../../components/panel.ts'
import { Loading } from '../../../components/ui/loading.tsx'
import { toast } from '../../../components/ui/toast-manager.ts'
import SheetGrid from './SheetGrid.tsx'
import { CAPACITY_COLUMNS, EXTRA_TABLES, MENU_GROUPS, type MenuRow, type SheetColumn } from './capacityColumns.ts'

const longDate = (iso: string) =>
  new Date(`${iso}T00:00:00`).toLocaleDateString('id-ID', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  })
const lineName = (key: string) => (key === '(kosong)' ? 'Tanpa line' : key)
const one = (n: number | null) => (n === null ? '–' : n.toLocaleString('id-ID', { maximumFractionDigits: 1 }))
const signed = (n: number) => `${n > 0 ? '+' : ''}${one(n)}`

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

type DivisorRow = CapacityLine
const DIVISOR_COLUMNS: SheetColumn<DivisorRow, CapacityLineDivisorKey>[] = (
  [
    ['divisor', 'Line', 'main'],
    ['nft_divisor', 'Tidak full time', 'not_full_time'],
    ['fin_divisor', 'Finishing', 'finishing'],
    ['sp_divisor', 'Special project', 'special_project'],
    ['rep_divisor', 'Sample rep / dev', 'sample_rep'],
    ['rep_factor', 'Faktor sample rep', 'sample_rep_factor'],
  ] as const
).map(([field, label, used]) => ({
  key: field,
  label,
  group: '',
  input: { field, max: field === 'rep_factor' ? 10 : 10000 },
  // An empty cell uses the setting: shown as the number used, with "bawaan" under it.
  value: (r: DivisorRow) => r[field] ?? r.divisors[used],
  editValue: (r: DivisorRow) => r[field],
  note: (r: DivisorRow) => (r[field] === null ? 'bawaan' : null),
}))

export default function CapacityTab({
  date,
  apiKey,
  tick,
  onAuth,
  canEdit,
  isAdmin,
}: {
  date: string
  apiKey?: string
  tick: number
  onAuth: () => void
  /** Admin and the warehouse account fill the sheet in; everyone else reads it. */
  canEdit: boolean
  isAdmin: boolean
}) {
  const [data, setData] = useState<CapacityDay | null>(null)
  const [loading, setLoading] = useState(true)
  const [problem, setProblem] = useState<string | null>(null)
  const [copying, setCopying] = useState(false)
  // A save in flight: a reload from the stream must not put the old numbers back meanwhile.
  const saving = useRef(0)

  async function load() {
    if (saving.current > 0) return
    setLoading(true)
    try {
      const fresh = await readApi.capacity(date, apiKey)
      if (saving.current === 0) setData(fresh)
      setProblem(null)
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) onAuth()
      else setProblem(e instanceof ApiError ? e.message : 'Server tidak bisa dihubungi. Angka di layar adalah data terakhir.')
    } finally {
      setLoading(false)
    }
  }
  const loadNow = useEffectEvent(() => void load())
  useEffect(() => {
    const first = setTimeout(() => loadNow(), 0)
    return () => clearTimeout(first)
  }, [date, apiKey, tick])

  async function saved(request: Promise<CapacityDay>) {
    saving.current += 1
    try {
      const day = await request
      if (day.date === date) setData(day)
    } finally {
      saving.current -= 1
    }
  }

  async function copyPrevious() {
    setCopying(true)
    try {
      const res = await capacityApi.copyPrevious(date)
      setData(res.day)
      toast.add(
        res.copied.length
          ? {
              title: `Manpower ${res.copied.length} line disalin`,
              description: res.copied.map((c) => `${c.line} dari ${shortDay(c.from)}`).join(', '),
              type: 'success',
            }
          : { title: 'Tidak ada yang disalin', description: 'Semua line sudah diisi, atau belum ada hari sebelumnya.' },
      )
    } catch (e) {
      toast.add({ title: 'Gagal menyalin', description: e instanceof Error ? e.message : undefined, type: 'error' })
    } finally {
      setCopying(false)
    }
  }

  async function exportExcel(from: string) {
    try {
      await readApi.capacityExcel(from, date, apiKey)
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) onAuth()
      else toast.add({ title: 'Export gagal', description: e instanceof Error ? e.message : undefined, type: 'error' })
    }
  }

  if (!data) {
    return (
      <section aria-label="Kapasitas line" className="grid gap-6">
        {problem ? (
          <p role="alert" className="rounded-lg bg-red-soft px-4 py-3 font-semibold text-red">
            {problem}
          </p>
        ) : (
          <div className="rounded-xl border border-line bg-paper px-6 py-10 shadow-md">
            <Loading text="Memuat kapasitas…" className="justify-center" />
          </div>
        )}
      </section>
    )
  }

  const total = data.total
  const variance = total.variance
  const unfilled = data.rows.filter((r) => !r.filled)
  const monthStart = `${date.slice(0, 8)}01`
  return (
    <section aria-label="Kapasitas line" className={`grid min-w-0 gap-6 transition-opacity ${loading ? 'opacity-80' : ''}`}>
      {problem && (
        <p role="alert" className="rounded-lg bg-red-soft px-4 py-3 font-semibold text-red">
          {problem}
        </p>
      )}
      <div className="grid gap-4 sm:grid-cols-3">
        <Kpi label="Actual" value={num(Math.round(total.actual))} unit="pcs" hint={longDate(data.date)} />
        <Kpi
          label="Kapasitas"
          value={total.capacity === null ? '–' : one(total.capacity)}
          unit={total.capacity === null ? undefined : 'pcs'}
          hint={
            unfilled.length
              ? `${unfilled.length} line belum diisi: ${unfilled.map((r) => r.line).join(', ')}`
              : 'semua line sudah diisi'
          }
        />
        <Kpi
          label="Variance"
          value={variance === null ? '–' : signed(variance)}
          unit={variance === null ? undefined : 'pcs'}
          tone={variance === null ? 'ink' : variance >= 0 ? 'kale' : 'sun'}
          hint={variance === null ? 'belum ada kapasitas' : variance >= 0 ? 'di atas kapasitas' : 'di bawah kapasitas'}
        />
      </div>

      <Card
        title={`Kapasitas line ${shortDay(data.date)}`}
        aside={
          <div className="flex flex-wrap items-center gap-2">
            {canEdit && (
              <button
                type="button"
                disabled={copying}
                onClick={() => void copyPrevious()}
                className="inline-flex h-10 items-center rounded-lg bg-blue px-4 font-semibold text-paper shadow-sm hover:bg-blue-hover disabled:opacity-50"
              >
                {copying ? 'Menyalin…' : 'Salin dari hari sebelumnya'}
              </button>
            )}
            <ExcelButton label="Export Excel" onClick={() => exportExcel(date)} />
            {monthStart !== date && (
              <ExcelButton label="Export bulan ini" onClick={() => exportExcel(monthStart)} />
            )}
          </div>
        }
      >
        <SheetGrid<MenuRow & Partial<CapacityRow>, CapacityInputKey>
          label={`Kapasitas line ${longDate(data.date)}`}
          head="Line"
          columns={CAPACITY_COLUMNS}
          groups={MENU_GROUPS}
          rows={data.rows}
          rowKey={(r) => r.line ?? ''}
          rowHead={(r) => <LineHead row={r as CapacityRow} />}
          total={{ head: 'TOTAL', row: total }}
          canEdit={canEdit}
          onSave={(r, field, value) => saved(capacityApi.setCells(date, r.line!, { [field]: value }))}
        />
        <div className={`${panelBody} grid gap-2 border-t border-line text-body-sm text-muted`}>
          <p className="flex flex-wrap items-center gap-x-5 gap-y-1">
            <span className="flex items-center gap-2">
              <span className="size-3 rounded-sm border border-yellow-ink/30 bg-yellow-soft" aria-hidden="true" />
              Kuning: diisi {canEdit ? '(klik, Enter atau ketik angka; Enter / Tab / panah pindah sel)' : 'oleh gudang atau admin'}
            </span>
            <span className="flex items-center gap-2">
              <span className="size-3 rounded-sm border border-line bg-subtle" aria-hidden="true" />
              Abu-abu: otomatis dari scan ST5 atau dihitung
            </span>
          </p>
          <p>
            Kapasitas = pembulatan ke atas (total MP × jam × 60) / {one(data.lines[0]?.divisors.main ?? 212.5)} +
            kapasitas tambahan − debt. Actual = service + SY + WH0 + sample + swatch + output sample rep. Debt =
            variance laporan terakhir line itu (tanpa debt-nya sendiri), kecuali diubah manual.
          </p>
          {total.no_minutes_qty > 0 && (
            <p className="font-semibold text-sun-ink">
              {num(total.no_minutes_qty)} pcs diterima tanpa menit standar (MINUTE PRODUCE): tidak masuk total menit
              dan efisiensi.
            </p>
          )}
        </div>
      </Card>

      {data.other_lines.length > 0 && (
        <Card title="Diterima dari line di luar daftar">
          <div className={`${panelBody} grid gap-2`}>
            <p className="text-body-sm text-muted">
              LINE di kanban yang bukan salah satu line di atas: tidak masuk total. Perbaiki LINE di kanban bila salah
              tulis.
            </p>
            <ul className="flex flex-wrap gap-2">
              {data.other_lines.map((o) => (
                <li key={o.line} className="rounded-lg border border-line bg-snow px-3 py-1.5 font-semibold">
                  {lineName(o.line)} <span className="font-normal text-muted tabular-nums">{num(o.total)} pcs</span>
                </li>
              ))}
            </ul>
          </div>
        </Card>
      )}

      {/* NOT FULL TIME, FINISHING, SPECIAL PROJECT, SAMPLE REP/DEV: tables of their own, as in the sheet. */}
      <div className="grid gap-6 md:grid-cols-2 2xl:grid-cols-4">
        {EXTRA_TABLES.map((t) => (
          <Card key={t.key} title={t.title}>
            <SheetGrid<MenuRow & Partial<CapacityRow>, CapacityInputKey>
              label={`${t.title} per line`}
              head="Line"
              columns={t.columns}
              rows={data.rows}
              rowKey={(r) => r.line ?? ''}
              rowHead={(r) => r.line}
              canEdit={canEdit}
              onSave={(r, field, value) => saved(capacityApi.setCells(date, r.line!, { [field]: value }))}
            />
          </Card>
        ))}
      </div>

      <div className="grid gap-6 xl:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
        <Card title="Data HR">
          <SheetGrid<CapacityHrRow, CapacityHrKey>
            label="Data HR per line"
            head="Line"
            columns={HR_COLUMNS}
            rows={data.hr}
            rowKey={(r) => r.line}
            rowHead={(r) => r.line}
            canEdit={canEdit}
            onSave={(r, field, value) => saved(capacityApi.setHr(r.line, date, { [field]: value }))}
          />
          <p className={`${panelBody} border-t border-line text-body-sm text-muted`}>
            Manpower menurut HR per line. Variance = semua MP yang diisi hari ini (termasuk absen / bantu dan
            kelompok tambahan) dikurangi total HR.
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
            total={{ head: 'TOTAL', row: total }}
            canEdit={canEdit}
            onSave={(r, field, value) => saved(capacityApi.setCells(date, r.line!, { [field]: value }))}
          />
        </Card>
      </div>

      <div className="grid gap-6 xl:grid-cols-2">
        <Card title="Kode line">
          <ul className={`${panelBody} grid grid-cols-2 gap-x-6 gap-y-1 sm:grid-cols-3`}>
            {data.lines.map((l) => (
              <li key={l.code} className="flex gap-2">
                <span className="w-10 font-code text-code font-semibold">{l.short_code ?? '–'}</span>
                <span>{l.code}</span>
              </li>
            ))}
          </ul>
        </Card>
        {isAdmin && (
          <Card title="Pembagi per line">
            <SheetGrid<DivisorRow, CapacityLineDivisorKey>
              label="Pembagi kapasitas per line"
              head="Line"
              columns={DIVISOR_COLUMNS}
              rows={data.lines}
              rowKey={(r) => r.code}
              rowHead={(r) => r.code}
              canEdit
              onSave={async (r, field, value) => {
                await capacityApi.setLine(r.code, { [field]: value })
                await saved(readApi.capacity(date, apiKey))
              }}
            />
            <p className={`${panelBody} border-t border-line text-body-sm text-muted`}>
              Menit satu pcs standar per kelompok (sheet Menu: 212,5; SAMPLE REP 230). Kosongkan sel untuk memakai
              bawaan dari Pengaturan.
            </p>
          </Card>
        )}
      </div>

      {isAdmin && <MinutesImport onImported={() => void load()} />}
      <p className="text-body-sm text-muted">
        Data per {new Date(data.as_of).toLocaleString('id-ID', { dateStyle: 'medium', timeStyle: 'short' })}.
      </p>
    </section>
  )
}

const shortDay = (iso: string) =>
  new Date(`${iso}T00:00:00`).toLocaleDateString('id-ID', { day: 'numeric', month: 'short' })

function LineHead({ row }: { row: CapacityRow }) {
  return (
    <span className="grid">
      <span>
        {row.line}
        {row.short_code && <span className="ml-1.5 font-code text-caption text-muted">{row.short_code}</span>}
      </span>
      {!row.filled && <span className="text-caption font-semibold text-sun-ink">Belum diisi</span>}
    </span>
  )
}

function ExcelButton({ label, onClick }: { label: string; onClick: () => Promise<void> }) {
  const [busy, setBusy] = useState(false)
  return (
    <button
      type="button"
      disabled={busy}
      onClick={() => {
        setBusy(true)
        void onClick().finally(() => setBusy(false))
      }}
      className="inline-flex h-10 shrink-0 items-center gap-2 rounded-lg border border-blue bg-paper px-4 text-body font-semibold text-blue shadow-sm enabled:hover:bg-blue-soft disabled:opacity-50"
    >
      <svg viewBox="0 0 16 16" aria-hidden="true" className="size-4">
        <path
          d="M8 2v8m0 0 3-3m-3 3L5 7M3 12v1.5h10V12"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
      {busy ? 'Mengekspor…' : label}
    </button>
  )
}

/** Admin: upload sheet MINUTE PRODUCE (the OutputFinal workbook itself is fine) and see how many
 * kanban jobs find their standard minutes, by product code or by style. */
function MinutesImport({ onImported }: { onImported: () => void }) {
  const [status, setStatus] = useState<MinutesAdminStatus | null>(null)
  const [busy, setBusy] = useState(false)
  const input = useRef<HTMLInputElement>(null)

  async function refresh() {
    try {
      setStatus(await capacityApi.minutesStatus())
    } catch {
      // shown again on the next load
    }
  }
  const refreshNow = useEffectEvent(() => void refresh())
  useEffect(() => {
    const first = setTimeout(() => refreshNow(), 0)
    return () => clearTimeout(first)
  }, [])

  async function upload(file: File) {
    setBusy(true)
    try {
      const report = await capacityApi.importMinutes(file)
      toast.add({
        title: `${num(report.rows)} baris MINUTE PRODUCE diimpor`,
        description: `${num(report.products.by_code + report.products.by_style)} dari ${num(report.products.total)} produk kanban punya menit standar.`,
        type: 'success',
      })
      await refresh()
      onImported()
    } catch (e) {
      toast.add({ title: 'Import gagal', description: e instanceof Error ? e.message : undefined, type: 'error' })
    } finally {
      setBusy(false)
      if (input.current) input.current.value = ''
    }
  }

  const p = status?.products
  return (
    <Card
      title="Menit standar (MINUTE PRODUCE)"
      aside={
        <label className="inline-flex h-10 cursor-pointer items-center rounded-lg border border-blue bg-paper px-4 font-semibold text-blue shadow-sm hover:bg-blue-soft has-disabled:cursor-not-allowed has-disabled:opacity-50">
          {busy ? 'Mengimpor…' : 'Upload Excel'}
          <input
            ref={input}
            type="file"
            accept=".xlsx,.xlsm"
            className="sr-only"
            disabled={busy}
            onChange={(e) => {
              const file = e.target.files?.[0]
              if (file) void upload(file)
            }}
          />
        </label>
      }
    >
      <div className={`${panelBody} grid gap-2`}>
        <p className="text-body-sm text-muted">
          Sheet MINUTE PRODUCE dari file OutputFinal (.xlsx / .xlsm): menit per proses dan Grand Total per produk.
          Total menit = pcs diterima × Grand Total, dicocokkan dengan product code (kolom novi cc), kalau tidak ada
          dengan style (DESCRIPTION). Upload baru mengganti yang lama.
        </p>
        {!status ? (
          <Loading text="Memuat…" />
        ) : status.rows === 0 ? (
          <p className="font-semibold text-sun-ink">Belum ada menit standar: total menit dan efisiensi masih 0.</p>
        ) : (
          <dl className="grid gap-x-8 gap-y-1 sm:grid-cols-2">
            <div className="flex justify-between gap-4">
              <dt className="text-muted">Baris diimpor</dt>
              <dd className="font-semibold tabular-nums">{num(status.rows)}</dd>
            </div>
            <div className="flex justify-between gap-4">
              <dt className="text-muted">Terakhir</dt>
              <dd>
                {status.imported_at
                  ? new Date(status.imported_at).toLocaleString('id-ID', { dateStyle: 'medium', timeStyle: 'short' })
                  : '–'}
                {status.imported_by && ` · ${status.imported_by}`}
              </dd>
            </div>
            {p && (
              <>
                <div className="flex justify-between gap-4">
                  <dt className="text-muted">Produk cocok lewat product code</dt>
                  <dd className="font-semibold tabular-nums">{num(p.by_code)}</dd>
                </div>
                <div className="flex justify-between gap-4">
                  <dt className="text-muted">Produk cocok lewat style</dt>
                  <dd className="font-semibold tabular-nums">{num(p.by_style)}</dd>
                </div>
                <div className="flex justify-between gap-4">
                  <dt className="text-muted">Produk tanpa menit standar</dt>
                  <dd className={`font-semibold tabular-nums ${p.none ? 'text-sun-ink' : ''}`}>
                    {num(p.none)} dari {num(p.total)}
                  </dd>
                </div>
              </>
            )}
          </dl>
        )}
      </div>
    </Card>
  )
}

