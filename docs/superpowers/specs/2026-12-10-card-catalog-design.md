# Desain: Semua kartu (katalog kartu yang di-scan worker)

- Tanggal: 2026-12-10
- Mengganti: Admin > Kartu MULAI/SELESAI (`CommandCardsPage.tsx`) dan bagian "Cetak kartu" di Admin >
  Kartu proses.

## 1. Kenapa

Kartu yang di-scan worker tersebar di dua halaman admin (kartu perintah, kartu proses), dan kartu
proses hanya tampil dengan barcode saat dicetak. Admin perlu satu halaman berisi semua kartu, untuk
dicetak (dengan barcode) atau untuk dicek sekilas (daftar tanpa barcode).

## 2. Halaman `/admin/kartu` "Semua kartu"

- Hanya admin (seperti halaman admin lain). Menu "Kartu MULAI/SELESAI" berganti jadi "Semua kartu",
  URL tetap `/admin/kartu`.
- Pilihan tampilan **Dengan barcode | Tanpa barcode** di URL: `?tampilan=daftar` untuk tanpa barcode,
  kosong untuk dengan barcode. Tombol **Cetak** mencetak tampilan yang sedang dipilih.
- Isi: kartu perintah (MULAI, SELESAI, PULANG, dengan keterangan pemakaian) dan semua kartu proses
  dari `GET /api/admin/cards`. ID card worker dan tulisan alias lama (CMD-MULAI, ...) tidak ikut.
- Kelompok, berurutan: "Kartu perintah", "Kartu proses · semua produk", lalu satu kelompok
  "Kartu proses · khusus <Tipe>" per tipe produk yang punya kartu khusus (urut abjad). Di dalam
  kelompok kartu proses: urut `sort_order` proses, lalu kode kartu.
- Dengan barcode: grid kartu (kode besar, proses dan bagian, "khusus swatch" bila ada, barcode
  CODE128 dari `Barcode` di `ui.tsx`); satu kartu tidak terpotong antar halaman cetak.
- Tanpa barcode: satu tabel, kolom Kode kartu, Jenis (Perintah / Proses), Proses, Bagian,
  Untuk produk (Semua / Swatch); "Unduh Excel" dengan kolom yang sama.

## 3. Admin > Kartu proses

Tetap untuk menambah, mengubah dan menghapus kartu. Bagian "Cetak kartu" diganti tautan ke
Semua kartu.

## 4. Kode

- `pages/admin/cardCatalog.ts`: fungsi murni `cardGroups(cards, processes)` → kelompok berurutan,
  dan `catalogRows(groups)` → baris tabel/Excel. Dites di `src/test/cardCatalog.test.ts`.
- `pages/admin/CardCatalogPage.tsx` menggantikan `CommandCardsPage.tsx`.
- Tidak ada perubahan backend, migrasi atau `api.ts`.
