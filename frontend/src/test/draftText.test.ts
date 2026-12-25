import { describe, expect, it } from 'vitest'
import type { Action, LineScanEdit, ScanResponse, TransferOut } from '../lib/api.ts'
import type { DraftInfo, OutboxState, ScanItem } from '../lib/outbox.ts'
import {
  confirmation,
  editNote,
  editParts,
  replaced,
  leftToSend,
  lineScanItem,
  mergeTransfers,
  minutesOf,
  missing,
  sendable,
  sendStep,
  wasSent,
  workTimes,
} from '../pages/scan/draftText.ts'

function item(
  id: string,
  action: Action,
  at: string,
  { state = 'draft', info = {}, body = {} }: { state?: OutboxState; info?: Partial<DraftInfo>; body?: Partial<ScanItem['body']> } = {},
): ScanItem {
  return {
    kind: 'scan',
    id,
    state,
    attempts: 0,
    created_at: 0,
    body: {
      scan_id: id,
      barcode: '9900000000072',
      station_id: 1,
      action,
      process_code: 'KNIT',
      scanned_at: at,
      operator_badge: '1001',
      ...body,
    },
    info: {
      operator_name: 'Operator 1',
      style: 'DEMO',
      color: null,
      size: null,
      product_qty: 2,
      process_label: 'KNIT',
      part: null,
      so_number: 'SO-1',
      ...info,
    },
  }
}

describe('missing data before Konfirmasi', () => {
  it('asks for nothing when the SO is known', () => {
    const start = item('a', 'MULAI', '2026-12-09T06:00:00Z')
    const finish = item('b', 'SELESAI', '2026-12-09T07:00:00Z')
    expect(missing(start)).toEqual([])
    expect(missing(finish)).toEqual([])
    expect(workTimes(finish, [start, finish])).toEqual({ start: start.body.scanned_at, finish: finish.body.scanned_at })
  })

  it('needs an SO on every scan, typed or from the kanban', () => {
    const noSo = item('a', 'MULAI', '2026-12-09T06:00:00Z', { info: { so_number: null } })
    expect(missing(noSo)).toEqual(['so'])
    const typed = item('b', 'MULAI', '2026-12-09T06:00:00Z', { info: { so_number: null }, body: { so_number: 'SO-9' } })
    expect(missing(typed)).toEqual([])
  })

  it('never holds up a SELESAI without a MULAI (Jam Mulai is optional), nor a MULAI without a finish', () => {
    const alone = item('a', 'SELESAI', '2026-12-09T07:00:00Z')
    expect(missing(alone)).toEqual([])
    expect(workTimes(alone, [alone]).start).toBeNull()
    const lot = item('b', 'SELESAI', '2026-12-09T07:00:00Z', { info: { started_at: '2026-12-08T09:00:00Z' } })
    expect(missing(lot)).toEqual([])
    const typed = item('c', 'SELESAI', '2026-12-09T07:00:00Z', { body: { started_at: '2026-12-09T05:30:00Z' } })
    expect(workTimes(typed, [typed]).start).toBe('2026-12-09T05:30:00Z')
    const open = item('d', 'MULAI', '2026-12-09T06:00:00Z')
    expect(missing(open)).toEqual([])
  })

  it('does not hold up scans that were already confirmed', () => {
    const sent = item('a', 'SELESAI', '2026-12-09T07:00:00Z', { state: 'done', info: { so_number: null } })
    expect(missing(sent)).toEqual([])
  })
})

