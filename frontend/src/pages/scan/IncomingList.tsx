import type { IncomingOut } from '../../lib/api.ts'
import { dayTime, num } from '../../lib/format.ts'

const th = 'px-3 py-2 text-left text-caption font-semibold uppercase tracking-wide text-muted whitespace-nowrap'
const td = 'px-3 py-2'

/** /st5 "Dikirim dari line": goods a line leader sent (Kirim ke ST5) that ST5 has not scanned
 * yet, newest first. Scanning a tag here receives it; the row goes once every sent piece is in. */
export default function IncomingList({ items }: { items: IncomingOut[] }) {
  const waiting = items.reduce((sum, i) => sum + i.waiting, 0)
  return (
    <section
      aria-labelledby="incoming-title"
      className="grid gap-3 rounded-xl border border-line bg-paper px-6 py-5 shadow-sm"
    >
      <header className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1">
        <h2 id="incoming-title" className="font-display text-h2">
          Dikirim dari line
        </h2>
        <p className="text-body-lg">
          <strong className="tabular-nums">{num(waiting)} pcs</strong>
          <span className="text-muted"> belum diterima · {num(items.length)} barang</span>
        </p>
      </header>
      <p className="text-body text-muted">Scan barcode-nya saat barang sampai di ST5.</p>
      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-body">
          <thead className="border-b border-line">
            <tr>
              <th className={th}>Barcode</th>
              <th className={th}>SO</th>
              <th className={th}>Style</th>
              <th className={th}>Color</th>
              <th className={th}>Size</th>
              <th className={th}>Line</th>
              <th className={`${th} text-right`}>Dikirim</th>
              <th className={`${th} text-right`}>Diterima</th>
              <th className={`${th} text-right`}>Belum diterima</th>
              <th className={th}>Terakhir dikirim</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {items.map((r) => (
              <tr key={r.barcode}>
                <td className={`${td} font-semibold tabular-nums`}>{r.barcode}</td>
                <td className={`${td} whitespace-nowrap`}>{r.so_number ?? '–'}</td>
                <td className={td}>{r.style ?? '–'}</td>
                <td className={td}>{r.color ?? '–'}</td>
                <td className={td}>{r.size ?? '–'}</td>
                <td className={td}>{r.line ?? '–'}</td>
                <td className={`${td} text-right tabular-nums`}>{num(r.sent)}</td>
                <td className={`${td} text-right tabular-nums`}>{num(r.received)}</td>
                <td className={`${td} text-right font-semibold tabular-nums text-sun-ink`}>{num(r.waiting)}</td>
                <td className={`${td} whitespace-nowrap tabular-nums`}>{dayTime(r.last_sent_at)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  )
}
