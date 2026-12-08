// The station's scan steps for the stepper on /scan: ID Karyawan, Produk, Aksi, Proses, Qty, Tambah.
import type { Slot, SlotStatus } from './slot.ts'

export interface Step {
  label: string
  done: boolean
  /** What was filled in (barcode, MULAI, LINKING, 4 pcs), shown under the label. */
  value: string | null
}

/** Done/missing per scan step, from the same rules as slotStatus. Scan order is free, so any step can
 * be done before an earlier one; the first missing step is the one the worker is asked for now. */
export function scanSteps(operatorName: string | null, slot: Slot, status: SlotStatus): Step[] {
  const lookupMissing = slot.lookup?.state === 'missing'
  // A process the product's route does not have is not a usable process yet.
  const processOk = status.process !== null && !(slot.lookup?.state === 'found' && status.step === null)
  return [
    { label: 'ID Karyawan', done: operatorName !== null, value: operatorName },
    { label: 'Produk', done: !!slot.barcode && !lookupMissing, value: slot.barcode },
    { label: 'Aksi', done: !!slot.action, value: slot.action },
    {
      label: 'Proses',
      done: processOk,
      value: status.process ? [status.process.label, status.process.part].filter(Boolean).join(' ') : null,
    },
    { label: 'Qty', done: status.ready, value: status.ready && status.qty !== null ? `${status.qty} pcs` : null },
    { label: 'Tambah', done: false, value: null },
  ]
}
