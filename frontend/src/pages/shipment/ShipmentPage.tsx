import { useEffect, useEffectEvent, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import ExportButton from '../../components/ExportButton.tsx'
import { cellX, panel, panelHeader, panelThead, panelTitle } from '../../components/panel.ts'
import {
  ApiError,
  readApi,
  type ShipmentBoard,
  type ShipmentGroup,
  type ShipmentJob,
  type ShipmentOrder,
} from '../../lib/api.ts'
import { excelFileName, factoryToday, sheet, type ExcelColumn, type ExcelSheet } from '../../lib/excel.ts'
import { num } from '../../lib/format.ts'
import { useEventStream } from '../../lib/useEventStream.ts'
import KeyPrompt from '../shared/KeyPrompt.tsx'
import AppMenu from '../shared/AppMenu.tsx'
import { useReadKey } from '../shared/useReadKey.ts'
import { basisLabel, dateLabel, orderName, orderStatus, todayIso } from './format.ts'
import { DateChooser, ShipmentGroups, ShipmentSummary, StatusBadge } from './ShipmentParts.tsx'
import { Loading } from '../../components/ui/loading.tsx'

const EMPTY = '(kosong)'

/** The group summaries under the headline: on screen and as sheets of the Excel file. */
const GROUPS: {
  title: string
  header: string
  rows: (board: ShipmentBoard) => ShipmentGroup[]
  nameOf?: (key: string) => string
}[] = [
  { title: 'Per line', header: 'Line', rows: (b) => b.by_line, nameOf: (k) => (k === EMPTY ? 'Tanpa line' : k) },
  {
    title: 'SY dan Wholesale',
    header: 'Kanal',
    rows: (b) => b.by_channel,
    nameOf: (k) => (k === EMPTY ? 'Tanpa kanal' : k),
  },
  { title: 'Per klasifikasi', header: 'Klasifikasi', rows: (b) => b.by_category },
  { title: 'Dasar tanggal', header: 'Dasar tanggal', rows: (b) => b.by_basis, nameOf: (k) => basisLabel(k as 'T' | 'K') },
]

const ORDER_COLUMNS: ExcelColumn<ShipmentOrder>[] = [
  { header: 'SO', value: (o) => o.so_number },
  { header: 'Style', value: (o) => o.style },
  { header: 'Warna', value: (o) => o.color },
  { header: 'Size', value: (o) => o.size },
  { header: 'Klasifikasi', value: (o) => o.category },
  { header: 'Client', value: (o) => o.client },
  { header: 'Line', value: (o) => o.line_name },
  { header: 'Kanal', value: (o) => o.channel },
  { header: 'Qty order', value: (o) => o.order_qty, kind: 'number' },
  { header: 'Diterima', value: (o) => o.received, kind: 'number' },
  { header: 'Belum diterima (WIP)', value: (o) => o.wip, kind: 'number' },
  { header: 'Dipacking', value: (o) => o.packed, kind: 'number' },
  { header: 'Status', value: (o) => orderStatus(o).text },
  { header: 'Jumlah barcode kanban', value: (o) => o.jobs.length, kind: 'number' },
  { header: 'Dasar tanggal', value: (o) => basisLabel(o.basis) },
  { header: 'Tanggal shipment (T)', value: (o) => o.ship_date, kind: 'date' },
  { header: 'Target selesai (K)', value: (o) => o.target_date, kind: 'date' },
  { header: 'Masalah', value: (o) => o.issues.join('; ') },
]

/** The kanban barcodes behind each order (the screen shows only how many). */
const JOB_COLUMNS: ExcelColumn<ShipmentJob & { order: ShipmentOrder }>[] = [
  { header: 'Barcode', value: (j) => j.barcode },
  { header: 'SO', value: (j) => j.order.so_number },
  { header: 'Style', value: (j) => j.order.style },
  { header: 'Warna', value: (j) => j.order.color },
  { header: 'Size', value: (j) => j.order.size },
  { header: 'Line', value: (j) => j.line_code },
  { header: 'Kanal', value: (j) => j.channel },
  { header: 'Qty kanban', value: (j) => j.qty, kind: 'number' },
  { header: 'Diterima', value: (j) => j.received, kind: 'number' },
]

/** The board of one shipment date: orders, their barcodes, then the group summaries. */
function shipmentSheets(board: ShipmentBoard): ExcelSheet[] {
  return [
    sheet('Order', ORDER_COLUMNS, board.orders),
    sheet(
      'Barcode kanban',
      JOB_COLUMNS,
      board.orders.flatMap((order) => order.jobs.map((job) => ({ ...job, order }))),
    ),
    ...GROUPS.map((g) =>
      sheet<ShipmentGroup>(
        g.title,
        [
          { header: g.header, value: (r) => (g.nameOf ? g.nameOf(r.key) : r.key) },
          { header: 'Jumlah order', value: (r) => r.orders, kind: 'number' },
          { header: 'Qty order', value: (r) => r.order_qty, kind: 'number' },
          { header: 'Diterima', value: (r) => r.received, kind: 'number' },
          { header: 'Belum diterima (WIP)', value: (r) => r.wip, kind: 'number' },
          { header: 'Dipacking', value: (r) => r.packed, kind: 'number' },
        ],
        // As on screen: groups without orders are left out.
        g.rows(board).filter((r) => r.orders > 0),
      ),
    ),
  ]
}

/** Shipment board: per shipment date, what the orders need, what the warehouse received and
 * packed, per line, SY / Wholesale and classification. Read-only; packing is in Admin > Shipment. */
export default function ShipmentPage() {
  const [params, setParams] = useSearchParams()
  const { apiKey, needKey, askForKey, acceptKey } = useReadKey()
  const date = params.get('date') ?? todayIso()
  const [board, setBoard] = useState<ShipmentBoard | null>(null)
  const [loading, setLoading] = useState(true)
  const [problem, setProblem] = useState<string | null>(null)
  const reload = useRef<ReturnType<typeof setTimeout> | null>(null)

  async function load() {
    setLoading(true)
    try {
      setBoard(await readApi.shipment(date, apiKey))
      setProblem(null)
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) askForKey()
      else
        setProblem(
          e instanceof ApiError ? e.message : 'Server tidak bisa dihubungi. Angka di layar adalah data terakhir.',
        )
    } finally {
      setLoading(false)
    }
  }
  const loadNow = useEffectEvent(() => void load())
  useEffect(() => {
    const first = setTimeout(() => loadNow(), 0)
    return () => clearTimeout(first)
  }, [date, apiKey])

  // Receipts, packing, corrections, closing and plan imports all arrive over the stream.
  function scheduleLoad() {
    if (reload.current) clearTimeout(reload.current)
    reload.current = setTimeout(() => void load(), 1500)
  }
  const stream = useEventStream(needKey ? null : readApi.streamUrl(null, apiKey), {
    scan: scheduleLoad,
    change: scheduleLoad,
    reconnect: scheduleLoad,
  })

  if (needKey) return <KeyPrompt title="Shipment" onKey={acceptKey} />

  return (
    <div className="min-h-full bg-snow text-ink">
      <header className="sticky top-0 z-30 border-b border-line bg-paper px-4 py-6 text-ink shadow-sm sm:px-6 lg:px-10">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="flex items-start gap-4">
            <AppMenu />
            <div>
              <h1 className="font-display text-h2">Shipment</h1>
              <p className="mt-2 text-body-lg text-muted">
                Order per tanggal shipment: qty order, sudah diterima gudang (ST5), belum diterima, dan dipacking.
              </p>
            </div>
          </div>
          <p className="flex items-center gap-2 text-body">
            <span
              className={`size-2.5 rounded-full ${stream === 'live' ? 'bg-kale' : 'bg-sun'}`}
              aria-hidden="true"
            />
            {stream === 'live' ? 'Update otomatis' : 'Menyambung…'}
          </p>
        </div>
      </header>

      <main className="grid min-w-0 gap-10 px-4 py-6 sm:px-6 lg:px-10">
        <DateChooser
          value={date}
          dates={board?.dates ?? []}
          onChange={(d) => setParams({ date: d }, { replace: true })}
        />

        {problem && (
          <p role="alert" className="rounded-lg bg-red-soft px-4 py-3 font-semibold text-red">
            {problem}
          </p>
        )}

        {!board ? (
          loading ? (
            <Loading text="Memuat shipment…" />
          ) : (
            <p className="text-body-lg text-muted">Belum ada data.</p>
          )
        ) : board.orders.length === 0 ? (
          <p className="text-body-lg text-muted">
            Tidak ada order dengan tanggal shipment {dateLabel(date)}. Rencana shipment diimpor di Admin &gt; Shipment.
          </p>
        ) : (
          <div className={`grid min-w-0 gap-10 transition-opacity ${loading ? 'opacity-60' : ''}`}>
            {board.closed && (
              <p role="status" className="rounded-lg bg-kale-soft px-4 py-3 font-semibold text-kale-ink">
                ✓ Shipment ditutup{' '}
                {new Date(board.closed.closed_at).toLocaleString('id-ID', {
                  dateStyle: 'medium',
                  timeStyle: 'short',
                })}{' '}
                oleh {board.closed.actor}, {num(board.closed.box_count)} box.
              </p>
            )}
            <ShipmentSummary board={board} />
            <div className="grid min-w-0 gap-10 xl:grid-cols-2">
              {GROUPS.map((g) => (
                <ShipmentGroups key={g.title} title={g.title} rows={g.rows(board)} nameOf={g.nameOf} />
              ))}
            </div>
            <OrderTable board={board} />
            <p className="text-body-sm text-muted">
              Tanggal shipment memakai kolom T (actual shipment); kalau T kosong, kolom K (target selesai). Diterima
              gudang dihitung dari semua barcode kanban order itu, di line mana pun. Data per{' '}
              {new Date(board.as_of).toLocaleString('id-ID', {
                dateStyle: 'medium',
                timeStyle: 'short',
              })}
              .
            </p>
          </div>
        )}
      </main>
    </div>
  )
}

