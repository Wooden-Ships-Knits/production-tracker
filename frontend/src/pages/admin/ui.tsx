import { useEffect, useRef, type ReactNode } from 'react'
import JsBarcode from 'jsbarcode'
import { pageBleed, pageX, titleRow } from '../../components/page.ts'

export function PageHeader({ title, intro }: { title: string; intro?: ReactNode }) {
  return (
    <>
      {/* The title stays pinned while the page scrolls (it spans the main area's padding, so the
          content passes under it); the intro scrolls away with the page. Neither is printed (the
          card pages print only the cards). Keep PageHeader a direct child of the page: a sticky
          element only stays pinned inside its own parent. */}
      <header className={`sticky top-0 z-20 -mt-5 border-b border-line bg-snow pt-5 pb-3 print:hidden ${pageBleed} ${pageX}`}>
        <div className={titleRow}>
          <h1 className="font-display text-h2">{title}</h1>
        </div>
      </header>
      <div className="mb-6 print:hidden">{intro && <p className="mt-3 max-w-3xl text-body text-muted">{intro}</p>}</div>
    </>
  )
}

export function Section({ title, children, intro }: { title: string; children: ReactNode; intro?: ReactNode }) {
  return (
    <section className="mb-10">
      <h2 className="font-display text-h3">{title}</h2>
      {intro && <p className="mt-0.5 max-w-3xl text-body-sm text-muted">{intro}</p>}
      <div className="mt-3">{children}</div>
    </section>
  )
}

export function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="block">
      <span className="text-body-sm font-medium text-ink">{label}</span>
      <span className="mt-1.5 block">{children}</span>
      {hint && <span className="mt-1 block text-caption font-normal text-muted">{hint}</span>}
    </label>
  )
}

export function Notice({ tone, children }: { tone: 'ok' | 'error' | 'info'; children: ReactNode }) {
  const style = { ok: 'bg-kale-soft text-kale-ink', error: 'bg-red-soft text-red', info: 'bg-blue-soft text-blue' }[tone]
  return (
    <div role={tone === 'error' ? 'alert' : 'status'} className={`rounded-lg px-4 py-3 font-semibold ${style}`}>
      {children}
    </div>
  )
}

/** CODE128 barcode the line scanners can read (action and process cards). Long codes get narrower
 * bars so a card fits its column without the browser shrinking the drawing; it still never grows
 * past its box. */
export function Barcode({ value, height = 70 }: { value: string; height?: number }) {
  const ref = useRef<SVGSVGElement>(null)
  useEffect(() => {
    if (ref.current) {
      JsBarcode(ref.current, value, {
        format: 'CODE128',
        width: value.length > 12 ? 1.4 : 2,
        height,
        displayValue: true,
        margin: 12,
        font: 'DM Sans',
        fontSize: 18,
        background: '#ffffff',
        lineColor: '#111827',
      })
    }
  }, [value, height])
  return <svg ref={ref} role="img" aria-label={`Barcode ${value}`} className="h-auto max-w-full" />
}
