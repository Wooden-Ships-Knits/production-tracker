# Desain: Dashboard laporan, section 1 (target kanban vs WIP, realtime)

- Tanggal: 2026-12-10
- Bagian C dari permintaan 2026-12-10. Section 2 (analisis per barang, SO, proses, worker, dengan
  grafik) dan export Excel (bagian B) menyusul dengan spec sendiri.
- Tata letak dipilih user: **A, alur tahap + daftar masalah**, dengan target vs aktual tetap terlihat.

## 1. Halaman

`/dashboard-laporan` "Dashboard laporan", halaman baru untuk PPIC dan manajer di PC (admin, atau read
key seperti `/laporan`). `/laporan` tetap laporan gudang. Ikut berubah realtime: setiap event di
`/api/v1/stream` (scan, flag, warehouse, import, master) memuat ulang data sedetik kemudian.

Filter: **tipe produk** (Sweater / Swatch, satu per tampilan karena alurnya beda), line, season, ACCOUNT
(persis seperti di kanban: SY, WH0, SAMPLE WH0, akun rep; pembagian "biasa vs sample" menyusul).

Isi, dari atas:

1. Angka: **Target kanban** (jumlah qty job), **Belum mulai**, **Di line (WIP)**, **Diterima ST5** (dengan %
   dari target), **Masalah**.
2. **Alur tahap**: per tahap alur tipe itu, aktual vs target (`done` / target, pcs yang sudah melewati
   tahap itu, definisi kumulatif `app/progress.py`), sedang dikerjakan, dan yang menunggu. Di antara
   tahap terakhir sebelum ST5 dan ST5: pcs yang belum sampai.
3. **Per SO** (kiri): SO, style, ACCOUNT, target, aktual per tahap, diterima, %, jumlah masalah.
   Diubah 2026-12-11: satu baris per order (SO + style + warna + ukuran), baris satu SO
   berurutan; Alur dan daftar Masalah tidak lagi tampil di layar (tetap ada di Unduh Excel),
   tombol Unduh Excel di kartu Per SO.
4. **Masalah** (kanan), merah dulu, selalu dengan kata (tidak hanya warna).

## 2. Masalah

| Jenis | Aturan | Tingkat |
|---|---|---|
| `transit` | per job: pcs selesai di tahap wajib terakhir sebelum ST5 (mis. QC Final) yang belum sampai ST5 = `done[sebelum] - reached[ST5]` | kuning "dalam perjalanan" sampai 2 jam setelah selesai terakhir di tahap itu, lalu merah |
| `held` | penerimaan ditahan di ST5 (flag terbuka) | kuning |
| `stalled` | job sudah mulai, belum diterima penuh, tidak ada scan > 3 hari | kuning |
| `qty_mismatch` | qty kanban semua job satu order ≠ qty order di rencana shipment (hanya order yang punya job di tampilan ini) | kuning |

Contoh user "kirim ke ST5 20 tapi diterima 15": kalau fitur scan kirim ke ST5 (sedang dibuat rekan tim)
menjadi tahap sebelum ST5 di alur, aturan `transit` langsung membaca "kirim 20, ST5 15: 5 belum sampai".

## 3. API

`GET /api/v1/report/production?product_type=SWEATER&line=&season=&account=` (read API):
`{as_of, product_type, product_types, accounts, totals, stages, sos, problems}`. Angka pcs dari
`summary._cum_cte`, sama dengan summary lain. Filter `account` ditambah ke `summary.FILTER_COLUMNS`.
