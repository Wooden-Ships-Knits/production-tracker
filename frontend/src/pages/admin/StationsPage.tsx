import { useState, type FormEvent } from 'react'
import { adminApi, type Action, type AdminStation } from '../../lib/api.ts'
import { Field, Notice, PageHeader, Section } from './ui.tsx'
import { btn, input, td, th } from './styles.ts'
import { errorText, useLoad, when } from './helpers.ts'
import ExportButton from '../../components/ExportButton.tsx'
import { excelFileName, factoryToday, sheet } from '../../lib/excel.ts'
import { Loading } from '../../components/ui/loading.tsx'

function status(s: AdminStation): { text: string; className: string } {
  if (!s.active) return { text: 'Nonaktif', className: 'text-muted' }
  if (s.online)
    return { text: s.device_count > 1 ? `● Online, ${s.device_count} perangkat` : '● Online', className: 'text-kale-ink' }
  if (s.paired) return { text: '● Offline', className: 'text-red' }
  return { text: 'Belum ada perangkat', className: 'text-muted' }
}

/** The stations as the table shows them (the status in words, without the dot). */
const stationSheet = (stations: AdminStation[]) =>
  sheet<AdminStation>(
    'Stasiun',
    [
      { header: 'Stasiun', value: (s) => s.name },
      { header: 'Line', value: (s) => s.line_code },
      { header: 'Proses bawaan', value: (s) => s.process_name ?? 'Tanpa (wajib kartu)' },
      { header: 'Aksi tetap', value: (s) => s.default_action ?? 'Bebas' },
      { header: 'Status', value: (s) => status(s).text.replace(/^● /, '') },
      { header: 'Terakhir terlihat', value: (s) => s.last_seen_at, kind: 'datetime' },
    ],
    stations,
  )

export default function StationsPage() {
  const { data, error, reload } = useLoad(() =>
    Promise.all([adminApi.stations(), adminApi.lines(), adminApi.processes()]),
  )
  const [message, setMessage] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null)
  const [form, setForm] = useState({ name: '', line_id: '', process_code: '', default_action: '' })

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
    const [, lines] = data ?? [[], [], []]
    const lineId = Number(form.line_id || lines[0]?.id)
    void act(
      () =>
        adminApi.createStation({
          line_id: lineId,
          process_code: form.process_code || null,
          default_action: (form.default_action || null) as Action | null,
          name: form.name.trim(),
        }),
      `Stasiun ${form.name.trim()} ditambahkan`,
    ).then(() => setForm({ name: '', line_id: '', process_code: '', default_action: '' }))
  }

  if (error) return <Notice tone="error">{error}</Notice>
  if (!data) return <Loading />
  const [stations, lines, processes] = data

  return (
    <>
      <PageHeader
        title="Stasiun"
        intro="Di perangkat scan, buka /scan lalu pilih stasiunnya (tanpa kode). Satu stasiun dipakai satu perangkat; tombol Cabut perangkat memaksa perangkat itu memilih lagi. Proses diambil dari kartu proses yang di-scan; proses bawaan dipakai kalau worker tidak scan kartu. Aksi tetap untuk stasiun seperti gudang (ST5 selalu SELESAI)."
      />
      {message && (
        <div className="mb-4">
          <Notice tone={message.tone}>{message.text}</Notice>
        </div>
      )}
      <div className="mb-3 flex justify-end">
        <ExportButton
          fileName={excelFileName(['Stasiun'], factoryToday())}
          sheets={() => [stationSheet(stations)]}
          disabled={stations.length === 0}
        />
      </div>
      <div className="overflow-x-auto">
        <table className="w-full border-collapse">
          <thead>
            <tr>
              <th className={th}>Stasiun</th>
              <th className={th}>Line</th>
              <th className={th}>Proses bawaan</th>
              <th className={th}>Aksi tetap</th>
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
                      className="rounded-lg border border-line bg-paper px-2 py-1"
                      value={s.process_code ?? ''}
                      aria-label={`Proses bawaan stasiun ${s.name}`}
                      onChange={(e) =>
                        void act(
                          () => adminApi.updateStation(s.id, { process_code: e.target.value || null }),
                          `Proses bawaan stasiun ${s.name} diubah`,
                        )
                      }
                    >
                      <option value="">Tanpa (wajib kartu)</option>
                      {processes.map((p) => (
                        <option key={p.code} value={p.code}>
                          {p.name}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td className={td}>
                    <select
                      className="rounded-lg border border-line bg-paper px-2 py-1"
                      value={s.default_action ?? ''}
                      aria-label={`Aksi tetap stasiun ${s.name}`}
                      onChange={(e) =>
                        void act(
                          () =>
                            adminApi.updateStation(s.id, {
                              default_action: (e.target.value || null) as Action | null,
                            }),
                          `Aksi stasiun ${s.name} diubah`,
                        )
                      }
                    >
                      <option value="">Bebas</option>
                      <option value="MULAI">MULAI</option>
                      <option value="SELESAI">SELESAI</option>
                    </select>
                  </td>
                  <td className={`${td} font-semibold ${st.className}`}>{st.text}</td>
                  <td className={`${td} text-muted`}>{when(s.last_seen_at)}</td>
                  <td className={`${td} whitespace-nowrap text-right`}>
                    <span className="inline-flex gap-2">
                      {s.paired && (
                        <button
                          type="button"
                          className={btn.small}
                          onClick={() => {
                            if (window.confirm(`Cabut semua perangkat dari stasiun ${s.name}? Setiap perangkat itu harus memilih stasiun lagi.`))
                              void act(() => adminApi.unpair(s.id), `Semua perangkat dicabut dari ${s.name}`)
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
        <form onSubmit={create} className="grid max-w-4xl gap-4 sm:grid-cols-[2fr_1fr_1fr_1fr_auto] sm:items-end">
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
          <Field label="Proses bawaan">
            <select
              className={input}
              value={form.process_code}
              onChange={(e) => setForm({ ...form, process_code: e.target.value })}
            >
              <option value="">Tanpa (wajib kartu)</option>
              {processes.map((p) => (
                <option key={p.code} value={p.code}>
                  {p.name}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Aksi tetap">
            <select
              className={input}
              value={form.default_action}
              onChange={(e) => setForm({ ...form, default_action: e.target.value })}
            >
              <option value="">Bebas</option>
              <option value="MULAI">MULAI</option>
              <option value="SELESAI">SELESAI</option>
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
