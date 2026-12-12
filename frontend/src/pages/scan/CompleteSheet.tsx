import { useEffect, useEffectEvent, useRef, useState } from 'react'
import { dayTime } from '../../lib/format.ts'
import type { ScanItem } from '../../lib/outbox.ts'
import { processLabel, processPart, type Missing } from './draftText.ts'

export interface Gap {
  item: ScanItem
  need: Missing[]
  /** The row's Jam Mulai when it is known (shown, not asked). A SELESAI without one may get it
   * here (optional): then its minutes count. */
  start: string | null
}

export interface Filled {
  so_number?: string
  started_at?: string
}

interface CompleteSheetProps {
  gaps: Gap[]
  onSave: (values: Record<string, Filled>) => void
  onClose: () => void
}

/** What a field still needs, under it (in words, not colour alone). */
function Problem({ text }: { text: string | null }) {
  if (!text) return null
  return <span className="mt-1 block text-body-sm font-medium text-sun-ink">{text}</span>
}

/** "2026-12-09T14:05" for a datetime-local field, in the device's (= the factory's) time zone. */
function localInput(iso: string): string {
  const at = new Date(iso)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}T${pad(at.getHours())}:${pad(at.getMinutes())}`
}

/** Before Konfirmasi: the leader fills in what scans still lack (SO). A SELESAI with no MULAI may get
 * its Jam Mulai too (optional: without it the scan counts, its minutes do not). Saving stores it on
 * the drafts; ScanPage then asks to confirm as usual. */
export default function CompleteSheet({ gaps, onSave, onClose }: CompleteSheetProps) {
  const [values, setValues] = useState<Record<string, Filled>>({})
  const first = useRef<HTMLInputElement>(null)
  const cancel = useEffectEvent(() => onClose())
  useEffect(() => {
    first.current?.focus()
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') cancel()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [])

  const set = (id: string, change: Filled) => setValues((v) => ({ ...v, [id]: { ...v[id], ...change } }))
  // Per field: what is still wrong, or null when it is filled in correctly (or not asked).
  const soProblem = ({ item, need }: Gap): string | null =>
    need.includes('so') && !values[item.id]?.so_number?.trim() ? 'Isi SO' : null
  // Jam Mulai can be typed for a SELESAI whose start is not known; it is never required.
  const asksStart = ({ item, start }: Gap): boolean => item.body.action === 'SELESAI' && !start
  const startProblem = (gap: Gap): string | null => {
    const { item } = gap
    if (!asksStart(gap)) return null
    const typed = values[item.id]?.started_at
    if (!typed) return null
    if (new Date(typed).getTime() >= new Date(item.body.scanned_at).getTime()) {
      return 'Jam Mulai harus sebelum Jam Selesai'
    }
    return null
  }
  const ready = gaps.every((g) => soProblem(g) === null && startProblem(g) === null)

  function save() {
    if (!ready) return
    const out: Record<string, Filled> = {}
    for (const gap of gaps) {
      const { item, need } = gap
      const v = values[item.id] ?? {}
      out[item.id] = {
        ...(need.includes('so') ? { so_number: v.so_number?.trim() } : {}),
        ...(asksStart(gap) && v.started_at ? { started_at: new Date(v.started_at).toISOString() } : {}),
      }
    }
    onSave(out)
  }

  const th = 'whitespace-nowrap px-3 py-2 text-left text-body-sm font-semibold text-muted'
  const td = 'whitespace-nowrap px-3 py-2.5 align-top'
  const field =
    'h-10 w-full min-w-40 rounded-lg border border-line bg-paper px-3 text-body tabular-nums outline-none focus:border-blue focus:shadow-[0_0_0_3px_var(--color-blue-soft)]'
  return (
    <div
      className="fixed inset-0 z-50 grid animate-[backdrop-in_180ms_ease-out] place-items-center bg-ink/30 p-4 backdrop-blur-sm sm:p-8"
      onClick={(e) => e.target === e.currentTarget && onClose()}
    >
      <form
        role="dialog"
        aria-modal="true"
        aria-labelledby="complete-title"
        aria-describedby="complete-text"
        className="flex max-h-full w-full max-w-5xl animate-[pop-in_220ms_cubic-bezier(0.2,0.9,0.3,1.1)] flex-col overflow-hidden rounded-lg bg-paper text-ink shadow-lg"
        onSubmit={(e) => {
          e.preventDefault()
          save()
        }}
      >
        <header className="border-b border-line px-6 py-4">
          <h2 id="complete-title" className="font-display text-h2">
            Lengkapi data dulu
          </h2>
        </header>
        <div className="min-h-0 flex-1 overflow-y-auto px-6 py-5">
          <p id="complete-text" className="text-body-lg">
            {gaps.length} scan belum bisa dikonfirmasi karena datanya belum lengkap. Isi kolom yang kosong, lalu
            simpan.
          </p>
          <div className="mt-4 overflow-x-auto rounded-lg border border-line">
            <table className="w-full border-collapse text-body">
              <thead className="border-b border-line bg-snow">
                <tr>
                  <th className={th}>Style</th>
                  <th className={th}>Aksi</th>
                  <th className={th}>Proses</th>
                  <th className={th}>Karyawan</th>
                  <th className={th}>SO</th>
                  <th className={th}>Jam Mulai</th>
                  <th className={th}>Jam Selesai</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {gaps.map((gap, index) => {
                  const { item, need } = gap
                  const v = values[item.id] ?? {}
                  const info = item.info
                  const isFirst = index === 0
                  const finish = item.body.action === 'SELESAI' ? item.body.scanned_at : null
                  return (
                    <tr key={item.id}>
                      <td className={td}>
                        <span className="font-semibold">{info?.style ?? item.body.barcode}</span>
                        <span className="block text-body-sm text-muted">
                          {[info?.color, info?.size].filter(Boolean).join(', ') || item.body.barcode}
                        </span>
                      </td>
                      <td className={td}>{item.body.action}</td>
                      <td className={td}>{[processLabel(item), processPart(item)].filter(Boolean).join(' ')}</td>
                      <td className={td}>{info?.operator_name ?? `ID ${item.body.operator_badge}`}</td>
                      <td className={td}>
                        {need.includes('so') ? (
                          <input
                            ref={isFirst ? first : undefined}
                            aria-label="SO"
                            className={field}
                            placeholder="SO-…"
                            value={v.so_number ?? ''}
                            onChange={(e) => set(item.id, { so_number: e.target.value })}
                          />
                        ) : (
                          (item.body.so_number ?? info?.so_number ?? '–')
                        )}
                        <Problem text={soProblem(gap)} />
                      </td>
                      <td className={td}>
                        {asksStart(gap) ? (
                          <>
                            <input
                              ref={isFirst && !need.includes('so') ? first : undefined}
                              aria-label="Jam Mulai"
                              type="datetime-local"
                              className={field}
                              max={finish ? localInput(finish) : undefined}
                              value={v.started_at ?? ''}
                              onChange={(e) => set(item.id, { started_at: e.target.value })}
                            />
                            {!v.started_at && (
                              <span className="mt-1 block text-body-sm text-muted">
                                Boleh kosong: menit kerja tidak dihitung
                              </span>
                            )}
                          </>
                        ) : gap.start ? (
                          dayTime(gap.start)
                        ) : (
                          '–'
                        )}
                        <Problem text={startProblem(gap)} />
                      </td>
                      <td className={`${td} tabular-nums`}>{finish ? dayTime(finish) : '–'}</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </div>
        <footer className="flex items-center justify-end gap-3 border-t border-line bg-snow px-6 py-4">
          <button
            type="button"
            onClick={onClose}
            className="h-12 rounded-lg px-5 text-body font-semibold text-ink hover:bg-subtle"
          >
            Batal
          </button>
          <button
            type="submit"
            disabled={!ready}
            className="h-12 rounded-lg bg-blue px-7 text-body font-semibold text-paper shadow-sm enabled:hover:bg-blue-hover disabled:cursor-not-allowed disabled:opacity-50"
          >
            Simpan &amp; lanjut
          </button>
        </footer>
      </form>
    </div>
  )
}
