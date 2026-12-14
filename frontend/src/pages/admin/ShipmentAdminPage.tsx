import { useState, type FormEvent } from 'react'
import {
  adminApi,
  readApi,
  type ShipmentBoard,
  type ShipmentImportReport,
  type ShipmentJob,
  type ShipmentOrder,
} from '../../lib/api.ts'
import ExportButton from '../../components/ExportButton.tsx'
import { excelFileName, factoryToday, sheet } from '../../lib/excel.ts'
import { num } from '../../lib/format.ts'
import { basisLabel, dateLabel, orderName, orderStatus, todayIso } from '../shipment/format.ts'
import { DateChooser, ShipmentSummary, StatusBadge } from '../shipment/ShipmentParts.tsx'
import { errorText, useLoad } from './helpers.ts'
import { btn, fileInput, input, tableBleed, td, th } from './styles.ts'
import { panelThead } from '../../components/panel.ts'
import { Field, Notice, PageHeader, Section } from './ui.tsx'
import { usePagination } from '../../components/usePagination.tsx'
import { dateFormat } from '../../lib/intl.ts'

const ACTOR_KEY = 'shipment-actor'
type Act = (run: (actor: string) => Promise<unknown>, done: string) => Promise<boolean>

/** The orders of the shipment date as the table shows them, and their kanban barcodes. */
function boardSheets(board: ShipmentBoard) {
  const jobs = board.orders.flatMap((order) => order.jobs.map((job) => ({ order, job })))
  return [
    sheet<ShipmentOrder>(
      'Order',
      [
        { header: 'SO', value: (o) => o.so_number },
        { header: 'Style', value: (o) => o.style },
        { header: 'Warna', value: (o) => o.color },
        { header: 'Size', value: (o) => o.size },
        { header: 'Kategori', value: (o) => o.category },
        { header: 'Kanal', value: (o) => o.channel },
        { header: 'Client', value: (o) => o.client },
        { header: 'Line', value: (o) => o.line_name },
        { header: basisLabel('T'), value: (o) => o.ship_date, kind: 'date' },
        { header: basisLabel('K'), value: (o) => o.target_date, kind: 'date' },
        { header: 'Order', value: (o) => o.order_qty, kind: 'number' },
        { header: 'Diterima', value: (o) => o.received, kind: 'number' },
        { header: 'Dipacking', value: (o) => o.packed, kind: 'number' },
        { header: 'Status', value: (o) => orderStatus(o).text },
        { header: 'Jumlah barcode', value: (o) => o.jobs.length, kind: 'number' },
        { header: 'Masalah', value: (o) => o.issues.join('; ') },
      ],
      board.orders,
    ),
    sheet<{ order: ShipmentOrder; job: ShipmentJob }>(
      'Barcode kanban',
      [
        { header: 'SO', value: (r) => r.order.so_number },
        { header: 'Style / warna / size', value: (r) => orderName(r.order) },
        { header: 'Barcode', value: (r) => r.job.barcode },
        { header: 'Line', value: (r) => r.job.line_code },
        { header: 'Kanal', value: (r) => r.job.channel },
        { header: 'Kanban', value: (r) => r.job.qty, kind: 'number' },
        { header: 'Diterima', value: (r) => r.job.received, kind: 'number' },
      ],
      jobs,
    ),
  ]
}

