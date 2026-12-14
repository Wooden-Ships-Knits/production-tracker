import { useEffect, useEffectEvent, useState } from 'react'
import { ApiError } from '../../lib/api.ts'
import { dateFormat } from '../../lib/intl.ts'

export function errorText(e: unknown): string {
  if (e instanceof ApiError) return e.message
  return 'Server tidak bisa dihubungi. Periksa jaringan lalu coba lagi.'
}

/** Load data once per `key`; `reload()` fetches again. */
export function useLoad<T>(load: () => Promise<T>, key = ''): { data: T | undefined; error: string | null; reload: () => void } {
  const [state, setState] = useState<{ data?: T; error: string | null }>({ error: null })
  const [version, setVersion] = useState(0)
  const run = useEffectEvent(load)
  useEffect(() => {
    let cancelled = false
    run().then(
      (data) => !cancelled && setState({ data, error: null }),
      (e: unknown) => !cancelled && setState((s) => ({ ...s, error: errorText(e) })),
    )
    return () => {
      cancelled = true
    }
  }, [key, version])
  return { data: state.data, error: state.error, reload: () => setVersion((v) => v + 1) }
}

export function when(iso: string | null): string {
  if (!iso) return '–'
  return dateFormat({ day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).format(new Date(iso))
}
