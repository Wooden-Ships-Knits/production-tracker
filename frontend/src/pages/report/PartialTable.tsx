import type { PartialItem } from '../../lib/api.ts'
import { dayTime, num } from '../../lib/format.ts'

/** Barcodes the warehouse received only in part (e.g. 4/8): where the rest is still owed. */
export default function PartialTable({ items, total }: { items: PartialItem[]; total: number }) {
  const th = 'border-b border-line px-3 py-2 text-left text-body-sm font-semibold text-muted'
  const td = 'border-b border-line px-3 py-2'
  return (
    <section aria-labelledby="partial-title" className="min-w-0">
      <h2 id="partial-title" className="font-display text-h3">
        Belum lengkap di gudang <span className="tabular-nums text-muted">{num(total)} barcode</span>
      </h2>
      {items.length === 0 ? (
        <p className="mt-2 text-muted">Semua barcode yang sudah diterima gudang sudah lengkap.</p>
      ) : (
        <div className="mt-2 overflow-x-auto">
          <table className="w-full border-collapse">
            <thead>
              <tr>
                <th className={th}>Diterima</th>
                <th className={th}>SO</th>
                <th className={th}>Style</th>
                <th className={th}>Warna</th>
                <th className={th}>Ukuran</th>
                <th className={th}>Line</th>
                <th className={th}>Kanal</th>
                <th className={th}>Terakhir diterima</th>
              </tr>
            </thead>
            <tbody>
              {items.map((item) => (
                <tr key={item.barcode}>
                  <td className={td}>
                    <span className="rounded-sm bg-sun-soft px-2 py-0.5 font-semibold whitespace-nowrap tabular-nums text-sun-ink">
                      ◐ {item.received_qty}/{item.qty}
                    </span>
                  </td>
                  <td className={`${td} whitespace-nowrap`}>{item.so_number ?? '–'}</td>
                  <td className={td}>
                    {item.style ?? '–'}
                    <span className="block text-body-sm text-muted tabular-nums">{item.barcode}</span>
                  </td>
                  <td className={td}>{item.color ?? '–'}</td>
                  <td className={td}>{item.size ?? '–'}</td>
                  <td className={td}>{item.line_code}</td>
                  <td className={td}>{item.channel}</td>
                  <td className={`${td} whitespace-nowrap tabular-nums`}>
                    {item.last_received_at ? dayTime(item.last_received_at) : '–'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {total > items.length && (
            <p className="mt-2 text-body-sm text-muted">Menampilkan {num(items.length)} terbaru dari {num(total)}.</p>
          )}
        </div>
      )}
    </section>
  )
}
