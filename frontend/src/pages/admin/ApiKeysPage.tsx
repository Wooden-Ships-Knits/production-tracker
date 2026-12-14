import { useState, type FormEvent } from 'react'
import { adminApi, type ApiKeyOut } from '../../lib/api.ts'
import ExportButton from '../../components/ExportButton.tsx'
import { excelFileName, factoryToday, sheet } from '../../lib/excel.ts'
import { Field, FieldAction, Notice, PageHeader, Section } from './ui.tsx'
import { btn, input, tableWrap, td, th } from './styles.ts'
import { panelThead } from '../../components/panel.ts'
import { errorText, useLoad, when } from './helpers.ts'
import { usePagination } from '../../components/usePagination.tsx'

/** Name, prefix and dates only: a key itself is never in the list, nor in the file. */
const keySheet = (keys: ApiKeyOut[]) =>
  sheet<ApiKeyOut>(
    'API key',
    [
      { header: 'Nama', value: (k) => k.name },
      { header: 'Awalan key', value: (k) => k.key_prefix },
      { header: 'Dibuat', value: (k) => k.created_at, kind: 'datetime' },
      { header: 'Terakhir dipakai', value: (k) => k.last_used_at, kind: 'datetime' },
      { header: 'Dicabut', value: (k) => k.revoked_at, kind: 'datetime' },
    ],
    keys,
  )

export default function ApiKeysPage() {
  const { data, error, reload } = useLoad(() => adminApi.apiKeys())
  const paged = usePagination(data ?? [], '', 'key')
  const [name, setName] = useState('')
  const [created, setCreated] = useState<{ name: string; key: string } | null>(null)
  const [message, setMessage] = useState<string | null>(null)
  const origin = window.location.origin

  const create = async (event: FormEvent) => {
    event.preventDefault()
    try {
      const result = await adminApi.createApiKey(name.trim())
      setCreated({ name: result.name, key: result.key })
      setName('')
      reload()
    } catch (e) {
      setMessage(errorText(e))
    }
  }

  return (
    <>
      <PageHeader
        title="API key"
        intro="Dashboard lain membaca ringkasan lewat /api/v1 dengan header X-API-Key. Satu key per dashboard, supaya bisa dicabut sendiri-sendiri."
      />
      {created && (
        <section className="mb-8 rounded-xl border border-blue bg-paper p-6 shadow-md" aria-live="polite">
          <p className="font-semibold">Key untuk {created.name}. Simpan sekarang: key ini hanya ditampilkan sekali.</p>
          <p className="mt-2 break-all rounded-lg border border-line bg-snow px-4 py-3 font-mono font-medium">{created.key}</p>
          <button type="button" className={`${btn.secondary} mt-3`} onClick={() => void navigator.clipboard?.writeText(created.key)}>
            Salin key
          </button>
          <p className="mt-4 text-muted">Contoh:</p>
          <pre className="mt-1 overflow-x-auto rounded-lg bg-ink p-4 font-mono text-code text-paper">
            {`curl -H "X-API-Key: ${created.key}" \\
  "${origin}/api/v1/summary/collections?product_type=SWEATER&season=F27"`}
          </pre>
          <p className="mt-2 text-muted">
            Daftar endpoint lengkap ada di <a className="font-semibold text-blue underline" href="/api/docs">/api/docs</a>.
          </p>
        </section>
      )}
      {message && (
        <div className="mb-4">
          <Notice tone="error">{message}</Notice>
        </div>
      )}
      {error && <Notice tone="error">{error}</Notice>}
      {data && (
        <>
          <Section
            title="Daftar key"
            aside={
              <ExportButton
                fileName={excelFileName(['API key'], factoryToday())}
                sheets={() => [keySheet(data)]}
                disabled={data.length === 0}
              />
            }
          >
            <div className={tableWrap}>
              <table className="w-full border-collapse">
                <thead className={panelThead}>
                  <tr>
                    <th className={th}>Nama</th>
                    <th className={th}>Awalan key</th>
                    <th className={th}>Dibuat</th>
                    <th className={th}>Terakhir dipakai</th>
                    <th className={th}>
                      <span className="sr-only">Aksi</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {paged.rows.map((k) => (
                    <tr key={k.id} className={k.revoked_at ? 'text-muted' : ''}>
                      <td className={`${td} font-semibold`}>{k.name}</td>
                      <td className={`${td} tabular-nums`}>{k.key_prefix}…</td>
                      <td className={td}>{when(k.created_at)}</td>
                      <td className={td}>{when(k.last_used_at)}</td>
                      <td className={`${td} text-right`}>
                        {k.revoked_at ? (
                          'Dicabut'
                        ) : (
                          <button
                            type="button"
                            className={btn.danger}
                            onClick={() => {
                              if (window.confirm(`Cabut key ${k.name}? Dashboard yang memakainya akan berhenti mendapat data.`))
                                void adminApi.revokeApiKey(k.id).then(reload)
                            }}
                          >
                            Cabut
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {paged.pager}
            </div>
          </Section>
        </>
      )}
      <Section title="Buat key baru">
        <form onSubmit={(e) => void create(e)} className="flex max-w-xl flex-wrap items-start gap-4">
          <div className="min-w-60 flex-1">
            <Field label="Nama dashboard">
              <input className={input} value={name} required onChange={(e) => setName(e.target.value)} placeholder="Contoh: Dashboard PPIC" />
            </Field>
          </div>
          <FieldAction>
            <button type="submit" className={btn.primary}>
              Buat key
            </button>
          </FieldAction>
        </form>
      </Section>
    </>
  )
}
