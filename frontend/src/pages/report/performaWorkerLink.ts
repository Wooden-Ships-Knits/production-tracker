/** /performa-worker with the period and line of an old Output per line link. */
export function performaWorkerLink(params: URLSearchParams): string {
  const next = new URLSearchParams()
  for (const k of ['from', 'to', 'line']) if (params.get(k)) next.set(k, params.get(k)!)
  const query = next.toString()
  return query ? `/performa-worker?${query}` : '/performa-worker'
}
