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

/** GET a file (e.g. an Excel export) and hand it to the browser as a download under the name the
 * server gives (Content-Disposition), else `fallback`. Errors throw ApiError like `request`. */
export async function download(path: string, fallback: string, options: RequestOptions = {}): Promise<void> {
  const headers: Record<string, string> = { 'X-Requested-With': 'fetch' }
  if (options.apiKey) headers['X-API-Key'] = options.apiKey
  const res = await fetch(path, { headers, credentials: 'same-origin', signal: options.signal })
  if (!res.ok) {
    const err = (await res.json().catch(() => null))?.error as { code?: string; message?: string } | undefined
    throw new ApiError(res.status, err?.code ?? 'http_error', err?.message ?? res.statusText)
  }
  const name = /filename="([^"]+)"/.exec(res.headers.get('Content-Disposition') ?? '')?.[1] ?? fallback
  const url = URL.createObjectURL(await res.blob())
  const link = document.createElement('a')
  link.href = url
  link.download = name
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

// ---- station ---------------------------------------------------------------------------------

export interface StationConfig {
  id: number
  name: string
  line: { id: number; code: string; name: string }
  /** Default process, used when a scan has no process card. */
  process: { code: string; name: string } | null
  /** Fixed-purpose stations (the warehouse) always record this action. */
  default_action: Action | null
  labels: Record<string, string>
  settings: { debounce_seconds: number; heartbeat_seconds: number }
  /** This device's number (a station may have several at once); missing in configs stored before. */
  device_id?: number | null
}

/** A station a device can become, on the /scan start screen. */
export interface StationChoice {
  id: number
  name: string
  line: { id: number; code: string; name: string }
  process: { code: string; name: string } | null
  default_action: Action | null
  /** A device has it open right now. */
  in_use: boolean
  /** Devices that have it open right now: several may scan at the same time. */
  devices_online: number
}

/** A computer that has a station open on /scan, for a phone on /hp to send its codes to. */
export interface RemoteListener {
  device_id: number
  operator_name: string | null
}

export interface StationClaim {
  device_token: string
  station: StationConfig
}

export interface ScanRequest {
  scan_id: string
  barcode: string
  station_id: number
  action: Action
  /** Pieces taken/finished; null = what is left for this step (the server works it out). */
  qty?: number | null
  process_card?: string | null
  process_code?: string | null
  scanned_at: string
  /** When the line leader confirmed it on the station. */
  confirmed_at?: string | null
  operator_badge?: string | null
  /** /st5: the operator confirmed this barcode, though received before, is another piece. */
  repeat_ok?: boolean
  /** The leader said Ya to working on a job the kanban planned for another line; logged with the scan. */
  other_line_ok?: boolean
  /** SO typed by the leader when the kanban has none; kept on this scan only. */
  so_number?: string | null
  /** SELESAI only: when the work started, typed by the leader when no MULAI was scanned. */
  started_at?: string | null
  /** Scanned by the demo bar into the kiosk: Reset demo cancels it (kept only where the demo is on). */
  demo?: boolean
}

export interface ScanWarning {
  code: string
  message: string
}

/** One part (lane) of a step: '' = a card without part (KNITTING). Each goes up to the job qty. */
export interface PartCounts {
  part: string
  started_qty: number
  finished_qty: number
}

export interface StepProgress {
  process_code: string
  label: string
  seq: number
  is_optional: boolean
  started_qty: number
  finished_qty: number
  /** Pieces at this step or further. */
  reached_qty: number
  /** Pieces finished here or already seen at a later step. */
  done_qty: number
  /** Per part below the route's last step (product brief); absent in answers saved before parts. */
  parts?: PartCounts[]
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
  channel: string | null
  /** The kanban ACCOUNT column (WH0, SY, …). */
  account?: string | null
  line_code: string | null
  status_text: string
  steps: StepProgress[]
  /** The order (SO + style + color + size) of this job, when it is in the shipment plan. */
  order?: OrderBrief | null
  /** Product photo, when there is one: the shoot's picture in Dropbox (app/product_photos.py). */
  image_url?: string | null
  /** The same photo, small (lists). */
  image_thumb_url?: string | null
  /** color: a photo of this colour; style: of the style in another colour. */
  image_match?: 'color' | 'style' | null
  /** Pieces the line sent to ST5 (Kirim ke ST5 in Daftar Produksi). */
  sent_to_st5?: number
  /** The line the kanban planned this job for (its LINE), also a line without stations (IMA). */
  planned_line?: string | null
  /** The kanban STOCK? column: ASAP, ASAP URGENT, PRE PRODUCE, …; absent in answers saved before it. */
  stock?: string | null
  /** How the SO ships, from Salesforce's Est. Shipment (app/sf_shipping.py); none for SY. */
  shipping?: Shipping | null
  /** Salesforce's Est. Shipment of the SO as named there, month first: '01-05 FCL'. */
  est_shipment?: string | null
  /** Where the job's pieces not received are, the furthest first (app/stages.py); absent in answers saved
   * before 2026-12-23. */
  stages?: JobStage[]
}

/** Pieces of a job at one place of the line, "Sedang rajut", "Antri linking", "Menunggu ST5" (app/stages.py):
 * Layar TV, and the Produk box of /scan and /st5. */
export interface JobStage {
  /** not_started, queue:<process>, work:<process>, to_st5. */
  key: string
  kind: 'not_started' | 'queue' | 'work' | 'to_st5'
  label: string
  /** Grows along the route; the list comes the furthest first. */
  rank: number
  pcs: number
}

/** FCL (a full sea container) or AIR (the user, 2026-12-22). */
export type Shipping = 'FCL' | 'AIR'

/** Kirim ke ST5: pieces of a finished SELESAI scan the line leader sent to the warehouse (one send;
 * a scan may go in parts), with the job it sent and who sent it. */
export interface TransferOut {
  transfer_id: string
  scan_id: string
  barcode: string
  qty: number
  sent_at: string
  /** The account's name, else its username. */
  sent_by: string
  /** Typed on the scan, else the kanban's. */
  so_number: string | null
  style: string | null
  color: string | null
  size: string | null
  product_type: string
}

/** Kirim ke ST5 with a qty: the pieces of one scan sent now, at most what is left of it. */
export interface TransferItem {
  scan_id: string
  qty: number
}

export interface OrderBrief {
  so_number: string
  order_qty: number
  received: number
  /** Order qty still to be received by the warehouse. */
  remaining: number
  plan_date: string | null
  closed: boolean
}

export interface ProcessLabel {
  code: string
  label: string
  part: string | null
}

export interface ScanResponse {
  scan_id: string
  /** FLAGGED: recorded but held for the ST5 operator (a barcode the warehouse already received). */
  result: 'OK' | 'REJECTED' | 'FLAGGED'
  reason_code: string | null
  reason: string | null
  warnings: ScanWarning[]
  action: Action
  qty: number | null
  process: ProcessLabel | null
  product: ProductBrief | null
  /** SELESAI that closed a lot (MULAI to SELESAI): its work time, for Menit/pcs and Total menit. */
  work?: { seconds: number; pieces: number } | null
  server_time: string
}

/** A confirmed scan at one of the line's stations today (GET /api/station/scans), from any
 * computer of the line: Daftar Produksi. `response` is the answer the scanning computer got. */
export interface LineScan {
  scan_id: string
  barcode: string
  station_id: number
  station: string
  action: Action
  /** Pieces after the edits in Daftar Produksi (0: cancelled). */
  qty: number | null
  /** Pieces as scanned. */
  original_qty: number | null
  /** Reason of the latest edit of this scan. */
  edited: string | null
  /** Reason of the edit that made this row (pieces added, the right barcode). */
  made_by_edit: string | null
  process_code: string | null
  part: string | null
  operator_badge: string | null
  operator_name: string | null
  scanned_at: string
  confirmed_at: string | null
  status: 'ACCEPTED' | 'REJECTED' | 'FLAGGED'
  /** Typed by the leader at confirmation (the kanban had none). */
  so_number: string | null
  /** Jam Mulai typed by the leader at confirmation. */
  started_at: string | null
  other_line: { planned: string; line: string; confirmed?: boolean | null } | null
  response: ScanResponse
}

/** A receipt at a warehouse station, with the columns of the OutputFinal sheet Menu. */
export interface StationReceipt {
  scan_id: string
  barcode: string
  scanned_at: string
  so_number: string | null
  style: string | null
  color: string | null
  size: string | null
  /** Pieces after the edits of this receipt, added ones included (0 = cancelled). */
  qty: number
  /** Pieces as first scanned. */
  original_qty: number
  account: string | null
  line: string | null
  station: string
  status: 'ACCEPTED' | 'FLAGGED'
  /** What an edit changed, e.g. "Dikoreksi: salah scan". */
  note: string | null
  /** The kanban STOCK? column (ASAP, PRE PRODUCE, …). */
  stock?: string | null
  /** FCL or AIR from Salesforce's Est. Shipment; none for SY. */
  shipping?: Shipping | null
  est_shipment?: string | null
}

/** An edit of a saved receipt (/st5, report log); every edit is a new event with a reason. */
export interface ReceiptCorrectionIn {
  /** Idempotency key: sending the same id again changes nothing. */
  correction_id: string
  kind: 'CANCEL' | 'QTY' | 'BARCODE'
  qty?: number | null
  barcode?: string | null
  reason: string
}

/** An edit of a confirmed production scan (Daftar Produksi, Transaksi): a receipt's edits, and the worker, the
 * process card or MULAI / SELESAI scanned wrong. */
export interface ScanCorrectionIn extends Omit<ReceiptCorrectionIn, 'kind'> {
  kind: ReceiptCorrectionIn['kind'] | 'WORKER' | 'PROCESS' | 'ACTION'
  /** WORKER: the NIK of the worker who did it. */
  operator_badge?: string | null
  /** PROCESS: the right process card (its part too). */
  process_card?: string | null
}

/** What Ganti pekerja and Ganti proses offer for one scan. */
export interface ScanEditChoices {
  /** The workers of the scan's line; any other active NIK can be typed. */
  operators: { badge: string; name: string }[]
  /** The process cards of the job's route ("KNIT · BADAN DEPAN"). */
  cards: { code: string; label: string }[]
}

export interface ReceiptCorrected {
  scan_id: string
  qty: number
  new_scan_id: string | null
}

export const receiptApi = {
  correct: (scanId: string, body: ReceiptCorrectionIn) =>
    request<ReceiptCorrected>(`/api/receipts/${scanId}/correct`, { method: 'POST', body }),
  /** A confirmed production scan in Daftar Produksi or Transaksi (the line's leader or an admin): a receipt's
   * edits, and the worker, the process card or MULAI / SELESAI. */
  correctScan: (scanId: string, body: ScanCorrectionIn) =>
    request<ReceiptCorrected>(`/api/scans/${scanId}/correct`, { method: 'POST', body }),
  /** The workers and process cards Ganti pekerja and Ganti proses offer for that scan. */
  editChoices: (scanId: string) => request<ScanEditChoices>(`/api/scans/${scanId}/edit-choices`),
}

// ---- Transaksi (spec 2026-12-18-transaction-log-design.md) ------------------------------

export type LogKind = 'scan' | 'receipt' | 'transfer' | 'rejected'
/** `replaced`: an edit counted its pieces again on its own row (another job, worker, process card, MULAI / SELESAI). */
export type LogStatus = 'ok' | 'cancelled' | 'replaced' | 'held' | 'discarded' | 'rejected'

/** One transaction: a scan at a line, a receipt at ST5, a Kirim ke ST5 or a scan the server refused. */
export interface LogRow {
  /** scan_id, or transfer_id for a send. */
  id: string
  kind: LogKind
  at: string
  /** The line it happened at, or ST5. */
  place: string | null
  station: string | null
  /** The job's kanban line (its LINE text when no line here has that code). */
  job_line: string | null
  barcode: string
  so_number: string | null
  style: string | null
  color: string | null
  size: string | null
  /** The kanban ACCOUNT (SY, WH0, …). */
  account?: string | null
  /** The kanban STOCK? column. */
  stock?: string | null
  process_code?: string | null
  process_label: string | null
  part: string | null
  action: string | null
  operator_badge: string | null
  operator_name: string | null
  /** Pieces after the edits (0 = cancelled). */
  qty: number
  original_qty: number
  status: LogStatus
  /** Why it was refused or held. */
  reason: string | null
  note: string | null
  /** Who confirmed the scan, or sent it (Kirim ke ST5). */
  by: string | null
  /** How many times it was edited. */
  edits: number
  /** Pieces an edit added (their own row, as in Daftar Produksi). */
  from_edit: boolean
  /** This account may edit it now. */
  can_edit: boolean
  /** A send: the most pieces Ubah qty may set (its qty + its scan's pieces not sent yet). */
  max_qty?: number | null
}

