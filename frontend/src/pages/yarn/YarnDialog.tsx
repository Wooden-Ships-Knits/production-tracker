import { useEffect, useEffectEvent, type ReactNode } from 'react'

/** The pop-up of Penerimaan Benang (Tambah benang, Detail benang), in the look of the other dialogs: title band,
 * a body that scrolls, a grey footer. Esc and a click outside close it, unless something is being saved or was filled in
 * (`filled`: then only its own Batal does). */
export default function YarnDialog({
  title,
  sub,
  wide = false,
  busy = false,
  filled = false,
  onClose,
  footer,
  children,
}: {
  title: string
  sub: ReactNode
  wide?: boolean
  busy?: boolean
  filled?: boolean
  onClose: () => void
  footer: ReactNode
  children: ReactNode
}) {
  const close = useEffectEvent(() => {
    if (!busy && !filled) onClose()
  })
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [])

  return (
    <div
      className="fixed inset-0 z-50 grid place-items-center bg-ink/30 p-4 backdrop-blur-sm animate-[backdrop-in_180ms_ease-out] sm:p-8"
      onClick={(e) => e.target === e.currentTarget && !busy && !filled && onClose()}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="yarn-dialog-title"
        className={`flex max-h-full w-full flex-col overflow-hidden rounded-lg bg-paper text-ink shadow-lg animate-[pop-in_220ms_cubic-bezier(0.2,0.9,0.3,1.1)] ${
          wide ? 'max-w-4xl' : 'max-w-2xl'
        }`}
      >
        <header className="border-b border-line px-6 py-4">
          <h2 id="yarn-dialog-title" className="font-display text-h2">
            {title}
          </h2>
          <div className="mt-1 text-body-lg">{sub}</div>
        </header>
        <div className="min-h-0 overflow-y-auto px-6 py-5">{children}</div>
        <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-line bg-snow px-6 py-4">{footer}</footer>
      </div>
    </div>
  )
}
