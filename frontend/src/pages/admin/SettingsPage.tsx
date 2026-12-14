import { useState } from 'react'
import { adminApi, type Settings } from '../../lib/api.ts'
import { Field, Notice, PageHeader } from './ui.tsx'
import { btn, input } from './styles.ts'
import { errorText, useLoad } from './helpers.ts'
import { Loading } from '../../components/ui/loading.tsx'

// Kapasitas line's divisors, typed the Indonesian way ("212,5"); kept as text while typing.
const DIVISORS = [
  ['capacity_divisor', 'Menit per pcs standar', 'CAPACITY line, not full time, finishing, special project (sheet: 212,5).'],
  ['capacity_rep_divisor', 'Menit per pcs sample rep/dev', 'CAPACITY SAMPLE REP/DEV (sheet: 230).'],
  ['capacity_qty_mp_divisor', 'Pembagi Qty as per MP', 'MP × jam × 60 ÷ angka ini (sheet: 212).'],
  ['capacity_qty_mp_factor', 'Faktor Qty as per MP', 'Dikali angka ini (sheet: 0,9).'],
] as const
type DivisorKey = (typeof DIVISORS)[number][0]
const asText = (n: number) => String(n).replace('.', ',')
const asNumber = (text: string) => Number(text.trim().replace(',', '.'))

function SettingsForm({ initial }: { initial: Settings }) {
  const [values, setValues] = useState(initial)
  const [divisors, setDivisors] = useState<Record<DivisorKey, string>>(
    () => Object.fromEntries(DIVISORS.map(([key]) => [key, asText(initial[key])])) as Record<DivisorKey, string>,
  )
  const [message, setMessage] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null)
  const save = async () => {
    const parsed = Object.fromEntries(DIVISORS.map(([key]) => [key, asNumber(divisors[key])])) as Record<DivisorKey, number>
    const bad = DIVISORS.find(([key]) => !(parsed[key] > 0))
    if (bad) {
      setMessage({ tone: 'error', text: `${bad[1]} harus angka lebih dari 0` })
      return
    }
    try {
      const saved = await adminApi.saveSettings({ ...values, ...parsed })
      setValues(saved)
      setDivisors(Object.fromEntries(DIVISORS.map(([key]) => [key, asText(saved[key])])) as Record<DivisorKey, string>)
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
      <fieldset>
        <legend className="font-display text-h3">Kapasitas line</legend>
        <p className="mt-1 text-muted">
          Angka di rumus sheet Menu (Laporan gudang › Kapasitas line). Sebuah line bisa punya angkanya sendiri di tab itu.
        </p>
        <div className="mt-3 grid gap-4 sm:grid-cols-2">
          {DIVISORS.map(([key, label, hint]) => (
            <Field key={key} label={label} hint={hint}>
              <input
                className={input}
                inputMode="decimal"
                value={divisors[key]}
                onChange={(e) => setDivisors({ ...divisors, [key]: e.target.value.replace(/[^\d.,]/g, '') })}
              />
            </Field>
          ))}
        </div>
      </fieldset>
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
