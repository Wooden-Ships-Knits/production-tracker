import { useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { adminApi, type CardOut } from '../../lib/api.ts'
import { normalizeCard } from '../../lib/classify.ts'
import ExportButton from '../../components/ExportButton.tsx'
import { excelFileName, factoryToday, sheet } from '../../lib/excel.ts'
import { Field, FieldAction, Notice, PageHeader, Section } from './ui.tsx'
import { btn, input, tableWrap, td, th } from './styles.ts'
import { panelThead } from '../../components/panel.ts'
import { errorText, useLoad } from './helpers.ts'
import { typeName } from './cardCatalog.ts'
import { Loading } from '../../components/ui/loading.tsx'
import { usePagination } from '../../components/usePagination.tsx'

const EMPTY = { code: '', process_code: '', part: '', product_type: '' }


/** Process cards: the text on each physical card, the process it records, the knit part, and the
 * product type it is only for (SWATCH-QC: swatches; empty: every type). */
export default function CardsPage() {
  const { data, error, reload } = useLoad(() => Promise.all([adminApi.cards(), adminApi.processes(), adminApi.routes()]))
  const [form, setForm] = useState(EMPTY)
  const [message, setMessage] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null)
  const paged = usePagination(data?.[0] ?? [], '', 'kartu')

  if (error) return <Notice tone="error">{error}</Notice>
  if (!data) return <Loading />
  const [cards, processes, routes] = data
  const types = Object.keys(routes)

  const save = async (event: FormEvent) => {
    event.preventDefault()
    try {
      const saved = await adminApi.saveCard({
        code: form.code,
        process_code: form.process_code || processes[0]?.code || '',
        part: form.part.trim() || null,
        product_type: form.product_type || null,
      })
      setMessage({ tone: 'ok', text: `Kartu ${saved.code} disimpan` })
      setForm(EMPTY)
      reload()
    } catch (e) {
      setMessage({ tone: 'error', text: errorText(e) })
    }
  }

  const remove = async (card: CardOut) => {
    if (!window.confirm(`Hapus kartu ${card.code}? Scan kartu ini akan ditolak.`)) return
    try {
      await adminApi.deleteCard(card.code)
      setMessage({ tone: 'ok', text: `Kartu ${card.code} dihapus` })
      reload()
    } catch (e) {
      setMessage({ tone: 'error', text: errorText(e) })
    }
  }

  const preview = form.code ? normalizeCard(form.code) : ''
  return (
    <>
      <PageHeader
        title="Kartu proses"
        intro="Kartu yang di-scan worker setelah MULAI, misalnya RAJUT-BDN DPN. Bagian rajut hanya dicatat; jumlah pcs dihitung per proses. Huruf besar/kecil, spasi di sekitar tanda - dan titik di ujung diabaikan saat membaca kartu."
      />
      <div className="print:hidden">
        {message && (
          <div className="mb-4">
            <Notice tone={message.tone}>{message.text}</Notice>
          </div>
        )}
        <Section
          title="Daftar kartu"
          aside={
            <ExportButton
              fileName={excelFileName(['Kartu proses'], factoryToday())}
              sheets={() => [
                sheet<CardOut>(
                  'Kartu proses',
                  [
                    { header: 'Kartu', value: (card) => card.code },
                    { header: 'Proses', value: (card) => card.process_name },
                    { header: 'Bagian', value: (card) => card.part },
                    {
                      header: 'Untuk produk',
                      value: (card) => (card.product_type ? `Khusus ${typeName(card.product_type)}` : 'Semua'),
                    },
                  ],
                  cards,
                ),
              ]}
              disabled={cards.length === 0}
            />
          }
        >
          <div className={tableWrap}>
            <table className="w-full border-collapse">
              <thead className={panelThead}>
                <tr>
                  <th className={th}>Kartu</th>
                  <th className={th}>Proses</th>
                  <th className={th}>Bagian</th>
                  <th className={th}>Untuk produk</th>
                  <th className={th}>
                    <span className="sr-only">Aksi</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {paged.rows.map((card) => (
                  <tr key={card.code}>
                    <td className={`${td} font-semibold`}>{card.code}</td>
                    <td className={td}>{card.process_name}</td>
                    <td className={`${td} text-muted`}>{card.part ?? '–'}</td>
                    <td className={card.product_type ? `${td} font-semibold` : `${td} text-muted`}>
                      {card.product_type ? `Khusus ${typeName(card.product_type)}` : 'Semua'}
                    </td>
                    <td className={`${td} whitespace-nowrap text-right`}>
                      <span className="inline-flex gap-2">
                        <button
                          type="button"
                          className={btn.small}
                          onClick={() =>
                            setForm({
                              code: card.code,
                              process_code: card.process_code,
                              part: card.part ?? '',
                              product_type: card.product_type ?? '',
                            })
                          }
                        >
                          Ubah
                        </button>
                        <button type="button" className={btn.small} onClick={() => void remove(card)}>
                          Hapus
                        </button>
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {paged.pager}
          </div>
        </Section>

        <Section title="Tambah atau ubah kartu">
          <form onSubmit={save} className="grid max-w-5xl gap-4 sm:grid-cols-[2fr_1fr_1fr_1fr_auto] sm:items-start">
            <Field label="Tulisan di kartu" hint={preview && preview !== form.code ? `Dibaca sebagai ${preview}` : undefined}>
              <input
                className={input}
                value={form.code}
                onChange={(e) => setForm({ ...form, code: e.target.value })}
                placeholder="Contoh: RAJUT-SAKU"
                required
              />
            </Field>
            <Field label="Proses">
              <select
                className={input}
                value={form.process_code}
                onChange={(e) => setForm({ ...form, process_code: e.target.value })}
              >
                {processes.map((p) => (
                  <option key={p.code} value={p.code}>
                    {p.name}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Bagian (opsional)">
              <input
                className={input}
                value={form.part}
                onChange={(e) => setForm({ ...form, part: e.target.value })}
                placeholder="Contoh: Saku"
              />
            </Field>
            <Field label="Untuk produk" hint={form.product_type ? 'Ditolak untuk produk lain' : undefined}>
              <select
                className={input}
                value={form.product_type}
                onChange={(e) => setForm({ ...form, product_type: e.target.value })}
              >
                <option value="">Semua</option>
                {types.map((type) => (
                  <option key={type} value={type}>
                    Khusus {typeName(type)}
                  </option>
                ))}
              </select>
            </Field>
            <FieldAction>
              <button type="submit" className={btn.primary}>
                Simpan kartu
              </button>
            </FieldAction>
          </form>
        </Section>

        <Section title="Cetak kartu">
          <p className="text-body-sm text-muted">
            Kartu proses dicetak bersama kartu MULAI/SELESAI di{' '}
            <Link className="font-semibold text-blue hover:underline" to="/admin/kartu">
              Semua kartu
            </Link>
            , dengan barcode atau sebagai daftar.
          </p>
        </Section>
      </div>
    </>
  )
}
