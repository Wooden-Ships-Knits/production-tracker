import { useState, type FormEvent } from 'react'
import { adminApi, type StylePartGroup, type StylePartOut, type StylePartsOut } from '../../lib/api.ts'
import ExportButton from '../../components/ExportButton.tsx'
import { excelFileName, factoryToday, sheet } from '../../lib/excel.ts'
import { Field, FieldAction, Notice, PageHeader, Section } from './ui.tsx'
import { btn, input, tableEmpty, tableWrap, td, th } from './styles.ts'
import { panelThead } from '../../components/panel.ts'
import { errorText, useLoad } from './helpers.ts'
import { typeName } from './cardCatalog.ts'
import { addableParts, filterGroups, partLabel, processChoices } from './styleParts.ts'
import { Loading } from '../../components/ui/loading.tsx'
import { usePagination } from '../../components/usePagination.tsx'

type Message = { tone: 'ok' | 'error'; text: string }

const recomputedText = (n: number) => (n > 0 ? `; ${n} job dihitung ulang` : '')

/** One part as a chip: its name, where it came from or that it was removed, and the action. */
function PartChip({ part, onToggle }: { part: StylePartOut; onToggle: () => void }) {
  return (
    <span className={`inline-flex items-center gap-2 rounded-full border px-3 py-1 text-body-sm ${part.removed ? 'border-line bg-snow' : 'border-line bg-paper'}`}>
      <span className={part.removed ? 'text-muted line-through' : 'font-semibold text-ink'}>{part.part}</span>
      <span className="text-caption text-muted">{partLabel(part)}</span>
      <button type="button" className="text-caption font-semibold text-blue hover:underline" onClick={onToggle}>
        {part.removed ? 'Kembalikan' : 'Buang'}
      </button>
    </span>
  )
}

function AddForm({ data, onSaved, onError }: { data: StylePartsOut; onSaved: (text: string) => void; onError: (text: string) => void }) {
  const types = [...new Set(data.choices.map((c) => c.product_type))]
  const [form, setForm] = useState({ product_type: types[0] ?? '', style: '', process_code: '', part: '' })
  const processes = processChoices(data.choices, form.product_type)
  const processCode = form.process_code || processes[0]?.process_code || ''
  const parts = addableParts(data.choices, data.groups, form.product_type, form.style, processCode)
  const part = parts.includes(form.part) ? form.part : (parts[0] ?? '')

  const save = async (event: FormEvent) => {
    event.preventDefault()
    try {
      const saved = await adminApi.addStylePart({ product_type: form.product_type, style: form.style, process_code: processCode, part })
      onSaved(`Bagian ${part} ditambahkan ke ${saved.group.style}${recomputedText(saved.recomputed)}`)
      setForm({ ...form, part: '' })
    } catch (e) {
      onError(errorText(e))
    }
  }

  return (
    <form onSubmit={(e) => void save(e)} className="grid max-w-5xl gap-4 sm:grid-cols-[1fr_2fr_1fr_1fr_auto] sm:items-start">
      <Field label="Tipe produk">
        <select className={input} value={form.product_type} onChange={(e) => setForm({ ...form, product_type: e.target.value, process_code: '', part: '' })}>
          {types.map((type) => (
            <option key={type} value={type}>
              {typeName(type)}
            </option>
          ))}
        </select>
      </Field>
      <Field label="Style">
        <input
          className={input}
          list="style-parts-styles"
          value={form.style}
          required
          onChange={(e) => setForm({ ...form, style: e.target.value })}
          placeholder="Contoh: MERRY CREW CHUNKY"
        />
        <datalist id="style-parts-styles">
          {data.styles
            .filter((s) => s.product_type === form.product_type)
            .map((s) => (
              <option key={s.style} value={s.style} />
            ))}
        </datalist>
      </Field>
      <Field label="Proses">
        <select className={input} value={processCode} onChange={(e) => setForm({ ...form, process_code: e.target.value, part: '' })}>
          {processes.map((p) => (
            <option key={p.process_code} value={p.process_code}>
              {p.process_name}
            </option>
          ))}
        </select>
      </Field>
      <Field label="Bagian">
        <select className={input} value={part} onChange={(e) => setForm({ ...form, part: e.target.value })} disabled={parts.length === 0}>
          {parts.length === 0 && <option value="">Semua sudah ada</option>}
          {parts.map((p) => (
            <option key={p} value={p}>
              {p}
            </option>
          ))}
        </select>
      </Field>
      <FieldAction>
        <button type="submit" className={btn.primary} disabled={!part || !form.style.trim()}>
          Tambah bagian
        </button>
      </FieldAction>
    </form>
  )
}

/** Parts per style (spec 2026-12-12-style-parts-design.md): learned from part scans, corrected here.
 * A step of a job is finished once every part of its style there is. */
