import { useEffect, useEffectEvent, useState } from 'react'
import { ApiError, readApi, type St5Hourly } from '../../lib/api.ts'
import { factoryToday } from '../../lib/excel.ts'

export type St5Report = ReturnType<typeof useSt5Hourly>

/** Output per jam for one factory date (`tanggal`, today by default) and the page's Line, read once for the
 * Target card, the two cards next to it and the section under them. Loads again whenever the day, the line or
 * `tick` (every change of the page's stream) changes, keeping the last numbers while a new answer comes;
 * today Target saat ini moves with the clock, so it loads every minute too. Off (`enabled` false) for a TV on
 * a read key, which cannot read this report. */
export default function useSt5Hourly(date: string, line: string, tick: number, enabled: boolean) {
  const key = `${date}|${line}`
  const [state, setState] = useState<{ data: St5Hourly | null; error: string | null; key: string; at: number }>({
    data: null,
    error: null,
    key: '',
    at: 0,
  })
  const [round, setRound] = useState(0)
  const load = useEffectEvent(() => readApi.st5Hourly({ date, line: line || null }))
  useEffect(() => {
    if (!enabled) return
    let live = true
    load().then(
      (data) => live && setState({ data, error: null, key, at: Date.now() }),
      (e: unknown) => live && setState((s) => ({ ...s, error: e instanceof ApiError ? e.message : 'Server tidak bisa dihubungi', key })),
    )
    return () => {
      live = false
    }
  }, [key, tick, round, enabled])
  const today = factoryToday()
  useEffect(() => {
    if (!enabled || date !== today) return
    const every = setInterval(() => setRound((n) => n + 1), 60_000)
    return () => clearInterval(every)
  }, [date, today, enabled])
  return { ...state, busy: state.key !== key }
}
