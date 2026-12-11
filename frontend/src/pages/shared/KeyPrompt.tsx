import { useState, type FormEvent } from 'react'
import AppMenu from './AppMenu.tsx'

/** Asks once for the read-API key (TV dashboard, report); it is then kept on the device. */
export default function KeyPrompt({ title, onKey }: { title: string; onKey: (key: string) => void }) {
  const [value, setValue] = useState('')
  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (value.trim()) onKey(value.trim())
  }
  return (
    <main className="flex min-h-full items-center justify-center bg-snow px-6 text-ink">
      <AppMenu floating />
      <form onSubmit={submit} className="w-full max-w-lg rounded-xl border border-line bg-paper p-8 shadow-md">
        <h1 className="font-display text-h2">{title}</h1>
        <p className="mt-3 text-body-lg text-muted">
          Masukkan API key dashboard. Key dibuat di Admin, menu API key, dan disimpan di perangkat ini.
        </p>
        <label className="mt-6 block text-body-sm font-medium" htmlFor="api-key">
          API key
        </label>
        <input
          id="api-key"
          className="mt-1.5 h-12 w-full rounded-lg border border-line bg-paper px-3 font-mono text-body text-ink hover:border-blue focus:border-blue focus:shadow-[inset_0_0_0_1px_var(--color-blue),0_0_0_3px_rgb(37_99_235/0.25)] focus:outline-none"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          autoComplete="off"
          placeholder="ptk_…"
        />
        <button type="submit" className="mt-4 h-12 rounded-lg bg-blue px-7 text-body-lg font-semibold text-paper shadow-sm hover:bg-blue-hover">
          Simpan dan buka
        </button>
      </form>
    </main>
  )
}