describe('Kirim ke ST5', () => {
  const steps = ['KNIT', 'QC', 'QC_FINAL', 'ST5'].map((code, i) => ({
    process_code: code,
    label: code === 'QC_FINAL' ? 'QC FINAL' : code,
    seq: i + 1,
    is_optional: false,
    started_qty: 0,
    finished_qty: 0,
    reached_qty: 0,
    done_qty: 0,
  }))
  const answered = (action: Action, code: string, result: 'OK' | 'REJECTED' = 'OK'): ScanItem => {
    const base = item('s1', action, '2026-12-10T02:00:00Z', { state: 'done' })
    return {
      ...base,
      response: {
        scan_id: 's1',
        result,
        reason_code: null,
        reason: null,
        warnings: [],
        action,
        qty: 2,
        process: { code, label: code, part: null },
        product: {
          barcode: '9900000000072',
          product_type: 'SWEATER',
          style: 'DEMO',
          color: null,
          size: null,
          qty: 2,
          so_number: null,
          collection: null,
          channel: null,
          line_code: null,
          status_text: '',
          steps,
        },
        server_time: '2026-12-10T02:00:00Z',
      },
    }
  }

  it('only a confirmed SELESAI at QC (the step before QC FINAL) can be sent', () => {
    // the user, 2026-12-16: "kalau dia udah selesai QC aja, jangan QC final"
    expect(sendable(answered('SELESAI', 'QC'))).toBe(true)
    expect(sendable(answered('SELESAI', 'QC_FINAL'))).toBe(false)
    expect(sendable(answered('MULAI', 'QC'))).toBe(false)
    expect(sendable(answered('SELESAI', 'KNIT'))).toBe(false)
    expect(sendable(answered('SELESAI', 'QC', 'REJECTED'))).toBe(false)
    expect(sendable(item('d1', 'SELESAI', '2026-12-10T02:00:00Z'))).toBe(false) // a draft
  })

  it('moves a row to tab Dikirim ke ST5 once it left the line, never a finished row with pieces left', () => {
    // the user, 2026-12-16: what was sent goes to its own tab, not mixed with Daftar Produksi
    const send = (scan_id: string, qty: number): TransferOut => ({
      transfer_id: `${scan_id}-${qty}`,
      scan_id,
      barcode: '9900000000072',
      qty,
      sent_at: '2026-12-10T03:00:00Z',
      sent_by: 'leader',
      so_number: null,
      style: 'DEMO',
      color: null,
      size: null,
      product_type: 'SWEATER',
    })
    const finished = answered('SELESAI', 'QC') // 2 pieces, scan s1
    const start = { ...answered('MULAI', 'QC'), id: 's0' }
    const none = new Map<string, TransferOut>()
    const part = mergeTransfers(new Map(), [send('s1', 1)])
    const all = mergeTransfers(new Map(), [send('s1', 2)])
    expect([wasSent(finished, none), wasSent(start, none)]).toEqual([false, false])
    // Part of it sent: the finished row stays for the rest; its MULAI moves with the job.
    expect([wasSent(finished, part), wasSent(start, part)]).toEqual([false, true])
    expect([wasSent(finished, all), wasSent(start, all)]).toEqual([true, true])
    // Another finished scan of the same job waits for its own send; a draft never moves.
    expect(wasSent({ ...answered('SELESAI', 'QC'), id: 's2' }, all)).toBe(false)
    expect(wasSent(item('d1', 'MULAI', '2026-12-10T02:00:00Z'), all)).toBe(false)
    // QA, 2026-12-16: a refused scan of a sent job (OVER_QTY) and one the server has not answered yet
    // stay in Daftar Produksi, where the leader sees them.
    expect(wasSent({ ...answered('SELESAI', 'QC', 'REJECTED'), id: 's3' }, all)).toBe(false)
    expect(wasSent(item('p1', 'MULAI', '2026-12-10T02:00:00Z', { state: 'pending' }), all)).toBe(false)
  })

  it('the send step: the one before QC FINAL, else the last before ST5', () => {
    const route = (...codes: string[]) => codes.map((process_code) => ({ process_code }))
    expect(sendStep(route('KNIT', 'STAMP', 'LINKING', 'FIN', 'EMBRO', 'QC', 'QC_FINAL', 'ST5'))).toBe('QC')
    expect(sendStep(route('KNIT', 'FIN', 'QC', 'STAMP', 'ATTACH_HEADER', 'QC_FINAL', 'ST5'))).toBe('ATTACH_HEADER')
    expect(sendStep(route('KNIT', 'QC', 'ST5'))).toBe('QC')
    expect(sendStep(route('QC_FINAL', 'ST5'))).toBe('QC_FINAL')
    expect(sendStep(route('ST5'))).toBeUndefined()
  })
})