/** Warehouse staff: import the shipment plan, pack orders, correct receipts, close a date. */
export default function ShipmentAdminPage() {
  const [date, setDate] = useState(todayIso)
  const [actor, setActor] = useState(() => localStorage.getItem(ACTOR_KEY) ?? '')
  const { data: board, error, reload } = useLoad(() => readApi.shipment(date), date)
  const [notice, setNotice] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null)
  const [open, setOpen] = useState<string | null>(null)

  const act: Act = async (run, done) => {
    const name = actor.trim()
    if (!name) {
      setNotice({ tone: 'error', text: 'Isi nama petugas dulu: setiap packing dan koreksi dicatat dengan nama.' })
      return false
    }
    localStorage.setItem(ACTOR_KEY, name)
    try {
      await run(name)
      setNotice({ tone: 'ok', text: done })
      reload()
      return true
    } catch (e) {
      setNotice({ tone: 'error', text: errorText(e) })
      return false
    }
  }

  return (
    <>
      <PageHeader
        title="Shipment"
        intro="Order dari rencana shipment (sheet RAW Master Updated), dicocokkan dengan barcode kanban lewat SO, style, warna dan size. Gudang menerima lewat scan ST5; di sini packing, koreksi penerimaan dan penutupan shipment."
      />

      <Section
        title="Import rencana shipment"
        intro="Excel dengan sheet RAW Master Updated (atau CSV dengan kolom yang sama). Kolom A SO, D style, E warna, F size, I line, K target selesai, R client, T tanggal shipment, AB klasifikasi, AM qty order. Order yang tidak ada di file tetap disimpan."
      >
        <ImportPlan onDone={reload} />
      </Section>

      <Section title="Packing dan penutupan">
        <div className="grid gap-6">
          <div className="max-w-sm">
            <Field label="Nama petugas" hint="Dicatat di setiap packing, koreksi dan penutupan.">
              <input className={input} value={actor} onChange={(e) => setActor(e.target.value)} maxLength={60} />
            </Field>
          </div>
          <DateChooser value={date} dates={board?.dates ?? []} onChange={setDate} />
          {error && <Notice tone="error">{error}</Notice>}
          {notice && <Notice tone={notice.tone}>{notice.text}</Notice>}
          {board && board.orders.length === 0 && (
            <p className="text-muted">Tidak ada order dengan tanggal shipment {dateLabel(date)}.</p>
          )}
          {board && board.orders.length > 0 && (
            <>
              <ShipmentSummary board={board} />
              <div className="grid gap-3">
                <div className="flex justify-end">
                  <ExportButton
                    fileName={excelFileName(['Shipment', board.date], factoryToday())}
                    sheets={() => boardSheets(board)}
                  />
                </div>
                <OrderTable board={board} open={open} onToggle={(k) => setOpen(open === k ? null : k)} act={act} />
              </div>
              <CloseForm board={board} act={act} />
            </>
          )}
        </div>
      </Section>
    </>
  )
}

