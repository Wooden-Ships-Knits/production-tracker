import { useState } from 'react'
import { downloadExcel, type ExcelSheet } from '../lib/excel.ts'
import { toast } from './ui/toast-manager.ts'

/** "Unduh Excel" beside a table: the sheets are made when pressed (and may be fetched first, e.g.
 * every page of a list shown page by page). */
export default function ExportButton({
  fileName,
  sheets,
  disabled = false,
  label = 'Unduh Excel',
}: {
  fileName: string
  sheets: () => ExcelSheet[] | Promise<ExcelSheet[]>
  disabled?: boolean
  label?: string
}) {
  const [busy, setBusy] = useState(false)

  async function run() {
    setBusy(true)
    try {
      await downloadExcel(fileName, await sheets())
    } catch (e) {
      toast.add({
        title: 'File Excel gagal dibuat',
        description: e instanceof Error ? e.message : 'Coba lagi sebentar lagi',
        type: 'error',
      })
    } finally {
      setBusy(false)
    }
  }

  return (
    <button
      type="button"
      onClick={() => void run()}
      disabled={disabled || busy}
      className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-line bg-paper px-3 py-1.5 text-body-sm font-semibold text-ink shadow-sm hover:bg-snow disabled:cursor-not-allowed disabled:opacity-50 print:hidden"
    >
      <svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M12 4v11M7 10l5 5 5-5M5 20h14" />
      </svg>
      {busy ? 'Menyiapkan…' : label}
    </button>
  )
}
