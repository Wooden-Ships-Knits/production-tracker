import { useState } from 'react'
import { adminApi, type LineOut, type ProcessOut } from '../../lib/api.ts'
import ExportButton from '../../components/ExportButton.tsx'
import { excelFileName, factoryToday, sheet } from '../../lib/excel.ts'
import { productTypeLabel } from '../../lib/format.ts'
import { Field, Notice, PageHeader, Section } from './ui.tsx'
import { btn, input, td, th } from './styles.ts'
import { errorText, useLoad } from './helpers.ts'
import { Loading } from '../../components/ui/loading.tsx'

function isoDate(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

function Targets({ lines, processes }: { lines: LineOut[]; processes: ProcessOut[] }) {
  const [lineId, setLineId] = useState(lines[0]?.id ?? 0)
  const { data } = useLoad(() => adminApi.targets(lineId), String(lineId))
  const [draft, setDraft] = useState<Record<string, string> | null>(null)
  const [message, setMessage] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null)
  const values = draft ?? Object.fromEntries((data ?? []).map((t) => [t.process_code, String(t.qty_per_hour)]))
  const lineCode = lines.find((l) => l.id === lineId)?.code ?? ''

  /** The saved targets (not what is typed and not yet saved), one row per process. */
  const targetSheets = () => {
    const saved = new Map((data ?? []).map((t) => [t.process_code, t.qty_per_hour]))
    return [
      sheet<ProcessOut>(
        `Target per jam ${lineCode}`,
        [
          { header: 'Line', value: () => lineCode },
          { header: 'Proses', value: (p) => p.name },
          { header: 'Pcs per jam', value: (p) => saved.get(p.code), kind: 'number' },
        ],
        processes,
      ),
    ]
  }

  const save = async () => {
    try {
      const body = Object.entries(values)
        .filter(([, v]) => v.trim() !== '')
        .map(([process_code, v]) => ({ process_code, qty_per_hour: Number(v) }))
      await adminApi.saveTargets(lineId, body)
      setDraft(null)
      setMessage({ tone: 'ok', text: 'Target per jam tersimpan' })
    } catch (e) {
      setMessage({ tone: 'error', text: errorText(e) })
    }
  }

  return (
    <Section title="Target per jam" intro="Dipakai papan output per jam di dashboard. Kosongkan bila proses tidak punya target.">
      <div className="mb-3 max-w-xs">
        <Field label="Line">
          <select
            className={input}
            value={lineId}
            onChange={(e) => {
              setLineId(Number(e.target.value))
              setDraft(null)
            }}
          >
            {lines.map((l) => (
              <option key={l.id} value={l.id}>
                {l.code}
              </option>
            ))}
          </select>
        </Field>
      </div>
      <div className="mb-2 flex max-w-md justify-end">
        <ExportButton
          fileName={excelFileName(['Target per jam', lineCode], factoryToday())}
          sheets={targetSheets}
          disabled={!data}
        />
      </div>
      <table className="w-full max-w-md border-collapse">
        <thead>
          <tr>
            <th className={th}>Proses</th>
            <th className={th}>Pcs per jam</th>
          </tr>
        </thead>
        <tbody>
          {processes.map((p) => (
            <tr key={p.code}>
              <td className={`${td} font-semibold`}>{p.name}</td>
              <td className={td}>
                <input
                  className="w-28 rounded-lg border border-line bg-paper px-2 py-1 tabular-nums"
                  inputMode="numeric"
                  aria-label={`Target per jam ${p.name}`}
                  value={values[p.code] ?? ''}
                  onChange={(e) => setDraft({ ...values, [p.code]: e.target.value.replace(/\D/g, '') })}
                />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <button type="button" className={`${btn.primary} mt-3`} onClick={() => void save()}>
        Simpan target
      </button>
      {message && (
        <div className="mt-3 max-w-md">
          <Notice tone={message.tone}>{message.text}</Notice>
        </div>
      )}
    </Section>
  )
}

function DailyPlans({ defaultSeason }: { defaultSeason: string }) {
  const [season, setSeason] = useState(defaultSeason)
  const [productType, setProductType] = useState('SWATCH')
  const [from, setFrom] = useState(() => isoDate(new Date()))
  const days = Array.from({ length: 14 }, (_, i) => {
    const d = new Date(`${from}T00:00:00`)
    d.setDate(d.getDate() + i)
    return isoDate(d)
  })
  const key = `${season}|${productType}|${from}`
  const { data, reload } = useLoad(
    () => adminApi.dailyPlans({ season, product_type: productType, from: days[0] ?? from, to: days[13] ?? from }),
    key,
  )
  const [draft, setDraft] = useState<{ key: string; values: Record<string, string> } | null>(null)
  const [message, setMessage] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null)
  const saved = Object.fromEntries((data ?? []).map((p) => [p.plan_date, String(p.planned_qty)]))
  const values = draft?.key === key ? draft.values : saved
  const typeName = productTypeLabel(productType)

  /** The 14 days on screen with the saved plan (not what is typed and not yet saved). */
  const planSheets = () => {
    const planned = new Map((data ?? []).map((p) => [p.plan_date, p.planned_qty]))
    return [
      sheet<string>(
        'Rencana selesai per hari',
        [
          { header: 'Tanggal', value: (day) => day, kind: 'date' },
          { header: 'Season', value: () => season },
          { header: 'Tipe produk', value: () => typeName },
          { header: 'Rencana selesai (pcs)', value: (day) => planned.get(day), kind: 'number' },
        ],
        days,
      ),
    ]
  }

  const save = async () => {
    try {
      const body = days
        .filter((day) => (values[day] ?? '') !== (saved[day] ?? ''))
        .map((day) => ({
          season,
          product_type: productType,
          plan_date: day,
          planned_qty: values[day] ? Number(values[day]) : null,
        }))
      const result = await adminApi.saveDailyPlans(body)
      setDraft(null)
      reload()
      setMessage({ tone: 'ok', text: `${result.upserted} hari disimpan, ${result.deleted} dihapus` })
    } catch (e) {
      setMessage({ tone: 'error', text: errorText(e) })
    }
  }

  return (
    <Section
      title="Rencana selesai per hari"
      intro="Sama seperti kolom DAILY PLAN COMPLETE di Summary Status. Aktualnya dihitung dari scan tahap terakhir."
    >
      <div className="mb-3 grid max-w-2xl gap-4 sm:grid-cols-3">
        <Field label="Season">
          <input className={input} value={season} onChange={(e) => setSeason(e.target.value.toUpperCase())} />
        </Field>
        <Field label="Tipe produk">
          <select className={input} value={productType} onChange={(e) => setProductType(e.target.value)}>
            <option value="SWATCH">Hanging swatch</option>
            <option value="SWEATER">Sweater</option>
          </select>
        </Field>
        <Field label="Mulai tanggal">
          <input type="date" className={input} value={from} onChange={(e) => setFrom(e.target.value)} />
        </Field>
      </div>
      <div className="mb-2 flex max-w-md justify-end">
        <ExportButton
          fileName={excelFileName(['Rencana selesai per hari', season, typeName, `dari ${from}`], factoryToday())}
          sheets={planSheets}
          disabled={!data}
        />
      </div>
      <table className="w-full max-w-md border-collapse">
        <thead>
          <tr>
            <th className={th}>Tanggal</th>
            <th className={th}>Rencana selesai (pcs)</th>
          </tr>
        </thead>
        <tbody>
          {days.map((day) => (
            <tr key={day}>
              <td className={td}>
                {new Date(`${day}T00:00:00`).toLocaleDateString('id-ID', { weekday: 'short', day: 'numeric', month: 'short' })}
              </td>
              <td className={td}>
                <input
                  className="w-28 rounded-lg border border-line bg-paper px-2 py-1 tabular-nums"
                  inputMode="numeric"
                  aria-label={`Rencana ${day}`}
                  value={values[day] ?? ''}
                  onChange={(e) => setDraft({ key, values: { ...values, [day]: e.target.value.replace(/\D/g, '') } })}
                />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <button type="button" className={`${btn.primary} mt-3`} onClick={() => void save()}>
        Simpan rencana
      </button>
      {message && (
        <div className="mt-3 max-w-md">
          <Notice tone={message.tone}>{message.text}</Notice>
        </div>
      )}
    </Section>
  )
}

export default function PlansPage() {
  const { data, error } = useLoad(() => Promise.all([adminApi.lines(), adminApi.processes(), adminApi.settings()]))
  if (error) return <Notice tone="error">{error}</Notice>
  if (!data) return <Loading />
  const [lines, processes, settings] = data
  return (
    <>
      <PageHeader title="Target dan rencana" />
      <Targets lines={lines} processes={processes.filter((p) => p.sort_order >= 10)} />
      <DailyPlans defaultSeason={settings.dashboard_season} />
    </>
  )
}
