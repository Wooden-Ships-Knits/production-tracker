import type { ReactNode } from 'react'
import type { Action, TransferOut } from '../../lib/api.ts'
import { dayTime, num, productTypeLabel, shortDate } from '../../lib/format.ts'
import type { ScanItem } from '../../lib/outbox.ts'
import {
  confirmation,
  missing,
  processLabel,
  processPart,
  productType,
  sendable,
  soNumber,
  type Confirmation,
} from './draftText.ts'

/** MULAI is work still open (warning tone), SELESAI is work done (success tone); the word carries it too. */
const ACTION_CHIP: Record<Action, string> = {
  MULAI: 'bg-sun-soft text-sun-ink',
  SELESAI: 'bg-kale-soft text-kale-ink',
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
  /** Scans the line already sent to ST5 today, by scan_id. */
  sent: ReadonlyMap<string, TransferOut>
  /** Kirim ke ST5 in the footer: opens the pop-up where the leader checks the finished goods. */
  onSend: () => void
}

/** A field the leader has to fill in before Konfirmasi (glyph and word, not colour alone). */
function Lacking({ text = 'Belum diisi' }: { text?: string }) {
  return (
    <span className="inline-flex items-center gap-1 whitespace-nowrap rounded-full bg-sun-soft px-2 py-0.5 text-body-sm font-medium text-sun-ink">
      <span aria-hidden="true">!</span> {text}
    </span>
  )
}

const th = 'px-2.5 py-2 text-left align-bottom text-body-sm font-semibold text-muted'
const td = 'px-2.5 py-2.5 align-middle break-words'
/** Columns of their own only from 1680px; below that their value sits in a neighbour's cell. */
const wide = 'hidden min-[1680px]:table-cell'
/** That value in the neighbour's cell (1280–1679px), on its own line. */
const compact = 'block min-[1680px]:hidden'

interface Row {
  item: ScanItem
  draft: boolean
  qty: number | null
  max: number | null
  state: ReturnType<typeof confirmation>
  /** Jam: when this scan happened, i.e. when the process started (MULAI) or finished (SELESAI). */
  time: ReactNode
  so: ReactNode
  kind: string | null
  part: string | null
  /** "Hanging swatch · KALE GREEN · S/M": what the table shows in columns of its own when wide. */
  details: string
}

function rowOf(item: ScanItem, items: ScanItem[]): Row {
  const info = item.info
  const draft = item.state === 'draft'
  const lacks = missing(item, items)
  const kind = productTypeLabel(productType(item))
  return {
    item,
    draft,
    qty: draft ? (item.body.qty ?? null) : (item.response?.qty ?? item.body.qty ?? null),
    max: info?.product_qty ?? null,
    state: confirmation(item),
    // A SELESAI without a known start still needs its Jam Mulai (Lengkapi data) before Konfirmasi.
    time: lacks.includes('start') ? (
      <span className="grid justify-items-start gap-1">
        {dayTime(item.body.scanned_at)}
        <Lacking text="Jam Mulai belum diisi" />
      </span>
    ) : (
      dayTime(item.body.scanned_at)
    ),
    so: soNumber(item) ?? (lacks.includes('so') ? <Lacking /> : '–'),
    kind,
    part: processPart(item),
    details: [kind, info?.color, info?.size].filter(Boolean).join(' · '),
  }
}

const stepper =
  'grid size-8 place-items-center rounded-lg border border-line bg-paper font-display text-h3 shadow-sm hover:bg-subtle active:bg-line disabled:opacity-40'

/** Drafts: − qty + (the leader corrects it before Konfirmasi); confirmed scans: the number, as wide. */
function Qty({ row, onQty }: { row: Row; onQty: (id: string, qty: number | null) => void }) {
  const { item, qty, max } = row
  if (!row.draft) {
    return <span className="block w-[6.75rem] text-center font-display text-h3 tabular-nums">{qty ?? 'sisa'}</span>
  }
  return (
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
      <output className="w-8 text-center font-display text-h3 tabular-nums">{qty ?? 'sisa'}</output>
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
  )
}

/** The job (kanban barcode) of a scan: the server's answer, else the code scanned. */
const jobOf = (item: ScanItem) => item.response?.product?.barcode ?? item.body.barcode

/** In the Style cell, under type, colour and size: "Dikirim ke ST5" on every confirmed row of a job
 * the line sent (its MULAI and earlier steps too), so the leader sees at a glance what left the
 * line. A finished row still waiting for Kirim ke ST5 shows nothing until it is sent itself. */
function SentToSt5({
  item,
  sent,
  jobs,
}: {
  item: ScanItem
  sent: ReadonlyMap<string, TransferOut>
  jobs: ReadonlyMap<string, string>
}) {
  if (item.state === 'draft') return null
  const at = sent.get(item.id)?.sent_at ?? (sendable(item) ? undefined : jobs.get(jobOf(item)))
  if (!at) return null
  return (
    <span className="mt-1.5 flex items-center gap-1 whitespace-nowrap text-body-sm font-medium text-kale-ink">
      <span aria-hidden="true">✓</span> Dikirim ke ST5 {dayTime(at)}
    </span>
  )
}

