import { useEffect, useEffectEvent, useRef, useState } from 'react'
import { ApiError, readApi, type CapacityDay } from '../../../lib/api.ts'

/** The Kapasitas line sheet of one factory date, for the screen Kapasitas line: loaded again when `tick` moves, and replaced by what a save returns. */
export function useCapacityDay({
  date,
  apiKey,
  tick,
  onAuth,
}: {
  date: string
  apiKey?: string
  tick: number
  /** Asks for the read key on a 401; without it the server's message is shown. */
  onAuth?: () => void
}) {
  const [data, setData] = useState<CapacityDay | null>(null)
  const [loading, setLoading] = useState(true)
  const [problem, setProblem] = useState<string | null>(null)
  // A save in flight: a reload from the stream must not put the old numbers back meanwhile.
  const saving = useRef(0)
  // The day on screen: a save that comes back after it changed must not bring the old day back.
  const wanted = useRef(date)
  const [again, setAgain] = useState(0)
  useEffect(() => {
    wanted.current = date
  }, [date])

  async function load() {
    if (saving.current > 0) return
    setLoading(true)
    try {
      const fresh = await readApi.capacity(date, apiKey)
      if (saving.current === 0) setData(fresh)
      setProblem(null)
    } catch (e) {
      if (e instanceof ApiError && e.status === 401 && onAuth) onAuth()
      else setProblem(e instanceof ApiError ? e.message : 'Server tidak bisa dihubungi. Angka di layar adalah data terakhir.')
    } finally {
      setLoading(false)
    }
  }
  const loadNow = useEffectEvent(() => void load())
  useEffect(() => {
    const first = setTimeout(() => loadNow(), 0)
    return () => clearTimeout(first)
  }, [date, apiKey, tick, again])

  async function saved(request: Promise<CapacityDay>) {
    saving.current += 1
    try {
      const day = await request
      if (day.date === wanted.current) setData(day)
    } finally {
      saving.current -= 1
      // The load of the new day was skipped while this save was on its way.
      if (wanted.current !== date) setAgain((n) => n + 1)
    }
  }

  return { data, loading, problem, load, saved }
}

export type CapacityDayState = ReturnType<typeof useCapacityDay>
