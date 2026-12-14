import { useState } from 'react'
import { downloadExcel, type ExcelSheet } from '../lib/excel.ts'
import { toast } from './ui/toast-manager.ts'

/** Where the file comes from: sheets made here when pressed (and may be fetched first, e.g. every page
 * of a list shown page by page), or a workbook the server builds (`download`). */
type Source =
  | { fileName: string; sheets: () => ExcelSheet[] | Promise<ExcelSheet[]>; download?: never }
  | { download: () => Promise<void>; fileName?: never; sheets?: never }

/** "Export Excel" beside a table, the one look of every Excel button (blue outline, as on Laporan gudang). */
export default function ExportButton({
  disabled = false,
  label = 'Export Excel',
  ...source
}: Source & {
  disabled?: boolean
  label?: string
}) {
  const [busy, setBusy] = useState(false)

  async function run() {
    setBusy(true)
    try {
      if (source.download) await source.download()
      else await downloadExcel(source.fileName, await source.sheets())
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
      className="inline-flex h-10 shrink-0 items-center gap-2 rounded-lg border border-blue bg-paper px-4 text-body font-semibold text-blue shadow-sm enabled:hover:bg-blue-soft disabled:cursor-not-allowed disabled:opacity-50 print:hidden"
    >
      <svg viewBox="0 0 16 16" aria-hidden="true" className="size-4">
        <path
          d="M8 2v8m0 0 3-3m-3 3L5 7M3 12v1.5h10V12"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
      {busy ? 'Mengekspor…' : label}
    </button>
  )
}
