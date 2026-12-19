import { useEffect, useEffectEvent, useState } from 'react'
import { ApiError, logApi, type LogEvent, type LogKind } from '../../lib/api.ts'
import { dayTime } from '../../lib/format.ts'
import { EVENT_LABEL, KIND_LABEL, eventChange, eventTitle, productText } from './logText.ts'

/** The transaction a timeline is of: a row of Data transaksi or the transaction of a log event. */
export interface TimelineSubject {
  id: string
  kind: LogKind
  so_number: string | null
  style: string | null
  color: string | null
  size: string | null
  place: string | null
  /** A line under the title, e.g. "awal 8 pcs, sekarang 5 pcs". */
  summary?: string
}

const TONE: Partial<Record<LogEvent['event'], string>> = {
  rejected: 'border-red',
  held: 'border-sun',
  held_discarded: 'border-line',
  edit: 'border-sun',
}

/** Every event of one transaction, oldest first, whatever the period on the page: made, refused,
 * held, decided, edited (who, when, what changed and why). Read only: the log is never edited. */
export default function TimelineSheet({ subject, onClose }: { subject: TimelineSubject; onClose: () => void }) {
  const [events, setEvents] = useState<LogEvent[] | null>(null)
  const [problem, setProblem] = useState<string | null>(null)

  useEffect(() => {
    let live = true
    logApi
      .events({ target: subject.id })
      .then((data) => live && setEvents([...data.rows].reverse()))
      .catch((e: unknown) => live && setProblem(e instanceof ApiError ? e.message : 'Tidak terhubung ke server, coba lagi'))
    return () => {
      live = false
    }
  }, [subject.id])

  const close = useEffectEvent(() => onClose())
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [])

  return (
    <div
      className="fixed inset-0 z-50 grid place-items-center bg-ink/30 p-4 backdrop-blur-sm animate-[backdrop-in_180ms_ease-out] sm:p-8"
      onClick={(e) => e.target === e.currentTarget && onClose()}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="timeline-title"
        className="flex max-h-full w-full max-w-2xl flex-col overflow-hidden rounded-lg bg-paper text-ink shadow-lg animate-[pop-in_220ms_cubic-bezier(0.2,0.9,0.3,1.1)]"
      >
        <header className="border-b border-line px-6 py-4">
          <h2 id="timeline-title" className="font-display text-h2">
            Riwayat transaksi
          </h2>
          <p className="mt-1 text-body-lg">
            <span className="font-semibold">{KIND_LABEL[subject.kind]}</span> · {subject.so_number ?? '–'} ·{' '}
            {productText(subject)}
          </p>
          <p className="text-body text-muted">
            {subject.place ?? '–'}
            {subject.summary && <> · {subject.summary}</>}
          </p>
        </header>
        <div className="min-h-0 overflow-y-auto px-6 py-5">
          {problem ? (
            <p role="alert" className="rounded-lg bg-red-soft px-4 py-3 font-semibold text-red">
              ✕ {problem}
            </p>
          ) : events === null ? (
            <p className="text-body-lg text-muted">Memuat riwayat…</p>
          ) : events.length === 0 ? (
            <p className="text-body-lg text-muted">Tidak ada catatan.</p>
          ) : (
            <ol className="grid gap-3" aria-label="Kejadian, yang pertama di atas">
              {events.map((e) => (
                <li key={e.id} className={`grid gap-1 rounded-lg border border-l-4 px-4 py-3 ${TONE[e.event] ?? 'border-kale'}`}>
                  <p className="flex flex-wrap items-baseline justify-between gap-x-3">
                    <span className="text-body-lg font-semibold">
                      {eventTitle(e)}: <span className="tabular-nums">{eventChange(e)}</span>
                    </span>
                    <span className="text-body-sm tabular-nums text-muted">{dayTime(e.at)}</span>
                  </p>
                  <p className="text-body">
                    {e.event === 'edit' || e.actor ? (
                      <>
                        Oleh <span className="font-semibold">{e.actor ?? '–'}</span>
                      </>
                    ) : (
                      <span className="text-muted">{EVENT_LABEL[e.event]}</span>
                    )}
                    {e.reason && <> · {e.event === 'edit' ? 'Alasan' : 'Sebab'}: {e.reason}</>}
                  </p>
                </li>
              ))}
            </ol>
          )}
        </div>
        <footer className="flex items-center justify-between gap-3 border-t border-line bg-snow px-6 py-4">
          <p className="text-body-sm text-muted">Catatan ini tidak bisa diubah.</p>
          <button type="button" onClick={onClose} className="h-12 rounded-lg px-5 text-body-lg font-semibold hover:bg-subtle">
            Tutup
          </button>
        </footer>
      </div>
    </div>
  )
}
