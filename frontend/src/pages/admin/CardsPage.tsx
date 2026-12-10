import { useState, type FormEvent } from 'react'
import { adminApi, type CardOut } from '../../lib/api.ts'
import { normalizeCard } from '../../lib/classify.ts'
import { Barcode, Field, Notice, PageHeader, Section } from './ui.tsx'
import { btn, input, td, th } from './styles.ts'
import { errorText, useLoad } from './helpers.ts'
import { Loading } from '../../components/ui/loading.tsx'

const EMPTY = { code: '', process_code: '', part: '' }

/** Process cards: the text on each physical card, the process it records and the knit part. */
export default function CardsPage() {
  const { data, error, reload } = useLoad(() => Promise.all([adminApi.cards(), adminApi.processes()]))
  const [form, setForm] = useState(EMPTY)
  const [message, setMessage] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null)

  if (error) return <Notice tone="error">{error}</Notice>
  if (!data) return <Loading />
  const [cards, processes] = data

  const save = async (event: FormEvent) => {
    event.preventDefault()
    try {
      const saved = await adminApi.saveCard({
        code: form.code,
        process_code: form.process_code || processes[0]?.code || '',
        part: form.part.trim() || null,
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
        <div className="overflow-x-auto">
          <table className="w-full max-w-4xl border-collapse">
            <thead>
              <tr>
                <th className={th}>Kartu</th>
                <th className={th}>Proses</th>
                <th className={th}>Bagian</th>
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
                  <td className={`${td} whitespace-nowrap text-right`}>
                    <span className="inline-flex gap-2">
                      <button
                        type="button"
                        className={btn.small}
                        onClick={() => setForm({ code: card.code, process_code: card.process_code, part: card.part ?? '' })}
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
          <form onSubmit={save} className="grid max-w-4xl gap-4 sm:grid-cols-[2fr_1fr_1fr_auto] sm:items-end">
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