export interface LogTransactions {
  from: string
  to: string
  place: string | null
  /** The choices of the Tempat filter (admin: every line and ST5). */
  places: string[]
  rows: LogRow[]
}

export type LogEventKind =
  | 'scan'
  | 'rejected'
  | 'transfer'
  | 'receipt'
  | 'held'
  | 'held_accepted'
  | 'held_discarded'
  | 'edit'

export type EditKind = 'CANCEL' | 'QTY' | 'BARCODE' | 'WORKER' | 'PROCESS' | 'ACTION'

/** One event of the log (read only): a transaction made, held, decided or edited. */
export interface LogEvent {
  id: string
  event: LogEventKind
  at: string
  target_kind: Exclude<LogKind, 'rejected'>
  /** The transaction it belongs to (its timeline). */
  target_id: string
  place: string | null
  station: string | null
  barcode: string
  so_number: string | null
  style: string | null
  color: string | null
  size: string | null
  job_line: string | null
  process_label: string | null
  part: string | null
  action: string | null
  operator_badge: string | null
  operator_name: string | null
  /** The account that did it (confirmed, sent, edited). */
  actor: string | null
  /** Pieces of the event (made, held, decided). */
  qty: number | null
  /** edit: pieces before and after. */
  before: number | null
  after: number | null
  edit_kind: EditKind | null
  /** BARCODE edit: where the pieces went. */
  to_barcode: string | null
  /** WORKER / PROCESS / ACTION edit: the old and the right value. */
  change_from: string | null
  change_to: string | null
  /** Why it was refused, held or edited. */
  reason: string | null
  /** Its transaction was edited: the log offers its edit history. */
  edited: boolean
}

export interface TransferCorrectionIn {
  correction_id: string
  kind: 'CANCEL' | 'QTY' | 'BARCODE'
  /** QTY: the send's right qty, at most its qty + its scan's pieces not sent yet (`LogRow.max_qty`). */
  qty: number | null
  /** BARCODE: the job (barcode or UPC) whose pieces were really sent. */
  barcode: string | null
  reason: string
}

export interface TransferCorrected {
  transfer_id: string
  /** The send's pieces after the edit (0 = cancelled). */
  qty: number
}

/** Detail of a job (GET /api/log/job/{barcode}): the job and its route's progress, as every account
 * sees them, and its transactions of the account's scope, newest first. */
export interface JobDetail {
  item: ItemRow
  steps: StepProgress[]
  transactions: LogRow[]
}

export const logApi = {
  job: (barcode: string) => request<JobDetail>(`/api/log/job/${encodeURIComponent(barcode)}`),
  transactions: (dayFrom: string, dayTo: string, place: string | null) =>
    request<LogTransactions>(`/api/log/transactions${query({ day_from: dayFrom, day_to: dayTo, place })}`),
  /** The log: every event in the period, or every event of one transaction (`target`), newest first. */
  events: (params: { dayFrom?: string; dayTo?: string; place?: string | null; target?: string }) =>
    request<{ rows: LogEvent[] }>(
      `/api/log/events${query({
        day_from: params.dayFrom,
        day_to: params.dayTo,
        place: params.place,
        target: params.target,
      })}`,
    ),
  /** Cancel a Kirim ke ST5 or lower its qty (the line's leader or an admin). */
  correctTransfer: (transferId: string, body: TransferCorrectionIn) =>
    request<TransferCorrected>(`/api/transfers/${transferId}/correct`, { method: 'POST', body }),
}

/** An earlier receipt of the barcode at its last step, shown next to a flag. */
export interface ReceiptOut {
  scanned_at: string
  qty: number
  operator_badge: string | null
  operator_name: string | null
}

/** A held receipt the ST5 operator still has to resolve. */
export interface FlagOut {
  scan_id: string
  barcode: string
  qty: number
  scanned_at: string
  operator_badge: string | null
  operator_name: string | null
  reason: string | null
  product: ProductBrief
  receipts: ReceiptOut[]
}

export type FlagDecision = 'ACCEPT' | 'DISCARD'

export interface FlagResolved {
  scan_id: string
  decision: FlagDecision
  qty: number
  accepted_scan_id: string | null
  product: ProductBrief
}

export interface CardOut {
  code: string
  process_code: string
  process_name: string
  part: string | null
  /** Only for this product type (SWATCH-QC); null = every type. Absent on cards cached before it existed. */
  product_type?: string | null
}

export interface OpenLot {
  lot_id: string
  started_before_today: boolean
  barcode: string
  style: string | null
  color: string | null
  size: string | null
  process_code: string
  process_label: string
  part: string | null
  operator_badge: string | null
  operator_name: string | null
  qty: number
  open_qty: number
  started_at: string
  /** The worker's last activity before today, when the work was left overnight. */
  paused_since: string | null
}

export interface ProductLookup {
  product: ProductBrief
  open_lots: OpenLot[]
}

export interface OperatorEventIn {
  event_id: string
  kind: 'LOGIN' | 'LOGOUT'
  operator_badge: string
  at: string
  /** A LOGOUT from the PULANG card (the worker's day ends: Jam kerja of Kapasitas line), not another
   * worker's ID card. */
  reason?: 'PULANG'
}

export interface OperatorEventOut {
  server_time: string
  operator_name: string | null
  open_lots: OpenLot[]
}

export interface OperatorOut {
  id: number
  badge_code: string
  name: string
  nickname: string | null
}

/** A phone on /hp read a code for a station; `delivered`: that station's computer got it. */
export interface RemoteScanOut {
  delivered: boolean
  station_name: string
}

/** One code from a phone, as the station computer's stream gives it. */
export interface RemoteCode {
  id: string
  code: string
  sent_at: string
}

export const stationApi = {
  choices: () => request<StationChoice[]>('/api/stations/choices'),
  claim: (stationId: number) => request<StationClaim>(`/api/stations/${stationId}/claim`, { method: 'POST' }),
  me: (token: string) => request<StationConfig>('/api/station/me', { token }),
  scan: (token: string, body: ScanRequest) =>
    request<ScanResponse>('/api/scans', { method: 'POST', body, token }),
  cards: (token: string) => request<CardOut[]>('/api/station/cards', { token }),
  product: (token: string, barcode: string, signal?: AbortSignal) =>
    request<ProductLookup>(`/api/station/products/${encodeURIComponent(barcode)}`, { token, signal }),
  operatorEvent: (token: string, stationId: number, body: OperatorEventIn) =>
    request<OperatorEventOut>(`/api/stations/${stationId}/operator-events`, { method: 'POST', body, token }),
  heartbeat: (
    token: string,
    stationId: number,
    body: {
      queue_length: number
      draft_count: number
      operator_badge: string | null
      mode: Action | null
      app_version: string
    },
  ) =>
    request<{ server_time: string }>(`/api/stations/${stationId}/heartbeat`, {
      method: 'POST',
      body,
      token,
    }),
  operatorByBadge: (token: string, badge: string) =>
    request<OperatorOut>(`/api/operators/by-badge/${encodeURIComponent(badge)}`, { token }),
  flags: (token: string) => request<FlagOut[]>('/api/station/flags', { token }),
  /** What a warehouse station received today (counted and held), for /st5. */
  receipts: (token: string) => request<StationReceipt[]>('/api/station/receipts', { token }),
  /** Daftar Produksi: every confirmed scan of the station's line today. */
  lineScans: (token: string) => request<LineScan[]>('/api/station/scans', { token }),
  /** Kirim ke ST5 (the logged-in leader): finished SELESAI scans at the last production step. */
  sendToSt5: (token: string, items: TransferItem[]) =>
    request<TransferOut[]>('/api/station/transfers', { method: 'POST', body: { items }, token }),
  /** What this station's line sent to ST5 today. */
  transfers: (token: string) => request<TransferOut[]>('/api/station/transfers', { token }),
  resolveFlag: (
    token: string,
    stationId: number,
    scanId: string,
    body: { decision: FlagDecision; qty?: number | null; operator_badge?: string | null },
  ) =>
    request<FlagResolved>(`/api/stations/${stationId}/flags/${scanId}/resolve`, { method: 'POST', body, token }),
  /** The device chose another station: its token stops working, the station's other devices go on. */
  release: (token: string) => request<void>('/api/station/release', { method: 'POST', token }),
  /** From the phone (/hp): no token, like choosing a station. `deviceId` picks the computer when
   * several have the station open. */
  remoteScan: (stationId: number, code: string, deviceId: number | null = null) =>
    request<RemoteScanOut>(`/api/stations/${stationId}/remote-scan`, {
      method: 'POST',
      body: { code, device_id: deviceId },
    }),
  listeners: (stationId: number) => request<RemoteListener[]>(`/api/stations/${stationId}/listeners`),
}

// ---- read API v1 -----------------------------------------------------------------------------

export interface FeedItem {
  scan_id: string
  status: 'ACCEPTED' | 'REJECTED' | 'FLAGGED'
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
  process_code: string | null
  process_label: string | null
  part: string | null
  qty: number | null
  operator_name: string | null
  product: {
    style: string | null
    color: string | null
    size: string | null
    qty: number
    product_type: string
    /** SY / Wholesale (kanban ACCOUNT) */
    channel: string | null
    so_number: string | null
  } | null
}

export interface StationStatus {
  id: number
  name: string
  line_code: string
  process_code: string | null
  process_name: string | null
  paired: boolean
  online: boolean
  last_seen_at: string | null
  /** Devices that have the station open right now. */
  device_count: number
  queue_length: number | null
  operator_badge: string | null
  operator_name: string | null
  mode: string | null
  /** Scans waiting on the station for the line leader's confirmation. */
  draft_count: number | null
  scans_today: number
}

/** Kinds of stored change (spec 2026-12-10); `scan` arrives on the stream as a FeedItem. */
export type ChangeType = 'scan' | 'flag' | 'warehouse' | 'transfer' | 'yarn' | 'shipment' | 'import' | 'master'

/** One committed change: a signal to fetch the affected data again. */
export interface Change {
  seq: number
  type: ChangeType
  /** Line it concerns; null = every line. */
  line_code: string | null
  keys: Record<string, string | number | null>
  created_at: string
}

/** GET /api/v1/changes?after= (clients that poll instead of holding the stream). */
export interface ChangeList {
  changes: Change[]
  /** Send as `after` on the next call. */
  last_seq: number
  has_more: boolean
  /** The cursor cannot be continued: fetch the data again. */
  reset: boolean
}

export interface WipProcess {
  process_code: string
  name: string
  labels: Record<string, string>
  waiting_qty: number
  in_progress_qty: number
  /** Of the pieces in progress, those left overnight (the worker has not come back yet). */
  paused_qty: number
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
  channel: string | null
  rep_name: string | null
  line_code: string | null
  /** KANBAN: the day the job went to the line (YYYY-MM-DD). */
  kanban_date: string | null
  /** HARI: the day the job must be finished (YYYY-MM-DD). */
  target_date: string | null
  status_process: string | null
  status_label: string | null
  /** e.g. "Attach Header 4/8, 2 dikerjakan" */
  status_text: string
  /** Pieces finished at the last step (ST5 / Done). */
  received_qty: number
  last_scanned_at: string | null
  /** Pieces the line sent to ST5 (Kirim ke ST5). */
  sent_qty: number
  /** The line's last Kirim ke ST5 of the job. */
  last_sent_at: string | null
  /** Where the job's pieces not received are ("Antri linking 3"), the furthest first; with received_qty they
   * add up to qty (app/stages.py). */
  stages: JobStage[]
}

export interface ItemList {
  as_of: string
  total: number
  rows: ItemRow[]
}

export interface ReportGroup {
  key: string
  kanban_qty: number
  received_qty: number
  received_pct: number
  /** Barcodes fully received. */
  complete: number
  /** Barcodes received in part, e.g. 4/8. */
  partial: number
}

