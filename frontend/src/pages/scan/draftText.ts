import type { LineScan, LineScanEdit, TransferOut } from '../../lib/api.ts'
import type { ScanItem } from '../../lib/outbox.ts'

/** "KNIT": the process of a draft or a sent scan, from the server's answer when there is one. */
export function processLabel(item: ScanItem): string {
  return item.response?.process?.label ?? item.info?.process_label ?? item.body.process_card ?? 'proses otomatis'
}

/** "Badan depan": the sweater part of the process card, if the card has one. */
export function processPart(item: ScanItem): string | null {
  return item.response?.process?.part ?? item.info?.part ?? null
}

/** "KNIT Badan depan" for a draft or a sent scan, from the server's answer when there is one. */
export function processName(item: ScanItem): string {
  return [processLabel(item), processPart(item)].filter(Boolean).join(' ')
}

/** "MULAI KNIT Badan depan": the action, then the process. */
export function processText(item: ScanItem): string {
  return `${item.body.action} ${processName(item)}`
}

export function productText(item: ScanItem): string {
  const p = item.response?.product ?? item.info
  const facts = [p?.style, p?.size].filter(Boolean).join(', ')
  return facts || 'Detail produk belum dimuat'
}

/** Qty as recorded: what the server applied, else what was typed, else "sisa". */
export function qtyText(item: ScanItem): string {
  const qty = item.response?.qty ?? item.body.qty
  return qty === null || qty === undefined ? 'sisa' : `${qty} pcs`
}

export type Confirmation = 'draft' | 'waiting' | 'ok' | 'warn' | 'reject'

/** Where a scan is: not yet confirmed (draft), confirmed and on its way, or the server's answer. */
/** A row's status: a short word for the chip, and the reason (rejection, warning, send error)
 * shown in full under it. */
export function confirmation(item: ScanItem): { kind: Confirmation; text: string; reason?: string } {
  if (item.state === 'draft') return { kind: 'draft', text: 'Belum dikonfirmasi' }
  if (item.state === 'failed') return { kind: 'reject', text: 'Tidak terkirim', reason: item.error ?? undefined }
  const r = item.response
  if (item.state === 'pending' || !r) return { kind: 'waiting', text: 'Terkonfirmasi, menunggu terkirim' }
  if (r.result === 'REJECTED') return { kind: 'reject', text: 'Ditolak', reason: r.reason ?? 'Tanpa alasan' }
  // A job of another line the leader said Ya to already shows its note under the product.
  const warnings = r.warnings.filter((w) => !(w.code === 'OTHER_LINE' && item.body.other_line_ok))
  if (warnings.length) {
    return { kind: 'warn', text: 'Terkonfirmasi', reason: warnings.map((w) => w.message).join('. ') }
  }
  return { kind: 'ok', text: 'Terkonfirmasi' }
}

/** The same piece of work: same job, process and sweater part (rejected scans never count). */
function sameWork(a: ScanItem, b: ScanItem): boolean {
  return (
    a.body.barcode === b.body.barcode &&
    (a.body.process_code ?? processLabel(a)) === (b.body.process_code ?? processLabel(b)) &&
    processPart(a) === processPart(b) &&
    confirmation(b).kind !== 'reject'
  )
}

/** Jam Mulai and Jam Selesai of a row. A MULAI row starts at its own time and finishes at the
 * worker's first SELESAI of the same work after it in the list. A SELESAI row finishes at its own
 * time and starts at the Jam Mulai the leader typed, else when the lot it closes was opened (kept on the draft, so a MULAI of another day
 * or computer counts too), else at the last MULAI of the same work before it in the list. The
 * same worker is preferred; times of another day show the date ("8 Des 16.40"). */
export function workTimes(item: ScanItem, items: ScanItem[]): { start: string | null; finish: string | null } {
  const at = item.body.scanned_at
  const badge = item.body.operator_badge
  const prefer = (list: ScanItem[]) => list.find((x) => x.body.operator_badge === badge) ?? list[0]
  if (item.body.action === 'MULAI') {
    const after = items.filter((x) => x.body.action === 'SELESAI' && x.body.scanned_at >= at && sameWork(item, x))
    return { start: at, finish: prefer(after)?.body.scanned_at ?? null }
  }
  const before = items
    .filter((x) => x.body.action === 'MULAI' && x.body.scanned_at <= at && sameWork(item, x))
    .reverse()
  const typed = item.body.started_at ?? item.info?.started_at
  return { start: typed ?? prefer(before)?.body.scanned_at ?? null, finish: at }
}

/** The step a job is sent to ST5 after: the last production step (the route step before ST5), or
 * the one before it when that is QC FINAL (QC on a sweater; the user, 2026-12-16: the lines never
 * scan QC FINAL). Same rule as the server's routing.send_step. */
export function sendStep(steps: readonly { process_code: string }[]): string | undefined {
  const production = steps.slice(0, -1)
  const last = production.at(-1)
  if (last?.process_code === 'QC_FINAL' && production.length >= 2) return production.at(-2)?.process_code
  return last?.process_code
}

