import { useState, type FormEvent } from 'react'
import { adminApi, type OperatorAdmin } from '../../lib/api.ts'
import ExportButton from '../../components/ExportButton.tsx'
import { excelFileName, factoryToday, sheet } from '../../lib/excel.ts'
import { Field, FieldAction, Notice, PageHeader, Section } from './ui.tsx'
import { btn, input, tableEmpty, tableWrap, td, th } from './styles.ts'
import { panelThead } from '../../components/panel.ts'
import { errorText, useLoad } from './helpers.ts'
import { usePagination } from '../../components/usePagination.tsx'

export default function OperatorsPage() {
  const [search, setSearch] = useState('')
  const { data, error, reload } = useLoad(() => adminApi.operators(search || undefined), search)
  const paged = usePagination(data ?? [], search, 'operator')
  const [form, setForm] = useState({ badge_code: '', name: '', nickname: '' })
  const [message, setMessage] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null)

  const create = async (event: FormEvent) => {
    event.preventDefault()
    try {
      await adminApi.createOperator({ badge_code: form.badge_code.trim(), name: form.name.trim(), nickname: form.nickname.trim() || null })
      setMessage({ tone: 'ok', text: `Operator ${form.name.trim()} ditambahkan` })
      setForm({ badge_code: '', name: '', nickname: '' })
      reload()
    } catch (e) {
      setMessage({ tone: 'error', text: errorText(e) })
    }
  }

  return (
    <>
      <PageHeader
        title="Operator"
        intro="Operator masuk di stasiun dengan scan kartu ID Karyawan. Biasanya diisi lewat import sheet EMPLOYE."
      />
      {message && (
        <div className="mb-4">
          <Notice tone={message.tone}>{message.text}</Notice>
        </div>
      )}
      <Section
        title="Daftar operator"
        aside={
          <ExportButton
            fileName={excelFileName(['Operator', search && `cari ${search}`], factoryToday())}
            sheets={() => [
              sheet<OperatorAdmin>(
                'Operator',
                [
                  { header: 'ID Karyawan', value: (op) => op.badge_code },
                  { header: 'Nama', value: (op) => op.name },
                  { header: 'Panggilan', value: (op) => op.nickname },
                  { header: 'Status', value: (op) => (op.active ? 'Aktif' : 'Nonaktif') },
                ],
                data ?? [],
              ),
            ]}
            disabled={!data?.length}
          />
        }
      >
        <div className="mb-4 w-full max-w-sm">
          <Field label="Cari nama atau ID Karyawan">
            <input className={input} value={search} onChange={(e) => setSearch(e.target.value)} />
          </Field>
        </div>
        {error && <Notice tone="error">{error}</Notice>}
        {data && (
          <div className={tableWrap}>
            <table className="w-full border-collapse">
              <thead className={panelThead}>
                <tr>
                  <th className={th}>ID Karyawan</th>
                  <th className={th}>Nama</th>
                  <th className={th}>Panggilan</th>
                  <th className={th}>Status</th>
                  <th className={th}>
                    <span className="sr-only">Aksi</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {paged.rows.map((op) => (
                  <tr key={op.id}>
                    <td className={`${td} tabular-nums`}>{op.badge_code}</td>
                    <td className={`${td} font-semibold`}>{op.name}</td>
                    <td className={td}>{op.nickname ?? '–'}</td>
                    <td className={`${td} ${op.active ? 'text-kale-ink' : 'text-muted'}`}>{op.active ? 'Aktif' : 'Nonaktif'}</td>
                    <td className={`${td} text-right`}>
                      <button
                        type="button"
                        className={btn.small}
                        onClick={() =>
                          void adminApi
                            .updateOperator(op.id, { active: !op.active })
                            .then(reload)
                            .catch((e: unknown) => setMessage({ tone: 'error', text: errorText(e) }))
                        }
                      >
                        {op.active ? 'Nonaktifkan' : 'Aktifkan'}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {data.length === 0 && <p className={tableEmpty}>Belum ada operator. Import sheet EMPLOYE di menu Produk dan import.</p>}
            {paged.pager}
          </div>
        )}
      </Section>
      <Section title="Tambah operator">
        <form onSubmit={(e) => void create(e)} className="grid max-w-3xl gap-4 sm:grid-cols-[1fr_2fr_1fr_auto] sm:items-start">
          <Field label="ID Karyawan">
            <input className={input} value={form.badge_code} inputMode="numeric" pattern="\d{1,6}" required onChange={(e) => setForm({ ...form, badge_code: e.target.value })} />
          </Field>
          <Field label="Nama">
            <input className={input} value={form.name} required onChange={(e) => setForm({ ...form, name: e.target.value })} />
          </Field>
          <Field label="Panggilan">
            <input className={input} value={form.nickname} onChange={(e) => setForm({ ...form, nickname: e.target.value })} />
          </Field>
          <FieldAction>
            <button type="submit" className={btn.primary}>
              Tambah
            </button>
          </FieldAction>
        </form>
      </Section>
    </>
  )
}
