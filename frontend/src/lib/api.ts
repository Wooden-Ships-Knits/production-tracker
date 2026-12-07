// JSON contract of the backend, mirrored by hand from backend/app/schemas.py.
// Change a response there -> change the type here (and see /api/docs).

export type Action = 'MULAI' | 'SELESAI'

export class ApiError extends Error {
  readonly status: number
  readonly code: string
  readonly details: unknown

  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message)
    this.status = status
    this.code = code
    this.details = details
  }
}

interface RequestOptions {
  method?: string
  body?: unknown
  form?: FormData
  token?: string
  apiKey?: string
  signal?: AbortSignal
}

/** fetch wrapper: JSON in/out, {error:{code,message}} -> ApiError. Network failures throw TypeError. */
export async function request<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const headers: Record<string, string> = { 'X-Requested-With': 'fetch' }
  if (options.body !== undefined) headers['Content-Type'] = 'application/json'
  if (options.token) headers.Authorization = `Bearer ${options.token}`
  if (options.apiKey) headers['X-API-Key'] = options.apiKey
  const res = await fetch(path, {
    method: options.method ?? 'GET',
    headers,
    body: options.form ?? (options.body !== undefined ? JSON.stringify(options.body) : undefined),
    credentials: 'same-origin',
    signal: options.signal,
  })
  if (res.status === 204) return undefined as T
  const text = await res.text()
  let data: unknown
  try {
    data = text ? JSON.parse(text) : undefined
  } catch {
    data = undefined
  }
  if (!res.ok) {
    const err = (data as { error?: { code?: string; message?: string; details?: unknown } })?.error
    throw new ApiError(res.status, err?.code ?? 'http_error', err?.message ?? res.statusText, err?.details)
  }
  return data as T
}

// ---- station ---------------------------------------------------------------------------------

export interface StationConfig {
  id: number
  name: string
  line: { id: number; code: string; name: string }
  process: { code: string; name: string }
  labels: Record<string, string>
  settings: { debounce_seconds: number; heartbeat_seconds: number }
}

export interface PairResponse {
  device_token: string
  station: StationConfig
}

export interface ScanRequest {
  scan_id: string
  barcode: string
  station_id: number
  action: Action
  scanned_at: string
  operator_badge?: string | null
}

export interface ScanWarning {
  code: string
  message: string
}

export interface ProductBrief {
  barcode: string
  product_type: string
  style: string | null
  color: string | null
  size: string | null
  qty: number
  so_number: string | null
  collection: string | null
  current_process: string | null
  current_label: string | null
  current_action: Action | null
}

export interface ScanResponse {
  scan_id: string
  result: 'OK' | 'REJECTED'
  reason_code: string | null
  reason: string | null
  warnings: ScanWarning[]
  action: Action
  process: { code: string; label: string }
  product: ProductBrief | null
  server_time: string
}

export interface OperatorOut {
  id: number
  badge_code: string
  name: string
  nickname: string | null
}

export const stationApi = {
  pair: (pairingCode: string) =>
    request<PairResponse>('/api/stations/pair', { method: 'POST', body: { pairing_code: pairingCode } }),
  me: (token: string) => request<StationConfig>('/api/station/me', { token }),
  scan: (token: string, body: ScanRequest) =>
    request<ScanResponse>('/api/scans', { method: 'POST', body, token }),
  heartbeat: (
    token: string,
    stationId: number,
    body: { queue_length: number; operator_badge: string | null; mode: Action; app_version: string },
  ) =>
    request<{ server_time: string }>(`/api/stations/${stationId}/heartbeat`, {
      method: 'POST',
      body,
      token,
    }),
  operatorByBadge: (token: string, badge: string) =>
    request<OperatorOut>(`/api/operators/by-badge/${encodeURIComponent(badge)}`, { token }),
}

// ---- read API v1 -----------------------------------------------------------------------------