describe('Menit/pcs and Total menit', () => {
  const answered = (work: { seconds: number; pieces: number } | null): ScanResponse => ({
    scan_id: 'b',
    result: 'OK',
    reason_code: null,
    reason: null,
    warnings: [],
    action: 'SELESAI',
    qty: 4,
    process: null,
    product: null,
    work,
    server_time: '',
  })

  it('divides the work time of the lots a SELESAI closed by their pieces', () => {
    const done = { ...item('b', 'SELESAI', '2026-12-09T07:30:00Z', { state: 'done' }), response: answered({ seconds: 90 * 60, pieces: 4 }) }
    expect(minutesOf(done)).toEqual({ perPiece: '22,5', totalMinutes: '90', noMinutes: null })
  })

  it('has none for a MULAI, a draft, or part of a lot', () => {
    expect(minutesOf(item('a', 'MULAI', '2026-12-09T06:00:00Z')).noMinutes).toBe('Menit dihitung di baris SELESAI')
    expect(minutesOf(item('b', 'SELESAI', '2026-12-09T07:00:00Z')).noMinutes).toBe('Dihitung setelah Konfirmasi')
    const part = { ...item('b', 'SELESAI', '2026-12-09T07:00:00Z', { state: 'done' }), response: answered(null) }
    expect(minutesOf(part)).toEqual({ perPiece: '–', totalMinutes: '–', noMinutes: 'Dihitung saat semua pcs dari MULAI-nya selesai' })
  })
})

describe('Daftar Produksi from the server (every computer of the line)', () => {
  const answer = {
    scan_id: 'x1',
    result: 'OK',
    reason_code: null,
    reason: null,
    warnings: [{ code: 'OTHER_LINE', message: 'Job line IMA' }],
    action: 'SELESAI',
    qty: 6,
    process: { code: 'LINKING', label: 'LINKING', part: null },
    product: {
      barcode: '9900000000071',
      style: 'DEMO CREW CHUNKY',
      color: 'PURE SNOW',
      size: 'M/L',
      qty: 8,
      so_number: 'SO-DEMO-0009',
      account: 'WH0',
      line_code: 'IMA',
      product_type: 'SWEATER',
      steps: [],
    },
    work: { seconds: 1800, pieces: 6 },
    server_time: '2026-12-11T03:00:00Z',
  } as unknown as ScanResponse

  it('reads a server row like a confirmed scan of this computer', () => {
    const row = lineScanItem({
      scan_id: 'x1',
      barcode: '9900000000071',
      station_id: 3,
      station: 'LINKING',
      action: 'SELESAI',
      qty: 6,
      original_qty: 6,
      edited: null,
      made_by_edit: null,
      process_code: 'LINKING',
      part: null,
      operator_badge: '1002',
      operator_name: 'Operator 2',
      scanned_at: '2026-12-11T02:59:00Z',
      confirmed_at: '2026-12-11T03:00:00Z',
      status: 'ACCEPTED',
      so_number: null,
      started_at: '2026-12-11T02:00:00Z',
      other_line: { planned: 'IMA', line: 'PARWATI', confirmed: true },
      response: answer,
    })
    expect([row.id, row.state, row.body.qty, row.body.started_at, row.body.other_line_ok]).toEqual([
      'x1',
      'done',
      6,
      '2026-12-11T02:00:00Z',
      true,
    ])
    expect([row.info?.operator_name, row.info?.style, row.info?.process_label, row.info?.account]).toEqual([
      'Operator 2',
      'DEMO CREW CHUNKY',
      'LINKING',
      'WH0',
    ])
    expect([row.info?.planned_line, row.info?.worked_line]).toEqual(['IMA', 'PARWATI'])
    // The leader already said Ya to the other line: no warning on the row, like on the computer that scanned it.
    expect(confirmation(row)).toEqual({ kind: 'ok', text: 'Terkonfirmasi' })
    expect(minutesOf(row).totalMinutes).toBe('30')
  })

  it('shows the pieces after an edit, and a cancelled row is never sent to ST5', () => {
    const base = {
      scan_id: 'x2',
      barcode: '9900000000071',
      station_id: 7,
      station: 'QC FINAL',
      action: 'SELESAI' as const,
      process_code: 'QC_FINAL',
      part: null,
      operator_badge: '1002',
      operator_name: 'Operator 2',
      scanned_at: '2026-12-11T02:59:00Z',
      confirmed_at: '2026-12-11T03:00:00Z',
      status: 'ACCEPTED' as const,
      so_number: null,
      started_at: null,
      other_line: null,
      made_by_edit: null,
    }
    const finished = {
      ...answer,
      process: { code: 'QC_FINAL', label: 'QC FINAL', part: null },
      product: {
        ...answer.product!,
        steps: [{ process_code: 'QC_FINAL' }, { process_code: 'ST5' }],
      },
    } as unknown as ScanResponse
    const lowered = lineScanItem({ ...base, qty: 4, original_qty: 6, edited: 'Qty salah', response: finished })
    expect([lowered.response?.qty, lowered.info?.original_qty, lowered.info?.edited]).toEqual([4, 6, 'Qty salah'])
    expect(sendable(lowered)).toBe(true)
    const cancelled = lineScanItem({ ...base, qty: 0, original_qty: 6, edited: 'Salah scan', response: finished })
    expect(sendable(cancelled)).toBe(false)
  })
})

