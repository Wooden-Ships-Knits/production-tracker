import { useEffect, useRef, type ReactNode } from 'react'
import JsBarcode from 'jsbarcode'
import { pageBleed, pageX, titleRow } from '../../components/page.ts'
import { panel, panelBody, panelHeader, panelTitle } from '../../components/panel.ts'

export function PageHeader({ title, intro }: { title: string; intro?: ReactNode }) {
  return (
    <>
      {/* The title stays pinned while the page scrolls (it spans the main area's padding, so the
          content passes under it); the intro scrolls away with the page. Neither is printed (the
          card pages print only the cards). Keep PageHeader a direct child of the page: a sticky
          element only stays pinned inside its own parent. */}
      {/* The title bar of /scan and /st5 (the user, 2026-12-14): white with a soft shadow, 8px above and 7px below
          (the user, 2026-12-18: 63px tall; it had 20px above and below). */}
      <header className={`sticky top-page z-20 -mt-2 border-b border-line bg-paper pt-2 pb-[0.4375rem] shadow-sm print:hidden ${pageBleed} ${pageX}`}>
        <div className={titleRow}>
          <h1 className="font-display text-h2">{title}</h1>
        </div>
      </header>
      <div className="mb-6 print:hidden">{intro && <p className="mt-3 max-w-3xl text-body text-muted">{intro}</p>}</div>
    </>
  )
}

/** One block of an admin page, in the card every other screen uses (components/panel.ts, like Daftar
 * Produksi; the user, 2026-12-14), spaced like the /st5 lists: only the title in the header band, an
 * action such as Export Excel on its right; the intro opens the padded body, as /st5's "Scan tag
 * barang: …" does. A table runs edge to edge in `tableWrap` (styles.ts),
 * its header row `panelThead`. Printed (Semua kartu) it is plain, without border or shadow. */
export function Section({
  title,
  children,
  intro,
  aside,
}: {
  title: string
  children: ReactNode
  intro?: ReactNode
  aside?: ReactNode
}) {
  return (
    // 15px between cards, like the /st5 lists (Daftar terima, Sudah disimpan hari ini; the user, 2026-12-14).
    <section className={`${panel} mb-[0.9375rem] print:overflow-visible print:rounded-none print:border-0 print:shadow-none`}>
      <header className={`${panelHeader} print:px-0`}>
        <h2 className={panelTitle}>{title}</h2>
        {aside}
      </header>
      <div className={`${panelBody} print:px-0`}>
        {intro && <p className="mb-4 max-w-3xl text-body text-muted">{intro}</p>}
        {children}
      </div>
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

/** The button(s) at the end of a row of Fields. The row aligns from the top (`items-start`), so a hint
 * under one field never lifts that box above the others; this keeps an empty line where a Field has its
 * label, so the button sits level with the boxes (the user, 2026-12-14). Stacked on a phone, no gap. */
export function FieldAction({ children }: { children: ReactNode }) {
  return (
    <div>
      {/* Built like Field's label line (an inline span in a block), so it is exactly as tall. */}
      <span aria-hidden="true" className="hidden sm:block">
        <span className="text-body-sm font-medium">&nbsp;</span>
      </span>
      <span className="block sm:mt-1.5">{children}</span>
    </div>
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
