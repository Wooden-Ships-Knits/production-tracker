import type { ReactNode } from 'react'
import { paleOf, textOn, yarnLook } from '../lib/yarnColor.ts'

/** One yarn in a list: the whole box in the yarn's colour, the colour's name bold and a step larger (the user,
 * 2026-12-25), its amount at the end. `pale` steps back (given already). A colour the list does not have
 * (`lib/yarnColor.ts`) is a dashed box, so it is not taken for a white yarn. */
export default function YarnColorBox({
  name,
  title,
  pale = false,
  className = '',
  children,
}: {
  name: string
  title?: string
  pale?: boolean
  className?: string
  /** The amount. */
  children: ReactNode
}) {
  const { before, color, after, hex } = yarnLook(name)
  const fill = hex && (pale ? paleOf(hex) : hex)
  return (
    <li
      title={[title, hex ? null : 'Warnanya belum ada di daftar warna'].filter(Boolean).join('. ') || undefined}
      style={fill ? { backgroundColor: fill, color: textOn(fill) } : undefined}
      className={`flex max-w-full items-baseline justify-between gap-3 rounded-lg border px-2.5 py-1 ${pale ? 'border-line-strong' : 'border-muted'} ${hex ? '' : 'border-dashed bg-paper'} ${className}`}
    >
      <span className="min-w-0 break-words">
        {before}
        <span className={`text-body-lg ${pale ? '' : 'font-bold'}`}>{color}</span>
        {after}
      </span>
      <span className="shrink-0 whitespace-nowrap tabular-nums">{children}</span>
    </li>
  )
}
