import { useState, type FormEvent, type ReactNode } from 'react'
import { adminApi, type ImportReport, type InitialStatusReport, type ItemRow, type SoRepReport } from '../../lib/api.ts'
import ExportButton from '../../components/ExportButton.tsx'
import { excelFileName, factoryToday, sheet } from '../../lib/excel.ts'
import { Field, Notice, PageHeader, Section } from './ui.tsx'
import { btn, fileInput, input, tableWrap, td, th } from './styles.ts'
import { panelThead } from '../../components/panel.ts'
import { errorText, useLoad } from './helpers.ts'
import { Pagination } from '../../components/Pagination.tsx'
import { DEFAULT_PAGE_SIZE } from '../../lib/pagination.ts'
import { idNumber } from '../../lib/intl.ts'
import { stagePills, stagesText } from '../../lib/stages.ts'
import JobStages from '../../components/JobStages.tsx'

/** The most rows the products list sends in one page (the export asks page by page). */
const EXPORT_PAGE = 500

const STATUS_LABEL: Record<string, string> = {
  queue: 'Belum mulai',
  wip: 'Sedang diproses',
  partial: 'Diterima gudang sebagian',
  done: 'Selesai',
}

/** Export's Posisi: "Antri linking 3, Diterima ST5 2"; a product without a route keeps its old status text. */
const positionText = (p: ItemRow) => stagesText(stagePills(p.stages, { received: p.received_qty })) || p.status_text

/** Every product of the search and status filter, not only the page on screen. */
async function allProducts(search: string | null, status: string | null): Promise<ItemRow[]> {
  const rows: ItemRow[] = []
  for (;;) {
    const page = await adminApi.products({ search, status, limit: EXPORT_PAGE, offset: rows.length })
    rows.push(...page.rows)
    if (page.rows.length === 0 || rows.length >= page.total) return rows
  }
}

async function productSheets(search: string | null, status: string | null) {
  const rows = await allProducts(search, status)
  return [
    sheet<ItemRow>(
      'Daftar produk',
      [
        { header: 'Barcode', value: (p) => p.barcode },
        { header: 'Style', value: (p) => p.style },
        { header: 'Warna', value: (p) => p.color },
        { header: 'Ukuran', value: (p) => p.size },
        { header: 'SO', value: (p) => p.so_number },
        { header: 'Koleksi', value: (p) => [p.season, p.collection].filter(Boolean).join(' ') },
        { header: 'Kanal', value: (p) => p.channel },
        { header: 'Qty', value: (p) => p.qty, kind: 'number' },
        { header: 'Diterima gudang', value: (p) => p.received_qty, kind: 'number' },
        // Where its pieces are (the user, 2026-12-23), as Status Barang; no route: the old status text.
        { header: 'Posisi', value: (p) => positionText(p) },
      ],
      rows,
    ),
  ]
}

function ImportForm<T>({
  accept,
  run,
  describe,
  extra,
  label,
}: {
  accept: string
  run: (file: File) => Promise<T>
  describe: (report: T) => string[]
  extra?: ReactNode
  label: string
}) {
  const [file, setFile] = useState<File | null>(null)
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<{ tone: 'ok' | 'error'; lines: string[] } | null>(null)
  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (!file) return
    setBusy(true)
    try {
      setResult({ tone: 'ok', lines: describe(await run(file)) })
    } catch (e) {
      setResult({ tone: 'error', lines: [errorText(e)] })
    } finally {
      setBusy(false)
    }
  }
  return (
    <form onSubmit={submit} className="grid max-w-3xl gap-4">
      {/* Top-aligned: a hint under the extra field must not lift its box above the File box. */}
      <div className="grid gap-4 sm:grid-cols-[2fr_1fr] sm:items-start">
        <Field label="File">
          <input type="file" accept={accept} className={fileInput} onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
        </Field>
        {extra}
      </div>
      <div>
        <button type="submit" className={btn.primary} disabled={!file || busy}>
          {busy ? 'Mengimpor…' : label}
        </button>
      </div>
      {result && (
        <Notice tone={result.tone}>
          {result.lines.map((line) => (
            <span key={line} className="block">
              {line}
            </span>
          ))}
        </Notice>
      )}
    </form>
  )
}

function describeProducts(r: ImportReport): string[] {
  const lines: string[] = []
  if (r.products) {
    lines.push(`Produk: ${r.products.inserted} baru, ${r.products.updated} diperbarui, ${r.products.skipped} dilewati.`)
    if (r.products.duplicates) lines.push(`${r.products.duplicates} barcode muncul lebih dari sekali; baris terakhir yang dipakai.`)
    const unknown = Object.entries(r.products.unknown_lines)
    if (unknown.length)
      lines.push(`LINE tidak dikenal (produk tanpa line): ${unknown.map(([k, n]) => `${k} (${n})`).join(', ')}.`)
    if (r.products.no_target) lines.push(`${r.products.no_target} barcode tanpa HARI: tidak masuk target harian.`)
    if (r.products.unreadable_dates)
      lines.push(`${r.products.unreadable_dates} isi KANBAN/HARI bukan tanggal yang terbaca; cek format tanggalnya.`)
  }
  if (r.operators) lines.push(`Operator: ${r.operators.inserted} baru, ${r.operators.updated} diperbarui.`)
  return lines
}

function describeReps(r: SoRepReport): string[] {
  const lines = [`${r.rows} SO dibaca, ${r.products_updated} produk mendapat nama rep.`]
  if (r.unknown_so.length) lines.push(`SO tidak ditemukan: ${r.unknown_so.join(', ')}.`)
  return lines
}

