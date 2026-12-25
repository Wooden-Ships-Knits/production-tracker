import { useCallback, useEffect, useState } from 'react'
import { ApiError, adminApi, type KanbanDropboxStatus, type KanbanSync } from '../../lib/api.ts'
import { num } from '../../lib/format.ts'
import { dateFormat } from '../../lib/intl.ts'
import { factoryDay, factoryTime } from '../../lib/workerPerformance.ts'
import { daysAgo } from '../report/PeriodFilter.tsx'
import { cellX, panel, panelThead } from '../../components/panel.ts'
import { toast } from '../../components/ui/toast-manager.ts'

interface Props {
  /** Goes up when the page reloads (a change of the feed): the status is read again. */
  tick: number
  /** After Sinkron sekarang imported something: the list loads again. */
  onSynced: () => void
}

const dayLabel = (day: string) =>
  dateFormat({ weekday: 'short', day: 'numeric', month: 'short' }).format(new Date(`${day}T00:00:00`))

/** "17.05", or "Kam, 17 Des 17.05" on another day than today. */
function when(iso: string): string {
  const day = factoryDay(iso)
  return day === daysAgo(0) ? factoryTime(iso) : `${dayLabel(day)} ${factoryTime(iso)}`
}

function imported(run: KanbanSync): string {
  if (!run.ok) return `gagal: ${run.error ?? 'tidak diketahui'}`
  return `${num(run.inserted)} job baru, ${num(run.updated)} diperbarui`
}

const th = `${cellX} py-2 text-left text-body-sm font-semibold text-muted whitespace-nowrap`
const td = `${cellX} py-1.5 align-top`

/** The kanban from Dropbox by itself (the user, 2026-12-18: "aku ingin auto fetch"), on the Kanban
 * page for the admin: when it last looked, what the last new workbook brought, the rows it left out
 * and why (so PPIC fixes them in Excel), and Sinkron sekarang. Hidden while the server has no link. */
export default function DropboxSync({ tick, onSynced }: Props) {
  const [status, setStatus] = useState<KanbanDropboxStatus | null>(null)
  const [busy, setBusy] = useState(false)
  const [open, setOpen] = useState(false)

  const load = useCallback(() => {
    adminApi
      .kanbanDropbox()
      .then(setStatus)
      .catch(() => undefined)
  }, [])
  useEffect(load, [load, tick])

  if (!status?.configured) return null
  const { last, last_import: read } = status
  const skipped = read?.ok ? read.skipped : []

  async function syncNow() {
    setBusy(true)
    try {
      const run = await adminApi.kanbanDropboxSync()
      toast.add({
        title: run.ok ? 'Kanban disinkron dari Dropbox' : 'Sinkron Dropbox gagal',
        description: run.ok
          ? `${imported(run)}${run.skipped.length ? `, ${num(run.skipped.length)} baris dilewati` : ''}${
              run.cards.length ? `, kartu baru: ${run.cards.join(', ')}` : ''
            }`
          : (run.error ?? undefined),
        type: run.ok ? 'success' : 'error',
      })
      load()
      if (run.ok) onSynced()
    } catch (e) {
      toast.add({
        title: 'Sinkron Dropbox gagal',
        description: e instanceof ApiError ? e.message : 'Server tidak bisa dihubungi, coba lagi',
        type: 'error',
      })
    } finally {
      setBusy(false)
    }
  }

  return (
    <section aria-labelledby="dropbox-sync-title" className={`${panel} shrink-0`}>
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-5 py-3">
        <div className="grid min-w-0 gap-0.5">
          <h2 id="dropbox-sync-title" className="font-display text-h4">
            Sinkron Dropbox
          </h2>
          <p className="text-body-sm text-muted">
            {status.auto ? `Otomatis tiap ${num(status.every_minutes)} menit` : 'Sinkron otomatis mati'}
            {last && (
              <>
                {' · '}
                {last.unchanged
                  ? `dicek ${when(last.started_at)}, tidak ada perubahan`
                  : `${when(last.started_at)}: ${imported(last)}`}
              </>
            )}
            {read && last && read.id !== last.id && <> · terakhir diimport {when(read.started_at)}: {imported(read)}</>}
            {!last && ' · belum pernah sinkron'}
          </p>
          {last && !last.ok && (
            <p role="alert" className="text-body-sm font-semibold text-red">
              ! Sinkron {when(last.started_at)} gagal: {last.error}
            </p>
          )}
          {/* Knit part cards the sheet PROCESSING brought (the user, 2026-12-25). */}
          {read?.ok && read.cards.length > 0 && (
            <p className="text-body-sm text-ink">
              Kartu baru dari sheet PROCESSING: <span className="font-semibold">{read.cards.join(', ')}</span>
              {' · '}cetak di Pengaturan › Kartu proses
            </p>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {skipped.length > 0 && (
            <button
              type="button"
              aria-expanded={open}
              onClick={() => setOpen((v) => !v)}
              className="h-10 rounded-lg px-3 text-body font-semibold text-sun-ink hover:bg-sun-soft"
            >
              ! {num(skipped.length)} baris dilewati {open ? '▴' : '▾'}
            </button>
          )}
          <button
            type="button"
            onClick={() => void syncNow()}
            disabled={busy}
            className="h-10 rounded-lg border border-blue bg-paper px-4 text-body font-semibold text-blue shadow-sm enabled:hover:bg-blue-soft disabled:cursor-wait disabled:opacity-60"
          >
            {busy ? 'Menyinkron…' : 'Sinkron sekarang'}
          </button>
        </div>
      </div>
      {open && skipped.length > 0 && (
        <div className="max-h-80 overflow-auto border-t border-line">
          <p className="px-5 py-2 text-body-sm text-muted">
            Baris ini tidak diimport. Perbaiki di sheet MASTER DATA (ikut sinkron berikutnya), atau import lewat Upload
            Kanban. Job yang sudah ada dibiarkan seperti sebelumnya.
          </p>
          <table className="w-full border-collapse text-body">
            <thead className={`${panelThead} sticky top-0`}>
              <tr>
                <th className={th}>Baris Excel</th>
                <th className={th}>Alasan</th>
                <th className={th}>HARI</th>
                <th className={th}>SO</th>
                <th className={th}>Style</th>
                <th className={th}>Warna</th>
                <th className={th}>Size</th>
                <th className={th}>Line</th>
                <th className={th}>Di sistem</th>
              </tr>
            </thead>
            <tbody>
              {skipped.map((s) => (
                <tr key={s.row} className="border-b border-line last:border-0">
                  <td className={`${td} tabular-nums`}>{s.row}</td>
                  <td className={`${td} min-w-60 text-sun-ink`}>{s.reasons.join('; ')}</td>
                  <td className={`${td} whitespace-nowrap`}>{dayLabel(s.target_date)}</td>
                  <td className={`${td} whitespace-nowrap`}>{s.so_number ?? '–'}</td>
                  <td className={`${td} whitespace-nowrap`}>{s.style ?? '–'}</td>
                  <td className={`${td} whitespace-nowrap`}>{s.color ?? '–'}</td>
                  <td className={td}>{s.size ?? '–'}</td>
                  <td className={`${td} whitespace-nowrap`}>{s.line ?? '–'}</td>
                  <td className={td}>{s.exists ? 'Sudah ada' : 'Belum'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  )
}