describe('Kirim ke ST5 in parts', () => {
  const t = (scan_id: string, qty: number, sent_at: string): TransferOut => ({
    transfer_id: `${scan_id}-${sent_at}`,
    scan_id,
    barcode: '9900000000072',
    qty,
    sent_at,
    sent_by: 'leader',
    so_number: '74124',
    style: 'MERRY CREW',
    color: 'NAVY',
    size: 'S/M',
    product_type: 'SWEATER',
  })

  it('adds up the sends of one scan and keeps the last time', () => {
    const sent = mergeTransfers(new Map(), [t('a', 3, '2026-12-12T01:00:00Z'), t('b', 2, '2026-12-12T01:05:00Z')])
    const later = mergeTransfers(sent, [t('a', 1, '2026-12-12T02:00:00Z')])
    expect(later.get('a')).toMatchObject({ qty: 4, sent_at: '2026-12-12T02:00:00Z' })
    expect(later.get('b')).toMatchObject({ qty: 2 })
    expect(sent.get('a')?.qty).toBe(3) // the map it started from is unchanged
  })

  it('leaves what a scan has not sent yet, never below zero', () => {
    const row = item('a', 'SELESAI', '2026-12-12T00:30:00Z', { state: 'done', body: { qty: 4 } })
    expect(leftToSend(row, new Map())).toBe(4)
    expect(leftToSend(row, mergeTransfers(new Map(), [t('a', 3, '2026-12-12T01:00:00Z')]))).toBe(1)
    expect(leftToSend(row, mergeTransfers(new Map(), [t('a', 5, '2026-12-12T01:00:00Z')]))).toBe(0)
  })
})

