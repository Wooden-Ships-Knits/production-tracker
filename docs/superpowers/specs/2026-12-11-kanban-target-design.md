# Desain: target harian dari kanban

- Tanggal: 2026-12-11
- Keputusan user: **semua target harian harus dari kanban**. KANBAN = hari produksi (job turun ke
  line), HARI = target (hari job harus selesai). "(2)" di HARI tidak ada artinya. Input rencana
  harian manual dihapus.
- Mengganti: `daily_plans` (spec dasar §6, §8.2 "Harian") dan bagian "Rencana selesai per hari"
  di Admin.

## 1. Import

Kolom **KANBAN** → `products.kanban_date`, kolom **HARI** → `products.target_date` (migrasi `0019`).
`importer.kanban_day` membaca semua bentuk tanggal di kanban:

| Contoh | Dibaca |
|---|---|
| `SENIN, 2 NOV 2026`, `KAMIS, NOV 12 2026`, `JUMAT, OCT 30, 2026` | tanggal lengkap |
| `SELASA (2), 17 NOV`, `RABU, 9 DES`, `21-Nov` | tanpa tahun: tahun yang paling dekat dengan hari produksinya (untuk KANBAN: hari import) |
| `2026-11-23`, tanggal Excel | apa adanya |
| kosong, `FAF`, `#NAME?`, `ASAP` | bukan tanggal |

Bulan Inggris dan Indonesia (`OKT`, `DES`, `MEI`, `AGU`/`AGS`, `NOP`). Laporan import menyebut job
tanpa HARI (`no_target`, tidak masuk target harian) dan isi KANBAN/HARI yang bukan tanggal
(`unreadable_dates`).

## 2. Target harian

Target tanggal X = jumlah pcs job yang `target_date` = X, dengan filter yang sama dengan aktualnya
(tipe produk, season, line, kanal, ACCOUNT, SO, rep): `summary.kanban_plan`. Aktual tetap pcs yang
selesai di tahap terakhir (ST5). Kumulatif mulai dari target pertama, jadi selisih kumulatif sudah
memuat job yang lewat HARI tapi belum selesai.

Dipakai oleh `/api/v1/summary/daily` (bentuk respons tidak berubah) dan garis rencana di tab
Analisis dashboard laporan; Factory Live dan Excel Grid to PB membacanya lewat `/summary/daily`.
Karena target sekarang ikut kanal, `/summary/daily?channel=` membandingkan kanal dengan targetnya
sendiri.

## 3. Yang dihapus / tetap

- Dihapus: tabel `daily_plans`, `GET/PUT /api/admin/daily-plans`, bagian "Rencana selesai per hari"
  di Admin (halaman menjadi **Target**), rencana harian di data demo (job demo mendapat HARI).
- Tetap: **target per jam** per line dan proses (papan output per jam di andon), karena itu
  kapasitas, bukan target harian.
