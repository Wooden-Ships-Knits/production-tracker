import { describe, expect, it } from 'vitest'
import { changeText, eventChange, eventTitle, isKind, processText, statusText, workerText } from '../pages/log/logText.ts'

describe('Transaksi words', () => {
  it('names the state of each kind', () => {
    expect(statusText({ kind: 'receipt', status: 'ok' })).toBe('Diterima')
    expect(statusText({ kind: 'transfer', status: 'ok' })).toBe('Dikirim')
    expect(statusText({ kind: 'scan', status: 'ok' })).toBe('OK')
    expect(statusText({ kind: 'transfer', status: 'cancelled' })).toBe('Dibatalkan')
    expect(statusText({ kind: 'receipt', status: 'held' })).toBe('Ditahan')
    expect(statusText({ kind: 'rejected', status: 'rejected' })).toBe('Ditolak')
  })

  it('says what an edit changed', () => {
    expect(changeText({ edit_kind: 'QTY', before: 4, after: 3, to_barcode: null, change_from: null, change_to: null })).toBe('Qty 4 → 3')
    expect(changeText({ edit_kind: 'CANCEL', before: 4, after: 0, to_barcode: null, change_from: null, change_to: null })).toBe('Dibatalkan (4 → 0)')
    expect(changeText({ edit_kind: 'BARCODE', before: 4, after: 0, to_barcode: '1000000004', change_from: null, change_to: null })).toBe(
      '4 pcs pindah ke 1000000004',
    )
  })

  it('writes the process with its part and the worker by name', () => {
    expect(processText({ process_label: 'KNIT', part: 'Badan depan' })).toBe('KNIT · Badan depan')
    expect(processText({ process_label: 'QC', part: null })).toBe('QC')
    expect(processText({ process_label: null, part: null })).toBe('–')
    expect(workerText({ operator_badge: '1001', operator_name: 'Sari' })).toBe('Sari')
    expect(workerText({ operator_badge: '1001', operator_name: null })).toBe('1001')
    expect(workerText({ operator_badge: null, operator_name: null })).toBe('–')
  })

  it('names each event of the log', () => {
    const base = { qty: null, before: null, after: null, edit_kind: null, to_barcode: null, change_from: null, change_to: null }
    expect(eventTitle({ event: 'edit', edit_kind: 'QTY' })).toBe('Diedit · Ubah qty')
    expect(eventTitle({ event: 'held', edit_kind: null })).toBe('Ditahan di ST5')
    expect(eventChange({ ...base, event: 'scan', qty: 5 })).toBe('5 pcs')
    expect(eventChange({ ...base, event: 'held_discarded' })).toBe('–')
    expect(eventChange({ ...base, event: 'edit', edit_kind: 'QTY', before: 5, after: 3 })).toBe('Qty 5 → 3')
    expect(
      eventChange({ ...base, event: 'edit', edit_kind: 'WORKER', before: 4, after: 0, change_from: 'KURNIA', change_to: 'Iluh' }),
    ).toBe('Pekerja KURNIA → Iluh (4 pcs)')
    expect(eventTitle({ event: 'edit', edit_kind: 'ACTION' })).toBe('Diedit · Ganti MULAI/SELESAI')
  })

  it('knows the kinds', () => {
    expect(isKind('transfer')).toBe(true)
    expect(isKind('other')).toBe(false)
  })
})
