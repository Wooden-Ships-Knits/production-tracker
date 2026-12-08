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
    <main className="flex min-h-full items-center justify-center bg-navy px-6 text-snow">
      <AppMenu floating />
      <form onSubmit={submit} className="w-full max-w-lg">
        <h1 className="font-display text-5xl font-bold">{title}</h1>
        <p className="mt-3 text-xl text-navy-4">
          Masukkan API key dashboard. Key dibuat di Admin, menu API key, dan disimpan di perangkat ini.
        </p>
        <label className="mt-6 block text-lg font-semibold" htmlFor="api-key">
          API key
        </label>
        <input
          id="api-key"
          className="mt-2 w-full rounded-lg border-2 border-navy-3 bg-navy-2 px-4 py-3 text-lg text-snow"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          autoComplete="off"
          placeholder="ptk_…"
        />
        <button type="submit" className="mt-4 rounded-lg bg-snow px-5 py-3 text-lg font-bold text-navy">
          Simpan dan buka
        </button>
      </form>
    </main>
  )
}