function describeStatus(r: InitialStatusReport): string[] {
  return [
    `${r.applied} produk diberi status awal.`,
    ...r.skipped.map((s) => `Baris ${s.row} (${s.barcode}) dilewati: ${s.reason}.`),
  ]
}

function ProductList() {
  const [search, setSearch] = useState('')
  const [status, setStatus] = useState('')
  // Paged on the server (every product would be too many to send): `page` of `size` rows.
  const [page, setPage] = useState(0)
  const [size, setSize] = useState(DEFAULT_PAGE_SIZE)
  const query = { search: search || null, status: status || null, limit: size, offset: page * size }
  const { data, error } = useLoad(() => adminApi.products(query), JSON.stringify(query))
  return (
    <Section
      title="Daftar produk"
      aside={
        data && (
          <ExportButton
            fileName={excelFileName(
              ['Daftar produk', search && `cari ${search}`, status && STATUS_LABEL[status]],
              factoryToday(),
            )}
            sheets={() => productSheets(search || null, status || null)}
            disabled={data.total === 0}
          />
        )
      }
    >
      <div className="mb-4 grid max-w-3xl gap-4 sm:grid-cols-[2fr_1fr]">
        <Field label="Cari barcode, style, warna atau SO">
          <input
            className={input}
            value={search}
            onChange={(e) => {
              setSearch(e.target.value)
              setPage(0)
            }}
          />
        </Field>
        <Field label="Status">
          <select
            className={input}
            value={status}
            onChange={(e) => {
              setStatus(e.target.value)
              setPage(0)
            }}
          >
            <option value="">Semua</option>
            {Object.entries(STATUS_LABEL).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </Field>
      </div>
      {error && <Notice tone="error">{error}</Notice>}
      {data && (
        <>
          <p className="mb-3 text-muted">{idNumber(data.total)} produk</p>
          <div className={tableWrap}>
            <table className="w-full border-collapse">
              <thead className={panelThead}>
                <tr>
                  <th className={th}>Barcode</th>
                  <th className={th}>Style</th>
                  <th className={th}>Warna</th>
                  <th className={th}>Ukuran</th>
                  <th className={th}>SO</th>
                  <th className={th}>Koleksi</th>
                  <th className={th}>Kanal</th>
                  <th className={th}>Posisi</th>
                </tr>
              </thead>
              <tbody>
                {data.rows.map((p) => (
                  <tr key={p.barcode}>
                    <td className={`${td} tabular-nums`}>{p.barcode}</td>
                    <td className={td}>{p.style}</td>
                    <td className={td}>{p.color}</td>
                    <td className={td}>{p.size ?? '–'}</td>
                    <td className={`${td} whitespace-nowrap`}>{p.so_number}</td>
                    <td className={td}>{[p.season, p.collection].filter(Boolean).join(' ')}</td>
                    <td className={td}>{p.channel ?? '–'}</td>
                    {/* Where its pieces are, "Antri linking 3", with what ST5 received (the user, 2026-12-23). */}
                    <td className={td}>
                      <JobStages
                        stages={p.stages}
                        received={p.received_qty}
                        align="start"
                        fallback={<span className="whitespace-nowrap font-semibold">{p.status_text}</span>}
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="-mx-5 -mb-4">
            <Pagination
              page={page}
              size={size}
              total={data.total}
              unit="produk"
              onPage={setPage}
              onSize={(to) => {
                setPage(Math.floor((page * size) / to))
                setSize(to)
              }}
            />
          </div>
        </>
      )}
    </Section>
  )
}

export default function ProductsPage() {
  const [prefix, setPrefix] = useState('')
  return (
    <>
      <PageHeader title="Produk dan import" intro="Produk diambil dari file Excel yang sudah dipakai sekarang, tanpa diketik ulang." />
      <Section
        title="Import produk dari Excel"
        intro="Upload file kerja line (.xlsm/.xlsx). Sheet DATABARANG menjadi produk dengan GENERATE CODE sebagai barcode (ACCOUNT menjadi kanal SY / Wholesale, KANBAN menjadi tanggal kanban); sheet EMPLOYE menjadi operator, POSITION-nya menjadi bagian operator di Kapasitas line. CSV dengan kolom template juga bisa."
      >
        <ImportForm
          accept=".xlsx,.xlsm,.csv"
          run={(file) => adminApi.importProducts(file, prefix)}
          describe={describeProducts}
          label="Import produk"
          extra={
            <Field label="Hanya Product Family" hint="Contoh F27. Kosongkan untuk semua.">
              <input className={input} value={prefix} onChange={(e) => setPrefix(e.target.value)} placeholder="F27" />
            </Field>
          }
        />
      </Section>
      <Section title="SO ke rep" intro="CSV dengan kolom so_number,rep_name. Dipakai untuk ringkasan per rep.">
        <ImportForm accept=".csv" run={adminApi.importSoReps} describe={describeReps} label="Import SO ke rep" />
      </Section>
      <Section
        title="Status awal"
        intro="CSV dengan kolom barcode,process_code,action,qty untuk produk yang sudah di tengah proses saat scanning dimulai, supaya tidak terhitung antre. qty kosong = semua pcs."
      >
        <ImportForm accept=".csv" run={adminApi.importInitialStatus} describe={describeStatus} label="Import status awal" />
      </Section>
      <ProductList />
    </>
  )
}