/** A product at the warehouse: received_qty / qty so far, period_qty received in the report's
 * period, 0 when none (mirrors ReceivedItem in app/schemas.py). */
export interface ReceivedItem extends PartialItem {
  period_qty: number
}

export interface PartialItem {
  barcode: string
  so_number: string | null
  style: string | null
  color: string | null
  size: string | null
  line_code: string
  channel: string
  received_qty: number
  qty: number
  last_received_at: string | null
}

/** A product in the card WIP or Dikirim ke ST5: its pieces there and the latest scan (or send). */
export interface StageItem extends PartialItem {
  stage_qty: number
  stage_at: string | null
}

/** One card of Laporan gudang: products, different SO numbers among them, pieces. */
export interface ReportStage {
  products: number
  orders: number
  pieces: number
}

// ---- shipment (mirrors Shipment* in app/schemas.py) ---------------------------------------

export interface ShipmentMetrics {
  orders: number
  order_qty: number
  received: number
  /** Order qty not yet received by the warehouse. */
  wip: number
  packed: number
}

export interface ShipmentGroup extends ShipmentMetrics {
  key: string
}

export interface ShipmentJob {
  barcode: string
  qty: number
  received: number
  line_code: string | null
  channel: string | null
}

export interface ShipmentOrder {
  order_key: string
  so_number: string
  style: string
  color: string | null
  size: string | null
  line_name: string | null
  client: string | null
  channel: string | null
  category: string
  /** T: actual shipment date, K: target complete (used when T is empty). */
  basis: 'T' | 'K'
  ship_date: string | null
  target_date: string | null
  order_qty: number
  received: number
  wip: number
  packed: number
  jobs: ShipmentJob[]
  issues: string[]
}

export interface ShipmentClosed {
  box_count: number
  actor: string
  closed_at: string
}

export interface ShipmentDate {
  date: string
  orders: number
  order_qty: number
  closed: boolean
}

export interface ShipmentBoard {
  as_of: string
  date: string
  closed: ShipmentClosed | null
  can_close: boolean
  totals: ShipmentMetrics
  by_line: ShipmentGroup[]
  by_channel: ShipmentGroup[]
  by_category: ShipmentGroup[]
  by_basis: ShipmentGroup[]
  output: { today: number; yesterday: number }
  orders: ShipmentOrder[]
  dates: ShipmentDate[]
}

export interface ShipmentImportReport {
  rows: number
  inserted: number
  updated: number
  unchanged: number
  skipped: { row: number; order: string; reason: string }[]
  skipped_count: number
  orders: number
  orders_with_kanban: number
}

export interface WarehouseResult {
  ok: boolean
  order_key: string | null
}

export interface Report {
  as_of: string
  from: string
  to: string
  total: ReportGroup
  received_in_period: number
  by_channel: ReportGroup[]
  by_line: ReportGroup[]
  by_collection: ReportGroup[]
  by_day: { date: string; received_qty: number }[]
  /** Every season with a kanban, newest first (S27, F26, S26, ...): the Season filter's choices. */
  seasons: string[]
  /** Products with pieces received in the period. */
  received_products: number
  /** Products at the warehouse, complete or in part, newest receipt first, at most 200 (every one
   * with `all`, as the report page asks); products_total counts them all. */
  products: ReceivedItem[]
  products_total: number
  /** Products received in part (e.g. 4/8), newest receipt first, at most 200 (every one with `all`). */
  partial: PartialItem[]
  /** The cards of Laporan gudang, as of now: at the line, sent and not received yet, received in
   * part, received in full. Every piece is in one card; a product may be in several. */
  stages: Record<'wip' | 'sent' | 'partial' | 'complete', ReportStage>
  /** The products of the first two cards, latest first (the other two are in `products`). */
  wip: StageItem[]
  sent: StageItem[]
}

function query(params: Record<string, string | number | null | undefined>): string {
  const q = new URLSearchParams()
  for (const [k, v] of Object.entries(params)) if (v !== null && v !== undefined && v !== '') q.set(k, String(v))
  const s = q.toString()
  return s ? `?${s}` : ''
}

// ---- output report (OutputFinal sheets Manpower, Monhtly, Report Output) -----------------------

/** Pieces received at ST5: SY, WH0 (Wholesale), SAMPLE (other accounts), SWATCH; net of corrections. */
export interface OutputCounts {
  sy: number
  wh0: number
  sample: number
  swatch: number
  total: number
}

// ---- Kapasitas line (GET /api/v1/report/capacity, app/capacity_report.py; spec
// docs/superpowers/specs/2026-12-14-line-capacity-design.md) ------------------------------------

/** The cells typed in for a line on a day (the blue cells of sheet Menu), in the sheet's order. */
export const CAPACITY_INPUT_KEYS = [
  'service',
  'mp_rajut',
  'mp_linking',
  'mp_finishing',
  'mp_qc_leader',
  'mp_absent',
  'hours',
  'debt_override',
  'output_sample_rep',
  'nft_mp',
  'nft_hours',
  'fin_mp',
  'fin_hours',
  'sp_mp',
  'sp_hours',
  'rep_mp',
  'rep_hours',
  'qc_sample_dev',
] as const
export type CapacityInputKey = (typeof CAPACITY_INPUT_KEYS)[number]
export type CapacityInputs = Record<CapacityInputKey, number | null>

export const CAPACITY_HR_KEYS = ['rajut', 'linking', 'finishing', 'qc_leader', 'total', 'mechanic'] as const
export type CapacityHrKey = (typeof CAPACITY_HR_KEYS)[number]

export const CAPACITY_LINE_DIVISOR_KEYS = [
  'divisor',
  'nft_divisor',
  'fin_divisor',
  'sp_divisor',
  'rep_divisor',
  'rep_factor',
] as const
export type CapacityLineDivisorKey = (typeof CAPACITY_LINE_DIVISOR_KEYS)[number]

/** The divisors a line's row is computed with: its own, else the settings. */
export interface CapacityDivisors {
  main: number
  not_full_time: number
  finishing: number
  special_project: number
  sample_rep: number
  sample_rep_factor: number
  qty_mp: number
  qty_mp_factor: number
}

export type CapacityLine = {
  /** The kanban LINE text (VERA, IMA, ...). */
  code: string
  /** SV, SI, SP, ... (the sheet's legend); null for DEV. */
  short_code: string | null
  sort_order: number
  divisors: CapacityDivisors
} & Record<CapacityLineDivisorKey, number | null>

/** The automatic and computed columns of sheet Menu. Fractions for percentage and efficiency. */
export interface CapacityComputed {
  sy: number
  wh0: number
  sample: number
  swatch: number
  /** Received pcs x standard minutes (MINUTE PRODUCE). */
  total_minutes: number
  /** Received pcs whose product has no standard minutes. */
  no_minutes_qty: number
  total_mp: number
  avail_minutes: number | null
  efficiency: number | null
  nft_capacity: number
  fin_capacity: number
  sp_capacity: number
  rep_capacity: number
  base_capacity: number | null
  debt: number
  /** null: belum diisi (no group with manpower and hours). */
  capacity: number | null
  actual: number
  percentage: number | null
  variance: number | null
  variance_base: number | null
  total_mp_all: number
  qty_as_per_mp: number | null
}

export const CAPACITY_MP_KEYS = ['mp_rajut', 'mp_linking', 'mp_finishing', 'mp_qc_leader'] as const
export type CapacityMpKey = (typeof CAPACITY_MP_KEYS)[number]
/** The cells the scans fill in while nothing is typed: manpower, Jam kerja, Tidak full time (workers gone
 * home early, the user, 2026-12-21) and Sample rep / dev (workers on sample jobs, the user, 2026-12-23). */
export type CapacityScannedKey = CapacityMpKey | 'hours' | 'nft_mp' | 'nft_hours' | 'rep_mp' | 'rep_hours'

export interface CapacityRow extends CapacityComputed {
  line: string
  short_code: string | null
  filled: boolean
  /** As the sheet reads them: typed, else (manpower) the scans' count. */
  inputs: CapacityInputs
  /** auto: the variance of debt_from without its own debt; manual: typed; null: no earlier report. */
  debt_source: 'auto' | 'manual' | null
  debt_from: string | null
  /** Workers from the scans (the user, 2026-12-19): in the column of their first scan, in Sample rep / dev
   * (rep_mp) from MULAI to SELESAI of a job with ACCOUNT SAMPLE (a day gone by: in both, each with its hours),
   * or in Tidak full time (nft_mp) when gone home early; after the leader's edits in Detail operator. */
  scanned_mp: Record<CapacityMpKey | 'nft_mp' | 'rep_mp', number>
  /** The average Jam kerja of those workers: first scan to PULANG (else their last scan), breaks left out. */
  scanned_hours: number | null
  /** The average Jam kerja of the workers gone home early (Tidak full time). */
  scanned_nft_hours: number | null
  /** The average Jam kerja of the workers on sample jobs (Sample rep / dev). */
  scanned_rep_hours: number | null
  /** Manpower, hours, Tidak full time and Sample rep / dev cells shown from the scans (nothing typed over them). */
  scanned_fields: CapacityScannedKey[]
  updated_at: string | null
  updated_by: string | null
}

export interface CapacityTotal extends CapacityComputed {
  inputs: CapacityInputs
  /** Lines without manpower and hours. */
  unfilled: number
}

export type CapacityHrRow = {
  line: string
  /** MP entered that day minus the HR total. */
  variance: number | null
  updated_at: string | null
  updated_by: string | null
} & Record<CapacityHrKey, number | null>

export interface MinutesStatus {
  rows: number
  imported_at: string | null
  imported_by: string | null
}

/** A row of Upload Data HR's table as read (mirrors HrPreviewRow in app/schemas.py). */
export type HrPreviewRow = {
  /** file: the Excel row; paste: the line of the pasted block (title row included). */
  row: number
  /** The LINE cell as written. */
  line_text: string
  /** The line of Kapasitas line; null = not in its list (SAROFA), left out. */
  line: string | null
  /** What blocks the import: a cell that is not a number, a line twice. */
  problems: string[]
} & Record<CapacityHrKey, number | null>

export interface HrPreview {
  source: 'file' | 'paste'
  sheet: string
  /** The Data HR columns found: only these are imported, the others stay as they are. */
  columns: CapacityHrKey[]
  rows: HrPreviewRow[]
  /** HR's list of people (NIK, NAME, POSITION: sheet Data HRD or EMPLOYE) of the same file; null = none in it. */
  operators: { sheet: string; rows: HrOperatorRow[] } | null
}

/** An operator's section in Kapasitas line: a manpower column; 'scan' = that of the first scan of the day. */
export type OperatorSpecialty = CapacityMpKey | 'scan'

/** A person of HR's list (mirrors HrOperatorRow in app/schemas.py). */
export interface HrOperatorRow {
  badge: string
  name: string
  nickname: string | null
  /** HR's POSITION as written. */
  position: string
  /** The column it stands for; null = the first scan's. */
  group: CapacityMpKey | null
  before_position: string | null
  before_group: CapacityMpKey | null
  /** The admin's choice for this operator (Pengaturan > Operator): the upload leaves it. */
  chosen: OperatorSpecialty | null
  state: 'new' | 'changed' | 'same'
}

export type HrImportOperator = Pick<HrOperatorRow, 'badge' | 'name' | 'nickname' | 'position'>

/** A line to import: the cells sent are set (null empties one), the ones left out stay. */
export type HrImportRow = { line: string } & Partial<Record<CapacityHrKey, number | null>>

export interface CapacityDay {
  as_of: string
  date: string
  lines: CapacityLine[]
  rows: CapacityRow[]
  total: CapacityTotal
  hr: CapacityHrRow[]
  /** Receipts of kanban lines outside the sheet's list (not in the total). */
  other_lines: (OutputCounts & { line: string })[]
  minutes: MinutesStatus
}

export interface CapacityCopied {
  copied: { line: string; from: string }[]
  day: CapacityDay
}

export interface CapacityMonthCells {
  /** Days the line was filled in. */
  days: number
  /** Pieces received in the month (every day). */
  actual: number
  /** Pieces received on the days filled in. */
  actual_filled: number
  /** Capacity of the days filled in, without debt. */
  capacity: number | null
  /** actual_filled - capacity. */
  variance: number | null
}

