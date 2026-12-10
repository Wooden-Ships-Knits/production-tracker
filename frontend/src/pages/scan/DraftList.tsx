import type { ReactNode } from 'react'
import ExportButton from '../../components/ExportButton.tsx'
import type { Action } from '../../lib/api.ts'
import { excelFileName, factoryToday, sheet } from '../../lib/excel.ts'
import { dayTime, num, productTypeLabel, shortDate } from '../../lib/format.ts'
import type { ScanItem } from '../../lib/outbox.ts'
import {
  confirmation,
  missing,
  processLabel,
  processPart,
  productType,
  soNumber,
  workTimes,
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
}

/** A field the leader has to fill in before Konfirmasi (glyph and word, not colour alone). */
function Lacking() {
  return (
    <span className="inline-flex items-center gap-1 whitespace-nowrap rounded-full bg-sun-soft px-2 py-0.5 text-body-sm font-medium text-sun-ink">
      <span aria-hidden="true">!</span> Belum diisi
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
  start: ReactNode
  finish: string
  so: ReactNode
  kind: string | null
  part: string | null
  /** "Hanging swatch · KALE GREEN · S/M": what the table shows in columns of its own when wide. */
  details: string
}

function rowOf(item: ScanItem, items: ScanItem[]): Row {
  const info = item.info
  const draft = item.state === 'draft'
  const times = workTimes(item, items)
  const lacks = missing(item, items)
  const kind = productTypeLabel(productType(item))
  return {
    item,
    draft,
    qty: rowQty(item),
    max: info?.product_qty ?? null,
    state: confirmation(item),
    start: times.start ? dayTime(times.start) : lacks.includes('start') ? <Lacking /> : '–',
    finish: times.finish ? dayTime(times.finish) : '–',
    so: soNumber(item) ?? (lacks.includes('so') ? <Lacking /> : '–'),
    kind,
    part: processPart(item),
    details: [kind, info?.color, info?.size].filter(Boolean).join(' · '),
  }
}

/** Qty as the list shows it: a draft's typed qty, else what the server applied; null = "sisa". */
function rowQty(item: ScanItem): number | null {
  if (item.state === 'draft') return item.body.qty ?? null
  return item.response?.qty ?? item.body.qty ?? null
}

/** What the Status chip says beyond Draft / Terkonfirmasi: what a draft still lacks, or the
 * server's answer (waiting, rejected, warning). */
function statusNote(item: ScanItem, items: ScanItem[]): string | null {
  if (item.state === 'draft') {
    const lacks = missing(item, items).map((m) => (m === 'so' ? 'SO' : 'Jam Mulai'))
    return lacks.length ? `Belum diisi: ${lacks.join(', ')}` : null
  }
  const state = confirmation(item)
  if (state.kind === 'waiting') return 'Menunggu terkirim'
  if (state.kind === 'reject') return state.reason ? `${state.text}: ${state.reason}` : state.text
  return state.reason ?? null
}

/** Daftar Produksi as a file: every row of the list, drafts on this device and confirmed scans. */
function listSheet(items: ScanItem[]) {
  return sheet<ScanItem>(
    'Daftar produksi',
    [
      { header: 'Jam scan', value: (item) => item.body.scanned_at, kind: 'datetime' },
      { header: 'Jam Mulai', value: (item) => workTimes(item, items).start, kind: 'datetime' },
      { header: 'Jam Selesai', value: (item) => workTimes(item, items).finish, kind: 'datetime' },
      { header: 'Barcode', value: (item) => item.body.barcode },
      { header: 'SO', value: (item) => soNumber(item) },
      { header: 'Jenis', value: (item) => productTypeLabel(productType(item)) },
      { header: 'Style', value: (item) => item.info?.style },
      { header: 'Warna', value: (item) => item.info?.color },
      { header: 'Size', value: (item) => item.info?.size },
      { header: 'Qty', value: rowQty, kind: 'number' },
      { header: 'Account', value: (item) => item.info?.account },
      { header: 'Line', value: (item) => item.info?.line_code },
      { header: 'Aksi', value: (item) => item.body.action },
      { header: 'Proses', value: processLabel },
      { header: 'Bagian', value: processPart },
      { header: 'Karyawan', value: (item) => item.info?.operator_name },
      { header: 'ID Karyawan', value: (item) => item.body.operator_badge },
      { header: 'Status', value: (item) => (item.state === 'draft' ? 'Draft' : 'Terkonfirmasi') },
      { header: 'Keterangan', value: (item) => statusNote(item, items) },
    ],
    items,
  )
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

function ActionChip({ action }: { action: Action }) {
  return (
    <span className={`whitespace-nowrap rounded-full px-2.5 py-0.5 text-body-sm font-medium ${ACTION_CHIP[action]}`}>
      {action}
    </span>
  )
}

function Worker({ item, inline = false }: { item: ScanItem; inline?: boolean }) {
  const name = item.info?.operator_name ?? 'Nama belum dicek'
  if (inline) return <>{`${name} (ID ${item.body.operator_badge})`}</>
  return (
    <>
      <span className="whitespace-nowrap">{name}</span>
      <span className="block text-body-sm text-muted">ID {item.body.operator_badge}</span>
    </>
  )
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
 * (DATE, TIME as Jam Mulai and Jam Selesai, SO, STYLE, COLOR, SIZE, QTY, ACCOUNT, LINE, STATUS, MINUTE PRODUCE, TOTAL
 * MINUTE) plus the process and its sweater part, the worker and whether the leader confirmed it. Konfirmasi sends every draft at
 * once; confirmed rows stay in the list (read-only), and a new scan of the same job (e.g. its
 * SELESAI) is a new row the leader confirms again. Qty and Hapus are only for drafts. */
export default function DraftList({ items, confirmCount, confirming, onConfirm, onQty, onRemove }: DraftListProps) {
  const pieces = items.reduce((sum, item) => {
    if (confirmation(item).kind === 'reject') return sum
    return sum + (item.response?.qty ?? item.body.qty ?? 0)
  }, 0)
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
        <div className="flex flex-wrap items-center gap-3">
          {/* The rows on screen as an Excel file (drafts too: they live only on this device). Scan-safe:
              it never takes focus by itself, and useScanner cancels the scanner's keys, so a scan
              never presses it. */}
          <ExportButton
            fileName={excelFileName(['Daftar produksi'], factoryToday())}
            sheets={() => [listSheet(items)]}
            disabled={items.length === 0}
          />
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
        </div>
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
                  <th className={th}>Jam Mulai</th>
                  <th className={th}>Jam Selesai</th>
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
                      <td className={`${td} whitespace-nowrap tabular-nums`}>{row.start}</td>
                      <td className={`${td} whitespace-nowrap tabular-nums`}>{row.finish}</td>
                      <td className={`${td} whitespace-nowrap`}>{row.so}</td>
                      <td className={`${td} ${wide}`}>{row.kind ?? '–'}</td>
                      <td className={td}>
                        <span className="font-semibold">{info?.style ?? '–'}</span>
                        {row.details && <span className={`${compact} text-body-sm text-muted`}>{row.details}</span>}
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
                    </div>
                    <Qty row={row} onQty={onQty} />
                  </div>
                  <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-body-sm sm:grid-cols-[auto_1fr_auto_1fr]">
                    <Fact label="Tanggal">{shortDate(item.body.scanned_at)}</Fact>
                    <Fact label="SO">{row.so}</Fact>
                    <Fact label="Jam Mulai">{row.start}</Fact>
                    <Fact label="Jam Selesai">{row.finish}</Fact>
                    <Fact label="Proses">{[processLabel(item), row.part].filter(Boolean).join(', ')}</Fact>
                    <Fact label="Karyawan">
                      <Worker item={item} inline />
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
