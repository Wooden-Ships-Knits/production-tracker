import { useEffect, useState } from 'react'
import { ApiError, readApi, type WipJob } from '../../lib/api.ts'

/** The jobs waiting for a process or in work there, read again with the dashboard (`asOf`), so the list follows the scans. Null while the
 * first read of that process is under way. */
export function useQueueJobs({ code, line, apiKey, asOf }: { code: string; line: string | null; apiKey?: string; asOf: string }) {
  const of = `${code} ${line ?? ''}`
  const [read, setRead] = useState<{ of: string; rows: WipJob[] } | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  useEffect(() => {
    let live = true
    readApi
      .wipJobs(code, line, apiKey)
      .then((data) => {
        if (!live) return
        setRead({ of, rows: data.rows })
        setProblem(null)
      })
      .catch((e: unknown) => live && setProblem(e instanceof ApiError ? e.message : 'Server tidak bisa dihubungi, coba lagi'))
    return () => {
      live = false
    }
  }, [of, code, line, apiKey, asOf])
  return { rows: read?.of === of ? read.rows : null, problem }
}
