import { useState, type FormEvent } from 'react'
import { adminApi, type CardOut } from '../../lib/api.ts'
import { normalizeCard } from '../../lib/classify.ts'
import ExportButton from '../../components/ExportButton.tsx'
import { excelFileName, factoryToday, sheet } from '../../lib/excel.ts'
import { Barcode, Field, Notice, PageHeader, Section } from './ui.tsx'
import { btn, input, td, th } from './styles.ts'
import { errorText, useLoad } from './helpers.ts'
import { Loading } from '../../components/ui/loading.tsx'

const EMPTY = { code: '', process_code: '', part: '', product_type: '' }

/** 'SWATCH' -> 'Swatch': the product type as the screens write it. */
const typeName = (type: string) => type.charAt(0) + type.slice(1).toLowerCase()

/** Process cards: the text on each physical card, the process it records, the knit part, and the
 * product type it is only for (SWATCH-QC: swatches; empty: every type). */
export default function CardsPage() {
  const { data, error, reload } = useLoad(() => Promise.all([adminApi.cards(), adminApi.processes(), adminApi.routes()]))
  const [form, setForm] = useState(EMPTY)
  const [message, setMessage] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null)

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
        <div className="mb-3 flex max-w-4xl justify-end">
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
        </div>
        <div className="overflow-x-auto">
          <table className="w-full max-w-4xl border-collapse">
            <thead>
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
              {cards.map((card) => (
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
        </div>

        <Section title="Tambah atau ubah kartu">
          <form onSubmit={save} className="grid max-w-5xl gap-4 sm:grid-cols-[2fr_1fr_1fr_1fr_auto] sm:items-end">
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
            <button type="submit" className={btn.primary}>
              Simpan kartu
            </button>
          </form>
        </Section>

        <Section title="Cetak kartu" intro="Untuk kartu yang hilang atau kartu baru. Satu halaman berisi beberapa kartu.">
          <button type="button" className={btn.secondary} onClick={() => window.print()}>
            Cetak semua kartu
          </button>
        </Section>
      </div>

      <div className="hidden gap-4 print:grid print:grid-cols-3">
        {cards.map((card) => (
          <article key={card.code} className="break-inside-avoid rounded-xl border border-line-strong bg-paper p-4 text-center shadow-md">
            <h2 className="font-display text-h1">{card.code}</h2>
            <p className="text-muted">
              {card.process_name}
              {card.part ? `, ${card.part}` : ''}
              {card.product_type ? ` · khusus ${typeName(card.product_type).toLowerCase()}` : ''}
            </p>
            <div className="mt-2 flex justify-center">
              <Barcode value={card.code} height={60} />
            </div>
          </article>
        ))}
      </div>
    </>
  )
}
