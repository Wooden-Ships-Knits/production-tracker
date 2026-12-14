import type { ShipmentOrder } from '../../lib/api.ts'
import { dateFormat } from '../../lib/intl.ts'

/** "Sab, 20 Des 2026". */
export const dateLabel = (iso: string) =>
  dateFormat({
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  }).format(new Date(`${iso}T00:00:00`))

export const todayIso = () => {
  const d = new Date()
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

/** Style, color, size: what is on the box. */
export const orderName = (o: ShipmentOrder) => [o.style, o.color, o.size].filter(Boolean).join(' / ')

/** T is the actual shipment date, K the target complete date used when T is empty. */
export const basisLabel = (basis: 'T' | 'K') => (basis === 'T' ? 'Shipment (T)' : 'Target selesai (K)')

/** Order status as a word, never colour alone. */
export function orderStatus(o: ShipmentOrder): { text: string; tone: 'ok' | 'part' | 'none' } {
  if (o.order_qty > 0 && o.packed >= o.order_qty) return { text: 'Siap kirim', tone: 'ok' }
  if (o.order_qty > 0 && o.received >= o.order_qty) return { text: 'Lengkap di gudang', tone: 'part' }
  if (o.received > 0) return { text: 'Sebagian di gudang', tone: 'part' }
  return { text: 'Belum di gudang', tone: 'none' }
}
