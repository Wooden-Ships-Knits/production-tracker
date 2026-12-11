# Desain: export Excel di setiap tabel

- Tanggal: 2026-12-10
- Bagian B dari permintaan 2026-12-10. Cakupan dipilih user: laporan (`/laporan`, `/dashboard-laporan`),
  shipment, admin / master data, layar kerja dan andon. Pendekatan dipilih user: **A, di browser**.

## 1. Cara kerja

Tombol **Unduh Excel** (`components/ExportButton.tsx`) di setiap tabel membuat file `.xlsx` di
browser dari data yang sedang tampil, dengan filter yang sedang dipilih. Library `write-excel-file`
(MIT, dipin `4.1.1`) dimuat hanya saat tombol ditekan (`lib/excel.ts`, `import()`), jadi halaman tidak
bertambah berat.

Di browser, bukan di server, karena draft Daftar Produksi hanya ada di perangkat (IndexedDB) dan daftar
"Sudah disimpan" ST5 dibaca dengan token perangkat; satu cara untuk semua tabel.

## 2. Isi file

- `sheet(name, columns, rows)`: baris header tebal (tetap terlihat saat di-scroll), satu baris per item,
  lebar kolom dari teks terpanjang (8–50).
- Tipe sel: `number` tetap angka (format `#,##0`, bisa langsung SUM), `date` (`YYYY-MM-DD`) jadi tanggal
  `dd/mm/yyyy`, `datetime` (momen ISO) ditulis dalam **jam pabrik (WITA)**: Excel tidak punya zona
  waktu dan `write-excel-file` menulis Date dari nilai UTC-nya, jadi jam dinding WITA yang dimasukkan.
- Satu layar dengan beberapa tabel = satu file dengan beberapa sheet. Nama sheet tanpa `[ ] : * ? / \`,
  maksimal 31 huruf.
- Nama file: layar, tab, filter, tanggal pabrik, mis. `laporan-gudang_ringkasan_line-parwati_2026-12-10.xlsx`.
- Daftar yang di layar per halaman (produk di admin) diambil lengkap dulu, per 500 baris.
- Tidak pernah berisi rahasia: halaman API key hanya nama, awalan dan tanggal.

## 3. Tempat tombol

| Kelompok | Tabel |
|---|---|
| Laporan | `/laporan`: Ringkasan, Output per line, Rekap bulanan, Log scan ST5, Sisa shipment; `/dashboard-laporan`: Realtime (per tahap, per SO, masalah) dan keempat panel Analisis |
| Shipment | `/shipment`: order per tanggal shipment + ringkasan per line / kanal / klasifikasi |
| Admin | Produk, operator, kartu proses, stasiun, rencana harian & target, pengguna, API key, shipment admin |
| Layar kerja & andon | Daftar Produksi (`/scan`, termasuk draft), Sudah disimpan (`/st5`), `/dashboard` (output per jam, ringkasan rep) |
