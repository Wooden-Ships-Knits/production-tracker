import { Barcode, PageHeader } from './ui.tsx'
import { btn } from './styles.ts'

const CARDS = [
  { code: 'MULAI', title: 'MULAI', help: 'Ambil bundel untuk dikerjakan. Lalu scan kartu proses.' },
  { code: 'SELESAI', title: 'SELESAI', help: 'Bundel selesai dikerjakan, atau diterima gudang.' },
  { code: 'PULANG', title: 'PULANG', help: 'Scan saat pulang. Pekerjaan yang belum selesai dijeda sampai besok.' },
]

/** Printable action cards (the line's existing MULAI/SELESAI cards read the same). */
export default function CommandCardsPage() {
  return (
    <>
      <div className="print:hidden">
        <PageHeader
          title="Kartu perintah"
          intro="Cetak, laminasi dan tempel di tiap stasiun. Kartu MULAI/SELESAI yang sudah ada di line tetap terbaca (juga versi CMD-MULAI, CMD-SELESAI, CMD-LOGOUT). Kartu proses dicetak dari menu Kartu proses."
        />
        <button type="button" className={`${btn.primary} mb-6`} onClick={() => window.print()}>
          Cetak kartu
        </button>
      </div>
      <div className="grid gap-6 md:grid-cols-3 print:grid-cols-3">
        {CARDS.map((card) => (
          <article key={card.code} className="break-inside-avoid rounded-xl border border-line-strong bg-paper p-6 text-center shadow-sm">
            <h2 className="font-display text-display">{card.title}</h2>
            <p className="mt-2 text-muted">{card.help}</p>
            <div className="mt-4 flex justify-center">
              <Barcode value={card.code} height={90} />
            </div>
          </article>
        ))}
      </div>
    </>
  )
}