export interface CapacityMonthly {
  as_of: string
  year: number
  rows: (CapacityMonthCells & { month: string; line: string })[]
  by_month: (CapacityMonthCells & { month: string })[]
  total: CapacityMonthCells
}

/** A period of the /st5 chart (GET /api/v1/report/capacity/accumulated): counted like Rekap bulanan. */
export interface CapacityPeriodRow extends CapacityMonthCells {
  line: string
  short_code: string | null
  sy: number
  wh0: number
  sample: number
  swatch: number
  service: number
  output_sample_rep: number
}

export interface CapacityPeriod {
  first: string
  last: string
  /** One day with its own debt (Hari sebelumnya), as the daily chart; else capacity without debt. */
  with_debt: boolean
  rows: CapacityPeriodRow[]
  /** `days`: work days (any line filled in); `unfilled`: lines without a day filled in. */
  total: CapacityMonthCells & { unfilled: number }
}

export interface CapacityAccumulated {
  as_of: string
  date: string
  /** The last work day before `date`. */
  previous: CapacityPeriod
  /** Monday to `date`. */
  week: CapacityPeriod
  /** The 1st to `date`. */
  month: CapacityPeriod
}

export interface MinutesMatch {
  total: number
  by_code: number
  by_style: number
  none: number
}

export interface MinutesImportReport {
  rows: number
  with_code: number
  process_columns: string[]
  products: MinutesMatch
}

export interface MinutesAdminStatus extends MinutesStatus {
  products: MinutesMatch
}

/** Where a worker of the day counts in Kapasitas line: a manpower column, Tidak full time, Sample rep / dev, or
 * nowhere. */
export type CapacityWorkerGroup = CapacityMpKey | 'nft' | 'rep' | 'none'

/** Detail operator (the user, 2026-12-21): a worker's day at the line stations as Kapasitas line counts it. */
export interface CapacityWorker {
  badge: string
  name: string | null
  line: string
  /** Process of their first scan of the day. */
  process_code: string
  process_name: string | null
  /** HR's POSITION as written, and their section in the HR data (the user, 2026-12-24): their column;
   * null = the first scan's. */
  position: string | null
  specialty: CapacityMpKey | null
  /** Worked on a job whose kanban ACCOUNT is SAMPLE that day, from MULAI to SELESAI (the user, 2026-12-23). */
  sample: boolean
  /** The part of auto_hours on those sample jobs. */
  sample_hours: number
  /** First activity (ID card or scan) and last (PULANG included). */
  first_at: string | null
  last_at: string | null
  /** PULANG, when it is their last activity (gone home). */
  pulang_at: string | null
  /** home_early: PULANG with fewer hours than full_day_hours, so Tidak full time. */
  status: 'working' | 'home' | 'home_early'
  /** Where HR's section and the scans put them (none: today, gone home after a full day). */
  auto_group: CapacityWorkerGroup
  /** Where they count, after the leader's edit. */
  group: CapacityWorkerGroup
  auto_hours: number
  hours: number
  edited: boolean
  updated_at: string | null
  updated_by: string | null
}

export interface CapacityWorkers {
  date: string
  /** Jam kerja penuh: PULANG before it = Tidak full time. */
  full_day_hours: number
  workers: CapacityWorker[]
}

export const capacityApi = {
  /** Detail operator: the workers of a day (a leader always gets their own line). */
  workers: (day: string, line?: string) =>
    request<CapacityWorkers>(`/api/capacity/days/${day}/workers${query({ line })}`),
  /** A worker's column or hours on a day (null = as the scans say); the day worked out again. */
  setWorker: (day: string, badge: string, body: { group?: CapacityWorkerGroup | null; hours?: number | null }) =>
    request<CapacityDay>(`/api/capacity/days/${day}/workers/${encodeURIComponent(badge)}`, { method: 'PUT', body }),
  /** One cell or a whole row of a line on a day (null empties a cell); the day worked out again. */
  setCells: (day: string, line: string, cells: Partial<CapacityInputs>) =>
    request<CapacityDay>(`/api/capacity/days/${day}/${encodeURIComponent(line)}`, { method: 'PUT', body: cells }),
  /** Salin dari hari sebelumnya: each line's manpower and hours of its last day, where none is typed yet. */
  copyPrevious: (day: string) =>
    request<CapacityCopied>(`/api/capacity/days/${day}/copy-previous`, { method: 'POST' }),
  setHr: (line: string, day: string, cells: Partial<Record<CapacityHrKey, number | null>>) =>
    request<CapacityDay>(`/api/capacity/hr/${encodeURIComponent(line)}${query({ date: day })}`, {
      method: 'PUT',
      body: cells,
    }),
  /** Admin: a line's divisors (null = the setting). */
  setLine: (line: string, body: Partial<Record<CapacityLineDivisorKey, number | null>>) =>
    request<CapacityLine>(`/api/capacity/lines/${encodeURIComponent(line)}`, { method: 'PATCH', body }),
  /** Admin: Upload Data HR, step 1 from an Excel file (sheet Menu of OutputFinal); nothing is written. */
  hrPreview: (file: File) => upload<HrPreview>('/api/admin/import/data-hr/preview', file),
  /** The same from cells copied in Excel and pasted (with or without the title row). */
  hrPreviewText: (text: string) =>
    request<HrPreview>('/api/admin/import/data-hr/preview-text', { method: 'POST', body: { text } }),
  /** Upload Data HR, step 2: the lines and operators confirmed (all or nothing); the sheet of `day` worked out
   * again. */
  importHr: (day: string, rows: HrImportRow[], operators: HrImportOperator[]) =>
    request<CapacityDay>('/api/admin/import/data-hr', { method: 'POST', body: { date: day, rows, operators } }),
  /** Admin: sheet MINUTE PRODUCE of the OutputFinal workbook. */
  importMinutes: (file: File) => upload<MinutesImportReport>('/api/admin/import/standard-minutes', file),
  minutesStatus: () => request<MinutesAdminStatus>('/api/admin/import/standard-minutes'),
}

/** One worker at one process and card part in a period, like the line's Excel pivot (mirrors
 * WorkerOutputRow in app/schemas.py). */
export interface WorkerOutputRow {
  badge: string
  name: string | null
  line: string
  process_code: string
  process_name: string
  /** Part of the scanned card ("Badan depan", "Repair lengan"); null for a card without part. */
  part: string | null
  /** A repair card: timed, adds no garment pieces. */
  repair: boolean
  started_qty: number
  finished_qty: number
  jobs: number
  days: number
  work_seconds: number
  timed_qty: number
}

/** One worker in the period, Performa worker (mirrors WorkerSummary in app/schemas.py). */
export interface WorkerSummary {
  badge: string
  name: string | null
  /** Lines scanned at; '(kosong)' without one. */
  lines: string[]
  /** Process · part labels worked on, in route order ("KNIT · Badan depan"). */
  processes: string[]
  work_seconds: number
  timed_qty: number
  started_qty: number
  finished_qty: number
  /** Pieces finished that no MULAI covered (NO_START): no work time. */
  untimed_qty: number
  /** Factory dates with a scan of this worker, over all processes. */
  days: number
}

export interface WorkerOutput {
  as_of: string
  from: string
  to: string
  rows: WorkerOutputRow[]
  /** Most work time first. */
  workers: WorkerSummary[]
}

/** One row of Riwayat kerja (mirrors WorkerSession in app/schemas.py): a lot from MULAI to SELESAI
 * (`done`), a lot still open (`open`), or a SELESAI no MULAI covered (`untimed`). */
export interface WorkerSession {
  kind: 'done' | 'open' | 'untimed'
  badge: string
  name: string | null
  /** Factory date (YYYY-MM-DD): a lot's finish, an open lot's start. */
  day: string
  line: string
  process_code: string
  process_name: string
  part: string | null
  repair: boolean
  barcode: string
  style: string | null
  color: string | null
  size: string | null
  so_number: string | null
  /** Null for an untimed finish. */
  started_at: string | null
  /** Null while the lot is open. */
  finished_at: string | null
  /** Overnight pauses taken out; null unless done. */
  work_seconds: number | null
  /** Pieces of the lot, or the untimed pieces of the SELESAI. */
  qty: number
  open_qty: number
}

export interface WorkerLog {
  as_of: string
  from: string
  to: string
  badge: string
  name: string | null
  /** Open lots first, then newest first. */
  sessions: WorkerSession[]
}

export interface OutputDaily {
  as_of: string
  from: string
  to: string
  rows: (OutputCounts & { date: string; line: string })[]
  by_line: (OutputCounts & { line: string })[]
  total: OutputCounts
}

export interface OutputMonthly {
  as_of: string
  year: number
  rows: (OutputCounts & { month: string; line: string })[]
  by_month: (OutputCounts & { month: string })[]
  total: OutputCounts
}

export interface ReceiptLogRow {
  /** The receipt (SCAN rows), for an edit. */
  scan_id: string | null
  barcode: string
  at: string
  /** KOREKSI: a receipt correction (negative qty). */
  kind: 'SCAN' | 'KOREKSI'
  so_number: string | null
  style: string | null
  color: string | null
  size: string | null
  qty: number
  account: string | null
  category: 'sy' | 'wh0' | 'sample' | 'swatch'
  line: string
  /** SCAN rows: pieces left after edits (0: nothing left to edit). A SCAN row's `qty` includes
   * pieces an edit added to it; pieces taken back are KOREKSI rows. */
  editable_qty: number
  /** SCAN rows: pieces first scanned; an edit goes no higher (0: a KOREKSI row). */
  scanned_qty: number
  /** Reason of a correction, of an edit that added pieces, or of the edit that made this row. */
  note: string | null
}

export interface ReceiptLog {
  as_of: string
  from: string
  to: string
  rows: ReceiptLogRow[]
  truncated: boolean
  pivot: { so_number: string; style: string; color: string; size: string; qty: number }[]
  total: number
}

/** Dashboard laporan, section 1: GET /api/v1/report/production (spec 2026-12-10-production-report-design.md). */
export interface ProductionStage {
  process_code: string
  label: string
  is_optional: boolean
  target: number
  /** Pieces past this step (a later step counts too), against `target`. */
  done: number
  in_progress: number
  /** Finished at the step before, not here yet. */
  waiting: number
}

/** One order of an SO: style + color + size (several jobs may make it). */
export interface ProductionSo {
  so_number: string
  style: string | null
  color: string | null
  size: string | null
  /** Planned line of its jobs (the kanban's LINE text when that line is not known here). */
  lines: string[]
  /** Jobs another line worked on than the kanban's line: shown as "IMA -> PARWATI". */
  line_moves: { planned: string; actual: string }[]
  accounts: string[]
  jobs: number
  target: number
  /** Pieces past each step, by process code. */
  stages: Record<string, number>
  received: number
  pct: number
  problems: number
}

/** Only a mismatch is a problem, never time alone (no scan for days, pieces on the way to ST5). */
export type ProblemKind = 'held' | 'qty_mismatch' | 'transfer_mismatch'

export interface ProductionProblem {
  kind: ProblemKind
  so_number: string | null
  /** Line to handle it: the one that last worked on the job, else the kanban's line. */
  line: string | null
  barcode: string
  product: string
  qty: number
  text: string
  since: string | null
}

/** Received at ST5 out of the kanban's qty, per channel (WH0 = Wholesale, SAMPLE WH0 included). */
export interface ProductionChannel {
  channel: 'SY' | 'WH0'
  target: number
  received: number
}

export interface ProductionReport {
  as_of: string
  product_type: string
  product_types: string[]
  accounts: string[]
  lines: string[]
  seasons: string[]
  /** The Operator filter's choices: workers who scanned a job of this product type, by name. */
  operators: { badge: string; name: string }[]
  /** sent: pieces of Kirim ke ST5, received or still on their way. */
  totals: { target: number; not_started: number; in_line: number; sent: number; received: number; problems: number }
  /** SY and WH0, always both; jobs of any other ACCOUNT are only in totals. */
  channels: ProductionChannel[]
  stages: ProductionStage[]
  sos: ProductionSo[]
  problems: ProductionProblem[]
}

/** Dashboard laporan, section 2 (Analisis): GET /api/v1/analysis/* (spec 2026-12-10-production-analysis-design.md). */
export interface AnalysisOptions {
  product_types: string[]
  lines: string[]
  seasons: string[]
  accounts: string[]
}