/** Kirim ke ST5: a confirmed SELESAI at the send step (`sendStep`) can be sent to the warehouse. */
export function sendable(item: ScanItem): boolean {
  const r = item.response
  if (!r || r.result !== 'OK' || r.action !== 'SELESAI' || !r.process || !r.product) return false
  if (r.qty === 0) return false // cancelled in Daftar Produksi
  return sendStep(r.product.steps) === r.process.code
}

/** Today's Kirim ke ST5 per scan: a scan may go in parts, so its pieces add up and the time is
 * the last send. */
export function mergeTransfers(
  now: ReadonlyMap<string, TransferOut>,
  sent: readonly TransferOut[],
): Map<string, TransferOut> {
  const out = new Map(now)
  for (const t of sent) {
    const before = out.get(t.scan_id)
    out.set(
      t.scan_id,
      before
        ? { ...t, qty: before.qty + t.qty, sent_at: t.sent_at > before.sent_at ? t.sent_at : before.sent_at }
        : t,
    )
  }
  return out
}

/** Pieces of a scan not sent to ST5 yet: its qty after edits minus what was sent. */
export function leftToSend(item: ScanItem, sent: ReadonlyMap<string, TransferOut>): number {
  const qty = item.response?.qty ?? item.body.qty ?? 0
  return Math.max(0, qty - (sent.get(item.id)?.qty ?? 0))
}

/** Jobs the line sent to ST5 today: barcode -> the last send's time. */
export function sentJobs(sent: ReadonlyMap<string, TransferOut>): Map<string, string> {
  const jobs = new Map<string, string>()
  for (const t of sent.values()) {
    const last = jobs.get(t.barcode)
    if (!last || t.sent_at > last) jobs.set(t.barcode, t.sent_at)
  }
  return jobs
}

/** A confirmed row that left the line: tab Dikirim ke ST5 shows it, Daftar Produksi no longer (the user,
 * 2026-12-16: "jangan disatukan"). A finished row once all its pieces went; any other row (its MULAI,
 * earlier steps) once its job was sent. A finished row with pieces left, or not sent itself yet, stays
 * in Daftar Produksi, where Kirim ke ST5 takes it. Only a scan the server accepted moves: one still on
 * its way ("Menunggu terkirim") or refused (OVER_QTY…) stays where the leader sees it. */
export function wasSent(
  item: ScanItem,
  sent: ReadonlyMap<string, TransferOut>,
  jobs: ReadonlyMap<string, string> = sentJobs(sent),
): boolean {
  if (item.state === 'draft' || item.response?.result !== 'OK') return false
  if (sent.has(item.id)) return leftToSend(item, sent) === 0
  if (sendable(item)) return false
  return jobs.has(item.response?.product?.barcode ?? item.body.barcode)
}

/** SWEATER / SWATCH of a scan: from the server's answer, else what the kiosk knew when saving. */
export function productType(item: ScanItem): string | null {
  return item.response?.product?.product_type ?? item.info?.product_type ?? null
}

/** The SO of a scan: typed by the leader, else from the kanban. */
export function soNumber(item: ScanItem): string | null {
  return item.body.so_number?.trim() || item.info?.so_number?.trim() || null
}

export type Missing = 'so'

/** What a draft still lacks before the leader may confirm it: an SO (every scan). A SELESAI without
 * Jam Mulai is not held up (the line often scans only SELESAI): it is counted without minutes, and
 * the leader may still type its Jam Mulai in CompleteSheet. */
export function missing(item: ScanItem): Missing[] {
  if (item.state !== 'draft') return []
  return soNumber(item) ? [] : ['so']
}

const minutesFormat = new Intl.NumberFormat('id-ID', { maximumFractionDigits: 1 })

/** The work time of a SELESAI: the MULAI-to-SELESAI lots it closed, overnight pauses left out
 * (the server's `work`). A MULAI, a draft, or a SELESAI that finished only part of a lot has none. */
export function minutesOf(item: ScanItem): { perPiece: string; totalMinutes: string; noMinutes: string | null } {
  const none = (why: string) => ({ perPiece: '–', totalMinutes: '–', noMinutes: why })
  if (item.body.action !== 'SELESAI') return none('Menit dihitung di baris SELESAI')
  if (!item.response) return none('Dihitung setelah Konfirmasi')
  const work = item.response.work
  // Answers from before the server sent the time have no `work` at all.
  if (work === undefined) return none('Dikonfirmasi sebelum menit dihitung')
  if (!work || work.pieces < 1) return none('Dihitung saat semua pcs dari MULAI-nya selesai')
  const total = work.seconds / 60
  return {
    perPiece: minutesFormat.format(total / work.pieces),
    totalMinutes: minutesFormat.format(total),
    noMinutes: null,
  }
}

/** A scan of the line from the server (any computer of the line, GET /api/station/scans) as a row of
 * Daftar Produksi: the same shape as a confirmed scan of this computer, so the list reads both alike. */
type EditInfo = { edited?: string | null; made_by_edit?: string | null; edit?: LineScanEdit | null } | undefined

