import type { ProductionChannel } from '../../lib/api.ts'
import { idNumber } from '../../lib/intl.ts'
import { channelNote, orZero } from './format.ts'

/** SY yellow, WH0 blue (the user, 2026-12-23). Text on them is ink: muted grey is too faint on the blue. */
const LOOK: Record<ProductionChannel['channel'], { card: string; bar: string }> = {
  SY: { card: 'border-yellow-ink/25 bg-yellow-soft', bar: 'bg-sun' },
  WH0: { card: 'border-blue/25 bg-blue/15', bar: 'bg-blue' },
}

/** SY and WH0: the pieces ST5 has received out of the kanban's, of the jobs under the filters, so today's
 * HARI when the page opens (the user, 2026-12-23: "barang SY ada berapa per berapa"). SAMPLE WH0 is WH0. */
export default function ChannelCards({ channels, today }: { channels: ProductionChannel[]; today: boolean }) {
  return (
    <section aria-label="Diterima ST5 per channel" className="grid gap-[0.9375rem] sm:grid-cols-2">
      {channels.map((c) => {
        const target = orZero(c.target)
        const received = orZero(c.received)
        const complete = target > 0 && received >= target
        return (
          <div key={c.channel} className={`grid content-start gap-1 rounded-xl border px-5 py-4 shadow-md ${LOOK[c.channel].card}`}>
            <p className="text-body font-semibold text-ink">
              {c.channel}
              {today && ' hari ini'}
            </p>
            <p className="font-display text-display tabular-nums">
              {idNumber(received)}
              <span className="text-h2 font-medium text-ink"> / {idNumber(target)} pcs</span>
            </p>
            {/* The note under it says the same in words. */}
            <div className="h-1.5 overflow-hidden rounded-full bg-paper" aria-hidden="true">
              <div
                className={`h-full rounded-full ${complete ? 'bg-kale' : LOOK[c.channel].bar}`}
                style={{ width: `${target ? Math.min(100, (received * 100) / target) : 0}%` }}
              />
            </div>
            <p className={`text-body-sm text-ink ${complete ? 'font-semibold' : ''}`}>{channelNote(c)}</p>
          </div>
        )
      })}
    </section>
  )
}