export interface AnalysisOutput {
  as_of: string
  days: string[]
  /** Pieces finished per process per day of `days`; the last step net of receipt corrections. */
  rows: { process_code: string; label: string; per_day: number[]; total: number }[]
  /** Only for one product type: received at the last step against the daily plan (pieces due per day, the
   * kanban's HARI). */
  plan: { date: string; plan: number; cum_plan: number; actual: number; cum_actual: number }[] | null
}

export interface AnalysisProcess {
  process_code: string
  label: string
  pcs: number
  lots: number
  /** Minutes of the lots (repairs included) per garment piece they timed, not per part piece. */
  work_minutes_per_pcs: number | null
  /** First scan here minus the first piece finished at the step before (median, hours). */
  wait_hours_median: number | null
  wait_jobs: number
}

export interface AnalysisGroup {
  key: string
  target: number
  not_started: number
  in_line: number
  received: number
}

export interface AnalysisProducts {
  as_of: string
  by_style: AnalysisGroup[]
  styles_total: number
  by_type: AnalysisGroup[]
  by_account: AnalysisGroup[]
  top_sos: { so_number: string; target: number; received: number; left: number; first_at: string | null }[]
}

export interface AnalysisWorkers {
  as_of: string
  open_lots: {
    operator_badge: string | null
    operator_name: string | null
    process_code: string
    process_label: string
    barcode: string
    so_number: string | null
    product: string
    open_qty: number
    started_at: string
    /** Started on an earlier day and still open. */
    paused: boolean
  }[]
  processes: { process_code: string; label: string }[]
  workers: {
    badge: string
    name: string
    pcs: number
    by_process: Record<string, number>
    lots: number
    work_hours: number
    /** Effort: minutes per part piece of the worker's lots (repairs included). */
    minutes_per_pcs: number | null
  }[]
}

// ---- Performa produksi (app/performance_report.py, schemas PerformanceReport …) ----------------

export type PerfPeriodKind = 'day' | 'week' | 'month' | 'year'
export type PerfBy = 'factory' | 'line' | 'section' | 'operator'

export interface PerfPeriod {
  key: string
  from: string
  to: string
}

export interface PerfCell {
  /** Factory / line: good garments received at ST5; section: garment pieces finished at its main
   * process; operator: their pieces (every part). */
  pcs: number
  earned_minutes: number
  actual_minutes: number
  /** earned / actual, a fraction; null without manpower, minutes or work. */
  efficiency: number | null
  no_minutes_qty: number
  mp_days: number | null
  person_hours: number | null
  productivity: number | null
  per_operator: number | null
  days_without_mp: number | null
}

export interface PerfRow {
  key: string
  label: string
  line: string | null
  section: string | null
  section_label: string | null
  badge: string | null
  cells: PerfCell[]
  total: PerfCell
}

export interface PerformanceReport {
  as_of: string
  from: string
  to: string
  period: PerfPeriodKind
  by: PerfBy
  line: string | null
  periods: PerfPeriod[]
  rows: PerfRow[]
  minutes_loaded: boolean
  minute_columns: { column: string; section: string; section_label: string }[]
  sections: { code: string; label: string; process: string }[]
  planning_efficiency: number
}

export interface PerfHourRow {
  key: string
  label: string
  sent: number[]
  received: number[]
  sent_total: number
  received_total: number
}

export interface TransfersHourly {
  as_of: string
  from: string
  to: string
  line: string | null
  days: number
  rows: PerfHourRow[]
  by_day: (Omit<PerfHourRow, 'key' | 'label'> & { date: string })[]
  total: { sent: number; received: number }
}

export interface WipSection {
  section: string
  label: string
  in_section: number
  remaining: number
  no_minutes_qty: number
  avg_minutes?: number | null
  workload_minutes: number | null
  mp?: number | null
  hours_needed?: number | null
  capacity_per_day?: number | null
}

export interface WipLine {
  line: string
  jobs: number
  wip: number
  sections: WipSection[]
  mp_day: string | null
  hours_per_day: number | null
  mp_total: number | null
  hours_needed: number | null
  workdays: number | null
  finish_date: string | null
  bottleneck: string | null
  complete: boolean
  capacity_per_day: number | null
  /** WIP of jobs the kanban (FINISHING, else DELIVER) finishes at the factory / at home. */
  faf: number
  fah: number
}

export interface WipEstimate {
  as_of: string
  today: string
  line: string | null
  planning_efficiency: number
  minutes_loaded: boolean
  lines: WipLine[]
  factory: { jobs: number; wip: number; sections: WipSection[]; finish_date: string | null }
}

export interface BalanceCounts {
  orders: number
  order_qty: number
  received: number
  balance: number
  packed: number
  overdue: number
  over: number
}

export interface ShipmentBalance {
  as_of: string
  from: string
  to: string
  today: string
  by_line: (BalanceCounts & { line: string })[]
  by_date: (BalanceCounts & { date: string })[]
  total: BalanceCounts
}

export const readApi = {
  performance: (params: Record<string, string | null>) =>
    request<PerformanceReport>(`/api/v1/performance${query(params)}`),
  performanceTransfers: (params: Record<string, string | null>) =>
    request<TransfersHourly>(`/api/v1/performance/transfers${query(params)}`),
  st5Hourly: (params: { date: string; line: string | null }) =>
    request<St5Hourly>(`/api/v1/report/st5-hourly${query(params)}`),
  /** Layar TV; `lines` = the lines this TV shows (`line`, repeated), null = every line. */
  lineDisplay: (lines: string[] | null, apiKey?: string) => {
    const q = new URLSearchParams()
    for (const line of lines ?? []) q.append('line', line)
    const s = q.toString()
    return request<LineDisplay>(`/api/v1/report/line-display${s ? `?${s}` : ''}`, { apiKey })
  },
  shipmentToday: (line: string | null) => request<ShipmentToday>(`/api/v1/report/shipment-today${query({ line })}`),
  shipmentPivot: (params: { from: string | null; to: string | null }) =>
    request<ShipmentPivot>(`/api/v1/report/shipment-pivot${query(params)}`),
  performanceWip: (line: string | null) => request<WipEstimate>(`/api/v1/performance/wip${query({ line })}`),
  performanceShipment: (params: Record<string, string | null>) =>
    request<ShipmentBalance>(`/api/v1/performance/shipment${query(params)}`),
  dashboard: (line: string | null, apiKey?: string) =>
    request<Dashboard>(`/api/v1/dashboard${query({ line })}`, { apiKey }),
  collections: (params: Record<string, string | null>, apiKey?: string) =>
    request<CollectionSummary>(`/api/v1/summary/collections${query(params)}`, { apiKey }),
  stages: (params: Record<string, string | null>, apiKey?: string) =>
    request<StageSummary>(`/api/v1/summary/stages${query(params)}`, { apiKey }),
  items: (params: Record<string, string | number | null>, apiKey?: string) =>
    request<ItemList>(`/api/v1/items${query(params)}`, { apiKey }),
  analysisOptions: (apiKey?: string) => request<AnalysisOptions>('/api/v1/analysis/options', { apiKey }),
  analysisOutput: (params: Record<string, string | null>, apiKey?: string) =>
    request<AnalysisOutput>(`/api/v1/analysis/output${query(params)}`, { apiKey }),
  analysisProcesses: (params: Record<string, string | null>, apiKey?: string) =>
    request<{ as_of: string; processes: AnalysisProcess[] }>(`/api/v1/analysis/processes${query(params)}`, { apiKey }),
  analysisProducts: (params: Record<string, string | null>, apiKey?: string) =>
    request<AnalysisProducts>(`/api/v1/analysis/products${query(params)}`, { apiKey }),
  analysisWorkers: (params: Record<string, string | null>, apiKey?: string) =>
    request<AnalysisWorkers>(`/api/v1/analysis/workers${query(params)}`, { apiKey }),
  kanbanToday: (params: Record<string, string | null>, apiKey?: string) =>
    request<KanbanToday>(`/api/v1/report/kanban-today${query(params)}`, { apiKey }),
  production: (params: Record<string, string | null>, apiKey?: string) =>
    request<ProductionReport>(`/api/v1/report/production${query(params)}`, { apiKey }),
  report: (params: Record<string, string | null>, apiKey?: string) =>
    request<Report>(`/api/v1/report/st5${query(params)}`, { apiKey }),
  /** "Produk di gudang", or with `stage` one card's products, as an Excel file (every product, same
   * filters as `report`). */
  reportProductsExcel: (params: Record<string, string | null>, apiKey?: string) =>
    download(`/api/v1/report/st5/products.xlsx${query(params)}`, 'produk-di-gudang.xlsx', { apiKey }),
  outputDaily: (params: Record<string, string | null>, apiKey?: string) =>
    request<OutputDaily>(`/api/v1/report/output${query(params)}`, { apiKey }),
  workers: (params: Record<string, string | null>, apiKey?: string) =>
    request<WorkerOutput>(`/api/v1/report/workers${query(params)}`, { apiKey }),
  /** Performa worker as an Excel file: Ringkasan, Per proses, Riwayat kerja of every worker. */
  workersExcel: (params: Record<string, string | null>, apiKey?: string) =>
    download(`/api/v1/report/workers.xlsx${query(params)}`, 'performa-worker.xlsx', { apiKey }),
  /** Riwayat kerja of one worker, same period and line as `workers`. */
  workerLog: (badge: string, params: Record<string, string | null>, apiKey?: string) =>
    request<WorkerLog>(`/api/v1/report/workers/${encodeURIComponent(badge)}/log${query(params)}`, { apiKey }),
  workerLogExcel: (badge: string, params: Record<string, string | null>, apiKey?: string) =>
    download(
      `/api/v1/report/workers/${encodeURIComponent(badge)}/log.xlsx${query(params)}`,
      'riwayat-kerja.xlsx',
      { apiKey },
    ),
  outputMonthly: (params: Record<string, string | number | null>, apiKey?: string) =>
    request<OutputMonthly>(`/api/v1/report/output/monthly${query(params)}`, { apiKey }),
  /** Kapasitas line (sheet Menu) of one factory date. */
  capacity: (day: string, apiKey?: string) =>
    request<CapacityDay>(`/api/v1/report/capacity${query({ date: day })}`, { apiKey }),
  capacityMonthly: (year: number, apiKey?: string) =>
    request<CapacityMonthly>(`/api/v1/report/capacity/monthly${query({ year })}`, { apiKey }),
  /** The /st5 chart's Hari sebelumnya, Minggu ini and Bulan ini up to a factory date. */
  capacityAccumulated: (day: string, apiKey?: string) =>
    request<CapacityAccumulated>(`/api/v1/report/capacity/accumulated${query({ date: day })}`, { apiKey }),
  /** The /st5 chart over days picked by hand (at most 62): one day as the daily chart, more as Rekap bulanan. */
  capacityRange: (from: string, to: string, apiKey?: string) =>
    request<CapacityPeriod>(`/api/v1/report/capacity/range${query({ from, to })}`, { apiKey }),
  /** One day: sheets Menu, Manpower, Data HR; a period: the daily rows of sheet Manpower. */
  capacityExcel: (from: string, to: string, apiKey?: string) =>
    download(`/api/v1/report/capacity.xlsx${query({ from, to })}`, 'kapasitas-line.xlsx', { apiKey }),
  outputLog: (params: Record<string, string | null>, apiKey?: string) =>
    request<ReceiptLog>(`/api/v1/report/output/log${query(params)}`, { apiKey }),
  shipment: (date: string | null, apiKey?: string) =>
    request<ShipmentBoard>(`/api/v1/shipment${query({ date })}`, { apiKey }),
  streamUrl: (line: string | null, apiKey?: string) =>
    `/api/v1/stream${query({ line, api_key: apiKey })}`,
}


// ---- login -----------------------------------------------------------------------------------

export type UserRole = 'admin' | 'leader' | 'warehouse' | 'yarn'

/** Who is logged in on this browser. A leader has a line; an admin sees every line. */
/** Kanban hari ini (GET /api/v1/report/kanban-today, app/kanban_today.py). */
export type KanbanState = 'not_started' | 'in_progress' | 'at_qc' | 'line_done' | 'received'

