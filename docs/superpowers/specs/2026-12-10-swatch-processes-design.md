# Desain: proses swatch baru, kartu khusus swatch, admin proses

- Tanggal: 2026-12-10
- Mengubah: alur SWATCH di `master_data.py` (spec dasar §5). Alur sweater tetap.
- Bagian A dari permintaan 2026-12-10 (A proses swatch → C dashboard laporan → B export Excel).

## 1. Kenapa

Swatch sekarang dikerjakan dengan proses sendiri: Knit, Finishing, QC, STAMP, Attach Header, QC Final,
ST5. Di alur lama, FIN berlabel "Attach Header" untuk swatch, dan STAMP serta Attach Header belum ada
sebagai proses. Area swatch memakai kartu barcode sendiri. Prosesnya masih baru, jadi admin harus bisa
menambah dan mengubah proses tanpa migrasi.

## 2. Proses (Admin > Alur proses, section "Proses")

- `POST /api/admin/processes` `{code, name, sort_order?}`: kode huruf besar/angka/`_`, unik (409),
  `sort_order` kosong = terakhir + 10. `PATCH /api/admin/processes/{code}` `{name?, sort_order?}`.
- Kode tidak bisa diubah (tercatat di riwayat scan). Tidak ada hapus: proses yang tidak dipakai cukup
  dikeluarkan dari alur.
- Setiap perubahan dicatat di change feed (`master`, `what = process`).
- `sort_order` < 10 = tahap PPIC (tidak tampil di WIP andon), seperti header.

## 3. Alur swatch baru (migrasi `0016`)

Proses baru `STAMP` (urutan 52) dan `ATTACH_HEADER` "ATTACH HEADER" (55). Alur SWATCH:

| # | Proses | Label | Opsional |
|---|---|---|---|
| 1–3 | HDR_CREATE, HDR_PRINT, HDR_RECEIVED | Created / Print / Received Header | ya |
| 4 | KNIT | Knit | |
| 5 | FIN | Finishing | |
| 6 | EMBRO | EMBRO | ya |
| 7 | QC | QC | |
| 8 | STAMP | STAMP | |
| 9 | ATTACH_HEADER | Attach Header | |
| 10 | QC_FINAL | QC Final | |
| 11 | ST5 | ST5 | |

FIN pada swatch sekarang berarti Finishing. Riwayat FIN swatch yang lama dibiarkan (masih data demo,
dikonfirmasi user 2026-12-10). Laporan tahap swatch (Grid to PB) dan WIP andon mengikuti alur ini.

## 4. Kartu khusus swatch

`process_cards.product_type` (kosong = semua tipe). Kartu baru, tipe SWATCH:

| Kartu | Proses |
|---|---|
| SWATCH-KNIT | KNIT |
| SWATCH-FINISHING | FIN |
| SWATCH-QC | QC |
| SWATCH-STAMP | STAMP |
| SWATCH-ATTACH HEADER | ATTACH_HEADER |
| SWATCH-QC FINAL | QC_FINAL |

ST5 tidak perlu kartu (`/st5` sudah GUDANG). Kartu bertipe yang di-scan untuk produk tipe lain ditolak:
`CARD_WRONG_TYPE` "Kartu SWATCH-QC khusus swatch", dicek di server (`scans._resolve_process`, sebelum
cek alur) dan di kiosk (`lib/slot.ts` `resolveProcess`), yang harus sama. Kartu lama (KNITTING,
FINISHING, ...) tetap untuk semua tipe. Admin > Kartu proses memilih tipe produk per kartu; cetak kartu
menulis tipenya.

`master_data.TYPED_CARDS` diisi oleh `0016` (kolomnya baru ada di sana), bukan oleh `0003`. Nomornya 0016
karena implement-workflow sudah memakai 0013 sampai 0015.

## 5. Tidak berubah

Stasiun (tambah lewat Admin > Stasiun bila area swatch punya meja sendiri), alur sweater, aturan scan
lain.
