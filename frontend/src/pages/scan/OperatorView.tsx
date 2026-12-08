/** No operator yet: the worker scans their ID card (the scanner is the only way in, no typing). */
export default function OperatorView() {
  return (
    <section className="flex flex-1 flex-col items-center justify-center gap-6 px-6 py-8">
      <div className="text-center">
        <h2 className="font-display text-5xl font-bold">Siapa yang bekerja di stasiun ini?</h2>
        <p className="mt-3 text-xl text-navy-4">Scan kartu ID Karyawan untuk mulai.</p>
      </div>
    </section>
  )
}
