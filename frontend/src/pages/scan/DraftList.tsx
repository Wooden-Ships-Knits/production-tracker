import type { Action } from '../../lib/api.ts'
import { dayTime, num, shortDate } from '../../lib/format.ts'
import type { ScanItem } from '../../lib/outbox.ts'
import { processLabel, processPart } from './draftText.ts'

/** MULAI is work still open (warning tone), SELESAI is work done (success tone); the word carries it too. */
const ACTION_CHIP: Record<Action, string> = {
  MULAI: 'bg-sun-soft text-sun-ink',
  SELESAI: 'bg-kale-soft text-kale-ink',
}

type Confirmation = 'draft' | 'waiting' | 'ok' | 'warn' | 'reject'

/** Where a scan is: not yet confirmed (draft), confirmed and on its way, or the server's answer. */
function confirmation(item: ScanItem): { kind: Confirmation; text: string } {
  if (item.state === 'draft') return { kind: 'draft', text: 'Belum dikonfirmasi' }
  if (item.state === 'failed') return { kind: 'reject', text: item.error ?? 'Tidak terkirim' }
  const r = item.response
  if (item.state === 'pending' || !r) return { kind: 'waiting', text: 'Terkonfirmasi, menunggu terkirim' }
  if (r.result === 'REJECTED') return { kind: 'reject', text: `Ditolak: ${r.reason ?? 'tanpa alasan'}` }
  if (r.warnings.length) return { kind: 'warn', text: `Terkonfirmasi: ${r.warnings.map((w) => w.message).join('. ')}` }
  return { kind: 'ok', text: 'Terkonfirmasi' }
}

/** Status is never colour alone: each state has a glyph and a word. */
const CONFIRM_TONE: Record<Confirmation, { mark: string; className: string }> = {
  draft: { mark: '•', className: 'bg-sun-soft text-sun-ink' },
  waiting: { mark: '↻', className: 'bg-blue-soft text-blue' },
  ok: { mark: '✓', className: 'bg-kale-soft text-kale-ink' },
  warn: { mark: '!', className: 'bg-sun-soft text-sun-ink' },
  reject: { mark: '✕', className: 'bg-red-soft text-red' },
}

interface DraftListProps {
  /** Today's scans on this device, drafts and confirmed ones, oldest first. */
  items: ScanItem[]
  /** Scans the Konfirmasi button would confirm (the drafts, plus a ready scan on screen). */
  confirmCount: number
  confirming: boolean
  onConfirm: () => void
  onQty: (id: string, qty: number | null) => void
  onRemove: (id: string) => void
}

/** The same piece of work: same job, process and sweater part (rejected scans never count). */
function sameWork(a: ScanItem, b: ScanItem): boolean {
  return (
    a.body.barcode === b.body.barcode &&
    (a.body.process_code ?? processLabel(a)) === (b.body.process_code ?? processLabel(b)) &&
    processPart(a) === processPart(b) &&
    confirmation(b).kind !== 'reject'
  )
}

/** Jam Mulai and Jam Selesai of a row. A MULAI row starts at its own time and finishes at the
 * worker's first SELESAI of the same work after it in the list. A SELESAI row finishes at its own
 * time and starts when the lot it closes was opened (kept on the draft, so a MULAI of another day
 * or computer counts too), else at the last MULAI of the same work before it in the list. The
 * same worker is preferred; times of another day show the date ("8 Des 16.40"). */
function workTimes(item: ScanItem, items: ScanItem[]): { start: string | null; finish: string | null } {
  const at = item.body.scanned_at
  const badge = item.body.operator_badge
  const prefer = (list: ScanItem[]) => list.find((x) => x.body.operator_badge === badge) ?? list[0]
  if (item.body.action === 'MULAI') {
    const after = items.filter((x) => x.body.action === 'SELESAI' && x.body.scanned_at >= at && sameWork(item, x))
    return { start: at, finish: prefer(after)?.body.scanned_at ?? null }
  }
  const before = items
    .filter((x) => x.body.action === 'MULAI' && x.body.scanned_at <= at && sameWork(item, x))
    .reverse()
  return { start: item.info?.started_at ?? prefer(before)?.body.scanned_at ?? null, finish: at }
}