export interface KanbanJob {
  barcode: string
  product_type: string
  so_number: string | null
  sku: string | null
  style: string | null
  color: string | null
  size: string | null
  account: string | null
  /** Planned line: a line known here, else the kanban LINE. */
  line: string | null
  qty: number
  kanban_date: string | null
  target_date: string
  /** The furthest step with any piece, or null. */
  current: { process_code: string; label: string; done: number } | null
  /** Being worked on, in route order (Status Barang's Proses): parts with pieces started and not finished,
   * every part touched at the furthest step, at least the furthest step; [] before the first scan. */
  working: KanbanWork[]
  received: number
  /** Where its pieces not received are ("Antri linking 3"), the furthest first (app/stages.py). */
  stages: JobStage[]
  state: KanbanState
  /** The job's row of the kanban's DATABARANG sheet, by its titles (Data Barang). */
  sheet: Record<string, string | null>
}

export interface KanbanWork {
  process_code: string
  label: string
  /** The card's part (Badan depan), null without part. */
  part: string | null
  started: number
  /** Pieces finished in this part (or at the step, without part). */
  finished: number
}

export interface KanbanToday {
  as_of: string
  /** The last HARI shown (= day_to). */
  day: string
  /** The HARI range shown, both ends included. */
  day_from: string
  day_to: string
  /** The line shown; a leader always gets their own. */
  line: string | null
  lines: string[]
  /** YYYY-MM with a job due (HARI) of the line shown, latest first (the Bulan filter). */
  months: string[]
  rows: KanbanJob[]
  totals: { jobs: number; qty: number; received: number }
}

export interface AuthUser {
  id: number
  username: string
  name: string
  role: UserRole
  line: { id: number; code: string; name: string } | null
}

export const authApi = {
  login: (username: string, password: string) =>
    request<AuthUser>('/api/auth/login', { method: 'POST', body: { username, password } }),
  logout: () => request<void>('/api/auth/logout', { method: 'POST' }),
  me: () => request<AuthUser>('/api/auth/me'),
}

// ---- admin -----------------------------------------------------------------------------------

export interface UserAdmin {
  id: number
  username: string
  name: string
  role: UserRole
  line: { id: number; code: string; name: string } | null
  active: boolean
}

export interface UserCreate {
  username: string
  name: string
  role: UserRole
  line_id: number | null
  password: string
}

export interface LineOut {
  id: number
  code: string
  name: string
}

export interface ProcessOut {
  code: string
  name: string
  sort_order: number
}

/** One part of a style at a process (spec 2026-12-12-style-parts-design.md); `style` is stored
 * normalised (trimmed, single spaces, upper case). */
export interface StylePartIn {
  product_type: string
  style: string
  process_code: string
  part: string
}

export interface StylePartOut {
  part: string
  source: 'learned' | 'admin'
  removed: boolean
  updated_at: string
  updated_by: string | null
}

export interface StylePartGroup {
  product_type: string
  style: string
  process_code: string
  process_name: string
  /** Kanban jobs of this style. */
  jobs: number
  parts: StylePartOut[]
}

/** The parts on a process's cards (no repair), per product type, for steps below the last one. */
export interface StylePartChoice {
  product_type: string
  process_code: string
  process_name: string
  parts: string[]
}

export interface StylePartsOut {
  groups: StylePartGroup[]
  choices: StylePartChoice[]
  /** Every style of the kanban jobs. */
  styles: { product_type: string; style: string }[]
}

export interface StylePartSaved {
  group: StylePartGroup
  /** Jobs of the style whose step was worked out again. */
  recomputed: number
}

export interface RouteStep {
  process_code: string
  label: string
  is_optional: boolean
  allow_rescan: boolean
  seq?: number
}

export interface RouteUpdate {
  steps: RouteStep[]
  /** Products with progress at a step that is no longer on the route. */
  products_off_route: number
}

export interface OperatorAdmin {
  id: number
  badge_code: string
  name: string
  nickname: string | null
  active: boolean
  /** HR's POSITION as written, and the manpower column it stands for. */
  position: string | null
  position_group: CapacityMpKey | null
  /** The admin's choice instead of HR's; null = as HR says. */
  specialty: OperatorSpecialty | null
  /** Where they count in Kapasitas line; null = the first scan's of the day. */
  group: CapacityMpKey | null
}

export interface TargetOut {
  line_id: number
  process_code: string
  qty_per_hour: number
}

export interface ApiKeyOut {
  id: number
  name: string
  key_prefix: string
  created_at: string
  last_used_at: string | null
  revoked_at: string | null
}

/** Output per jam ST5 (app/st5_hourly.py, spec 2026-12-18-st5-hourly-design.md). */
export interface St5HourlyLine {
  line: string
  /** Kapasitas line's CAPACITY of the day (debt in). */
  capacity: number | null
  hours: number | null
  effective_hours: number
  target_now: number | null
  received: number
  projection: number | null
  /** Kapasitas line's Total MP of the day; null while the line's row is not filled in. */
  mp: number | null
  /** MINUTE PRODUCE minutes / (MP x effective hours x 60), as the card. */
  efficiency: number | null
  /** The line's receipts in each hour of `hours` (null: an hour still to come). */
  by_hour: (number | null)[]
  /** The capacity's share of each hour of `hours`: 0 in a break or after the line's day, null without capacity. */
  hour_targets: (number | null)[]
}

/** Shipment hari ini from the Google Sheet's ST5 Live Feed (app/shipment_feed.py). */
export interface ShipmentCounts {
  target: number
  /** Settled: ST5 log / AP complete, as the sheet counts. */
  done: number
  left: number
}

export interface ShipmentToday {
  /** False: no SHIPMENT_SHEET_ID on the server, the table is not shown. */
  configured: boolean
  date: string
  read_at: string | null
  checked_at: string | null
  /** Why the last read was not used; the rows are from the read before. */
  error: string | null
  priorities: { key: string; label: string }[]
  bases: (ShipmentCounts & { key: 'actual' | 'target'; label: string })[]
  /** `cells` follow `priorities`. */
  lines: { line: string; cells: ShipmentCounts[]; total: ShipmentCounts }[]
  total: { cells: ShipmentCounts[]; total: ShipmentCounts }
  rows: (ShipmentCounts & {
    line: string
    priority: string
    basis: 'actual' | 'target'
    so: string
    style: string
    color: string
    size: string
    review: string
  })[]
}

/** Shipment, the screen (app/shipment_pivot.py): pieces complete (received at ST5) and WIP per line. */
export interface ShipmentPivotCell {
  complete: number
  wip: number
}

export interface ShipmentPivotRow {
  ship_date: string
  /** null: the Shopify orders of that ship date. */
  so: string | null
  /** WH0: the Salesforce order type; Shopify: SY. */
  status: string
  /** Per line code; BELUM KANBAN = no job yet. */
  cells: Record<string, ShipmentPivotCell>
}

export interface ShipmentPivotSource {
  key: 'wholesale' | 'shopify'
  label: string
  read_at: string | null
  checked_at: string | null
  error: string | null
}

export interface ShipmentPivot {
  from: string
  to: string
  /** Column order. */
  lines: string[]
  rows: ShipmentPivotRow[]
  /** The sources set up. */
  sources: ShipmentPivotSource[]
}

export interface St5HourlyHour {
  hour: number
  /** Receipts in the hour; null for an hour still to come. */
  actual: number | null
  running: boolean
  gone: boolean
  /** The same hour of the previous work day. */
  previous: number | null
  /** actual - previous, for a gone hour. */
  change: number | null
  /** Mean receipts of the hour over last week's work days where it was a work hour. */
  average: number | null
  average_days: number
}

/** Layar TV: a line of an order's jobs (the kanban plans a line per style, so an SO may have several); `path` is the
 * planned line, then each other line that scanned a job ("IMA → PARWATI", `moved`); [] for jobs without a line. */
export interface ClientOrderLine {
  path: string[]
  moved: boolean
  jobs: number
  qty: number
  received: number
  /** Where this line's pieces are. */
  stages: JobStage[]
}

/** Layar TV (app/line_display.py): a client's or an SO's jobs due this week. */
export interface ClientOrderTally {
  jobs: number
  qty: number
  /** Received at the route's last step, at most each job's qty. */
  received: number
  left: number
  /** Pieces not received of jobs due before today. */
  late: number
  /** The first HARI of a job not received yet. */
  next_due: string | null
  /** received / qty, 0 to 1. */
  pct: number
  done: boolean
  /** Where the pieces not received are on the line, the furthest first. */
  stages: JobStage[]
  /** The lines of the jobs: working on them first, then done, then not started. */
  lines: ClientOrderLine[]
}

/** A style of an SO (the user, 2026-12-22: "tampilkan per style nya saja"). */
export interface ClientOrderItem extends ClientOrderTally {
  /** "SO 73747" (the SO's key), "Tanpa SO"; null for a Shopify style over its orders. */
  so: string | null
  /** The kanban's style, or "Tanpa style". */
  style: string
  /** Orders (SOs) of the style: 1, or a Shopify style's orders. */
  sos: number
}

export interface ClientOrderRow extends ClientOrderTally {
  /** Salesforce's Ship To Name, "Shopify (SY)", the kanban ACCOUNT, or "SO 74124". */
  client: string
  kind: 'sy' | 'salesforce' | 'account' | 'so' | 'none'
  sos: number
  /** The client's styles per SO: open first, those a line works on first. */
  items: ClientOrderItem[]
}

export interface ClientOrders {
  week_from: string
  week_to: string
  /** configured false: no Salesforce copy on the server, clients are SOs. */
  salesforce: { configured: boolean; read_at: string | null; error: string | null }
  total: {
    clients: number
    done_clients: number
    jobs: number
    qty: number
    received: number
    left: number
    late: number
    pct: number
  }
  rows: ClientOrderRow[]
}

export interface LineDisplay {
  as_of: string
  /** The lines shown (this TV's choice, of `line_choices`); null = every line. */
  lines: string[] | null
  /** Every line of Kapasitas line, in its order. */
  line_choices: string[]
  /** Target tutup box and Target DHL/shipment, the settings ("HH:MM"). */
  box_close_at: string
  shipment_at: string
  hourly: St5Hourly
  clients: ClientOrders
}

export interface St5Hourly {
  as_of: string
  date: string
  line: string | null
  today: boolean
  work_start: string
  work_breaks: [string, string][]
  effective_hours: number
  in_break: boolean
  target_day: number | null
  target_now: number | null
  received: number
  received_capacity_lines: number
  achievement: number | null
  efficiency: number | null
  projection: number | null
  projection_ratio: number | null
  lines: St5HourlyLine[]
  no_capacity: { line: string; received: number }[]
  last_receipt_at: string | null
  previous_day: string | null
  week_from: string
  week_to: string
  week_days: number
  hours: St5HourlyHour[]
}

export interface Settings {
  sequence_mode: 'warn' | 'strict'
  debounce_seconds: number
  offline_after_seconds: number
  dashboard_season: string
  /** Kapasitas line: minutes of one standard piece (sheet Menu CAPACITY /212.5). */
  capacity_divisor: number
  /** Kapasitas line, SAMPLE REP/DEV (/230). */
  capacity_rep_divisor: number
  /** Qty as per MP = MP x hours x 60 / this x the factor (212 and 0.9 in the sheet). */
  capacity_qty_mp_divisor: number
  capacity_qty_mp_factor: number
  planning_efficiency: number
  /** Output per jam ST5: the work day's start and breaks ("HH:MM"), for Target saat ini. */
  work_start: string
  work_breaks: [string, string][]
  /** Kapasitas line: a worker who scans PULANG with fewer hours than this counts in Tidak full time. */
  full_day_hours: number
  /** Layar TV: Target tutup box and Target DHL/shipment ("HH:MM"). */
  box_close_at: string
  shipment_at: string
}

export interface ProductImportReport {
  inserted: number
  updated: number
  skipped: number
  duplicates: number
  unknown_lines: Record<string, number>
  /** jobs without a target day (HARI): in no daily target */
  no_target: number
  /** KANBAN or HARI cells written but not a date */
  unreadable_dates: number
}

/** Upload Kanban: a row of the kanban sheet as the Kanban page shows it, plus the rest of the
 * sheet carried unchanged (`app/schemas.py` KanbanRowBase). */
export interface KanbanRowBase {
  /** Row number in the Excel sheet. */
  row: number
  /** GENERATE CODE. */
  barcode: string
  /** HARI: the day the job must be finished (ISO), null when empty or not a date. */
  target_date: string | null
  so_number: string | null
  style: string | null
  color: string | null
  size: string | null
  account: string | null
  line: string | null
  /** KANBAN: the day the job goes to the line. */
  kanban_date: string | null
  product_code: string | null
  family: string | null
  upc: string | null
  sku: string | null
  note: string | null
  /** The row's cells as text by the sheet's title (Data Barang). */
  cells?: Record<string, string> | null
}

