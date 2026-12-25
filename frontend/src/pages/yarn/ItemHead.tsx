import type { ReactNode } from 'react'
import type { YarnProduct } from '../../lib/api.ts'
import { shortSo } from '../../lib/format.ts'
import { StockText } from '../scan/ShipInfo.tsx'
import { targetDay } from './yarnText.ts'

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-caption text-muted">{label}</dt>
      <dd className="text-body font-semibold">{children}</dd>
    </div>
  )
}

/** The kanban item on top of its card on Penerimaan Benang: photo, name and facts, with the line that
 * gets the yarn. */
export default function ItemHead({
  product,
  titleId,
  line,
  aside,
}: {
  product: YarnProduct
  titleId: string
  line: { label: string; value: ReactNode }
  /** At the end of the title's row. */
  aside?: ReactNode
}) {
  return (
    <div className="flex flex-wrap items-center gap-x-5 gap-y-3 px-5 py-4">
      {product.image_thumb_url && (
        <img src={product.image_thumb_url} alt="" className="size-20 shrink-0 rounded-lg border border-line object-cover" />
      )}
      <div className="grid min-w-0 flex-1 basis-72 gap-3">
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
          <h3 id={titleId} className="text-h3 font-semibold">
            {[product.style, product.color].filter(Boolean).join(' · ') || product.barcode}
          </h3>
          {aside}
        </div>
        <dl className="flex flex-wrap gap-x-7 gap-y-2">
          <Fact label="SO">{shortSo(product.so_number) ?? '–'}</Fact>
          <Fact label="Size">{product.size ?? '–'}</Fact>
          <Fact label="Qty">{product.qty} pcs</Fact>
          <Fact label="Akun">{product.account ?? '–'}</Fact>
          <Fact label="Stock?">
            <StockText stock={product.stock} />
          </Fact>
          <Fact label="HARI">{targetDay(product.target_date)}</Fact>
          <Fact label={line.label}>{line.value}</Fact>
          <Fact label="Barcode">
            <span className="tabular-nums">{product.barcode}</span>
          </Fact>
        </dl>
      </div>
    </div>
  )
}
