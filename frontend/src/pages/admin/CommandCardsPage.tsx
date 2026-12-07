import { Barcode, PageHeader } from './ui.tsx'
import { btn } from './styles.ts'

const CARDS = [
  { code: 'CMD-MULAI', title: 'Mode MULAI', help: 'Scan untuk mencatat produk sebagai mulai dikerjakan.' },
  { code: 'CMD-SELESAI', title: 'Mode SELESAI', help: 'Scan untuk mencatat produk sebagai selesai dikerjakan.' },
  { code: 'CMD-LOGOUT', title: 'Operator keluar', help: 'Scan saat ganti shift atau ganti operator.' },
]

/** Printable cards, so operators switch mode with the scanner instead of touching the screen. */
export default function CommandCardsPage() {
  return (
    <>
      <div className="print:hidden">
        <PageHeader
          title="Kartu perintah"
          intro="Cetak, laminasi dan tempel di tiap stasiun. Scanner membaca kartu ini seperti barcode biasa."
        />
        <button type="button" className={`${btn.primary} mb-6`} onClick={() => window.print()}>
          Cetak kartu
        </button>
      </div>
      <div className="grid gap-6 md:grid-cols-3 print:grid-cols-3">
        {CARDS.map((card) => (
          <article key={card.code} className="break-inside-avoid rounded-xl border-2 border-navy bg-paper p-6 text-center">
            <h2 className="font-display text-4xl font-bold">{card.title}</h2>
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
