import type { Shipping } from '../../lib/api.ts'
import { isAsap } from '../../lib/shipping.ts'

/** A job's STOCK? (ASAP, PRE PRODUCE, …) and FCL / AIR on /st5 (the user, 2026-12-22), FCL or AIR alone, no
 * date. ASAP is drawn warm so the warehouse sees it first; the word is always there, never the colour alone. */
interface Info {
  stock?: string | null
  shipping?: Shipping | null
}

const pill = 'rounded-full border px-3 py-0.5 text-body-sm font-semibold'

/** The Produk box: two pills under the product's name, when the job has them. */
export function ShipPills({ stock, shipping }: Info) {
  if (!stock && !shipping) return null
  return (
    <div className="flex flex-wrap justify-center gap-2">
      {stock && (
        <p
          className={`${pill} ${isAsap(stock) ? 'border-sun/40 bg-sun-soft text-sun-ink' : 'border-line bg-subtle text-ink'}`}
          title={`Stock? di kanban: ${stock}`}
        >
          <span className="sr-only">Stock? </span>
          {stock}
        </p>
      )}
      {shipping && (
        <p className={`${pill} border-line bg-paper text-ink`}>
          <span className="sr-only">Pengiriman </span>
          {shipping}
        </p>
      )}
    </div>
  )
}

/** Daftar terima: both on a small line under the SO, wrapping when long; nothing when the job has neither. */
export function ShipLine({ stock, shipping }: Info) {
  if (!stock && !shipping) return null
  return (
    <span className="mt-0.5 flex max-w-40 flex-wrap gap-x-2 whitespace-normal text-body-sm">
      {stock && (
        <span title={`Stock? di kanban: ${stock}`}>
          <span className="sr-only">Stock? </span>
          <StockText stock={stock} />
        </span>
      )}
      {shipping && (
        <span className="text-muted">
          <span className="sr-only">Pengiriman </span>
          {shipping}
        </span>
      )}
    </span>
  )
}

/** A list's Stock? cell. */
export function StockText({ stock }: Pick<Info, 'stock'>) {
  if (!stock) return <>–</>
  return <span className={isAsap(stock) ? 'font-semibold text-sun-ink' : undefined}>{stock}</span>
}