/** What an edit changed: its name and the value before and after ("Karyawan", Iluh, Esin). */
function changeOf(e: LineScanEdit): { name: string; from: string; to: string } {
  const was = (v: string | null) => v ?? '–'
  switch (e.kind) {
    case 'WORKER':
      return { name: 'Karyawan', from: was(e.change_from), to: was(e.change_to) }
    case 'PROCESS':
      return { name: 'Proses', from: was(e.change_from), to: was(e.change_to) }
    case 'ACTION':
      return { name: 'Aksi', from: was(e.change_from), to: was(e.change_to) }
    case 'BARCODE':
      return { name: 'Barcode', from: e.from_barcode, to: was(e.to_barcode) }
    case 'CANCEL':
      return { name: '', from: `${e.before} pcs`, to: 'dibatalkan' }
    case 'QTY':
      return { name: 'Qty', from: String(e.before), to: String(e.after) }
  }
}

/** An edit note in its parts: the words before the values, the value before and after (null when not known)
 * and why, so the screen can mark the two values apart (the user, 2026-12-25: "highilight sebelum dan sesudahnya
 * biar tidak nyatu dengan fontnya"). */
export type EditParts = { label: string; from: string | null; to: string | null; reason: string | null }

/** A confirmed scan edited in Daftar Produksi, said where it is seen (the user, 2026-12-25: "kasih informasi kalau
 * itu diedit scannya", then "contoh dari iluh ke esin nanti ada informasi sebelum dan sesudah editnya"): what the
 * edit changed, before → after, and why ("✎ Karyawan Iluh → Esin (Salah ID card)"); on the row it made "Dari edit:"
 * first. Without `edit` (a row read before the server had it) the reason alone; null when never edited. */
export function editParts(info: EditInfo): EditParts | null {
  const e = info?.edit
  if (e) {
    const { name, from, to } = changeOf(e)
    // "Dari edit:" only on pieces added beside the scan; a row that stands for the scan it replaced is that scan.
    const label = ['✎', e.made && !e.replaced ? 'Dari edit:' : '', name].filter(Boolean).join(' ')
    return { label, from, to, reason: e.reason || null }
  }
  if (info?.edited) return { label: '✎ Diedit:', from: null, to: null, reason: info.edited }
  if (info?.made_by_edit) return { label: '✎ Dari edit:', from: null, to: null, reason: info.made_by_edit }
  return null
}

/** The edit note as one line of text (a tooltip, a test). */
export function editNote(info: EditInfo): string | null {
  const p = editParts(info)
  if (!p) return null
  const change = p.from !== null ? ` ${p.from} → ${p.to}` : ''
  if (change) return `${p.label}${change}${p.reason ? ` (${p.reason})` : ''}`
  return `${p.label} ${p.reason ?? ''}`.trim()
}

/** Its pieces were counted again on another row (another worker, process card, action, job or a higher qty):
 * "Diganti", not "Dibatalkan" (as in Transaksi), and Sudah Dikonfirmasi shows that row in its place (the user,
 * 2026-12-25: "saat edit tidak menambah baris baru. tampilkan yang lama aja dengan detail perubahannya"). */
export const replaced = (info: EditInfo): boolean =>
  !!info?.edit &&
  !info.edit.made &&
  (info.edit.replaced ?? ['WORKER', 'PROCESS', 'ACTION', 'BARCODE'].includes(info.edit.kind))

export function lineScanItem(row: LineScan): ScanItem {
  const answer = row.response
  const product = answer.product
  const other = row.other_line
  return {
    kind: 'scan',
    id: row.scan_id,
    state: 'done',
    attempts: 0,
    created_at: Date.parse(row.confirmed_at ?? row.scanned_at),
    body: {
      scan_id: row.scan_id,
      barcode: row.barcode,
      station_id: row.station_id,
      action: row.action,
      qty: row.qty,
      process_code: row.process_code,
      scanned_at: row.scanned_at,
      confirmed_at: row.confirmed_at,
      operator_badge: row.operator_badge,
      ...(row.so_number ? { so_number: row.so_number } : {}),
      ...(row.started_at ? { started_at: row.started_at } : {}),
      ...(other?.confirmed ? { other_line_ok: true } : {}),
    },
    info: {
      operator_name: row.operator_name,
      style: product?.style ?? null,
      color: product?.color ?? null,
      size: product?.size ?? null,
      product_qty: product?.qty ?? null,
      process_label: answer.process?.label ?? null,
      part: row.part ?? answer.process?.part ?? null,
      so_number: product?.so_number ?? null,
      account: product?.account ?? null,
      line_code: product?.line_code ?? null,
      product_type: product?.product_type ?? null,
      ...(other ? { planned_line: other.planned, worked_line: other.line } : {}),
      original_qty: row.original_qty,
      edited: row.edited,
      made_by_edit: row.made_by_edit,
      edit: row.edit ?? null,
    },
    // The pieces after its edits (the server's answer keeps the qty as scanned).
    response: { ...answer, qty: row.qty },
  }
}
