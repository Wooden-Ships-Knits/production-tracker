import { useState } from 'react'
import { adminApi, type Settings } from '../../lib/api.ts'
import { Field, Notice, PageHeader, Section } from './ui.tsx'
import { btn, input } from './styles.ts'
import { errorText, useLoad } from './helpers.ts'
import { Loading } from '../../components/ui/loading.tsx'
import { breaksText, parseBreaks, timeOfDay } from './workTime.ts'

// Kapasitas line's divisors, typed the Indonesian way ("212,5"); kept as text while typing.
const DIVISORS = [
  ['capacity_divisor', 'Menit per pcs standar', 'CAPACITY line, not full time, finishing, special project (sheet: 212,5).'],
  ['capacity_rep_divisor', 'Menit per pcs sample rep/dev', 'CAPACITY SAMPLE REP/DEV (sheet: 230).'],
  ['capacity_qty_mp_divisor', 'Pembagi Qty as per MP', 'MP × jam × 60 ÷ angka ini (sheet: 212).'],
  ['capacity_qty_mp_factor', 'Faktor Qty as per MP', 'Dikali angka ini (sheet: 0,9).'],
  // Performa produksi: capacity and the WIP estimate plan at this efficiency (the user, 2026-12-18: 85%).
  ['planning_efficiency', 'Efisiensi planning', 'Kapasitas dan estimasi WIP selesai di Performa produksi (0,85 = 85%).'],
  // The user, 2026-12-21: an operator who scans PULANG before this many hours counts in Tidak full time.
  ['full_day_hours', 'Jam kerja penuh', 'Operator yang scan PULANG dengan jam kerja kurang dari ini masuk Tidak full time.'],
] as const
type DivisorKey = (typeof DIVISORS)[number][0]
const asText = (n: number) => String(n).replace('.', ',')
const asNumber = (text: string) => Number(text.trim().replace(',', '.'))

function SettingsForm({ initial }: { initial: Settings }) {
  const [values, setValues] = useState(initial)
  const [divisors, setDivisors] = useState<Record<DivisorKey, string>>(
    () => Object.fromEntries(DIVISORS.map(([key]) => [key, asText(initial[key])])) as Record<DivisorKey, string>,
  )
  const [start, setStart] = useState(initial.work_start)
  const [breaks, setBreaks] = useState(() => breaksText(initial.work_breaks))
  const [boxClose, setBoxClose] = useState(initial.box_close_at)
  const [shipment, setShipment] = useState(initial.shipment_at)
  const [message, setMessage] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null)
  const save = async () => {
    const parsed = Object.fromEntries(DIVISORS.map(([key]) => [key, asNumber(divisors[key])])) as Record<DivisorKey, number>
    const bad = DIVISORS.find(([key]) => !(parsed[key] > 0))
    if (bad) {
      setMessage({ tone: 'error', text: `${bad[1]} harus angka lebih dari 0` })
      return
    }
    const workStart = timeOfDay(start)
    if (!workStart) {
      setMessage({ tone: 'error', text: 'Jam mulai kerja harus jam seperti 07:00' })
      return
    }
    const workBreaks = parseBreaks(breaks)
    if ('error' in workBreaks) {
      setMessage({ tone: 'error', text: workBreaks.error })
      return
    }
    const boxCloseAt = timeOfDay(boxClose)
    const shipmentAt = timeOfDay(shipment)
    if (!boxCloseAt || !shipmentAt) {
      setMessage({ tone: 'error', text: `${boxCloseAt ? 'Target DHL/shipment' : 'Target tutup box'} harus jam seperti 15:00` })
      return
    }
    try {
      const saved = await adminApi.saveSettings({
        ...values,
        ...parsed,
        work_start: workStart,
        work_breaks: workBreaks.breaks,
        box_close_at: boxCloseAt,
        shipment_at: shipmentAt,
      })
      setValues(saved)
      setStart(saved.work_start)
      setBreaks(breaksText(saved.work_breaks))
      setBoxClose(saved.box_close_at)
      setShipment(saved.shipment_at)
      setDivisors(Object.fromEntries(DIVISORS.map(([key]) => [key, asText(saved[key])])) as Record<DivisorKey, string>)
      setMessage({ tone: 'ok', text: 'Pengaturan tersimpan' })
    } catch (e) {
      setMessage({ tone: 'error', text: errorText(e) })
    }
  }
  return (
    <>
      <Section
        title="Urutan proses"
        intro="Apa yang terjadi bila produk di-scan melompati tahap wajib. Scan mundur dan scan ganda selalu ditolak."
      >
        <fieldset className="grid max-w-2xl gap-3">
          <legend className="sr-only">Urutan proses</legend>
          {(
            [
              ['warn', 'Terima dengan catatan', 'Untuk masa pilot: tahap yang terlewat dicatat dan tampil sebagai catatan kuning.'],
              ['strict', 'Tolak (ketat)', 'Layar merah: tahap sebelumnya belum selesai. Pakai setelah semua stasiun ikut scan.'],
            ] as const
          ).map(([value, label, help]) => (
            <label key={value} className="flex cursor-pointer gap-3 rounded-lg border border-line bg-paper p-4">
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
      </Section>
      <Section title="Scan, stasiun dan dashboard">
        <div className="grid max-w-2xl gap-4 sm:grid-cols-3">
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
      </Section>
      <Section
        title="Kapasitas line"
        intro="Angka di rumus sheet Menu (menu Kapasitas line). Sebuah line bisa punya angkanya sendiri di layar itu."
      >
        <div className="grid max-w-2xl gap-4 sm:grid-cols-2">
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
      </Section>
      <Section
        title="Jam kerja"
        intro="Untuk Target saat ini dan Proyeksi output di Laporan produksi › Output per jam. Hari kerja tiap line selesai setelah jam kerjanya di Kapasitas line."
      >
        <div className="grid max-w-2xl gap-4 sm:grid-cols-2">
          <Field label="Jam mulai kerja" hint="Contoh 07:00.">
            <input className={input} inputMode="numeric" value={start} onChange={(e) => setStart(e.target.value)} />
          </Field>
          <Field label="Istirahat" hint="Contoh 12:00-13:00, 18:00-18:30. Kosongkan bila tidak ada.">
            <input className={input} value={breaks} onChange={(e) => setBreaks(e.target.value)} />
          </Field>
        </div>
      </Section>
      {/* The day's two deadlines on Layar TV (the user, 2026-12-23). */}
      <Section title="Layar TV" intro="Target jam yang tampil di atas Output per line di Layar TV.">
        <div className="grid max-w-2xl gap-4 sm:grid-cols-2">
          <Field label="Target tutup box" hint="Contoh 15:00.">
            <input className={input} inputMode="numeric" value={boxClose} onChange={(e) => setBoxClose(e.target.value)} />
          </Field>
          <Field label="Target DHL/shipment" hint="Contoh 16:30.">
            <input className={input} inputMode="numeric" value={shipment} onChange={(e) => setShipment(e.target.value)} />
          </Field>
        </div>
      </Section>
      {/* One button for the cards above: the settings are saved together. */}
      <div className="grid max-w-2xl gap-4">
        <div>
          <button type="button" className={btn.primary} onClick={() => void save()}>
            Simpan pengaturan
          </button>
        </div>
        {message && <Notice tone={message.tone}>{message.text}</Notice>}
      </div>
    </>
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