// Sudah Dikonfirmasi says a scan was edited where it is seen (the user, 2026-12-25: "kasih informasi kalau itu
// diedit scannya"): ✎ and the reason.
describe('editNote', () => {
  // The user, 2026-12-25: "contoh dari iluh ke esin nanti ada informasi sebelum dan sesudah editnya".
  const change = (patch: Partial<LineScanEdit>): LineScanEdit => ({
    kind: 'WORKER',
    before: 5,
    after: 0,
    change_from: 'Iluh',
    change_to: 'Esin',
    from_barcode: '111',
    to_barcode: null,
    reason: 'Salah ID card',
    made: false,
    ...patch,
  })

  it('says what the edit changed, before and after', () => {
    const note = (patch: Partial<LineScanEdit>) => editNote({ edit: change(patch) })
    expect(note({})).toBe('✎ Karyawan Iluh → Esin (Salah ID card)')
    expect(note({ made: true })).toBe('✎ Dari edit: Karyawan Iluh → Esin (Salah ID card)')
    expect(note({ kind: 'QTY', before: 4, after: 3, reason: 'Qty salah' })).toBe('✎ Qty 4 → 3 (Qty salah)')
    expect(note({ kind: 'CANCEL', before: 4, reason: null })).toBe('✎ 4 pcs → dibatalkan')
    expect(note({ kind: 'PROCESS', change_from: 'KNIT · Badan depan', change_to: 'KNIT · Lengan' })).toBe(
      '✎ Proses KNIT · Badan depan → KNIT · Lengan (Salah ID card)',
    )
    expect(note({ kind: 'ACTION', change_from: 'MULAI', change_to: 'SELESAI' })).toBe(
      '✎ Aksi MULAI → SELESAI (Salah ID card)',
    )
    expect(note({ kind: 'BARCODE', to_barcode: '222' })).toBe('✎ Barcode 111 → 222 (Salah ID card)')
    // A row whose pieces went elsewhere was replaced, not cancelled.
    expect(replaced({ edit: change({}) })).toBe(true)
    expect(replaced({ edit: change({ made: true }) })).toBe(false)
    expect(replaced({ edit: change({ kind: 'CANCEL' }) })).toBe(false)
    // A higher qty counted again on another row replaced the scan too; the server says so.
    expect(replaced({ edit: change({ kind: 'QTY', before: 3, after: 4, replaced: true }) })).toBe(true)
    expect(replaced({ edit: change({ kind: 'QTY', before: 4, after: 3, replaced: false }) })).toBe(false)
  })

  // The user, 2026-12-25: "highilight sebelum dan sesudahnya biar tidak nyatu dengan fontnya": the values apart.
  it('gives the values before and after apart, to be marked on screen', () => {
    expect(editParts({ edit: change({}) })).toEqual({
      label: '✎ Karyawan',
      from: 'Iluh',
      to: 'Esin',
      reason: 'Salah ID card',
    })
    expect(editParts({ edit: change({ made: true, reason: null }) })).toEqual({
      label: '✎ Dari edit: Karyawan',
      from: 'Iluh',
      to: 'Esin',
      reason: null,
    })
    expect(editParts({ edit: change({ kind: 'QTY', before: 4, after: 3 }) })).toMatchObject({
      label: '✎ Qty',
      from: '4',
      to: '3',
    })
    expect(editParts({ edit: change({ kind: 'CANCEL', before: 4 }) })).toMatchObject({
      label: '✎',
      from: '4 pcs',
      to: 'dibatalkan',
    })
    expect(editParts({ edit: change({ kind: 'BARCODE', to_barcode: null }) })).toMatchObject({
      label: '✎ Barcode',
      from: '111',
      to: '–',
    })
    // A row that stands for the scan it counted again is that scan: no "Dari edit:" (the user, 2026-12-25: "saat
    // edit tidak menambah baris baru"); pieces only added beside a scan keep it.
    expect(editParts({ edit: change({ made: true, replaced: true }) })?.label).toBe('✎ Karyawan')
    expect(editParts({ edit: change({ kind: 'QTY', before: 3, after: 4, made: true, replaced: false }) })?.label).toBe(
      '✎ Dari edit: Qty',
    )
    // Without what changed only the reason, nothing to mark.
    expect(editParts({ edited: 'Qty salah' })).toEqual({
      label: '✎ Diedit:',
      from: null,
      to: null,
      reason: 'Qty salah',
    })
    expect(editParts(undefined)).toBeNull()
  })

  it('names the latest edit of the scan, else the edit that made the row', () => {
    expect(editNote({ edited: 'Qty salah', made_by_edit: null })).toBe('✎ Diedit: Qty salah')
    expect(editNote({ edited: null, made_by_edit: 'Salah ID card' })).toBe('✎ Dari edit: Salah ID card')
    expect(editNote({ edited: 'Salah scan', made_by_edit: 'Salah ID card' })).toBe('✎ Diedit: Salah scan')
    expect(editNote({ edited: null, made_by_edit: null })).toBeNull()
    expect(editNote(undefined)).toBeNull()
  })
})
