// The result of the OutputFinal sheet Menu of one factory date (spec
// docs/superpowers/specs/2026-12-14-line-capacity-design.md), under the typed cells on the screen Kapasitas
// line (a Kanban tab from 2026-12-14 until the user's 2026-12-22 ask for its own sidebar entry), where
// Laporan Line joined them (the user, 2026-12-14: "gabungin aja di kanban"):
// the day's Actual, Kapasitas and Variance, receipts of lines outside the list and, for admins, the
// divisors per line and the MINUTE PRODUCE import.
import { useEffect, useEffectEvent, useRef, useState } from 'react'
import {
  capacityApi,
  readApi,
  type CapacityDay,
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
import { longDate, ofLine, oneDigit as one, type SheetColumn } from './capacityColumns.ts'
import { dateFormat } from '../../../lib/intl.ts'

const lineName = (key: string) => (key === '(kosong)' ? 'Tanpa line' : key)
const signed = (n: number) => `${n > 0 ? '+' : ''}${one(n)}`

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

/** The lines of a tandem together: their pieces and capacities added up (null while none has one). */
function together(rows: CapacityRow[]): { actual: number; capacity: number | null; variance: number | null } {
  const actual = rows.reduce((n, r) => n + r.actual, 0)
  const known = rows.filter((r) => r.capacity !== null)
  const capacity = known.length ? known.reduce((n, r) => n + (r.capacity ?? 0), 0) : null
  return { actual, capacity, variance: capacity === null ? null : actual - capacity }
}

/** Actual, Kapasitas and Variance of the day: every line, or the line(s) of the page's Line filter (both
 * lines of a tandem added up). */
export function CapacityTotals({ data, line }: { data: CapacityDay; line?: string }) {
  const rows = ofLine(data.rows, line)
  const of = line === undefined ? data.total : rows.length === 1 ? rows[0] : rows.length ? together(rows) : null
  if (!of) return null
  const variance = of.variance
  const unfilled = rows.filter((r) => !r.filled)
  return (
    <div className="grid shrink-0 gap-[0.9375rem] sm:grid-cols-3">
      <Kpi label="Actual" value={num(Math.round(of.actual))} unit="pcs" hint={longDate(data.date)} />
      <Kpi
        label="Kapasitas"
        value={of.capacity === null ? '–' : one(of.capacity)}
        unit={of.capacity === null ? undefined : 'pcs'}
        hint={
          unfilled.length
            ? line === undefined
              ? `${unfilled.length} line belum diisi: ${unfilled.map((r) => r.line).join(', ')}`
              : 'belum diisi'
            : line === undefined
              ? 'semua line sudah diisi'
              : `line ${rows.map((r) => r.line).join(' + ')}`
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
  )
}

/** Receipts of kanban LINE texts outside the sheet's list: not in any total. */
export function OtherLines({ data }: { data: CapacityDay }) {
  if (data.other_lines.length === 0) return null
  return (
    <Card title="Diterima dari line di luar daftar" className="shrink-0">
      <div className={`${panelBody} grid gap-2`}>
        <p className="text-body-sm text-muted">
          LINE di kanban yang bukan salah satu line di atas: tidak masuk total. Perbaiki LINE di kanban bila salah tulis.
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
  )
}

/** Admin: the divisors per line (an empty cell uses the setting). */
export function DivisorsCard({ data, saved }: { data: CapacityDay; saved: (request: Promise<CapacityDay>) => Promise<void> }) {
  return (
    <Card title="Pembagi per line" className="shrink-0">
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
          await saved(readApi.capacity(data.date))
        }}
      />
      <p className={`${panelBody} border-t border-line text-body-sm text-muted`}>
        Menit satu pcs standar per kelompok (sheet Menu: 212,5; SAMPLE REP 230). Kosongkan sel untuk memakai bawaan
        dari Pengaturan.
      </p>
    </Card>
  )
}

/** Admin: upload sheet MINUTE PRODUCE (the OutputFinal workbook itself is fine) and see how many
 * kanban jobs find their standard minutes, by product code or by style. */
export function MinutesImport({ onImported }: { onImported: () => void }) {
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
      className="shrink-0"
      aside={
        // relative: the hidden file input (sr-only, position absolute) stays inside the button. Without it
        // the input was placed against the page and, at the bottom of Kanban's own scroll box, made the
        // whole window scroll on into an empty page (the user's recording, 2026-12-14).
        <label className="relative inline-flex h-10 cursor-pointer items-center rounded-lg border border-blue bg-paper px-4 font-semibold text-blue shadow-sm hover:bg-blue-soft has-disabled:cursor-not-allowed has-disabled:opacity-50">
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
                  ? dateFormat({ dateStyle: 'medium', timeStyle: 'short' }).format(new Date(status.imported_at))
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