function ImportPlan({ onDone }: { onDone: () => void }) {
  const [file, setFile] = useState<File | null>(null)
  const [busy, setBusy] = useState(false)
  const [report, setReport] = useState<ShipmentImportReport | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (!file) return
    setBusy(true)
    setProblem(null)
    try {
      setReport(await adminApi.importShipmentPlan(file))
      onDone()
    } catch (e) {
      setProblem(errorText(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <form onSubmit={submit} className="grid max-w-3xl gap-4">
      <Field label="File rencana shipment (.xlsx atau .csv)">
        <input type="file" accept=".xlsx,.xlsm,.csv" className={fileInput} onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
      </Field>
      <div>
        <button type="submit" className={btn.primary} disabled={!file || busy}>
          {busy ? 'Mengimpor…' : 'Import'}
        </button>
      </div>
      {problem && <Notice tone="error">{problem}</Notice>}
      {report && (
        <Notice tone={report.skipped_count ? 'info' : 'ok'}>
          {num(report.inserted)} order baru, {num(report.updated)} diperbarui, {num(report.unchanged)} tetap,{' '}
          {num(report.skipped_count)} dilewati. Sekarang {num(report.orders)} order, {num(report.orders_with_kanban)}{' '}
          sudah punya barcode kanban.
        </Notice>
      )}
      {report && report.skipped.length > 0 && (
        <div className="grid gap-2">
          <div className="flex justify-end">
            <ExportButton
              fileName={excelFileName(['Import rencana shipment', 'dilewati'], factoryToday())}
              sheets={() => [
                sheet<ShipmentImportReport['skipped'][number]>(
                  'Dilewati',
                  [
                    { header: 'Baris', value: (r) => r.row, kind: 'number' },
                    { header: 'Order', value: (r) => r.order },
                    { header: 'Alasan dilewati', value: (r) => r.reason },
                  ],
                  report.skipped,
                ),
              ]}
            />
          </div>
          <table className="w-full text-left">
            <thead>
              <tr>
                <th className={th}>Baris</th>
                <th className={th}>Order</th>
                <th className={th}>Alasan dilewati</th>
              </tr>
            </thead>
            <tbody>
              {report.skipped.map((s) => (
                <tr key={`${s.row}-${s.reason}`}>
                  <td className={`${td} tabular-nums`}>{s.row}</td>
                  <td className={td}>{s.order}</td>
                  <td className={td}>{s.reason}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </form>
  )
}

function OrderTable({
  board,
  open,
  onToggle,
  act,
}: {
  board: ShipmentBoard
  open: string | null
  onToggle: (key: string) => void
  act: Act
}) {
  // Every order of the date is loaded (Export takes them all); the table draws a page.
  const paged = usePagination(board.orders, board.date, 'order')
  return (
    <>
    <div ref={paged.top} className={`${tableBleed} scroll-mt-24`}>
      <table className="w-full min-w-[60rem] text-left tabular-nums">
        <thead className={panelThead}>
          <tr>
            <th className={th}>SO</th>
            <th className={th}>Style / warna / size</th>
            <th className={th}>Line</th>
            <th className={`${th} text-right`}>Order</th>
            <th className={`${th} text-right`}>Diterima</th>
            <th className={`${th} text-right`}>Dipacking</th>
            <th className={th}>Status</th>
            <th className={th}>
              <span className="sr-only">Kelola</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {paged.rows.map((o) => (
            <OrderRow
              key={o.order_key}
              order={o}
              closed={board.closed !== null}
              expanded={open === o.order_key}
              onToggle={() => onToggle(o.order_key)}
              act={act}
            />
          ))}
        </tbody>
      </table>
    </div>
    {/* Outside the sideways-scrolling box, so the pager stays put on a narrow screen. */}
    <div className="-mx-5">{paged.pager}</div>
    </>
  )
}

function OrderRow({
  order: o,
  closed,
  expanded,
  onToggle,
  act,
}: {
  order: ShipmentOrder
  closed: boolean
  expanded: boolean
  onToggle: () => void
  act: Act
}) {
  return (
    <>
      <tr>
        <td className={`${td} whitespace-nowrap`}>{o.so_number}</td>
        <td className={td}>
          <span className="font-semibold">{orderName(o)}</span>
          <span className="block text-body-sm text-muted">
            {o.category} · {o.channel ?? 'tanpa kanal'} · {num(o.jobs.length)} barcode
          </span>
          {o.issues.map((issue) => (
            <span key={issue} className="block text-body-sm font-semibold text-red">
              ! {issue}
            </span>
          ))}
        </td>
        <td className={td}>{o.line_name ?? '–'}</td>
        <td className={`${td} text-right`}>{num(o.order_qty)}</td>
        <td className={`${td} text-right`}>{num(o.received)}</td>
        <td className={`${td} text-right`}>{num(o.packed)}</td>
        <td className={td}>
          <StatusBadge order={o} />
        </td>
        <td className={td}>
          <button type="button" className={btn.small} aria-expanded={expanded} onClick={onToggle}>
            {expanded ? 'Tutup' : 'Kelola'}
          </button>
        </td>
      </tr>
      {expanded && (
        <tr>
          <td colSpan={8} className="border-b border-line bg-snow px-3 py-4">
            {closed ? (
              <p className="text-muted">Shipment ini sudah ditutup: packing dan koreksi terkunci.</p>
            ) : (
              <OrderActions order={o} act={act} />
            )}
          </td>
        </tr>
      )}
    </>
  )
}

function QtyReason({
  label,
  max,
  start,
  needReason,
  button,
  onSubmit,
}: {
  label: string
  max: number
  start: number
  needReason: boolean
  button: string
  onSubmit: (qty: number, reason: string) => Promise<boolean>
}) {
  const [qty, setQty] = useState(String(Math.max(Math.min(start, max), 0)))
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const n = Number(qty)
  const valid = Number.isInteger(n) && n >= 1 && n <= max && (!needReason || reason.trim().length >= 5)
  const submit = async (event: FormEvent) => {
    event.preventDefault()
    setBusy(true)
    if (await onSubmit(n, reason.trim())) setReason('')
    setBusy(false)
  }
  return (
    <form onSubmit={submit} className="flex flex-wrap items-end gap-3">
      <label className="grid gap-1 text-body-sm font-semibold">
        {label}
        <input
          className={`${input} w-24 tabular-nums`}
          inputMode="numeric"
          value={qty}
          onChange={(e) => setQty(e.target.value.replace(/\D/g, ''))}
        />
      </label>
      {needReason && (
        <label className="grid min-w-64 flex-1 gap-1 text-body-sm font-semibold">
          Alasan (min. 5 huruf)
          <input className={input} value={reason} maxLength={200} onChange={(e) => setReason(e.target.value)} />
        </label>
      )}
      <button type="submit" className={needReason ? btn.secondary : btn.primary} disabled={!valid || busy}>
        {button}
      </button>
      <span className="pb-2 text-body-sm text-muted tabular-nums">maks. {num(max)} pcs</span>
    </form>
  )
}

function OrderActions({ order: o, act }: { order: ShipmentOrder; act: Act }) {
  const packable = o.received - o.packed
  const id = () => crypto.randomUUID()
  return (
    <div className="grid gap-6">
      <div className="grid gap-3">
        <h3 className="font-semibold">Packing</h3>
        {packable > 0 ? (
          <QtyReason
            label="Qty dipacking"
            max={packable}
            start={packable}
            needReason={false}
            button="Pack"
            onSubmit={(qty) =>
              act(
                (actor) => adminApi.pack({ event_id: id(), order_key: o.order_key, qty, actor }),
                `${num(qty)} pcs ${orderName(o)} dipacking.`,
              )
            }
          />
        ) : (
          <p className="text-muted">
            {o.received === 0 ? 'Belum ada barang diterima gudang.' : 'Semua barang yang diterima sudah dipacking.'}
          </p>
        )}
        {o.packed > 0 && (
          <QtyReason
            label="Batalkan packing"
            max={o.packed}
            start={1}
            needReason
            button="Batalkan packing"
            onSubmit={(qty, reason) =>
              act(
                (actor) => adminApi.unpack({ event_id: id(), order_key: o.order_key, qty, actor, reason }),
                `Packing ${num(qty)} pcs dibatalkan.`,
              )
            }
          />
        )}
      </div>

      <div className="grid gap-3">
        <h3 className="font-semibold">Barcode kanban dan koreksi penerimaan</h3>
        <p className="max-w-3xl text-body-sm text-muted">
          Koreksi mengurangi barang yang sudah diterima ST5 untuk satu barcode, dicatat sebagai transaksi baru dengan
          alasan. Tidak bisa di bawah yang sudah dipacking: batalkan packing dulu.
        </p>
        {o.jobs.length === 0 && <p className="text-muted">Belum ada barcode kanban untuk order ini.</p>}
        {o.jobs.map((job) => (
          <div key={job.barcode} className="grid gap-2 rounded-lg border border-line bg-paper px-4 py-3">
            <p>
              <span className="font-semibold tabular-nums">{job.barcode}</span>{' '}
              <span className="text-muted">
                {job.line_code ?? 'tanpa line'} · kanban {num(job.qty)} pcs · diterima {num(job.received)} pcs
              </span>
            </p>
            {job.received > 0 && (
              <QtyReason
                label="Qty dikoreksi"
                max={job.received}
                start={1}
                needReason
                button="Koreksi penerimaan"
                onSubmit={(qty, reason) =>
                  act(
                    (actor) => adminApi.unreceive({ event_id: id(), barcode: job.barcode, qty, actor, reason }),
                    `Penerimaan ${job.barcode} dikurangi ${num(qty)} pcs.`,
                  )
                }
              />
            )}
          </div>
        ))}
      </div>
    </div>
  )
}

function CloseForm({ board, act }: { board: ShipmentBoard; act: Act }) {
  const [boxes, setBoxes] = useState('')
  const [docs, setDocs] = useState(false)
  const [sure, setSure] = useState(false)
  if (board.closed) {
    return (
      <Notice tone="ok">
        ✓ Shipment {dateLabel(board.date)} ditutup{' '}
        {dateFormat({ dateStyle: 'medium', timeStyle: 'short' }).format(new Date(board.closed.closed_at))} oleh{' '}
        {board.closed.actor}, {num(board.closed.box_count)} box.
      </Notice>
    )
  }
  const short = board.orders.filter((o) => o.packed !== o.order_qty).length
  const count = Number(boxes)
  const ready = board.can_close && docs && Number.isInteger(count) && count >= 1
  const close = () =>
    act(
      (actor) => adminApi.closeShipment({ date: board.date, box_count: count, docs_checked: true, actor }),
      `Shipment ${dateLabel(board.date)} ditutup.`,
    ).then(() => setSure(false))
  return (
    <section aria-labelledby="close-title" className="grid max-w-3xl gap-3 rounded-lg border border-line bg-paper px-5 py-4">
      <h3 id="close-title" className="font-display text-h3">
        Tutup shipment {dateLabel(board.date)}
      </h3>
      <p className="text-muted">
        {short > 0
          ? `${num(short)} order belum selesai dipacking. Shipment bisa ditutup setelah semua order dipacking penuh.`
          : 'Semua order sudah dipacking penuh. Setelah ditutup, penerimaan, packing dan koreksi untuk tanggal ini terkunci.'}
      </p>
      <div className="flex flex-wrap items-end gap-4">
        <label className="grid gap-1 text-body-sm font-semibold">
          Jumlah box
          <input
            className={`${input} w-28 tabular-nums`}
            inputMode="numeric"
            value={boxes}
            onChange={(e) => setBoxes(e.target.value.replace(/\D/g, ''))}
          />
        </label>
        <label className="flex items-center gap-2 pb-2">
          <input type="checkbox" checked={docs} onChange={(e) => setDocs(e.target.checked)} />
          Daftar shipment, isi box dan dokumen sudah cocok
        </label>
      </div>
      <div className="flex flex-wrap gap-3">
        {!sure ? (
          <button type="button" className={btn.primary} disabled={!ready} onClick={() => setSure(true)}>
            Tutup shipment
          </button>
        ) : (
          <>
            <button type="button" className={btn.primary} onClick={() => void close()}>
              Ya, tutup {num(count)} box
            </button>
            <button type="button" className={btn.secondary} onClick={() => setSure(false)}>
              Batal
            </button>
          </>
        )}
      </div>
    </section>
  )
}