export interface FeedItem {
  scan_id: string
  status: 'ACCEPTED' | 'REJECTED'
  reason_code: string | null
  reason: string | null
  warnings: ScanWarning[]
  barcode: string
  action: Action
  scanned_at: string
  received_at: string
  source: string
  station_id: number | null
  station_name: string | null
  line_code: string | null
  process_code: string
  process_label: string
  operator_name: string | null
  product: { style: string | null; color: string | null; size: string | null; qty: number; product_type: string } | null
}

export interface StationStatus {
  id: number
  name: string
  line_code: string
  process_code: string
  process_name: string
  active: boolean
  paired: boolean
  online: boolean
  last_seen_at: string | null
  queue_length: number | null
  operator_badge: string | null
  operator_name: string | null
  mode: string | null
  scans_today: number
}

export interface WipProcess {
  process_code: string
  name: string
  labels: Record<string, string>
  waiting_qty: number
  in_progress_qty: number
  avg_minutes_today: number | null
  is_bottleneck: boolean
}

export interface WipSummary {
  as_of: string
  line: string | null
  processes: WipProcess[]
}

export interface OutputProcess {
  process_code: string
  name: string
  target_per_hour: number | null
  by_hour: Record<string, number>
  total_qty: number
}

export interface OutputHourly {
  as_of: string
  line: string | null
  date: string
  hours: number[]
  processes: OutputProcess[]
}

export interface Dashboard {
  as_of: string
  line: string | null
  season: string
  wip: WipSummary
  output: OutputHourly
  stations: StationStatus[]
  recent: FeedItem[]
}

export interface CollectionRow {
  key: string
  total_qty: number
  queue_qty: number
  wip_qty: number
  qc_final_qty: number
  done_qty: number
  not_done_qty: number
  completion_pct: number
}

export interface CollectionSummary {
  as_of: string
  filters: Record<string, string>
  rows: CollectionRow[]
  total: CollectionRow
}

export interface StageInfo {
  process_code: string
  label: string
  seq: number
  is_optional: boolean
}

export interface StageRow {
  key: string
  total_qty: number
  stages: Record<string, { done: number; not_yet: number }>
}

export interface StageSummary {
  as_of: string
  filters: Record<string, string>
  stages: StageInfo[]
  rows: StageRow[]
  total: StageRow
}

export interface ItemRow {
  barcode: string
  product_type: string
  so_number: string | null
  product_code: string | null
  style: string | null
  color: string | null
  size: string | null
  qty: number
  season: string | null
  collection: string | null
  rep_name: string | null
  line_code: string | null
  status_process: string | null
  status_label: string | null
  status_action: Action | null
  status_text: string
  last_scanned_at: string | null
  done_at: string | null
}

export interface ItemList {
  as_of: string
  total: number
  rows: ItemRow[]
}

function query(params: Record<string, string | number | null | undefined>): string {
  const q = new URLSearchParams()
  for (const [k, v] of Object.entries(params)) if (v !== null && v !== undefined && v !== '') q.set(k, String(v))
  const s = q.toString()
  return s ? `?${s}` : ''
}

export const readApi = {
  dashboard: (line: string | null, apiKey?: string) =>
    request<Dashboard>(`/api/v1/dashboard${query({ line })}`, { apiKey }),
  collections: (params: Record<string, string | null>, apiKey?: string) =>
    request<CollectionSummary>(`/api/v1/summary/collections${query(params)}`, { apiKey }),
  stages: (params: Record<string, string | null>, apiKey?: string) =>
    request<StageSummary>(`/api/v1/summary/stages${query(params)}`, { apiKey }),
  items: (params: Record<string, string | number | null>, apiKey?: string) =>
    request<ItemList>(`/api/v1/items${query(params)}`, { apiKey }),
  streamUrl: (line: string | null, apiKey?: string) =>
    `/api/v1/stream${query({ line, api_key: apiKey })}`,
}

export { query as toQuery }
