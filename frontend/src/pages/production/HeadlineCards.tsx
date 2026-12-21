import type { St5Hourly } from '../../lib/api.ts'
import { choiceLabel, type ChoiceKey } from './cardChoices.ts'
import { ChoicePicker, StatCard } from './StatCard.tsx'
import { dayProgress, dayText, pcs, pill, targetNowFoot } from './st5Hourly.ts'
import { percent } from './format.ts'

// Laporan produksi › Realtime's cards that show one number at a time, picked from their title (the user,
// 2026-12-21: "just show 1 data, and user can choose"; Diterima ST5 "the same as the Target Kanban
// container"). The kanban's number comes from the report (the jobs due in the HARI filter), the day's from
// Output per jam (the Tanggal output): `hourly` is null while that loads or fails, and the card then says why
// instead of a number. Without a session (a TV on a read key) Output per jam is not read: `kanbanOnly` shows
// the kanban's number without the picker.

interface Common<K> {
  choice: K
  onChoose: (key: K) => void
  hourly: St5Hourly | null
  /** Why Output per jam's numbers are not there yet ("Memuat…", "Tidak bisa dimuat"). */
  hourlyNote: string
  busy?: boolean
  kanbanOnly?: boolean
}

/** Target kanban, Target hari ini or Target saat ini. */
export function TargetCard({
  choice,
  onChoose,
  hourly,
  hourlyNote,
  busy,
  kanbanOnly = false,
  kanban,
  soCount,
}: Common<ChoiceKey<'target'>> & { kanban: number; soCount: number }) {
  const shown = kanbanOnly ? 'kanban' : choice
  const progress = shown === 'now' && hourly ? dayProgress(hourly) : null
  const value = shown === 'kanban' ? pcs(kanban) : !hourly ? '—' : pcs(shown === 'day' ? hourly.target_day : hourly.target_now)
  const foot =
    shown === 'kanban'
      ? `${soCount} SO · job sesuai filter HARI`
      : !hourly
        ? hourlyNote
        : shown === 'day'
          ? hourly.target_day === null
            ? 'Kapasitas line belum diisi'
            : 'Kapasitas line hari ini'
          : targetNowFoot(hourly)
  return (
    <StatCard
      name={choiceLabel('target', shown)}
      label={kanbanOnly ? undefined : <ChoicePicker card="target" choice={choice} onChoose={onChoose} />}
      value={value}
      accent="blue"
      busy={shown !== 'kanban' && busy}
    >
      <p className="text-body-sm text-muted">{foot}</p>
      {progress !== null && (
        <div
          role="progressbar"
          aria-label="Jam kerja yang sudah lewat"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(progress * 100)}
          className="h-1.5 overflow-hidden rounded-full bg-subtle"
        >
          <div className="h-full rounded-full bg-blue" style={{ width: `${progress * 100}%` }} />
        </div>
      )}
    </StatCard>
  )
}

/** Diterima ST5: the jobs due in HARI received (against Target kanban), or the receipts on the Tanggal output
 * (against Target saat ini, with Efisiensi produksi). */
export function ReceivedCard({
  choice,
  onChoose,
  hourly,
  hourlyNote,
  busy,
  kanbanOnly = false,
  received,
  target,
}: Common<ChoiceKey<'received'>> & { received: number; target: number }) {
  const shown = kanbanOnly ? 'kanban' : choice
  // The day's card says its day when it is not today ("Diterima ST5 20 Des").
  const day = hourly && !hourly.today ? dayText(hourly.date) : 'hari ini'
  const title = shown === 'day' ? `Diterima ST5 ${day}` : choiceLabel('received', shown)
  return (
    <StatCard
      name={title}
      label={kanbanOnly ? undefined : <ChoicePicker card="received" choice={choice} onChoose={onChoose} text={title} />}
      value={shown === 'kanban' ? pcs(received) : !hourly ? '—' : pcs(hourly.received)}
      accent="green"
      busy={shown !== 'kanban' && busy}
      {...(shown === 'day' && hourly
        ? { ratio: hourly.achievement, ratioTitle: 'Diterima ST5 line yang punya kapasitas ÷ target saat ini' }
        : {})}
    >
      {shown === 'kanban' ? (
        <p className="text-body-sm text-muted">{percent(received, target)}% dari target kanban</p>
      ) : !hourly ? (
        <p className="text-body-sm text-muted">{hourlyNote}</p>
      ) : (
        <>
          <p className="text-body-sm text-muted">Good garment diterima {day}</p>
          <p className="text-body-sm font-semibold text-kale-ink" title="Menit produksi (MINUTE PRODUCE) ÷ menit tersedia (MP × jam efektif × 60)">
            Efisiensi produksi {hourly.efficiency === null ? '—' : pill(hourly.efficiency)}
          </p>
        </>
      )}
    </StatCard>
  )
}