function OrderTable({ board }: { board: ShipmentBoard }) {
  return (
    <section aria-labelledby="orders-title" className={panel}>
      <header className={panelHeader}>
        <h2 id="orders-title" className={panelTitle}>
          Order ({num(board.orders.length)})
        </h2>
        <ExportButton
          fileName={excelFileName(['Shipment', board.date], factoryToday())}
          sheets={() => shipmentSheets(board)}
        />
      </header>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[56rem] text-left tabular-nums">
          <thead className={panelThead}>
            <tr className="text-body-sm text-muted">
              <th className={`${cellX} py-1 font-semibold`}>SO</th>
              <th className={`${cellX} py-1 font-semibold`}>Style / warna / size</th>
              <th className={`${cellX} py-1 font-semibold`}>Line</th>
              <th className={`${cellX} py-1 font-semibold`}>Kanal</th>
              <th className={`${cellX} py-1 text-right font-semibold`}>Order</th>
              <th className={`${cellX} py-1 text-right font-semibold`}>Diterima</th>
              <th className={`${cellX} py-1 text-right font-semibold`}>WIP</th>
              <th className={`${cellX} py-1 text-right font-semibold`}>Dipacking</th>
              <th className={`${cellX} py-1 font-semibold`}>Status</th>
            </tr>
          </thead>
          <tbody>
            {board.orders.map((o) => (
              <tr key={o.order_key} className="border-t border-line align-top">
                <td className={`${cellX} py-2 whitespace-nowrap`}>{o.so_number}</td>
                <td className={`${cellX} py-2`}>
                  <span className="font-semibold">{orderName(o)}</span>
                  <span className="block text-body-sm text-muted">
                    {o.category}
                    {o.client ? ` · ${o.client}` : ''} · {num(o.jobs.length)} barcode kanban
                  </span>
                  {o.issues.map((issue) => (
                    <span key={issue} className="block text-body-sm font-semibold text-red">
                      ! {issue}
                    </span>
                  ))}
                </td>
                <td className={`${cellX} py-2`}>{o.line_name ?? '–'}</td>
                <td className={`${cellX} py-2`}>{o.channel ?? '–'}</td>
                <td className={`${cellX} py-2 text-right`}>{num(o.order_qty)}</td>
                <td className={`${cellX} py-2 text-right`}>{num(o.received)}</td>
                <td className={`${cellX} py-2 text-right font-semibold`}>{num(o.wip)}</td>
                <td className={`${cellX} py-2 text-right`}>{num(o.packed)}</td>
                <td className={`${cellX} py-2`}>
                  <StatusBadge order={o} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  )
}
