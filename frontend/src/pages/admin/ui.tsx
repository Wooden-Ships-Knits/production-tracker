import { useEffect, useRef, type ReactNode } from 'react'
import JsBarcode from 'jsbarcode'

export function PageHeader({ title, intro }: { title: string; intro?: ReactNode }) {
  return (
    <header className="mb-6">
      <h1 className="font-display text-4xl font-bold">{title}</h1>
      {intro && <p className="mt-2 max-w-3xl text-lg text-muted">{intro}</p>}
    </header>
  )
}

export function Section({ title, children, intro }: { title: string; children: ReactNode; intro?: ReactNode }) {
  return (
    <section className="mb-10">
      <h2 className="font-display text-2xl font-semibold">{title}</h2>
      {intro && <p className="mt-1 max-w-3xl text-muted">{intro}</p>}
      <div className="mt-3">{children}</div>
    </section>
  )
}

export function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="block">
      <span className="text-sm font-semibold">{label}</span>
      <span className="mt-1 block">{children}</span>
      {hint && <span className="mt-1 block text-sm text-muted">{hint}</span>}
    </label>
  )
}

export function Notice({ tone, children }: { tone: 'ok' | 'error' | 'info'; children: ReactNode }) {
  const style = { ok: 'bg-kale-soft text-kale', error: 'bg-red-soft text-red', info: 'bg-blue-soft text-blue' }[tone]
  return (
    <div role={tone === 'error' ? 'alert' : 'status'} className={`rounded-lg px-4 py-3 font-semibold ${style}`}>
      {children}
    </div>
  )
}

/** CODE128 barcode the line scanners can read (pairing codes, command cards). */
export function Barcode({ value, height = 70 }: { value: string; height?: number }) {
  const ref = useRef<SVGSVGElement>(null)
  useEffect(() => {
    if (ref.current) {
      JsBarcode(ref.current, value, {
        format: 'CODE128',
        height,
        displayValue: true,
        margin: 12,
        font: 'Barlow',
        fontSize: 18,
        background: '#ffffff',
        lineColor: '#1b2440',
      })
    }
  }, [value, height])
  return <svg ref={ref} role="img" aria-label={`Barcode ${value}`} />
}