const th = 'whitespace-nowrap px-3 py-2 text-left text-body-sm font-semibold text-muted'
const td = 'whitespace-nowrap px-3 py-2.5 align-middle'

/** The station's scans of today, under the scan boxes. The columns follow the line's scan sheet
 * (DATE, TIME as Jam Mulai and Jam Selesai, SO, STYLE, COLOR, SIZE, QTY, ACCOUNT, LINE, STATUS, MINUTE PRODUCE, TOTAL
 * MINUTE) plus the process and its sweater part, the worker and whether the leader confirmed it. Konfirmasi sends every draft at
 * once; confirmed rows stay in the list (read-only), and a new scan of the same job (e.g. its
 * SELESAI) is a new row the leader confirms again. Qty and Hapus are only for drafts. */
export default function DraftList({ items, confirmCount, confirming, onConfirm, onQty, onRemove }: DraftListProps) {
  const pieces = items.reduce((sum, item) => {
    if (confirmation(item).kind === 'reject') return sum
    return sum + (item.response?.qty ?? item.body.qty ?? 0)
  }, 0)
  const stepper =
    'grid size-9 place-items-center rounded-lg border border-line bg-paper font-display text-h3 shadow-sm hover:bg-subtle active:bg-line disabled:opacity-40'
  return (
    // overflow-hidden keeps the grey header row and footer inside the rounded corners; the shadow is
    // drawn outside the box, so it is not cut.
    <section
      aria-labelledby="drafts-title"
      className="min-w-0 overflow-hidden rounded-xl border border-line bg-paper shadow-sm"
    >
      {/* min-h keeps the header the same height when the button is hidden. */}
      <header className="flex min-h-17 flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b border-line px-5 py-3">
        {/* Same font as the scan headline ("Siapa yang bekerja di stasiun ini?"), at the h2 size. */}
        <h2 id="drafts-title" className="font-display text-h2">
          Daftar Produksi
        </h2>
        {/* The line leader confirms here, without an ID card; drafts stay on the device until then.
            Only shown while something waits for confirmation. */}
        {(confirmCount > 0 || confirming) && (
        <button
          type="button"
          onClick={onConfirm}
          disabled={confirming}
          className="h-11 rounded-lg bg-blue px-6 text-body font-semibold text-paper shadow-sm enabled:hover:bg-blue-hover disabled:cursor-not-allowed disabled:opacity-50"
        >
          {confirming ? 'Menyimpan…' : `Konfirmasi (${confirmCount})`}
        </button>
        )}
      </header>
      {items.length === 0 ? (
        <p className="px-5 py-6 text-body text-muted">Scan yang disimpan hari ini muncul di sini.</p>
      ) : (
        <div className="relative overflow-x-auto">
          <table className="w-full border-collapse text-body">
            <thead className="border-b border-line bg-snow">
              <tr>
                <th className={th}>Tanggal</th>
                <th className={th}>Jam Mulai</th>
                <th className={th}>Jam Selesai</th>
                <th className={th}>SO</th>
                <th className={th}>Style</th>
                <th className={th}>Warna</th>
                <th className={th}>Size</th>
                <th className={th}>Qty</th>
                <th className={th}>Account</th>
                <th className={th}>Line</th>
                {/* MULAI/SELESAI, called Aksi like its box on the scan screen; "Status" is the confirmation. */}
                <th className={th}>Aksi</th>
                <th className={th}>Proses</th>
                <th className={th}>Bagian</th>
                <th className={th}>Karyawan</th>
                <th className={`${th} text-right`}>Menit/pcs</th>
                <th className={`${th} text-right`}>Total menit</th>
                <th className={th}>Status</th>
                <th className={th}>
                  <span className="sr-only">Hapus</span>
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {items.map((item) => {
                const info = item.info
                const draft = item.state === 'draft'
                const max = info?.product_qty ?? null
                const qty = draft ? (item.body.qty ?? null) : (item.response?.qty ?? item.body.qty ?? null)
                const state = confirmation(item)
                const tone = CONFIRM_TONE[state.kind]
                const times = workTimes(item, items)
                return (
                  <tr key={item.id}>
                    <td className={`${td} tabular-nums`}>{shortDate(item.body.scanned_at)}</td>
                    <td className={`${td} tabular-nums`}>{times.start ? dayTime(times.start) : '–'}</td>
                    <td className={`${td} tabular-nums`}>{times.finish ? dayTime(times.finish) : '–'}</td>
                    <td className={td}>{info?.so_number ?? '–'}</td>
                    <td className={`${td} font-semibold`}>{info?.style ?? '–'}</td>
                    <td className={td}>{info?.color ?? '–'}</td>
                    <td className={td}>{info?.size ?? '–'}</td>
                    <td className={td}>
                      {draft ? (
                        <div className="flex items-center gap-1.5" role="group" aria-label={`Qty ${item.body.barcode}`}>
                          <button
                            type="button"
                            className={stepper}
                            aria-label="Kurangi qty"
                            disabled={qty === null || qty <= 1}
                            onClick={() => onQty(item.id, Math.max(1, (qty ?? 1) - 1))}
                          >
                            −
                          </button>
                          <output className="w-10 text-center font-display text-h3 tabular-nums">{qty ?? 'sisa'}</output>
                          <button
                            type="button"
                            className={stepper}
                            aria-label="Tambah qty"
                            disabled={qty !== null && max !== null && qty >= max}
                            onClick={() => onQty(item.id, (qty ?? 0) + 1)}
                          >
                            +
                          </button>
                        </div>
                      ) : (
                        <span className="block w-[7.75rem] text-center font-display text-h3 tabular-nums">
                          {qty ?? 'sisa'}
                        </span>
                      )}
                    </td>
                    <td className={td}>{info?.account ?? '–'}</td>
                    <td className={td}>{info?.line_code ?? '–'}</td>
                    <td className={td}>
                      <span
                        className={`rounded-full px-2.5 py-0.5 text-body-sm font-medium ${ACTION_CHIP[item.body.action]}`}
                      >
                        {item.body.action}
                      </span>
                    </td>
                    <td className={`${td} font-semibold`}>{processLabel(item)}</td>
                    <td className={td}>{processPart(item) ?? '–'}</td>
                    <td className={td}>
                      {info?.operator_name ?? 'Nama belum dicek'}
                      <span className="block text-body-sm text-muted">ID {item.body.operator_badge}</span>
                    </td>
                    {/* No minutes-per-piece data in the system yet (the sheet's MINUTE PRODUCE). */}
                    <td className={`${td} text-right text-muted`} title="Belum ada data menit per style">
                      –
                    </td>
                    <td className={`${td} text-right text-muted`} title="Belum ada data menit per style">
                      –
                    </td>
                    <td className={td}>
                      <span
                        className={`inline-flex max-w-72 items-center gap-1.5 rounded-full px-2.5 py-0.5 text-body-sm font-medium ${tone.className}`}
                        title={state.text}
                      >
                        <span aria-hidden="true">{tone.mark}</span>
                        <span className="truncate">{state.text}</span>
                      </span>
                    </td>
                    <td className={`${td} text-right`}>
                      {draft && (
                        <button
                          type="button"
                          onClick={() => onRemove(item.id)}
                          className="h-9 rounded-lg px-4 text-body font-semibold text-red hover:bg-red-soft"
                        >
                          Hapus
                        </button>
                      )}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
      {/* The totals sit under the rows, like the sum line of the scan sheet (rejected scans not counted). */}
      {pieces > 0 && (
        <footer className="flex justify-end border-t border-line bg-snow px-5 py-3 text-body">
          <p>
            Total <strong className="tabular-nums">{num(pieces)} pcs</strong>
          </p>
        </footer>
      )}
    </section>
  )
}