export interface KanbanPreviewRow extends KanbanRowBase {
  /** Null when the cell is not a whole number of at least 1. */
  qty: number | null
  /** HARI as written (shown when it is not a date). */
  target_text: string | null
  /** The barcode is already a job in the system. */
  exists: boolean
  /** The yarns it has without a yarn sheet: kept from before, or its own columns. */
  yarns: KanbanYarn[]
}

/** A yarn of a kanban item, for the item's qty; null grams = the cell cannot be read. */
export interface KanbanYarn {
  yarn: string
  grams: number | null
}

export interface KanbanPreview {
  /** file: `row` is the Excel row; paste: the line of the pasted block. */
  source: 'file' | 'paste'
  sheet: string
  rows: KanbanPreviewRow[]
}

export interface KanbanSyncSkipped {
  /** The Excel row of MASTER DATA. */
  row: number
  barcode: string | null
  target_date: string
  so_number: string | null
  style: string | null
  color: string | null
  size: string | null
  line: string | null
  /** The job is already in the system (it was left as it is). */
  exists: boolean
  reasons: string[]
}

/** One run of the Dropbox kanban sync (app/kanban_sync.py). */
export interface KanbanSync {
  id: number
  started_at: string
  finished_at: string
  trigger: 'auto' | 'manual'
  actor: string | null
  ok: boolean
  /** The workbook was the one last imported: nothing imported. */
  unchanged: boolean
  /** Jobs due from this day on were imported. */
  day_from: string | null
  inserted: number
  updated: number
  skipped: KanbanSyncSkipped[]
  error: string | null
}

export interface KanbanDropboxStatus {
  /** KANBAN_DROPBOX_LINK is set: Ambil dari Dropbox is shown. */
  configured: boolean
  /** The backend syncs the kanban from Dropbox by itself. */
  auto: boolean
  every_minutes: number
  /** The latest run, unchanged ones included. */
  last: KanbanSync | null
  /** The latest run that read a new workbook (imported, or failed reading it). */
  last_import: KanbanSync | null
}

export interface KanbanImportRow extends KanbanRowBase {
  qty: number
}

export type KanbanYarnStatus = 'match' | 'not_found' | 'check'

/** Upload Kanban, data benang: a row of the yarn sheet with the kanban item it belongs to
 * (`app/schemas.py` KanbanYarnRow). The item's own values once found, else the sheet's. */
export interface KanbanYarnRow {
  /** The Excel row, or the pasted line. */
  row: number
  /** Only `match` is saved. */
  status: KanbanYarnStatus
  /** Why it cannot be saved. */
  reasons: string[]
  /** Good to know; it is saved all the same. */
  warnings: string[]
  barcode: string | null
  so_number: string | null
  product_code: string | null
  /** The product name as the sheet writes it. */
  name: string | null
  style: string | null
  color: string | null
  size: string | null
  qty: number | null
  line: string | null
  target_date: string | null
  yarns: KanbanYarn[]
  /** Materials of the row that are no yarn: said, never saved. */
  others: string[]
  /** The sheet's CEK YARN cell, as written. */
  check_yarn: string | null
  /** The cells read, sent back to save the row. */
  cells: Record<string, string>
}

export interface KanbanYarnPreview {
  source: 'file' | 'paste'
  sheet: string
  /** Sheets with yarn columns that were not read. */
  other_sheets: string[]
  rows: KanbanYarnRow[]
}

/** What an uploaded file (or pasted cells) holds, recognised by its columns: at least one of the two. */
export interface KanbanUploadPreview {
  kanban: KanbanPreview | null
  yarn: KanbanYarnPreview | null
}

export interface KanbanYarnImportRow {
  row: number
  barcode: string
  cells: Record<string, string>
}

export interface KanbanUploadReport extends ProductImportReport {
  /** Items whose yarns were saved. */
  yarns_saved: number
  /** Of those, items that had yarn data already. */
  yarns_replaced: number
}

export interface ImportReport {
  products: ProductImportReport | null
  operators: { inserted: number; updated: number } | null
  sheets: string[]
}

export interface SoRepReport {
  rows: number
  products_updated: number
  unknown_so: string[]
}

export interface InitialStatusReport {
  applied: number
  skipped: { row: number; barcode: string; reason: string }[]
}

function upload<T>(path: string, file: File, fields: Record<string, string> = {}): Promise<T> {
  const form = new FormData()
  form.append('file', file)
  for (const [k, v] of Object.entries(fields)) if (v) form.append(k, v)
  return request<T>(path, { method: 'POST', form })
}

export const adminApi = {
  users: () => request<UserAdmin[]>('/api/admin/users'),
  createUser: (body: UserCreate) => request<UserAdmin>('/api/admin/users', { method: 'POST', body }),
  updateUser: (
    id: number,
    body: Partial<{ name: string; role: UserRole; line_id: number | null; active: boolean; password: string }>,
  ) => request<UserAdmin>(`/api/admin/users/${id}`, { method: 'PATCH', body }),

  lines: () => request<LineOut[]>('/api/admin/lines'),
  createLine: (body: { code: string; name: string }) =>
    request<LineOut>('/api/admin/lines', { method: 'POST', body }),


  processes: () => request<ProcessOut[]>('/api/admin/processes'),
  routes: () => request<Record<string, RouteStep[]>>('/api/admin/routes'),
  saveRoute: (productType: string, steps: RouteStep[]) =>
    request<RouteUpdate>(`/api/admin/routes/${productType}`, {
      method: 'PUT',
      body: steps.map(({ process_code, label, is_optional, allow_rescan }) => ({
        process_code,
        label,
        is_optional,
        allow_rescan,
      })),
    }),

  createProcess: (body: { code: string; name: string; sort_order?: number | null }) =>
    request<ProcessOut>('/api/admin/processes', { method: 'POST', body }),
  updateProcess: (code: string, body: { name?: string; sort_order?: number }) =>
    request<ProcessOut>(`/api/admin/processes/${encodeURIComponent(code)}`, { method: 'PATCH', body }),

  cards: () => request<CardOut[]>('/api/admin/cards'),
  saveCard: (body: { code: string; process_code: string; part: string | null; product_type: string | null }) =>
    request<CardOut>('/api/admin/cards', { method: 'PUT', body }),
  deleteCard: (code: string) => request<void>(`/api/admin/cards/${encodeURIComponent(code)}`, { method: 'DELETE' }),

  styleParts: () => request<StylePartsOut>('/api/admin/style-parts'),
  addStylePart: (body: StylePartIn) => request<StylePartSaved>('/api/admin/style-parts', { method: 'POST', body }),
  setStylePart: (body: StylePartIn & { removed: boolean }) =>
    request<StylePartSaved>('/api/admin/style-parts', { method: 'PATCH', body }),

  operators: (search?: string) => request<OperatorAdmin[]>(`/api/admin/operators${query({ search })}`),
  createOperator: (body: { badge_code: string; name: string; nickname?: string | null }) =>
    request<OperatorAdmin>('/api/admin/operators', { method: 'POST', body }),
  updateOperator: (
    id: number,
    body: Partial<{ name: string; nickname: string | null; active: boolean; specialty: OperatorSpecialty | null }>,
  ) =>
    request<OperatorAdmin>(`/api/admin/operators/${id}`, { method: 'PATCH', body }),

  products: (params: Record<string, string | number | null>) =>
    request<ItemList>(`/api/admin/products${query(params)}`),
  importProducts: (file: File, familyPrefix: string) =>
    upload<ImportReport>('/api/admin/import/products', file, { family_prefix: familyPrefix }),
  importSoReps: (file: File) => upload<SoRepReport>('/api/admin/import/so-reps', file),
  importInitialStatus: (file: File) => upload<InitialStatusReport>('/api/admin/import/initial-status', file),
  /** Upload Kanban, step 1: what a file holds, kanban and / or yarns (nothing is written). */
  kanbanPreview: (file: File) => upload<KanbanUploadPreview>('/api/admin/import/kanban/preview', file),
  /** The same from cells copied in Excel and pasted (a yarn sheet with its title row). */
  kanbanPreviewText: (text: string) =>
    request<KanbanUploadPreview>('/api/admin/import/kanban/preview-text', { method: 'POST', body: { text } }),
  /** Whether the kanban workbook can be read from Dropbox (KANBAN_DROPBOX_LINK is set). */
  kanbanDropbox: () => request<KanbanDropboxStatus>('/api/admin/import/kanban/dropbox'),
  /** Sinkron sekarang: the Dropbox sync at once, also when the workbook did not change. */
  kanbanDropboxSync: () => request<KanbanSync>('/api/admin/import/kanban/dropbox/sync', { method: 'POST' }),
  /** The same from the workbook in Dropbox (read like a chosen file). */
  kanbanPreviewDropbox: () =>
    request<KanbanUploadPreview>('/api/admin/import/kanban/preview-dropbox', { method: 'POST' }),
  /** The yarn rows against the kanban as it will be once `rows` are saved (nothing is written). */
  kanbanMatch: (rows: KanbanImportRow[], yarns: { row: number; cells: Record<string, string> }[]) =>
    request<KanbanYarnRow[]>('/api/admin/import/kanban/match', { method: 'POST', body: { rows, yarns } }),
  /** Upload Kanban, step 2: the kanban, then the yarns, as sent (all or nothing). */
  importKanban: (rows: KanbanImportRow[], yarns: KanbanYarnImportRow[]) =>
    request<KanbanUploadReport>('/api/admin/import/kanban', { method: 'POST', body: { rows, yarns } }),

  targets: (lineId: number) => request<TargetOut[]>(`/api/admin/targets?line_id=${lineId}`),
  saveTargets: (lineId: number, body: { process_code: string; qty_per_hour: number }[]) =>
    request<TargetOut[]>(`/api/admin/targets/${lineId}`, { method: 'PUT', body }),

  apiKeys: () => request<ApiKeyOut[]>('/api/admin/api-keys'),
  createApiKey: (name: string) =>
    request<{ id: number; name: string; key: string; key_prefix: string }>('/api/admin/api-keys', {
      method: 'POST',
      body: { name },
    }),
  revokeApiKey: (id: number) => request<void>(`/api/admin/api-keys/${id}`, { method: 'DELETE' }),

  importShipmentPlan: (file: File) => upload<ShipmentImportReport>('/api/admin/shipment/import', file),
  pack: (body: { event_id: string; order_key: string; qty: number; actor: string }) =>
    request<WarehouseResult>('/api/admin/shipment/pack', { method: 'POST', body }),
  unpack: (body: { event_id: string; order_key: string; qty: number; actor: string; reason: string }) =>
    request<WarehouseResult>('/api/admin/shipment/unpack', { method: 'POST', body }),
  unreceive: (body: { event_id: string; barcode: string; qty: number; actor: string; reason: string }) =>
    request<WarehouseResult>('/api/admin/shipment/unreceive', { method: 'POST', body }),
  closeShipment: (body: { date: string; box_count: number; docs_checked: true; actor: string }) =>
    request<ShipmentClosed>('/api/admin/shipment/close', { method: 'POST', body }),

  settings: () => request<Settings>('/api/admin/settings'),
  saveSettings: (body: Partial<Settings>) => request<Settings>('/api/admin/settings', { method: 'PATCH', body }),
}

// ---- Demo bar (spec 2026-12-21-demo-bar-design.md) ------------------------------------------

export interface DemoHit {
  barcode: string
  so_number: string | null
  style: string | null
  color: string | null
  size: string | null
  qty: number
  line: string | null
}

export interface DemoStep {
  process_code: string
  label: string
  started: number
  finished: number
  /** The process card a worker scans for it (the bar's kiosk mode scans it); null = none. */
  card: string | null
}

export type DemoState = 'not_started' | 'in_progress' | 'at_qc' | 'line_done' | 'received'

export interface DemoJob extends DemoHit {
  product_type: string
  state: DemoState
  /** The route's processes up to the send step. */
  steps: DemoStep[]
  sent: number
  received: number
  workers: { badge: string; name: string }[]
  /** Demo transactions Reset would cancel. */
  demo_rows: number
}

