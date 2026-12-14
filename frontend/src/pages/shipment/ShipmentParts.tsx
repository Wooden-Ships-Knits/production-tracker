import { useId } from 'react'
import type { ShipmentBoard, ShipmentDate, ShipmentGroup, ShipmentOrder } from '../../lib/api.ts'
import { cellX, panel, panelBody, panelHeader, panelThead, panelTitle } from '../../components/panel.ts'
import { num } from '../../lib/format.ts'
import { dateLabel, orderStatus } from './format.ts'

/** The headline numbers of one shipment date. */
export function ShipmentSummary({ board }: { board: ShipmentBoard }) {
  const t = board.totals
  const tiles = [
    { label: 'Order', value: t.order_qty, note: `${num(t.orders)} order` },
    { label: 'Diterima gudang (ST5)', value: t.received, note: 'dari qty order' },
    { label: 'Dipacking', value: t.packed, note: board.closed ? `ditutup, ${num(board.closed.box_count)} box` : 'siap kirim' },
    {
      label: 'Output gudang hari ini',
      value: board.output.today,
      note: `kemarin ${num(board.output.yesterday)} pcs, semua tanggal shipment`,
    },
  ]
  return (
    <section aria-label="Ringkasan shipment" className="grid gap-6 border-b border-line pb-8 md:grid-cols-[1.4fr_1fr_1fr_1fr_1.2fr]">
      <div>
        <p className="text-body font-semibold text-muted">Belum diterima gudang (WIP)</p>
        <p className="font-display text-display tabular-nums">
          {num(t.wip)} <span className="text-body-lg font-medium text-muted">pcs</span>
        </p>
        <p className="mt-1 text-muted">{dateLabel(board.date)}</p>
      </div>
      {tiles.map((tile) => (
        <div key={tile.label}>
          <p className="text-body font-semibold text-muted">{tile.label}</p>
          <p className="font-display text-h1 tabular-nums">
            {num(tile.value)} <span className="text-body font-medium text-muted">pcs</span>
          </p>
          <p className="text-muted">{tile.note}</p>
        </div>
      ))}
    </section>
  )
}

/** Order / received / WIP / packed per group, with a meter of received against the order. */
export function ShipmentGroups({
  title,
  rows,
  nameOf = (key) => key,
}: {
  title: string
  rows: ShipmentGroup[]
  nameOf?: (key: string) => string
}) {
  const id = `${title.replace(/\W+/g, '-').toLowerCase()}-title`
  const shown = rows.filter((r) => r.orders > 0)
  return (
    <section aria-labelledby={id} className={panel}>
      <header className={panelHeader}>
        <h2 id={id} className={panelTitle}>
          {title}
        </h2>
      </header>
      {shown.length === 0 ? (
        <p className={`${panelBody} text-muted`}>Tidak ada order.</p>
      ) : (
        <table className="w-full text-left tabular-nums">
          <thead className={panelThead}>
            <tr className="text-body-sm text-muted">
              <th className={`${cellX} py-1 font-semibold`}>Grup</th>
              <th className={`${cellX} py-1 text-right font-semibold`}>Order</th>
              <th className={`${cellX} py-1 text-right font-semibold`}>Diterima</th>
              <th className={`${cellX} py-1 text-right font-semibold`}>WIP</th>
              <th className={`${cellX} py-1 text-right font-semibold`}>Dipacking</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((row) => {
              const pct = row.order_qty ? Math.min(100, (row.received / row.order_qty) * 100) : 0
              return (
                <tr key={row.key} className="border-t border-line">
                  <td className={`${cellX} py-2`}>
                    <span className="font-semibold">{nameOf(row.key)}</span>
                    <span className="mt-1 block h-2 rounded-sm bg-blue-soft" aria-hidden="true">
                      <span className="block h-2 rounded-r-[3px] bg-blue" style={{ width: `${pct}%` }} />
                    </span>
                  </td>
                  <td className={`${cellX} py-2 text-right`}>{num(row.order_qty)}</td>
                  <td className={`${cellX} py-2 text-right`}>{num(row.received)}</td>
                  <td className={`${cellX} py-2 text-right font-semibold`}>{num(row.wip)}</td>
                  <td className={`${cellX} py-2 text-right`}>{num(row.packed)}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
      )}
    </section>
  )
}

/** The shipment dates around the chosen one, each with its order qty and whether it is closed. */
export function DateChooser({
  value,
  dates,
  onChange,
}: {
  value: string
  dates: ShipmentDate[]
  onChange: (date: string) => void
}) {
  const id = useId()
  return (
    // "Tanggal shipment" above the row like the Nama petugas label above it; the date box in the middle of
    // the row of date buttons (the user, 2026-12-14). -mb-1 takes the scroll row's room for its scroll bar
    // out of the centring.
    <div role="group" aria-labelledby={`${id}-label`}>
      <label id={`${id}-label`} htmlFor={id} className="text-body-sm font-medium text-ink">
        Tanggal shipment
      </label>
      <div className="mt-1.5 flex flex-wrap items-center gap-3">
        <input
          id={id}
          type="date"
          className="rounded-lg border border-line bg-paper px-3 py-2 text-body font-normal text-ink"
          value={value}
          onChange={(e) => e.target.value && onChange(e.target.value)}
        />
        <div className="-mb-1 flex max-w-full min-w-60 flex-1 gap-2 overflow-x-auto pb-1">
          {dates.map((d) => (
            <button
              key={d.date}
              type="button"
              aria-pressed={d.date === value}
              onClick={() => onChange(d.date)}
              className={`shrink-0 rounded-lg border px-3 py-2 text-left ${
                d.date === value ? 'border-blue bg-blue text-paper shadow-sm' : 'border-line bg-paper hover:border-blue'
              }`}
            >
              <span className="block font-semibold">{dateLabel(d.date)}</span>
              <span className="block text-body-sm tabular-nums opacity-80">
                {num(d.order_qty)} pcs{d.closed ? ' · ditutup' : ''}
              </span>
            </button>
          ))}
        </div>
      </div>
    </div>
  )
}

export function StatusBadge({ order }: { order: ShipmentOrder }) {
  const status = orderStatus(order)
  const style = {
    ok: 'bg-kale-soft text-kale-ink',
    part: 'bg-sun-soft text-sun-ink',
    none: 'bg-snow text-muted border border-line',
  }[status.tone]
  const glyph = { ok: '✓', part: '◐', none: '○' }[status.tone]
  return (
    <span className={`inline-block rounded-sm px-2 py-0.5 text-caption font-semibold whitespace-nowrap ${style}`}>
      {glyph} {status.text}
    </span>
  )
}
