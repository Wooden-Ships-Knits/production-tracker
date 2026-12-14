import { Link, useSearchParams } from 'react-router-dom'
import { adminApi } from '../../lib/api.ts'
import ExportButton from '../../components/ExportButton.tsx'
import { excelFileName, factoryToday, sheet } from '../../lib/excel.ts'
import { cardGroups, catalogRows, typeName, type CatalogRow } from './cardCatalog.ts'
import { Barcode, Notice, PageHeader, Section } from './ui.tsx'
import { btn, tableWrap, td, th } from './styles.ts'
import { panelThead } from '../../components/panel.ts'
import { useLoad } from './helpers.ts'
import { Loading } from '../../components/ui/loading.tsx'

const COLUMNS: { header: string; value: (row: CatalogRow) => string }[] = [
  { header: 'Kode kartu', value: (r) => r.code },
  { header: 'Jenis', value: (r) => r.kind },
  { header: 'Proses', value: (r) => r.process },
  { header: 'Bagian', value: (r) => r.part },
  { header: 'Untuk produk', value: (r) => r.productType },
]

/** Every card a worker scans (action cards and process cards), with barcodes to print, or as a
 * plain list (?tampilan=daftar). Process cards are added and changed in Kartu proses. */
export default function CardCatalogPage() {
  const { data, error } = useLoad(() => Promise.all([adminApi.cards(), adminApi.processes()]))
  const [params, setParams] = useSearchParams()
  const list = params.get('tampilan') === 'daftar'

  if (error) return <Notice tone="error">{error}</Notice>
  if (!data) return <Loading />
  const groups = cardGroups(...data)
  const rows = catalogRows(groups)

  return (
    <>
      {/* a direct child of the page, so its title stays pinned (PageHeader hides itself in print) */}
      <PageHeader
        title="Semua kartu"
        intro={
          <>
            Kartu yang di-scan worker: kartu perintah dan kartu proses. Cetak, laminasi dan tempel di tiap stasiun.
            Kartu MULAI/SELESAI yang sudah ada di line tetap terbaca (juga CMD-MULAI, CMD-SELESAI, CMD-LOGOUT). Kartu
            proses ditambah dan diubah di <Link className="font-semibold text-blue hover:underline" to="/admin/kartu-proses">Kartu proses</Link>.
          </>
        }
      />
      <div className="print:hidden">
        <div className="mb-6 flex flex-wrap items-center gap-3">
          <div className="flex gap-1 rounded-lg bg-subtle p-1" role="group" aria-label="Tampilan">
            {[
              { value: false, label: 'Dengan barcode' },
              { value: true, label: 'Tanpa barcode' },
            ].map((option) => (
              <button
                key={option.label}
                type="button"
                aria-pressed={option.value === list}
                onClick={() => setParams(option.value ? { tampilan: 'daftar' } : {}, { replace: true })}
                className={`rounded-md px-4 py-1.5 text-body font-semibold ${
                  option.value === list ? 'bg-paper text-ink shadow-sm' : 'text-muted hover:text-ink'
                }`}
              >
                {option.label}
              </button>
            ))}
          </div>
          <button type="button" className={btn.primary} onClick={() => window.print()}>
            Cetak
          </button>
          {list && (
            <ExportButton
              fileName={excelFileName(['Semua kartu'], factoryToday())}
              sheets={() => [sheet<CatalogRow>('Semua kartu', COLUMNS, rows)]}
            />
          )}
        </div>
      </div>

      {list ? (
        <Section title="Daftar kartu">
          <div className={tableWrap}>
            <table className="w-full border-collapse">
              <thead className={panelThead}>
                <tr>
                  {COLUMNS.map((c) => (
                    <th key={c.header} className={th}>
                      {c.header}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.code} className="break-inside-avoid">
                    <td className={`${td} font-semibold`}>{row.code}</td>
                    <td className={td}>{row.kind}</td>
                    <td className={row.kind === 'Perintah' ? `${td} text-muted` : td}>{row.process}</td>
                    <td className={`${td} text-muted`}>{row.part}</td>
                    <td className={row.productType === 'Semua' ? `${td} text-muted` : `${td} font-semibold`}>
                      {row.productType === 'Semua' ? 'Semua' : `Khusus ${row.productType}`}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Section>
      ) : (
        groups.map((group) => (
          <Section key={group.title} title={group.title}>
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 print:grid-cols-3">
              {group.cards.map((card) => (
                <article
                  key={card.code}
                  className="min-w-0 break-inside-avoid rounded-xl border border-line-strong bg-paper p-4 text-center shadow-md"
                >
                  <h3 className="font-display text-h1 break-words">{card.code}</h3>
                  <p className="mt-1 text-body-sm text-muted">
                    {card.title}
                    {card.part ? `, ${card.part}` : ''}
                    {card.productType ? ` · khusus ${typeName(card.productType).toLowerCase()}` : ''}
                  </p>
                  <div className="mt-2 flex justify-center">
                    <Barcode value={card.code} height={card.kind === 'action' ? 80 : 60} />
                  </div>
                </article>
              ))}
            </div>
          </Section>
        ))
      )}
    </>
  )
}
