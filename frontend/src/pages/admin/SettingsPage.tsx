import { useState } from 'react'
import { adminApi, type Settings } from '../../lib/api.ts'
import { Field, Notice, PageHeader } from './ui.tsx'
import { btn, input } from './styles.ts'
import { errorText, useLoad } from './helpers.ts'
import { Loading } from '../../components/ui/loading.tsx'

function SettingsForm({ initial }: { initial: Settings }) {
  const [values, setValues] = useState(initial)
  const [message, setMessage] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null)
  const save = async () => {
    try {
      setValues(await adminApi.saveSettings(values))
      setMessage({ tone: 'ok', text: 'Pengaturan tersimpan' })
    } catch (e) {
      setMessage({ tone: 'error', text: errorText(e) })
    }
  }
  return (
    <div className="grid max-w-2xl gap-6">
      <fieldset>
        <legend className="font-display text-h3">Urutan proses</legend>
        <p className="mt-1 text-muted">Apa yang terjadi bila produk di-scan melompati tahap wajib. Scan mundur dan scan ganda selalu ditolak.</p>
        {(
          [
            ['warn', 'Terima dengan catatan', 'Untuk masa pilot: tahap yang terlewat dicatat dan tampil sebagai catatan kuning.'],
            ['strict', 'Tolak (ketat)', 'Layar merah: tahap sebelumnya belum selesai. Pakai setelah semua stasiun ikut scan.'],
          ] as const
        ).map(([value, label, help]) => (
          <label key={value} className="mt-3 flex cursor-pointer gap-3 rounded-lg border border-line bg-paper p-4">
            <input
              type="radio"
              name="sequence_mode"
              className="mt-1 size-5"
              checked={values.sequence_mode === value}
              onChange={() => setValues({ ...values, sequence_mode: value })}
            />
            <span>
              <span className="block font-semibold">{label}</span>
              <span className="block text-muted">{help}</span>
            </span>
          </label>
        ))}
      </fieldset>
      <div className="grid gap-4 sm:grid-cols-3">
        <Field label="Jeda scan ganda (detik)" hint="Scan identik lebih cepat dari ini diabaikan.">
          <input
            className={input}
            inputMode="numeric"
            value={values.debounce_seconds}
            onChange={(e) => setValues({ ...values, debounce_seconds: Number(e.target.value.replace(/\D/g, '') || 0) })}
          />
        </Field>
        <Field label="Offline setelah (detik)" hint="Tanpa heartbeat selama ini, stasiun dianggap offline.">
          <input
            className={input}
            inputMode="numeric"
            value={values.offline_after_seconds}
            onChange={(e) => setValues({ ...values, offline_after_seconds: Number(e.target.value.replace(/\D/g, '') || 0) })}
          />
        </Field>
        <Field label="Season di dashboard" hint="Ringkasan rep sample, contoh F27.">
          <input
            className={input}
            value={values.dashboard_season}
            onChange={(e) => setValues({ ...values, dashboard_season: e.target.value.toUpperCase() })}
          />
        </Field>
      </div>
      <div>
        <button type="button" className={btn.primary} onClick={() => void save()}>
          Simpan pengaturan
        </button>
      </div>
      {message && <Notice tone={message.tone}>{message.text}</Notice>}
    </div>
  )
}

export default function SettingsPage() {
  const { data, error } = useLoad(() => adminApi.settings())
  return (
    <>
      <PageHeader title="Pengaturan" />
      {error && <Notice tone="error">{error}</Notice>}
      {data ? <SettingsForm initial={data} /> : !error && <Loading />}
    </>
  )
}
