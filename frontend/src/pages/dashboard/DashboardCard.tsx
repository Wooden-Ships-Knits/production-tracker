import { use, type KeyboardEvent, type ReactNode } from 'react'
import { panel, panelHeader, panelTitle } from '../../components/panel.ts'
import { CardEditContext } from './cardEdit.ts'
import { WIDTHS } from './layout.ts'

const STEP: Record<string, -1 | 1> = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 }

/** One card of Dashboard line, as tall as its row. While the dashboard is being arranged (Atur tampilan) its title
 * band has the handle and Sembunyikan, a row of its own under it the width (in the band it pushed a small card's
 * title and Sembunyikan out), under that the card's own `settings`, and its content is faded and does nothing. */
export default function DashboardCard({
  title,
  aside,
  settings,
  children,
}: {
  title: ReactNode
  aside?: ReactNode
  settings?: ReactNode
  children: ReactNode
}) {
  const edit = use(CardEditContext)
  if (!edit) {
    return (
      <section className={`${panel} flex h-full flex-col`}>
        <header className={panelHeader}>
          <h2 className={panelTitle}>{title}</h2>
          {aside}
        </header>
        {children}
      </section>
    )
  }
  const onKeyDown = (e: KeyboardEvent) => {
    const by = STEP[e.key]
    if (!by) return
    e.preventDefault()
    edit.onStep(by)
  }
  return (
    <section
      className={`${panel} flex h-full flex-col outline-2 -outline-offset-2 outline-dashed ${
        edit.dragging ? 'shadow-lg outline-blue' : 'outline-blue/60'
      }`}
    >
      <header className={`${panelHeader} flex-nowrap pl-3`}>
        <span className="flex min-w-0 items-center gap-1.5">
          <button
            type="button"
            data-handle
            aria-label={`Pindahkan ${edit.name}: geser, atau pakai tombol panah`}
            onPointerDown={edit.onGrab}
            onKeyDown={onKeyDown}
            className={`grid size-8 shrink-0 touch-none place-items-center rounded-lg text-muted hover:bg-blue-soft hover:text-blue ${
              edit.dragging ? 'cursor-grabbing text-blue' : 'cursor-grab'
            }`}
          >
            <svg viewBox="0 0 16 16" aria-hidden="true" className="size-4" fill="currentColor">
              {[4, 8, 12].flatMap((y) => [5.5, 10.5].map((x) => <circle key={`${x} ${y}`} cx={x} cy={y} r="1.35" />))}
            </svg>
          </button>
          <h2 className={`${panelTitle} truncate`}>{title}</h2>
        </span>
        <button
          type="button"
          onClick={edit.onHide}
          aria-label={`Sembunyikan ${edit.name}`}
          className="h-8 shrink-0 rounded-lg px-2 text-body-sm font-semibold text-muted hover:bg-blue-soft hover:text-blue"
        >
          Sembunyikan
        </button>
      </header>
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 border-b border-line bg-blue-soft px-5 py-2">
        <span className="text-body-sm text-muted">Lebar kartu</span>
        <div role="group" aria-label={`Lebar ${edit.name}`} className="flex rounded-lg border border-line bg-paper p-0.5">
          {WIDTHS.map((w) => (
            <button
              key={w.key}
              type="button"
              aria-pressed={w.key === edit.width}
              onClick={() => edit.onWidth(w.key)}
              className={`h-7 rounded-md px-2 text-body-sm font-semibold ${
                w.key === edit.width ? 'bg-blue text-paper' : 'text-muted hover:text-blue'
              }`}
            >
              {w.label}
            </button>
          ))}
        </div>
      </div>
      {settings}
      <div inert className="flex min-h-0 flex-1 flex-col opacity-60">
        {children}
      </div>
    </section>
  )
}
