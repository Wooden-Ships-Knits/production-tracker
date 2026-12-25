import { panel, panelHeader, panelThead, panelTitle } from '../../components/panel.ts'
import type { YarnReadyItem } from '../../lib/api.ts'
import { hhmm, shortSo } from '../../lib/format.ts'
import { grams } from '../../lib/yarn.ts'
import { readyTotal, readyYarns } from '../../lib/yarnPrep.ts'
import { actionCol, fullDate, right, rowButton, td, th } from './yarnText.ts'

const totalText = (r: YarnReadyItem) => {
  const total = readyTotal(r)
  return total === null ? '–' : grams(total)
}

/** What the yarn warehouse prepared and has not given yet (the user, 2026-12-25), whatever the period, the longest
 * waiting first. A working queue: every row at once, and nothing at all while it is empty. Berikan opens the item like
 * Beri sisa, no scan counted; a leader only sees what waits for their line. */
export default function ReadyList({
  rows,
  showLine,
  onTake,
}: {
  rows: YarnReadyItem[]
  showLine: boolean
  /** Only for who gives the yarn; a leader has no buttons here. */
  onTake?: (row: YarnReadyItem) => void
}) {
  if (rows.length === 0) return null
  return (
    <section aria-labelledby="yarn-ready-title" className={panel}>
      <header className={panelHeader}>
        <h2 id="yarn-ready-title" className={panelTitle}>
          <span className="text-kale-ink">✓</span> Siap diambil ({rows.length})
        </h2>
        <p className="text-body text-muted">Sudah disiapkan gudang benang, dari semua tanggal</p>
      </header>
      <div className="max-h-96 overflow-auto">
        <table className="w-full border-collapse text-body">
          <thead className={`${panelThead} sticky top-0 z-10`}>
            <tr>
              <th className={th}>SO</th>
              <th className={th}>Style</th>
              <th className={th}>Warna</th>
              <th className={th}>Size</th>
              {showLine && <th className={th}>Line</th>}
              <th className={th}>Benang</th>
              <th className={`${th} text-right`}>Total</th>
              <th className={th}>Disiapkan</th>
              {onTake && <th className={`${th} ${actionCol} bg-snow`}>Aksi</th>}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.ready_id} className="border-t border-line">
                <td className={`${td} tabular-nums`} title={r.so_number ?? undefined}>
                  {shortSo(r.so_number) ?? '–'}
                </td>
                <td className={td}>{r.style ?? '–'}</td>
                <td className={td}>{r.color ?? '–'}</td>
                <td className={td}>{r.size ?? '–'}</td>
                {showLine && <td className={td}>{r.line ?? '–'}</td>}
                <td className="min-w-60 px-2.5 py-2">{readyYarns(r)}</td>
                <td className={`${td} ${right} font-semibold`}>{totalText(r)}</td>
                <td className={td}>
                  {fullDate(r.at)} {hhmm(r.at)} <span className="text-muted">· {r.actor}</span>
                </td>
                {onTake && (
                  <td className={`${td} ${actionCol} bg-paper`}>
                    <button
                      type="button"
                      className={rowButton}
                      onClick={(e) => {
                        e.currentTarget.blur()
                        onTake(r)
                      }}
                    >
                      Berikan
                    </button>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  )
}
