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
   dari target), **Masalah**. Di bawahnya sejak 2026-12-23 dua kartu **SY** (kuning) dan **WH0** (biru; SAMPLE WH0 ikut
   WH0): diterima ST5 / target kanban dari job yang sama, jadi HARI ini saat halaman dibuka (`channels`);
   account lain (PHOTOSHOOT) hanya ada di Target kanban.
2. **Alur tahap**: per tahap alur tipe itu, aktual vs target (`done` / target, pcs yang sudah melewati
   tahap itu, definisi kumulatif `app/progress.py`), sedang dikerjakan, dan yang menunggu. Di antara
   tahap terakhir sebelum ST5 dan ST5: pcs yang belum sampai.
3. **Per SO** (kiri): SO, style, ACCOUNT, target, aktual per tahap, diterima, %, jumlah masalah.
   Diubah 2026-12-11: satu baris per order (SO + style + warna + ukuran), dan sejak 2026-12-14 per line
   rencana juga (order yang dibagi ke IMA, RINCE, SRI jadi tiga baris), baris satu SO
   berurutan; Alur dan daftar Masalah tidak lagi tampil di layar (tetap ada di Unduh Excel),
   tombol Unduh Excel di kartu Per SO.
4. **Masalah** (kanan), yang paling lama dulu, selalu dengan kata (tidak hanya warna).

## 2. Masalah

Masalah hanya kalau ada yang tidak cocok setelah di-scan, tidak pernah karena waktu saja (user,
2026-12-11): aturan `transit` (selesai QC FINAL, belum sampai ST5 lebih dari 2 jam, merah) dan
`stalled` (tidak ada scan lebih dari 3 hari) dihapus, dan dengan itu tingkat merah / kuning.

| Jenis | Aturan |
|---|---|
| `held` | penerimaan ditahan di ST5 (flag terbuka): barcode diterima lagi |
| `qty_mismatch` | qty kanban semua job satu order ≠ qty order di rencana shipment (hanya order yang punya job di tampilan ini) |
| `transfer_mismatch` | selisih kirim vs terima per job (ditambah 2026-12-12, arti sama dengan peringatan /st5): diterima di tahap terakhir (bersih dari koreksi) lebih dari yang dikirim line (Kirim ke ST5), hanya job yang dikerjakan di line sini (scan diterima sebelum tahap terakhir) atau pernah dikirim: "Diterima 5, dikirim 3: 2 pcs tanpa kirim"; atau kurang dari yang sudah dikirim sampai penerimaan terakhir job itu (kiriman sesudahnya masih di jalan): "Dikirim 5, diterima 3: 2 pcs kurang". Tanpa batas 7 hari: tampilan ini potret di bawah filternya |

## 3. API

`GET /api/v1/report/production?product_type=SWEATER&line=&season=&account=` (read API):
`{as_of, product_type, product_types, accounts, totals, stages, sos, problems}`. Angka pcs dari
`summary._cum_cte`, sama dengan summary lain. Filter `account` ditambah ke `summary.FILTER_COLUMNS`.
