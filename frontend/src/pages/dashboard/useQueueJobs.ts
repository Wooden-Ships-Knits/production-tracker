import { useEffect, useState } from 'react'
import { ApiError, readApi, type WipJobs } from '../../lib/api.ts'

const NO_PARTS: string[] = []

/** The jobs waiting for a process or in work there, and the parts they name, read again with the dashboard (`asOf`), so
 * the list follows the scans. `rows` is null while the first read of that process is under way. */
export function useQueueJobs({ code, line, apiKey, asOf }: { code: string; line: string | null; apiKey?: string; asOf: string }) {
  const of = `${code} ${line ?? ''}`
  const [read, setRead] = useState<{ of: string; data: WipJobs } | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  useEffect(() => {
    let live = true
    readApi
      .wipJobs(code, line, apiKey)
      .then((data) => {
        if (!live) return
        setRead({ of, data })
        setProblem(null)
      })
      .catch((e: unknown) => live && setProblem(e instanceof ApiError ? e.message : 'Server tidak bisa dihubungi, coba lagi'))
    return () => {
      live = false
    }
  }, [of, code, line, apiKey, asOf])
  const data = read?.of === of ? read.data : null
  return { rows: data?.rows ?? null, parts: data?.parts ?? NO_PARTS, problem }
}
