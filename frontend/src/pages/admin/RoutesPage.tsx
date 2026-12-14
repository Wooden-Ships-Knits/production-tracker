import { useState, type FormEvent } from 'react'
import { adminApi, type ProcessOut, type RouteStep } from '../../lib/api.ts'
import { Field, FieldAction, Notice, PageHeader, Section } from './ui.tsx'
import { btn, input, tableWrap, td, th } from './styles.ts'
import { panelThead } from '../../components/panel.ts'
import { errorText, useLoad } from './helpers.ts'
import { Loading } from '../../components/ui/loading.tsx'

const NEW_PROCESS = { code: '', name: '', sort_order: '', editing: false }

/** The processes a route and a card can use: add one (swatch STAMP, say) or rename it. The code
 * is in every scan of it, so it never changes; a process no longer used is taken off its routes. */
function ProcessEditor({ processes, onSaved }: { processes: ProcessOut[]; onSaved: () => void }) {
  const [form, setForm] = useState(NEW_PROCESS)
  const [message, setMessage] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null)

  const save = async (event: FormEvent) => {
    event.preventDefault()
    const order = form.sort_order.trim() === '' ? null : Number(form.sort_order)
    try {
      const saved = form.editing
        ? await adminApi.updateProcess(form.code, { name: form.name, ...(order === null ? {} : { sort_order: order }) })
        : await adminApi.createProcess({ code: form.code.trim().toUpperCase(), name: form.name, sort_order: order })
      setMessage({ tone: 'ok', text: `Proses ${saved.code} disimpan` })
      setForm(NEW_PROCESS)
      onSaved()
    } catch (e) {
      setMessage({ tone: 'error', text: errorText(e) })
    }
  }

  return (
    <Section
      title="Proses"
      intro="Proses baru langsung bisa dipakai di alur dan di kartu proses. Kode tidak bisa diubah karena tercatat di setiap scan; urutan menentukan posisi di andon (di bawah 10 = tahap PPIC, tidak tampil di WIP)."
    >
      <div className={tableWrap}>
        <table className="w-full border-collapse">
          <thead className={panelThead}>
            <tr>
              <th className={th}>Kode</th>
              <th className={th}>Nama</th>
              <th className={th}>Urutan</th>
              <th className={th}>
                <span className="sr-only">Aksi</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {processes.map((p) => (
              <tr key={p.code}>
                <td className={`${td} font-semibold`}>{p.code}</td>
                <td className={td}>{p.name}</td>
                <td className={`${td} tabular-nums text-muted`}>{p.sort_order}</td>
                <td className={`${td} text-right`}>
                  <button
                    type="button"
                    className={btn.small}
                    onClick={() => setForm({ code: p.code, name: p.name, sort_order: String(p.sort_order), editing: true })}
                  >
                    Ubah
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <form onSubmit={save} className="mt-5 grid max-w-3xl gap-4 sm:grid-cols-[1fr_2fr_1fr_auto] sm:items-start">
        <Field label="Kode" hint={form.editing ? 'Kode tetap' : 'Huruf besar, angka, _'}>
          <input
            className={input}
            value={form.code}
            disabled={form.editing}
            onChange={(e) => setForm({ ...form, code: e.target.value })}
            placeholder="Contoh: STAMP"
            required
          />
        </Field>
        <Field label="Nama">
          <input className={input} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Contoh: STAMP" required />
        </Field>
        <Field label="Urutan (opsional)">
          <input
            className={input}
            inputMode="numeric"
            value={form.sort_order}
            onChange={(e) => setForm({ ...form, sort_order: e.target.value.replace(/\D/g, '') })}
            placeholder="Paling akhir"
          />
        </Field>
        <FieldAction>
          <span className="flex gap-2">
            <button type="submit" className={btn.primary}>
              {form.editing ? 'Simpan proses' : 'Tambah proses'}
            </button>
            {form.editing && (
              <button type="button" className={btn.secondary} onClick={() => setForm(NEW_PROCESS)}>
                Batal
              </button>
            )}
          </span>
        </FieldAction>
      </form>
      {message && (
        <div className="mt-3 max-w-3xl">
          <Notice tone={message.tone}>{message.text}</Notice>
        </div>
      )}
    </Section>
  )
}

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
      const notes = result.products_off_route
        ? [`${result.products_off_route} produk punya progres di tahap yang sudah dihapus dari alur.`]
        : []
      setMessage({ tone: 'ok', text: ['Alur tersimpan.', ...notes].join(' ') })
    } catch (e) {
      setMessage({ tone: 'error', text: errorText(e) })
    }
  }

  return (
    <Section title={productType === 'SWATCH' ? 'Hanging swatch' : productType === 'SWEATER' ? 'Sweater' : productType}>
      <div className={tableWrap}>
        <table className="w-full border-collapse">
          <thead className={panelThead}>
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
                    className="rounded-lg border border-line bg-paper px-2 py-1"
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
                    className="w-full rounded-lg border border-line bg-paper px-2 py-1"
                    value={step.label}
                    aria-label={`Label tahap ${index + 1}`}
                    onChange={(e) => update(index, { label: e.target.value })}
                  />
                </td>
                <td className={td}>
                  <input
                    type="checkbox"
                    className="size-5 align-middle"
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
      <div className="mt-4 flex flex-wrap gap-3">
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
  const { data, error, reload } = useLoad(() => Promise.all([adminApi.routes(), adminApi.processes()]))
  if (error) return <Notice tone="error">{error}</Notice>
  if (!data) return <Loading />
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
      <ProcessEditor processes={processes} onSaved={reload} />
    </>
  )
}
