import { useState } from 'react'
import { adminApi, type LineOut, type ProcessOut } from '../../lib/api.ts'
import ExportButton from '../../components/ExportButton.tsx'
import { excelFileName, factoryToday, sheet } from '../../lib/excel.ts'
import { Field, Notice, PageHeader, Section } from './ui.tsx'
import { btn, input, tableWrap, td, th } from './styles.ts'
import { panelThead } from '../../components/panel.ts'
import { errorText, useLoad } from './helpers.ts'
import { Loading } from '../../components/ui/loading.tsx'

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
    <Section
      title="Target per jam"
      intro="Dipakai papan output per jam di dashboard. Kosongkan bila proses tidak punya target."
      aside={
        <ExportButton
          fileName={excelFileName(['Target per jam', lineCode], factoryToday())}
          sheets={targetSheets}
          disabled={!data}
        />
      }
    >
      <div className="mb-4 max-w-xs">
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
      <div className={tableWrap}>
        <table className="w-full border-collapse">
          <thead className={panelThead}>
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
      </div>
      <button type="button" className={`${btn.primary} mt-4`} onClick={() => void save()}>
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

/** Target per jam per line and process. The daily target is not typed in here: it is the pieces of the jobs due
 * that day, from the kanban's HARI (the user, 2026-12-11). */
export default function PlansPage() {
  const { data, error } = useLoad(() => Promise.all([adminApi.lines(), adminApi.processes()]))
  if (error) return <Notice tone="error">{error}</Notice>
  if (!data) return <Loading />
  const [lines, processes] = data
  return (
    <>
      <PageHeader
        title="Target"
        intro="Target harian tidak diisi di sini: diambil dari kolom HARI di kanban (pcs yang harus selesai di hari itu), saat kanban di-import di Produk."
      />
      <Targets lines={lines} processes={processes.filter((p) => p.sort_order >= 10)} />
    </>
  )
}
