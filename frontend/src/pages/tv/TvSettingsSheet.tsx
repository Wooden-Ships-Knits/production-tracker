import { useEffect, useEffectEvent, useRef, useState } from 'react'
import type { WipProcess } from '../../lib/api.ts'
import { tvLinesToKeep, tvOffToKeep } from './tvBoard.ts'

interface TvSettingsSheetProps {
  /** Every line of Kapasitas line, in its order. */
  choices: string[]
  /** The lines this TV shows now; null = every line. */
  value: string[] | null
  /** Antrean per proses's processes, in route order. */
  processes: WipProcess[]
  /** The processes switched off now. */
  off: readonly string[]
  onSave: (lines: string[] | null, off: string[]) => void
  onClose: () => void
}

// Sizes in rem like the rest of Layar TV: the root font size follows the window there (html.tv-scale).
const BUTTON = 'inline-flex h-12 items-center rounded-lg px-5 text-[1.125rem] font-semibold whitespace-nowrap'

const flip = (had: ReadonlySet<string>, key: string) => {
  const next = new Set(had)
  if (next.has(key)) next.delete(key)
  else next.add(key)
  return next
}

/** Pengaturan of Layar TV (the user, 2026-12-23): which lines this TV shows and (2026-12-24) which processes
 * Antrean per proses shows, kept on the device. Every line ticked is every line, so a line added to Kapasitas line
 * later shows too; Simpan needs one. A process is kept as switched off, so one added later shows too. */
export default function TvSettingsSheet({ choices, value, processes, off, onSave, onClose }: TvSettingsSheetProps) {
  const [ticked, setTicked] = useState<Set<string>>(() => {
    const kept = (value ?? []).filter((line) => choices.includes(line))
    return new Set(kept.length ? kept : choices)
  })
  const [hidden, setHidden] = useState<Set<string>>(() => new Set(off))
  const allBox = useRef<HTMLInputElement>(null)
  const all = ticked.size === choices.length
  const none = ticked.size === 0
  // "Semua line" reads half ticked while only some lines are.
  useEffect(() => {
    if (allBox.current) allBox.current.indeterminate = !all && !none
  }, [all, none])

  const cancel = useEffectEvent(() => onClose())
  useEffect(() => {
    allBox.current?.focus()
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') cancel()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [])

  const toggle = (line: string) => setTicked((had) => flip(had, line))

  return (
    <div
      className="fixed inset-0 z-[60] grid place-items-center bg-ink/30 p-8 backdrop-blur-sm animate-[backdrop-in_180ms_ease-out]"
      onClick={(e) => e.target === e.currentTarget && onClose()}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="tv-settings-title"
        className="flex max-h-full w-full max-w-[46rem] flex-col overflow-hidden rounded-xl bg-paper text-ink shadow-lg animate-[pop-in_220ms_cubic-bezier(0.2,0.9,0.3,1.1)]"
      >
        <header className="border-b border-line px-6 py-4">
          <h2 id="tv-settings-title" className="font-display text-[1.75rem] leading-tight font-bold">
            Pengaturan
          </h2>
        </header>
        <div className="grid min-h-0 gap-6 overflow-y-auto px-6 py-5">
          <div role="group" aria-labelledby="tv-lines-title" className="grid gap-4">
            <div className="grid gap-1">
              <span id="tv-lines-title" className="text-[1.375rem] font-semibold">
                Line yang ditampilkan
              </span>
              <p className="text-[1.125rem] leading-snug text-muted">
                Hanya untuk layar ini. Output per line dan Progress order minggu ini menghitung line yang dipilih.
              </p>
            </div>
            <label className="flex w-fit cursor-pointer items-center gap-3 text-[1.25rem] font-semibold">
              <input
                ref={allBox}
                type="checkbox"
                checked={all}
                onChange={() => setTicked(new Set(all ? [] : choices))}
                className="size-6 accent-blue"
              />
              Semua line
            </label>
            <ul className="grid grid-cols-3 gap-3">
              {choices.map((line) => {
                const on = ticked.has(line)
                return (
                  <li key={line}>
                    <label
                      className={`flex cursor-pointer items-center gap-3 rounded-lg border px-4 py-3 text-[1.25rem] font-semibold ${
                        on ? 'border-blue bg-blue-soft' : 'border-line-strong bg-paper hover:bg-subtle'
                      }`}
                    >
                      <input type="checkbox" checked={on} onChange={() => toggle(line)} className="size-6 accent-blue" />
                      {line}
                    </label>
                  </li>
                )
              })}
            </ul>
          </div>
          {processes.length > 0 && (
            <div role="group" aria-labelledby="tv-processes-title" className="grid gap-4 border-t border-line pt-5">
              <div className="grid gap-1">
                <span id="tv-processes-title" className="text-[1.375rem] font-semibold">
                  Proses yang tampil
                </span>
                <p className="text-[1.125rem] leading-snug text-muted">
                  Di Antrean per proses. Barang di proses yang disembunyikan tetap disebut di bawahnya.
                </p>
              </div>
              <ul className="grid grid-cols-3 gap-3">
                {processes.map((p) => {
                  const on = !hidden.has(p.process_code)
                  return (
                    <li key={p.process_code}>
                      <label
                        className={`flex cursor-pointer items-center gap-3 rounded-lg border px-4 py-3 text-[1.25rem] font-semibold ${
                          on ? 'border-blue bg-blue-soft' : 'border-line-strong bg-paper hover:bg-subtle'
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={on}
                          onChange={() => setHidden((had) => flip(had, p.process_code))}
                          className="size-6 accent-blue"
                        />
                        {p.word}
                      </label>
                    </li>
                  )
                })}
              </ul>
            </div>
          )}
        </div>
        <footer className="flex items-center justify-end gap-3 border-t border-line bg-snow px-6 py-4">
          {none && <p className="mr-auto text-[1.125rem] font-semibold text-red">Pilih minimal satu line.</p>}
          <button type="button" onClick={onClose} className={`${BUTTON} border border-line-strong bg-paper text-ink hover:bg-subtle`}>
            Batal
          </button>
          <button
            type="button"
            disabled={none}
            onClick={() => onSave(tvLinesToKeep(ticked, choices), tvOffToKeep(hidden, processes))}
            className={`${BUTTON} bg-blue text-paper hover:bg-blue-hover disabled:cursor-not-allowed disabled:opacity-50`}
          >
            Simpan
          </button>
        </footer>
      </div>
    </div>
  )
}