export interface DemoApplyIn {
  operator_badge: string | null
  steps: { process_code: string; started: number; finished: number }[]
  sent: number
  received: number
}

export const demoApi = {
  // enabled: the bar, for an admin; demo: this server runs the demo, logged in or not (the login page's label).
  status: () => request<{ enabled: boolean; demo: boolean }>('/api/demo/status'),
  search: (q: string) => request<DemoHit[]>(`/api/demo/search${query({ q })}`),
  job: (barcode: string) => request<DemoJob>(`/api/demo/jobs/${encodeURIComponent(barcode)}`),
  apply: (barcode: string, body: DemoApplyIn) =>
    request<{ written: number; job: DemoJob }>(`/api/demo/jobs/${encodeURIComponent(barcode)}/apply`, {
      method: 'POST',
      body,
    }),
  /** An ID card scanned in the demo panel: who it is (404 demo_unknown_worker). */
  worker: (badge: string) => request<{ badge: string; name: string }>(`/api/demo/workers/${encodeURIComponent(badge)}`),
  reset: (barcode: string) =>
    request<{ cancelled: number; job: DemoJob }>(`/api/demo/jobs/${encodeURIComponent(barcode)}/reset`, {
      method: 'POST',
      body: {},
    }),
}

// ---- Penerimaan Benang and Persiapan Benang (specs 2026-12-24-yarn-per-kanban-design.md, 2026-12-23-yarn-receiving-design.md): whole grams ----

export interface YarnCancelled {
  reason: string
  actor: string
  at: string
}

export interface YarnTotal {
  yarn: string
  estimate_g: number
  received_g: number
  /** Of the estimate, not received yet. */
  left_g: number
}

export interface YarnReceipt {
  entry_id: string
  yarn: string
  estimate_g: number
  qty_g: number
  actor: string
  at: string
  cancelled: YarnCancelled | null
}

/** One delivery to a line, from before yarn was received per kanban item (2026-12-24): read and cancelled only. */
export interface YarnBatch {
  batch_id: string
  /** 1, 2, 3 … per line. */
  number: number
  line: string
  at: string
  yarns: YarnTotal[]
  /** Every receipt, cancelled ones too, newest first. */
  entries: YarnReceipt[]
}

export interface YarnWorker {
  badge: string
  name: string
}

export interface YarnProduct {
  barcode: string
  product_type: string
  sku: string | null
  so_number: string | null
  style: string | null
  color: string | null
  size: string | null
  qty: number
  account: string | null
  /** The kanban's STOCK? cell. */
  stock: string | null
  /** The kanban's HARI, "2026-12-24". */
  target_date: string | null
  /** The line the kanban planned the job for. */
  planned_line: string | null
  image_thumb_url: string | null
}

export interface YarnJobYarn {
  yarn: string
  /** On the item's list of materials; false = another yarn. */
  needed: boolean
  /** What the whole item needs, else what it was received with; null = unknown. */
  estimate_g: number | null
  /** At every line. */
  received_g: number
  left_g: number | null
}

/** The yarn warehouse prepared the item's yarn: it waits for the line. */
export interface YarnReadyMark {
  ready_id: string
  /** The line that fetches it; null = the kanban names none, it is chosen when the yarn is given. */
  line: string | null
  actor: string
  at: string
  /** What is still to be given, null grams = unknown; empty = the item has no list of materials. */
  yarns: { yarn: string; qty_g: number | null }[]
}

/** One prepared item whose yarn was not given yet (Penerimaan Benang's "Siap diambil"). */
export interface YarnReadyItem extends YarnReadyMark {
  barcode: string
  so_number: string | null
  style: string | null
  color: string | null
  size: string | null
  qty: number
}

/** Where an item's yarn is: not prepared, waiting for the line, partly given, all given. */
export type YarnState = 'todo' | 'ready' | 'partial' | 'taken'

/** One kanban item on Persiapan Benang, the yarn warehouse's own screen. */
export interface YarnPrepJob {
  product: YarnProduct
  /** The line that fetches it; null = the kanban names none. */
  line: string | null
  source: 'KANBAN' | 'SALESFORCE' | null
  problem: string | null
  yarns: YarnJobYarn[]
  others: { name: string; qty: number | null }[]
  ready: YarnReadyMark | null
  state: YarnState
}

/** The yarns of one row of Persiapan Benang. */
export interface YarnPrepYarns {
  barcode: string
  /** Why there is no list, or what it misses. */
  problem: string | null
  yarns: YarnJobYarn[]
}

export interface YarnPrepRow {
  barcode: string
  so_number: string | null
  style: string | null
  color: string | null
  size: string | null
  qty: number
  account: string | null
  stock: string | null
  target_date: string | null
  line: string | null
  state: YarnState
  ready: YarnReadyMark | null
  received_g: number
  received_at: string | null
}

export interface YarnPrepList {
  rows: YarnPrepRow[]
  lines: { code: string; name: string }[]
}

/** One time a kanban item was scanned at the yarn warehouse. */
export interface YarnScan {
  scan_id: string
  /** 1, 2, 3 … of this item. */
  number: number
  line: string
  actor: string
  at: string
  /** Why it was scanned again; null = the first scan, or not answered yet. */
  reason_code: string | null
  reason: string | null
  note: string | null
}

export interface YarnScanReasonChoice {
  code: string
  label: string
  /** What follows: the pop-up Tambah benang, the item is closed, or null = go on. */
  next: 'EXTRA' | 'CLOSE' | null
}

/** One kanban item at the yarn warehouse: what it needs, what it got. */
export interface YarnJob {
  product: YarnProduct
  /** The line that takes the yarn. */
  line: string
  /** Where its list of materials was read; null = there is no list. */
  source: 'KANBAN' | 'SALESFORCE' | null
  /** Why there is no list, or what it misses. */
  problem: string | null
  yarns: YarnJobYarn[]
  /** The other materials of the list (buttons, zips), not received here. */
  others: { name: string; qty: number | null }[]
  /** Prepared by the yarn warehouse and not fetched yet. */
  ready: YarnReadyMark | null
  /** Cancelled ones too, newest first. */
  receipts: (YarnReceipt & { line: string })[]
  /** Yarn names for Tambah benang. */
  suggested: string[]
  /** Who scanned this job and with what ("KNIT · Badan depan"), most pieces first. */
  workers: (YarnWorker & { processes: string[] })[]
  line_workers: YarnWorker[]
  /** Already added for it at this line. */
  extras: { entry_id: string; yarn: string; qty_g: number; reason: string; at: string }[]
  /** Every scan of it at Penerimaan, newest first. */
  scans: YarnScan[]
  /** How many other items of its SO were scanned already. */
  so_scanned: number
  /** The choices for "Alasan scan ulang". */
  scan_reasons: YarnScanReasonChoice[]
}

/** One yarn of one kanban item, or of an old batch (then `barcode` is null), with its whole totals. */
export interface YarnRow {
  batch_id: string | null
  number: number | null
  barcode: string | null
  so_number: string | null
  style: string | null
  color: string | null
  size: string | null
  /** Pieces of the kanban item. */
  qty: number | null
  /** Who received it; several with a comma. */
  line: string
  /** Its latest receipt in the period. */
  at: string
  /** The account that recorded it: the yarn warehouse's (before 2026-12-25 the leader's). */
  actor: string
  yarn: string
  estimate_g: number
  received_g: number
  left_g: number
  /** Every receipt of it was cancelled. */
  cancelled: boolean
  /** How often the kanban item was scanned. */
  scans: number
  /** Why again, one per scan after the first, oldest first ("Lainnya: cone tertukar"); null = nobody said why. */
  scan_reasons: (string | null)[]
}

/** One Tambah benang. */
export interface YarnExtraRow {
  entry_id: string
  barcode: string
  so_number: string | null
  style: string | null
  color: string | null
  size: string | null
  /** The line that took the yarn. */
  line: string
  yarn: string
  qty_g: number
  reason_code: string
  reason: string
  note: string | null
  /** Whose mistake it was; null = not a worker's. */
  operator_badge: string | null
  operator_name: string | null
  actor: string
  at: string
  cancelled: YarnCancelled | null
}

export interface YarnReason {
  code: string
  label: string
  /** A worker's mistake by nature, never one, or null = the leader says. */
  worker: boolean | null
}

export interface YarnList {
  rows: YarnRow[]
  extras: YarnExtraRow[]
  /** Prepared by the yarn warehouse and not fetched yet, whatever the period, the longest waiting first. */
  ready: YarnReadyItem[]
  /** The lines the account may choose. */
  lines: { code: string; name: string }[]
  reasons: YarnReason[]
}

export interface YarnReceiptItem {
  entry_id: string
  yarn: string
  /** What the whole item needs, typed; only for a yarn whose need is unknown. */
  estimate_g?: number
  qty_g: number
}

export interface YarnExtraIn {
  entry_id: string
  barcode: string
  line: string
  yarn: string
  qty_g: number
  reason_code: string
  note: string | null
  operator_badge: string | null
  demo?: boolean
}

export const yarnApi = {
  /** `line`: a choice of the admin or the yarn warehouse, null = every line (a leader always gets their own). */
  list: (dayFrom: string, dayTo: string, line: string | null) =>
    request<YarnList>(`/api/yarn${query({ day_from: dayFrom, day_to: dayTo, line })}`),
  /** Yarn names to choose from: used before, and the colours of the line's jobs of about now. */
  names: (line: string | null) => request<string[]>(`/api/yarn/names${query({ line })}`),
  batch: (batchId: string) => request<YarnBatch>(`/api/yarn/batches/${batchId}`),
  /** `line` null: a leader's own, else the job's planned line (422 `line_required` when it has none). */
  job: (code: string, line: string | null) => request<YarnJob>(`/api/yarn/jobs/${encodeURIComponent(code)}${query({ line })}`),
  /** A kanban item scanned at Penerimaan: counted, and the item as `job` gives it. The same `scan_id` counts once. */
  scan: (body: { scan_id: string; barcode: string; line: string | null; demo?: boolean }) =>
    request<YarnJob>('/api/yarn/scans', { method: 'POST', body }),
  /** Why the item was scanned again. */
  explainScan: (scanId: string, body: { reason_code: string; note: string | null }) =>
    request<YarnJob>(`/api/yarn/scans/${scanId}/reason`, { method: 'POST', body }),
  /** Take a repeat scan back before its reason is given: it counts no more. */
  cancelScan: (scanId: string) => request<YarnJob>(`/api/yarn/scans/${scanId}/cancel`, { method: 'POST' }),
  worker: (badge: string) => request<YarnWorker>(`/api/yarn/workers/${encodeURIComponent(badge)}`),
  /** The yarns taken for one kanban item, all or none; the item as it is now. */
  receive: (body: { barcode: string; line: string; items: YarnReceiptItem[]; demo?: boolean }) =>
    request<YarnJob>('/api/yarn/receipts', { method: 'POST', body }),
  addExtra: (body: YarnExtraIn) => request<YarnJob>('/api/yarn/extras', { method: 'POST', body }),
  /** `batch`: an old receipt's batch as it is now, else null. */
  cancel: (entryId: string, reason: string) =>
    request<{ entry_id: string; batch: YarnBatch | null }>(`/api/yarn/entries/${entryId}/cancel`, {
      method: 'POST',
      body: { reason },
    }),
  // Everything that records (POST), `worker` and Persiapan Benang: the yarn warehouse and an admin only.
  /** The items due (HARI) in the period, and every one waiting for its line. */
  prepList: (dayFrom: string, dayTo: string, line: string | null) =>
    request<YarnPrepList>(`/api/yarn/ready${query({ day_from: dayFrom, day_to: dayTo, line })}`),
  /** The yarns of the rows on screen, at most 200; a kanban item that is gone is left out. */
  prepYarns: (barcodes: string[]) => request<YarnPrepYarns[]>('/api/yarn/ready/yarns', { method: 'POST', body: { barcodes } }),
  /** The item's yarn is ready. `line` null: the job's own. The same `ready_id` marks once. */
  markReady: (body: { ready_id: string; barcode: string }) =>
    request<YarnPrepJob>('/api/yarn/ready', { method: 'POST', body }),
  cancelReady: (readyId: string) => request<YarnPrepJob>(`/api/yarn/ready/${readyId}/cancel`, { method: 'POST' }),
}
