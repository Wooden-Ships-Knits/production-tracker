import type { Shipping } from '../../lib/api.ts'
import { containerDay, isAsap } from '../../lib/shipping.ts'

/** A job's STOCK? (ASAP, PRE PRODUCE, …), FCL / AIR and an FCL order's container on /st5 (the user, 2026-12-22):
 * FCL or AIR alone, no date; the container by its day ("Container 6 Jan", from Salesforce's Est. Shipment). ASAP is
 * drawn warm so the warehouse sees it first; the word is always there, never the colour alone. */
interface Info {
  stock?: string | null
  shipping?: Shipping | null
  /** Salesforce's Est. Shipment ('01-06 FCL'), for the container's day */
  est?: string | null
}

const estTitle = (est: string | null | undefined) => (est ? `Est. Shipment di Salesforce: ${est}` : undefined)

const pill = 'rounded-full border px-3 py-0.5 text-body-sm font-semibold'

/** The Produk box: a pill each under the product's name, when the job has them. */
export function ShipPills({ stock, shipping, est }: Info) {
  const container = containerDay(shipping, est)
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
      {container && (
        <p className={`${pill} border-line bg-paper text-ink`} title={estTitle(est)}>
          Container {container}
        </p>
      )}
    </div>
  )
}

/** Daftar terima: all on a small line under the SO, wrapping when long; nothing when the job has neither. */
export function ShipLine({ stock, shipping, est }: Info) {
  const container = containerDay(shipping, est)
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
      {container && (
        <span className="whitespace-nowrap text-muted" title={estTitle(est)}>
          Container {container}
        </span>
      )}
    </span>
  )
}

/** Dashboard line's FCL/AIR cell (the user, 2026-12-24): the mode, an FCL order's container by its day under it. */
export function ShippingText({ shipping, est }: Pick<Info, 'shipping' | 'est'>) {
  const container = containerDay(shipping, est)
  if (!shipping) return <>–</>
  return (
    <>
      {shipping}
      {container && (
        <span className="block text-body-sm text-muted" title={estTitle(est)}>
          Container {container}
        </span>
      )}
    </>
  )
}

/** A list's Stock? cell. */
export function StockText({ stock }: Pick<Info, 'stock'>) {
  if (!stock) return <>–</>
  return <span className={isAsap(stock) ? 'font-semibold text-sun-ink' : undefined}>{stock}</span>
}