/** A job the kanban planned for another line, worked on here after the leader said Ya. */
function OtherLineNote({ item }: { item: ScanItem }) {
  const planned = item.info?.planned_line
  if (!item.body.other_line_ok || !planned) return null
  return (
    <span
      className="mt-1.5 block text-body-sm font-medium text-sun-ink"
      title={`Awalnya line ${planned}, dikerjakan di line ${item.info?.worked_line ?? ''}`}
    >
      {planned} → {item.info?.worked_line}
    </span>
  )
}

/** MULAI / SELESAI as a chip (also in the Kirim ke ST5 pop-up). */
export function ActionChip({ action }: { action: Action }) {
  return (
    <span className={`whitespace-nowrap rounded-full px-2.5 py-0.5 text-body-sm font-medium ${ACTION_CHIP[action]}`}>
      {action}
    </span>
  )
}

/** The worker's name; their ID only stands in while the name is unknown. */
function Worker({ item }: { item: ScanItem }) {
  const name = item.info?.operator_name
  return <span className="whitespace-nowrap">{name ?? `ID ${item.body.operator_badge}`}</span>
}

/** Label, then why it was rejected (or the warning) in full: next to the label when it fits, else
 * on a new line, wrapping (never cut off). */
function Status({ row }: { row: Row }) {
  const { state } = row
  const tone = CONFIRM_TONE[state.kind]
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
      <span
        className={`inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-0.5 text-body-sm font-medium ${tone.className}`}
      >
        <span aria-hidden="true">{tone.mark}</span>
        {state.text}
      </span>
      {state.reason && (
        <span
          className={`min-w-0 text-body-sm text-pretty break-words ${state.kind === 'reject' ? 'text-red' : 'text-sun-ink'}`}
        >
          {state.reason}
        </span>
      )}
    </div>
  )
}

function RemoveButton({ onClick }: { onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="h-9 rounded-lg px-3 text-body font-semibold text-red hover:bg-red-soft"
    >
      Hapus
    </button>
  )
}

/** One label and value of a card (narrow screens). */
function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <>
      <dt className="text-muted">{label}</dt>
      <dd className="min-w-0 break-words">{children}</dd>
    </>
  )
}

/** The station's scans of today, under the scan boxes. The columns follow the line's scan sheet
 * (DATE, TIME as Jam: when the MULAI or SELESAI was scanned, SO, STYLE, COLOR, SIZE, QTY, ACCOUNT, LINE, STATUS, MINUTE PRODUCE, TOTAL
 * MINUTE) plus the process and its sweater part, the worker and whether the leader confirmed it. Konfirmasi sends every draft at
 * once; confirmed rows stay in the list (read-only), and a new scan of the same job (e.g. its
 * SELESAI) is a new row the leader confirms again. Qty and Hapus are only for drafts. */
