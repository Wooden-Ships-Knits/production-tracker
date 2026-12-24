import { useEffect, useEffectEvent, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import FilterPanel from '../../components/FilterPanel.tsx'
import FilterSelect from '../../components/FilterSelect.tsx'
import { filterSummary, rangeText } from '../../components/filterText.ts'
import PageTabs from '../../components/PageTabs.tsx'
import { pageX, titleRow } from '../../components/page.ts'
import { toast } from '../../components/ui/toast-manager.ts'
import { ApiError, logApi, readApi, type LogEvent, type LogRow } from '../../lib/api.ts'
import { useAuth } from '../../lib/auth.ts'
import { editMaxQty } from '../../lib/receiving.ts'
import { useEventStream } from '../../lib/useEventStream.ts'
import PeriodFilter, { daysAgo } from '../report/PeriodFilter.tsx'
import ReceiptEditDialog, { type EditableReceipt } from '../shared/ReceiptEditDialog.tsx'
import EventList from './EventList.tsx'
import { KIND_LABEL, productText } from './logText.ts'
import ItemDetailSheet, { type DetailSubject } from './ItemDetailSheet.tsx'
import { rowSubject } from './itemDetail.ts'
import TimelineSheet, { type TimelineSubject } from './TimelineSheet.tsx'
import TransactionList from './TransactionList.tsx'

const TABS = [
  { key: 'transaksi', label: 'Data transaksi' },
  { key: 'log', label: 'Log' },
] as const
type Tab = (typeof TABS)[number]['key']

/** The edit dialog's view of a row: a receipt may go up to the pieces scanned, a send up to the pieces of its scan
 * not sent yet (the server's `max_qty`). */
function editable(row: LogRow): EditableReceipt {
  return {
    scan_id: row.id,
    barcode: row.barcode,
    qty: row.qty,
    at: row.at,
    product: productText(row),
    action: row.kind === 'scan' && (row.action === 'MULAI' || row.action === 'SELESAI') ? row.action : undefined,
    max_qty:
      row.kind === 'receipt'
        ? editMaxQty(row.qty, row.original_qty)
        : row.kind === 'transfer'
          ? (row.max_qty ?? row.qty)
          : undefined,
  }
}

/** A log event's transaction as the subject of its timeline. */
const eventSubject = (e: LogEvent): TimelineSubject => ({ ...e, id: e.target_id, kind: e.target_kind })

/** Transaksi (spec docs/superpowers/specs/2026-12-18-transaction-log-design.md) for the logged-in account: an
 * admin every line and ST5 (filter Tempat), a leader their own line, the warehouse ST5; the server decides the
 * scope. Data transaksi: every scan at the lines, Kirim ke ST5, receipt at ST5 and refused scan of a period as
 * it is now, with Edit (the same dialog as Daftar Produksi and /st5). Log: the audit trail, every event
 * (made, held, decided, edited with before → after) in time order, read only for everyone. */
export default function TransaksiPage() {
  const { user } = useAuth()
  const [params, setParams] = useSearchParams()
  const from = params.get('from') ?? daysAgo(0)
  const to = params.get('to') ?? daysAgo(0)
  const place = params.get('tempat') ?? ''
  const tab: Tab = params.get('tab') === 'log' || params.get('tab') === 'edit' ? 'log' : 'transaksi'
  const admin = user?.role === 'admin'

  const [rows, setRows] = useState<LogRow[]>([])
  const [events, setEvents] = useState<LogEvent[]>([])
  const [places, setPlaces] = useState<string[]>([])
  const [loading, setLoading] = useState(true)
  const [problem, setProblem] = useState<string | null>(null)
  const [editing, setEditing] = useState<LogRow | null>(null)
  const [timeline, setTimeline] = useState<TimelineSubject | null>(null)
  const [detail, setDetail] = useState<DetailSubject | null>(null)
  const reload = useRef<ReturnType<typeof setTimeout> | null>(null)

  const set = (changes: Record<string, string>) => {
    const next = new URLSearchParams(params)
    for (const [k, v] of Object.entries(changes)) {
      if (v) next.set(k, v)
      else next.delete(k)
    }
    setParams(next, { replace: true })
  }

  async function load() {
    setLoading(true)
    try {
      if (tab === 'transaksi') {
        const data = await logApi.transactions(from, to, admin ? place || null : null)
        setRows(data.rows)
        setPlaces(data.places)
      } else {
        const data = await logApi.events({ dayFrom: from, dayTo: to, place: admin ? place || null : null })
        setEvents(data.rows)
      }
      setProblem(null)
    } catch (e) {
      setProblem(e instanceof ApiError ? e.message : 'Server tidak bisa dihubungi. Data di layar adalah data terakhir.')
    } finally {
      setLoading(false)
    }
  }
  const loadNow = useEffectEvent(() => void load())
  useEffect(() => {
    const first = setTimeout(() => loadNow(), 0)
    return () => clearTimeout(first)
  }, [from, to, place, tab])
  // The Tempat choices come with the transactions: the Log tab asks for them once too.
  const loadPlaces = useEffectEvent(() => {
    if (!admin || places.length > 0) return
    logApi
      .transactions(daysAgo(0), daysAgo(0), null)
      .then((data) => setPlaces(data.places))
      .catch(() => {})
  })
  useEffect(() => {
    loadPlaces()
  }, [admin])

  // New scans, sends and edits arrive on the change feed: reload a moment later.
  function scheduleLoad() {
    if (reload.current) clearTimeout(reload.current)
    reload.current = setTimeout(() => void load(), 1500)
  }
  useEventStream(readApi.streamUrl(null), { scan: scheduleLoad, change: scheduleLoad, reconnect: scheduleLoad })

  const period = from === to ? from : `${from} ${to}`
  const done = (row: LogRow, qty: number, barcode?: string) => {
    setEditing(null)
    toast.add({
      title: `${KIND_LABEL[row.kind]} dikoreksi`,
      description: barcode ? `Pindah ke ${barcode}` : qty === 0 ? 'Dibatalkan' : `Sekarang ${qty} pcs`,
      type: 'success',
    })
    void load()
  }

  return (
    <div className="min-h-full bg-snow text-ink">
      <header className={`sticky top-page z-30 border-b border-line bg-paper pt-2 text-ink shadow-sm ${pageX}`}>
        <div className={titleRow}>
          <h1 className="font-display text-h2">Transaksi</h1>
        </div>
        <PageTabs label="Transaksi" tabs={TABS} current={tab} onSelect={(next) => set({ tab: next === 'log' ? 'log' : '' })} />
      </header>

      <main className={`grid min-w-0 gap-[0.9375rem] py-6 ${pageX}`}>
        <FilterPanel
          label="Filter transaksi"
          summary={filterSummary([rangeText(from, to, daysAgo(0)), admin ? place || 'Semua line dan ST5' : places.join(', ')])}
          className="bg-paper shadow-md"
        >
          <PeriodFilter from={from} to={to} onChange={set} />
          {admin && (
            <FilterSelect
              label="Tempat"
              value={place}
              onChange={(v) => set({ tempat: v })}
              options={[{ value: '', label: 'Semua line dan ST5' }, ...places.map((p) => ({ value: p, label: p }))]}
            />
          )}
          {!admin && places.length > 0 && (
            <p className="pb-2 text-body text-muted">
              Tempat: <span className="font-semibold text-ink">{places.join(', ')}</span>
            </p>
          )}
        </FilterPanel>

        {problem && (
          <p role="alert" className="rounded-lg bg-red-soft px-4 py-3 font-semibold text-red">
            {problem}
          </p>
        )}

        {tab === 'transaksi' ? (
          <TransactionList
            rows={rows}
            period={period}
            loading={loading}
            onEdit={setEditing}
            onHistory={(row) => setTimeline(rowSubject(row))}
            onDetail={(row) => setDetail(row)}
          />
        ) : (
          <EventList rows={events} period={period} loading={loading} onOpen={(e) => setTimeline(eventSubject(e))} />
        )}
      </main>

      {editing && (
        <ReceiptEditDialog
          receipt={editable(editing)}
          production={editing.kind === 'scan'}
          transfer={editing.kind === 'transfer'}
          onClose={() => setEditing(null)}
          onDone={(result) => done(editing, result.qty, result.barcode)}
        />
      )}
      {timeline && <TimelineSheet subject={timeline} onClose={() => setTimeline(null)} />}
      {detail && <ItemDetailSheet subject={detail} onClose={() => setDetail(null)} />}
    </div>
  )
}