export default function StylePartsPage() {
  const { data, error, reload } = useLoad(() => adminApi.styleParts())
  const [search, setSearch] = useState('')
  const [message, setMessage] = useState<Message | null>(null)

  const toggle = async (group: StylePartGroup, part: StylePartOut) => {
    const removed = !part.removed
    if (removed && !window.confirm(`Buang bagian ${part.part} dari ${group.style} (${group.process_name})? Bagian ini tidak dihitung dan tidak dipelajari lagi.`)) return
    try {
      const saved = await adminApi.setStylePart({
        product_type: group.product_type,
        style: group.style,
        process_code: group.process_code,
        part: part.part,
        removed,
      })
      const verb = removed ? 'dibuang dari' : 'dikembalikan ke'
      setMessage({ tone: 'ok', text: `Bagian ${part.part} ${verb} ${group.style}${recomputedText(saved.recomputed)}` })
      reload()
    } catch (e) {
      setMessage({ tone: 'error', text: errorText(e) })
    }
  }

  const groups = data ? filterGroups(data.groups, search) : []
  const paged = usePagination(groups, search, 'baris')
  return (
    <>
      <PageHeader
        title="Bagian per style"
        intro="Bagian yang dimiliki sebuah style di tiap proses, misalnya badan depan, badan belakang dan lengan di KNIT. Dipelajari dari scan kartu ber-bagian; tahap sebuah job baru selesai bila semua bagian style-nya selesai. Buang bagian yang bukan milik style itu (misalnya kartu SWOTCH ter-scan untuk sweater): bagian yang dibuang tidak dihitung dan tidak dipelajari lagi."
      />
      {message && (
        <div className="mb-4">
          <Notice tone={message.tone}>{message.text}</Notice>
        </div>
      )}
      {error && <Notice tone="error">{error}</Notice>}
      {!data && !error && <Loading />}
      {data && (
        <>
          <Section
            title="Daftar bagian"
            aside={
              <ExportButton
                fileName={excelFileName(['Bagian per style', search && `cari ${search}`], factoryToday())}
                sheets={() => [
                  sheet<{ group: StylePartGroup; part: StylePartOut }>(
                    'Bagian per style',
                    [
                      { header: 'Tipe produk', value: (r) => typeName(r.group.product_type) },
                      { header: 'Style', value: (r) => r.group.style },
                      { header: 'Proses', value: (r) => r.group.process_name },
                      { header: 'Bagian', value: (r) => r.part.part },
                      { header: 'Asal', value: (r) => (r.part.source === 'admin' ? 'Admin' : 'Dipelajari') },
                      { header: 'Status', value: (r) => (r.part.removed ? 'Dibuang' : 'Dihitung') },
                    ],
                    groups.flatMap((group) => group.parts.map((part) => ({ group, part }))),
                  ),
                ]}
                disabled={groups.length === 0}
              />
            }
          >
            <div className="mb-4 w-full max-w-sm">
              <Field label="Cari style, tipe produk atau proses">
                <input className={input} value={search} onChange={(e) => setSearch(e.target.value)} />
              </Field>
            </div>
            <div className={tableWrap}>
              <table className="w-full border-collapse">
                <thead className={panelThead}>
                  <tr>
                    <th className={th}>Tipe produk</th>
                    <th className={th}>Style</th>
                    <th className={th}>Proses</th>
                    <th className={`${th} text-right`}>Job</th>
                    <th className={th}>Bagian</th>
                  </tr>
                </thead>
                <tbody>
                  {paged.rows.map((group) => (
                    <tr key={`${group.product_type}|${group.style}|${group.process_code}`}>
                      <td className={td}>{typeName(group.product_type)}</td>
                      <td className={`${td} font-semibold`}>{group.style}</td>
                      <td className={td}>{group.process_name}</td>
                      <td className={`${td} text-right tabular-nums`}>{group.jobs}</td>
                      <td className={td}>
                        <span className="flex flex-wrap gap-2">
                          {group.parts.map((part) => (
                            <PartChip key={part.part} part={part} onToggle={() => void toggle(group, part)} />
                          ))}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {groups.length === 0 && (
                <p className={tableEmpty}>
                  {data.groups.length === 0 ? 'Belum ada bagian. Bagian dipelajari saat kartu ber-bagian di-scan, atau tambahkan di bawah.' : 'Tidak ada style yang cocok.'}
                </p>
              )}
              {paged.pager}
            </div>
          </Section>
          <Section title="Tambah bagian" intro="Untuk style mana pun, juga yang belum pernah di-scan. Bagian dipilih dari kartu proses itu; bagian yang pernah dibuang bisa ditambahkan lagi.">
            <AddForm
              data={data}
              onSaved={(text) => {
                setMessage({ tone: 'ok', text })
                reload()
              }}
              onError={(text) => setMessage({ tone: 'error', text })}
            />
          </Section>
        </>
      )}
    </>
  )
}