export default function DraftList({ items, confirmCount, confirming, onConfirm, onQty, onRemove, sent, onSend }: DraftListProps) {
  const pieces = items.reduce((sum, item) => {
    if (confirmation(item).kind === 'reject') return sum
    return sum + (item.response?.qty ?? item.body.qty ?? 0)
  }, 0)
  // Finished rows (SELESAI at QC FINAL, confirmed) not sent yet: Kirim ke ST5 in the footer.
  const toSend = items.filter((item) => sendable(item) && !sent.has(item.id)).length
  // Jobs the line sent to ST5 today: barcode -> the last time.
  const jobs = new Map<string, string>()
  for (const t of sent.values()) {
    const last = jobs.get(t.barcode)
    if (!last || t.sent_at > last) jobs.set(t.barcode, t.sent_at)
  }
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
        <>
          {/* Never scrolls sideways; the layout follows the screen width instead. From 1680px every
              field has its own column. From 1280px (the scan boxes in a row) related fields share a
              cell: Jenis, Warna and Size under the style, Line under the account, Bagian under the
              process, Total menit under Menit/pcs. Below 1280px each scan is a card. Nothing is left out. */}
          <div className="relative hidden xl:block">
            <table className="w-full border-collapse text-body">
              <thead className="border-b border-line bg-snow">
                <tr>
                  <th className={th}>Tanggal</th>
                  <th className={th}>Jam</th>
                  <th className={th}>SO</th>
                  <th className={`${th} ${wide}`}>Jenis</th>
                  <th className={th}>Style</th>
                  <th className={`${th} ${wide}`}>Warna</th>
                  <th className={`${th} ${wide}`}>Size</th>
                  <th className={th}>Qty</th>
                  <th className={th}>
                    Account<span className={compact}> / Line</span>
                  </th>
                  <th className={`${th} ${wide}`}>Line</th>
                  {/* MULAI/SELESAI, called Aksi like its box on the scan screen; "Status" is the confirmation. */}
                  <th className={th}>Aksi</th>
                  <th className={th}>
                    Proses<span className={compact}> / Bagian</span>
                  </th>
                  <th className={`${th} ${wide}`}>Bagian</th>
                  <th className={th}>Karyawan</th>
                  <th className={`${th} text-right`}>Menit/pcs</th>
                  <th className={`${th} ${wide} text-right`}>Total menit</th>
                  <th className={th}>Status</th>
                  <th className={th}>
                    <span className="sr-only">Hapus</span>
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {items.map((item) => {
                  const row = rowOf(item, items)
                  const info = item.info
                  return (
                    <tr key={item.id}>
                      <td className={`${td} whitespace-nowrap tabular-nums`}>{shortDate(item.body.scanned_at)}</td>
                      <td className={`${td} whitespace-nowrap tabular-nums`}>{row.time}</td>
                      <td className={`${td} whitespace-nowrap`}>{row.so}</td>
                      <td className={`${td} ${wide}`}>{row.kind ?? '–'}</td>
                      <td className={td}>
                        <span className="font-semibold">{info?.style ?? '–'}</span>
                        {row.details && <span className={`${compact} text-body-sm text-muted`}>{row.details}</span>}
                        <OtherLineNote item={item} />
                        <SentToSt5 item={item} sent={sent} jobs={jobs} />
                      </td>
                      <td className={`${td} ${wide}`}>{info?.color ?? '–'}</td>
                      <td className={`${td} ${wide}`}>{info?.size ?? '–'}</td>
                      <td className={td}>
                        <Qty row={row} onQty={onQty} />
                      </td>
                      <td className={td}>
                        {info?.account ?? '–'}
                        {info?.line_code && <span className={`${compact} text-body-sm text-muted`}>{info.line_code}</span>}
                      </td>
                      <td className={`${td} ${wide}`}>{info?.line_code ?? '–'}</td>
                      <td className={td}>
                        <ActionChip action={item.body.action} />
                      </td>
                      <td className={td}>
                        <span className="font-semibold">{processLabel(item)}</span>
                        {row.part && <span className={`${compact} text-body-sm text-muted`}>{row.part}</span>}
                      </td>
                      <td className={`${td} ${wide}`}>{row.part ?? '–'}</td>
                      <td className={td}>
                        <Worker item={item} />
                      </td>
                      {/* No minutes-per-piece data in the system yet (the sheet's MINUTE PRODUCE). */}
                      <td className={`${td} text-right text-muted`} title="Belum ada data menit per style">
                        –<span className={`${compact} text-body-sm`}>Total –</span>
                      </td>
                      <td className={`${td} ${wide} text-right text-muted`} title="Belum ada data menit per style">
                        –
                      </td>
                      <td className={td}>
                        <Status row={row} />
                      </td>
                      <td className={`${td} text-right`}>
                        {row.draft && <RemoveButton onClick={() => onRemove(item.id)} />}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
          <ul className="divide-y divide-line xl:hidden">
            {items.map((item) => {
              const row = rowOf(item, items)
              const info = item.info
              return (
                <li key={item.id} className="grid gap-3 px-5 py-4">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="font-semibold break-words">{info?.style ?? item.body.barcode}</p>
                      {row.details && <p className="text-body-sm text-muted">{row.details}</p>}
                      <OtherLineNote item={item} />
                      <SentToSt5 item={item} sent={sent} jobs={jobs} />
                    </div>
                    <Qty row={row} onQty={onQty} />
                  </div>
                  <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-body-sm sm:grid-cols-[auto_1fr_auto_1fr]">
                    <Fact label="Tanggal">{shortDate(item.body.scanned_at)}</Fact>
                    <Fact label="SO">{row.so}</Fact>
                    <Fact label="Jam">{row.time}</Fact>
                    <Fact label="Proses">{[processLabel(item), row.part].filter(Boolean).join(', ')}</Fact>
                    <Fact label="Karyawan">
                      <Worker item={item} />
                    </Fact>
                    <Fact label="Account">{info?.account ?? '–'}</Fact>
                    <Fact label="Line">{info?.line_code ?? '–'}</Fact>
                    <Fact label="Menit/pcs">–</Fact>
                    <Fact label="Total menit">–</Fact>
                  </dl>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex min-w-0 flex-wrap items-center gap-2">
                      <ActionChip action={item.body.action} />
                      <Status row={row} />
                    </div>
                    {row.draft && <RemoveButton onClick={() => onRemove(item.id)} />}
                  </div>
                </li>
              )
            })}
          </ul>
        </>
      )}
      {/* The totals sit under the rows, like the sum line of the scan sheet (rejected scans not
          counted) on the left; Kirim ke ST5 on the right while finished rows wait to be sent. */}
      {(pieces > 0 || toSend > 0) && (
        <footer className="flex min-h-15 flex-wrap items-center justify-between gap-x-5 gap-y-2 border-t border-line bg-snow px-5 py-3 text-body">
          <p>
            Total <strong className="tabular-nums">{num(pieces)} pcs</strong>
          </p>
          {toSend > 0 && (
            <button
              type="button"
              onClick={onSend}
              className="h-10 whitespace-nowrap rounded-lg border border-blue bg-paper px-4 text-body font-semibold text-blue shadow-sm hover:bg-blue-soft"
            >
              Kirim ke ST5 ({num(toSend)})
            </button>
          )}
        </footer>
      )}
    </section>
  )
}
