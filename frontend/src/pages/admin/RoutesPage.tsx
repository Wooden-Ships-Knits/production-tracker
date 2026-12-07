import { useState } from 'react'
import { adminApi, type ProcessOut, type RouteStep } from '../../lib/api.ts'
import { Notice, PageHeader, Section } from './ui.tsx'
import { btn, td, th } from './styles.ts'
import { errorText, useLoad } from './helpers.ts'

function RouteEditor({ productType, initial, processes }: { productType: string; initial: RouteStep[]; processes: ProcessOut[] }) {
  const [steps, setSteps] = useState(initial)
  const [message, setMessage] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null)

  const update = (index: number, patch: Partial<RouteStep>) =>
    setSteps(steps.map((s, i) => (i === index ? { ...s, ...patch } : s)))
  const move = (index: number, by: number) => {
    const next = [...steps]
    const [item] = next.splice(index, 1)
    if (item) next.splice(index + by, 0, item)
    setSteps(next)
  }
  const save = async () => {
    try {
      const result = await adminApi.saveRoute(productType, steps)
      setSteps(result.steps)
      const notes = [
        result.products_resequenced ? `${result.products_resequenced} produk dalam proses disesuaikan urutannya.` : '',
        result.products_off_route ? `${result.products_off_route} produk ada di tahap yang sudah dihapus dari alur.` : '',
      ].filter(Boolean)
      setMessage({ tone: 'ok', text: ['Alur tersimpan.', ...notes].join(' ') })
    } catch (e) {
      setMessage({ tone: 'error', text: errorText(e) })
    }
  }

  return (
    <Section title={productType === 'SWATCH' ? 'Hanging swatch' : productType === 'SWEATER' ? 'Sweater' : productType}>
      <div className="overflow-x-auto">
        <table className="w-full max-w-4xl border-collapse">
          <thead>
            <tr>
              <th className={th}>Urutan</th>
              <th className={th}>Proses</th>
              <th className={th}>Label STATUS Persection</th>
              <th className={th}>Boleh dilewati</th>
              <th className={th}>
                <span className="sr-only">Pindah atau hapus</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {steps.map((step, index) => (
              <tr key={`${step.process_code}-${index}`}>
                <td className={`${td} tabular-nums text-muted`}>{index + 1}</td>
                <td className={td}>
                  <select
                    className="rounded-md border border-line bg-paper px-2 py-1"
                    value={step.process_code}
                    aria-label={`Proses tahap ${index + 1}`}
                    onChange={(e) => update(index, { process_code: e.target.value })}
                  >
                    {processes.map((p) => (
                      <option key={p.code} value={p.code}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </td>
                <td className={td}>
                  <input
                    className="w-full rounded-md border border-line bg-paper px-2 py-1"
                    value={step.label}
                    aria-label={`Label tahap ${index + 1}`}
                    onChange={(e) => update(index, { label: e.target.value })}
                  />
                </td>
                <td className={td}>
                  <input
                    type="checkbox"
                    className="size-5"
                    checked={step.is_optional}
                    aria-label={`Tahap ${index + 1} boleh dilewati`}
                    onChange={(e) => update(index, { is_optional: e.target.checked })}
                  />
                </td>
                <td className={`${td} whitespace-nowrap`}>
                  <span className="inline-flex gap-1">
                    <button type="button" className={btn.small} disabled={index === 0} onClick={() => move(index, -1)}>
                      Naik
                    </button>
                    <button
                      type="button"
                      className={btn.small}
                      disabled={index === steps.length - 1}
                      onClick={() => move(index, 1)}
                    >
                      Turun
                    </button>
                    <button type="button" className={btn.small} onClick={() => setSteps(steps.filter((_, i) => i !== index))}>
                      Hapus
                    </button>
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="mt-3 flex flex-wrap gap-3">
        <button
          type="button"
          className={btn.secondary}
          onClick={() =>
            setSteps([...steps, { process_code: processes[0]?.code ?? 'KNIT', label: 'Tahap baru', is_optional: false, allow_rescan: false }])
          }
        >
          Tambah tahap
        </button>
        <button type="button" className={btn.primary} onClick={() => void save()}>
          Simpan alur
        </button>
      </div>
      {message && (
        <div className="mt-3 max-w-4xl">
          <Notice tone={message.tone}>{message.text}</Notice>
        </div>
      )}
    </Section>
  )
}

export default function RoutesPage() {
  const { data, error } = useLoad(() => Promise.all([adminApi.routes(), adminApi.processes()]))
  if (error) return <Notice tone="error">{error}</Notice>
  if (!data) return <p className="text-muted">Memuat…</p>
  const [routes, processes] = data
  return (
    <>
      <PageHeader
        title="Alur proses"
        intro="Urutan proses per tipe produk. Scan yang mundur selalu ditolak; tahap wajib yang dilewati diberi catatan (atau ditolak bila mode ketat aktif di Pengaturan)."
      />
      {Object.entries(routes).map(([type, steps]) => (
        <RouteEditor key={type} productType={type} initial={steps} processes={processes} />
      ))}
    </>
  )
}
