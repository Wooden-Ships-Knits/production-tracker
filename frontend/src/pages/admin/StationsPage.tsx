import { useState, type FormEvent } from 'react'
import { adminApi, type AdminStation } from '../../lib/api.ts'
import { Barcode, Field, Notice, PageHeader, Section } from './ui.tsx'
import { btn, input, td, th } from './styles.ts'
import { errorText, useLoad, when } from './helpers.ts'

function status(s: AdminStation): { text: string; className: string } {
  if (!s.active) return { text: 'Nonaktif', className: 'text-muted' }
  if (s.online) return { text: '● Online', className: 'text-kale' }
  if (s.pairing_pending) return { text: 'Menunggu pairing', className: 'text-blue' }
  if (s.paired) return { text: '● Offline', className: 'text-red' }
  return { text: 'Belum dipasang', className: 'text-muted' }
}

export default function StationsPage() {
  const { data, error, reload } = useLoad(() =>
    Promise.all([adminApi.stations(), adminApi.lines(), adminApi.processes()]),
  )
  const [pairing, setPairing] = useState<{ station: AdminStation; code: string; expires_at: string } | null>(null)
  const [message, setMessage] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null)
  const [form, setForm] = useState({ name: '', line_id: '', process_code: '' })

  const act = async (work: () => Promise<unknown>, done: string) => {
    try {
      await work()
      setMessage({ tone: 'ok', text: done })
      reload()
    } catch (e) {
      setMessage({ tone: 'error', text: errorText(e) })
    }
  }

  const create = (event: FormEvent) => {
    event.preventDefault()
    const [, lines, processes] = data ?? [[], [], []]
    const lineId = Number(form.line_id || lines[0]?.id)
    const process = form.process_code || processes[0]?.code || ''
    void act(
      () => adminApi.createStation({ line_id: lineId, process_code: process, name: form.name.trim() }),
      `Stasiun ${form.name.trim()} ditambahkan`,
    ).then(() => setForm({ name: '', line_id: '', process_code: '' }))
  }

  if (error) return <Notice tone="error">{error}</Notice>
  if (!data) return <p className="text-muted">Memuat…</p>
  const [stations, lines, processes] = data

  return (
    <>
      <PageHeader
        title="Stasiun"
        intro="Setiap perangkat scan dipasangkan ke satu stasiun. Satu stasiun mencatat satu proses."
      />
      {message && (
        <div className="mb-4">
          <Notice tone={message.tone}>{message.text}</Notice>
        </div>
      )}
      {pairing && (
        <section className="mb-8 flex flex-wrap items-center gap-8 rounded-xl border-2 border-navy bg-paper p-6" aria-live="polite">
          <div>
            <p className="text-lg text-muted">Kode pairing untuk stasiun {pairing.station.name}</p>
            <p className="font-display text-7xl font-bold tracking-[0.2em] tabular-nums">{pairing.code}</p>
            <p className="mt-1 text-muted">
              Berlaku sampai {new Date(pairing.expires_at).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })}. Di
              perangkat stasiun, buka /scan lalu ketik atau scan kode ini.
            </p>
          </div>
          <Barcode value={pairing.code} height={80} />
          <button type="button" className={btn.secondary} onClick={() => setPairing(null)}>
            Tutup
          </button>
        </section>
      )}
      <div className="overflow-x-auto">
        <table className="w-full border-collapse">
          <thead>
            <tr>
              <th className={th}>Stasiun</th>
              <th className={th}>Line</th>
              <th className={th}>Proses</th>
              <th className={th}>Status</th>
              <th className={th}>Terakhir terlihat</th>
              <th className={th}>
                <span className="sr-only">Aksi</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {stations.map((s) => {
              const st = status(s)
              return (
                <tr key={s.id}>
                  <td className={`${td} font-semibold`}>{s.name}</td>
                  <td className={td}>{s.line_code}</td>
                  <td className={td}>
                    <select
                      className="rounded-md border border-line bg-paper px-2 py-1"
                      value={s.process_code}
                      aria-label={`Proses stasiun ${s.name}`}
                      onChange={(e) =>
                        void act(
                          () => adminApi.updateStation(s.id, { process_code: e.target.value }),
                          `Proses stasiun ${s.name} diubah`,
                        )
                      }
                    >
                      {processes.map((p) => (
                        <option key={p.code} value={p.code}>
                          {p.name}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td className={`${td} font-semibold ${st.className}`}>{st.text}</td>
                  <td className={`${td} text-muted`}>{when(s.last_seen_at)}</td>
                  <td className={`${td} whitespace-nowrap text-right`}>
                    <span className="inline-flex gap-2">
                      <button
                        type="button"
                        className={btn.small}
                        disabled={!s.active}
                        onClick={() =>
                          void adminApi
                            .pairingCode(s.id)
                            .then((code) => {
                              setPairing({ station: s, ...code })
                              reload()
                            })
                            .catch((e: unknown) => setMessage({ tone: 'error', text: errorText(e) }))
                        }
                      >
                        Buat kode pairing
                      </button>
                      {s.paired && (
                        <button
                          type="button"
                          className={btn.small}
                          onClick={() => {
                            if (window.confirm(`Cabut perangkat dari stasiun ${s.name}? Perangkat itu harus dipasangkan ulang.`))
                              void act(() => adminApi.unpair(s.id), `Perangkat dicabut dari ${s.name}`)
                          }}
                        >
                          Cabut perangkat
                        </button>
                      )}
                      <button
                        type="button"
                        className={btn.small}
                        onClick={() =>
                          void act(
                            () => adminApi.updateStation(s.id, { active: !s.active }),
                            s.active ? `${s.name} dinonaktifkan` : `${s.name} diaktifkan`,
                          )
                        }
                      >
                        {s.active ? 'Nonaktifkan' : 'Aktifkan'}
                      </button>
                    </span>
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>

      <Section title="Tambah stasiun">
        <form onSubmit={create} className="grid max-w-3xl gap-4 sm:grid-cols-[2fr_1fr_1fr_auto] sm:items-end">
          <Field label="Nama stasiun">
            <input
              className={input}
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              placeholder="Contoh: RAJUT 2"
              required
            />
          </Field>
          <Field label="Line">
            <select className={input} value={form.line_id} onChange={(e) => setForm({ ...form, line_id: e.target.value })}>
              {lines.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.code}
                </option>
              ))}
            </select>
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
          <button type="submit" className={btn.primary}>
            Tambah stasiun
          </button>
        </form>
      </Section>
    </>
  )
}
