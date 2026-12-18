// TEMPORARY layout harness for measuring Daftar Produksi; delete after use.
import { createRoot } from 'react-dom/client'
import '@fontsource/red-hat-display/600.css'
import '@fontsource/red-hat-display/700.css'
import '@fontsource/dm-sans/400.css'
import '@fontsource/dm-sans/500.css'
import '@fontsource/dm-sans/600.css'
import '@fontsource/dm-sans/700.css'
import '@fontsource/fira-code/400.css'
import './index.css'
import DraftList from './pages/scan/DraftList.tsx'
import type { ScanItem } from './lib/outbox.ts'

const rows: [string, string, string, string, string, string, number, string, string, string, string | null][] = [
  ['SO-260609-0073075', 'FLAG RAGLAN CHUNKY COTTON', 'ALMOND BUTTER', 'S/M', 'MULAI', 'KNIT', 2, 'Tina', 'VERA', 'KNIT', 'Badan depan'],
  ['SO-260831-0073517', 'SUNRISE CREW CHUNKY COTTON', 'KHAKI/BABY SURF', 'M/L', 'MULAI', 'KNIT', 1, 'Bu Jero', 'VERA', 'KNIT', 'Badan depan'],
  ['SO-260826-0073454', 'HEART PATCH BUTTON CARDI CHUNKY COTTON', 'HUDSON BAY/REAL RED', 'S/M', 'SELESAI', 'QC_FINAL', 3, 'Anak Agung Made Suprapti', 'VERA', 'QC FINAL', null],
]
const items: ScanItem[] = rows.map(([so, style, color, size, action, process, qty, name, line, label, part], i) => ({
  kind: 'scan',
  id: `s${i}`,
  state: 'done',
  attempts: 0,
  created_at: 0,
  body: {
    scan_id: `s${i}`, barcode: '466137307573', station_id: 9, action, process_code: process,
    scanned_at: `2026-12-16T0${1 + i}:57:00Z`, operator_badge: '2433', qty,
  },
  info: {
    operator_name: name, style, color, size, product_qty: qty, process_label: label, part, so_number: so,
    account: 'WH0', line_code: line, product_type: 'SWEATER',
  },
  response: { result: 'OK', qty, warnings: [], reason: null },
}) as unknown as ScanItem)

createRoot(document.getElementById('root')!).render(
  <div id="box" style={{ width: 1400, padding: 0 }}>
    <DraftList variant="list" items={items} all={items} onSend={() => {}} onCorrect={() => {}} />
  </div>,
)
