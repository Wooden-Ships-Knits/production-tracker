# Desain: bagian rajut per style

- Tanggal: 2026-12-12
- Keputusan user: kerjakan pilihan 3 dari `2026-12-11-excel-flow-design.md` ("Bagian apa yang dimiliki sebuah
  style"): sistem mempelajari bagian per style dari scan, admin bisa melihat dan mengoreksi.
- Mengubah: cara menghitung `process_progress` dari bagian (`2026-12-11-excel-flow-design.md` §1).

## Masalah

Kanban dan Excel tidak mencatat bagian apa yang dimiliki sebuah style. Selama ini sebuah tahap dihitung dari bagian
yang **sudah di-scan**: `finished = max(bagian ''.finished, min(bagian bernama yang sudah di-scan))`. Style yang
hanya punya badan depan dan style depan + belakang yang baru di-scan depannya terlihat sama ("Knit selesai").

## 1. Daftar bagian per style

Tabel `style_parts (product_type, style, process_code, part, source, removed, updated_at, updated_by)`, PK
`(product_type, style, process_code, part)`. `style` = style kanban dinormalisasi (huruf besar, spasi tunggal, sama
dengan `norm_text`). `source`: `learned` (dari scan) atau `admin`. `removed = true`: admin membuangnya (bukan bagian
style itu, mis. kartu SWOTCH yang ter-scan untuk sweater); tetap disimpan supaya tidak dipelajari lagi.

- **Belajar**: scan ACCEPTED dengan kartu ber-part, bukan repair, di tahap selain tahap terakhir, menambah
  `(tipe produk job, style job, proses, part, learned)` kalau belum ada (`ON CONFLICT DO NOTHING`; baris yang dibuang
  admin tetap dibuang). Job tanpa style tidak mempelajari apa pun (tanpa daftar: aturan lama; ditambahkan saat
  implementasi, karena style kosong bukan style).
- **Admin** (Pengaturan › Bagian per style): per style dan proses, bagiannya dengan asal (dipelajari / admin);
  buang dan kembalikan, tambah bagian dari part kartu proses itu. Hanya admin.

## 2. Hitungan tahap

Untuk job dan tahap (selain tahap terakhir), `wajib` = bagian style itu di proses itu yang tidak dibuang.

- `wajib` tidak kosong: `finished = max(bagian ''.finished, min over wajib (bagian yang belum ada = 0))`. Bagian di
  luar `wajib` (yang dibuang) tidak ikut `finished`.
- `wajib` kosong: seperti sekarang (min bagian yang sudah di-scan).
- `started = max(bagian.started)` tidak berubah. Batas qty per bagian dan kiosk tidak berubah.

Begitu daftar sebuah style berubah (bagian baru dipelajari, admin menambah / membuang), `process_progress` semua
job style itu di proses itu dihitung ulang dari `part_progress` dalam transaksi yang sama, dengan `changes.record`.
Contoh: job A (MERRY CREW) baru badan depan 2/2 → Knit 2/2; job B (MERRY CREW) scan lengan → `lengan` dipelajari →
job A Knit 0/2 sampai lengannya di-scan.

Tren harian Analisis (`_step_finished`) memakai `wajib` yang sama.

## 3. Data lama

Migrasi `0022`: buat tabel, isi `learned` dari `part_progress` (bagian bernama, tahap selain terakhir, bukan repair)
per style, lalu hitung ulang `process_progress` job yang terkena.

## Batas

Job pertama dari style baru tetap tidak tahu bagian yang belum pernah di-scan di style itu (sampai admin menambahkan
atau job lain men-scan-nya). Kartu salah yang ter-scan ikut dipelajari sampai admin membuangnya.
