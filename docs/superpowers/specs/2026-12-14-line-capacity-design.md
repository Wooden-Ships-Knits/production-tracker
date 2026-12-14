# Desain: Kapasitas line (sheet Menu)

- Tanggal: 2026-12-14
- Keputusan user: "tampilkan dan editable seperti di Excel dulu". Sumber: workbook ST5
  `Example - OutputFinalLine20260702.xlsm`, sheet **Menu** (actual vs capacity per line per hari), dengan
  sheet MINUTE PRODUCE, Manpower, Monhtly, Debt, Data HRD dan SOP.
- Bedanya dengan laporan lain: target kanban (HARI) menjawab "sesuai jadwal pesanan?"; kapasitas menjawab
  "dengan orang dan jam hari ini, line bekerja maksimal?". Actual-nya sama: diterima ST5 per line kanban.

## Data (migrasi 0024)

- `capacity_lines`: line sheet (VERA, IMA, PARWATI, RINCE, RUPI, SELMA, SRI, ASTIN, DEV; teks LINE kanban,
  juga line tanpa stasiun di sini), kode pendek (SV, SI, SP, SR1, SR2, SS1, SS2, SA) dan pembagi per line
  (NULL = pengaturan). Dari workbook: SELMA / SRI / ASTIN 190 (line) dan 180 (kelompok tambahan), DEV 212
  dan SAMPLE REP × 0,8.
- `line_capacity_days`: per tanggal pabrik × line, sel yang diketik (sel biru sheet; di layar kuning): SERVICE, RAJUT,
  LINKING, FINSHING, QC+LEADER, MP absence (MP yang membantu line lain atau Dev, SOP), Working Hour, NOT FULL
  TIME / FINISHING / SPECIAL PROJECT / SAMPLE REP-DEV (MP + jam), OUTPUT SAMPLE REP, QC SAMPLE DEV, dan debt
  yang diketik menimpa debt otomatis. Ditimpa seperti di sheet (bukan append-only); setiap tulis mencatat
  perubahan (`changes.record`).
- `line_hr_manpower`: Data HR, manpower HR per line dan proses (+ mechanic).
- `standard_minutes`: sheet MINUTE PRODUCE (kode produk, deskripsi, menit per proses, grand total), diganti
  setiap import.
- Pengaturan: `capacity_divisor` 212,5, `capacity_rep_divisor` 230, `capacity_qty_mp_divisor` 212,
  `capacity_qty_mp_factor` 0,9 (Pengaturan › Kapasitas line).

## Kolom dan rumus (sheet Menu, baris VERA = 8)

| Kolom | Isi |
|---|---|
| SERVICE, OUTPUT SAMPLE REP, QC SAMPLE DEV | diketik |
| SAMPLE, SY, WH0 (dan SWATCH) | otomatis: diterima ST5 hari itu per line kanban, bersih dari koreksi (`output_report`) |
| RAJUT, LINKING, FINSHING, QC+LEADER, MP absence, Working Hour | diketik |
| TOTAL MP | RAJUT + LINKING + FINSHING + QC+LEADER |
| AVAIL MINUTE | TOTAL MP × jam × 60 |
| TOTAL MINUTES | Σ pcs diterima × grand total menit style itu (MINUTE PRODUCE, dicocokkan lewat kode produk) |
| %EFICIENT | TOTAL MINUTES ÷ AVAIL MINUTE |
| CAPACITY | ROUNDUP(TOTAL MP × jam × 60) ÷ 212,5 + empat kapasitas tambahan − DEBT |
| ACTUAL OUTPUT | SERVICE + SY + WH0 + SAMPLE + SWATCH + OUTPUT SAMPLE REP |
| VARIANCE | ACTUAL − CAPACITY |
| PERCENTAGE | ACTUAL ÷ CAPACITY |
| Total MP / Qty as per MP | semua MP (dengan tambahan); (Total MP × jam × 60) ÷ 212 × 0,9 |
| Kapasitas tambahan | NOT FULL TIME, FINISHING, SPECIAL PROJECT: ROUNDUP(MP × jam × 60) ÷ 212,5; SAMPLE REP/DEV ÷ 230 |
| DEBT | otomatis: VARIANCE laporan sebelumnya dari line itu, tanpa debt-nya sendiri (SOP: "kolom debt harus sama dengan variance yang ada di report terakhir"; sheet Monhtly); bisa diketik menimpa |

Kekurangan kemarin (variance negatif) menaikkan kapasitas hari ini. Line tanpa manpower atau jam di hari itu
"belum diisi": kapasitasnya "–", bukan 0. Pcs yang diterima tanpa menit standar ditampilkan jumlahnya, tidak
disembunyikan.

## Tampilan

- **Laporan Line** (`/kapasitas-line`, dulu bernama Kapasitas line; layar sendiri di menu kelompok Laporan sejak user
  2026-12-14; link lama `/laporan?tab=kapasitas` diarahkan ke sini), satu tanggal: angka Actual / Kapasitas / Variance
  semua line di atas. Tabel sheet Menu per line (dengan "Isi di Kanban", Export Excel dan Export bulan ini) tidak lagi
  tampil di layar ini (user 2026-12-14). Export Excel hari itu (sheet Menu, Manpower dan Data HR) ada lagi di kanan
  baris tanggal (user 2026-12-14), sama dengan tombol di halaman Kanban. Data HR dan QC samples diketik di sini (user 2026-12-14).
  NOT FULL TIME, FINISHING, SPECIAL PROJECT dan SAMPLE REP/DEV adalah empat tabel sendiri di bawahnya (Line, MP
  tersedia, Jam kerja, Kapasitas), seperti di sheet (user, 2026-12-14); kapasitasnya ditambahkan ke kapasitas line.
  MP dan jamnya diketik di halaman Kanban, di bawah tabel utama, dan juga di tabel-tabel ini di `/kapasitas-line`
  (admin dan gudang; user 2026-12-14).
- **Mengisi** (user 2026-12-14; sempat berupa pop-up, lalu container yang bisa dilipat di atas daftar): tab
  **Kapasitas line** di halaman Kanban, di samping tab **Data Barang** (daftar job, dulu "Target hari ini"; tab yang
  terbuka pertama). Tanggal dan line mengikuti filter halaman (`/hari-ini?tab=kapasitas&day=<tanggal>`).
  Admin dan gudang semua line, leader hanya baris line-nya sendiri tanpa TOTAL. Supaya tidak dobel dengan `/kapasitas-line`
  (user 2026-12-14), isinya hanya yang diketik ditambah Total MP dan Kapasitas sebagai pengecek (`fillColumns`), dan link ke
  hasil lengkapnya; leader tidak bisa membuka `/kapasitas-line`, jadi Actual dan Variance tetap ada untuk mereka. Tanpa Data HR
  dan QC samples. Kolomnya menyempit sampai muat di layar laptop (1366 px) tanpa scroll ke samping. Sel input **kuning** (user, 2026-12-14) bisa diedit di tempat (klik atau Enter, Enter / Tab / panah pindah, simpan saat keluar sel, status simpan / gagal per sel);
  kolom otomatis dan rumus abu-abu, hanya baca; "Salin dari hari sebelumnya" dan di kirinya Export Excel
  (file hari itu dari server: sheet Menu, Manpower dan Data HR, semua line; user 2026-12-14).
  Untuk satu line (leader, atau filter Line dipilih) tidak ada scroll ke samping (user 2026-12-14): grup kolom
  jadi blok yang lanjut ke baris berikutnya kalau layar tidak cukup, dan Enter pindah ke sel berikutnya. Leader tidak melihat nama line, kode dan "Belum diisi" di atas blok
  (user 2026-12-14). Semua
  line sekaligus tetap tabel seperti sheet, Enter turun ke line berikutnya. Di `/kapasitas-line`: angka
  Actual / Capacity / Variance di atas, empat tabel kelompok tambahan, tabel Data HR, QC samples,
  pembagi per line dan import MINUTE PRODUCE (admin). Debt menyebut asalnya ("dari variance …") atau "diubah manual".
- **Rekap bulanan**: kapasitas, actual dan variance per line per bulan (sheet Monhtly).
- **/st5**: Actual / Capacity / Variance hari ini, tanda kapasitas per line di grafik "Output ST5 hari ini",
  dan link "Isi manpower" ke halaman Kanban.
- Yang boleh mengedit: admin dan akun gudang semua line, leader line hanya line-nya sendiri (user 2026-12-14),
  termasuk "Salin dari hari sebelumnya"; dijaga di server. Data HR: admin dan gudang. Pembagi per line dan import menit:
  admin. Melihat: yang membuka /laporan.

## API

- Baca: `GET /api/v1/report/capacity?date=`, `/report/capacity/monthly?year=`, `/report/capacity.xlsx?from=&to=`.
- Tulis (session, admin + gudang, leader untuk line-nya; CSRF): `PUT /api/capacity/days/{day}/{line}`, `POST
  /api/capacity/days/{day}/copy-previous`, `PUT /api/capacity/hr/{line}`; admin: `PATCH
  /api/capacity/lines/{line}`, `POST/GET /api/admin/import/standard-minutes`.

## Pertanyaan terbuka (perilaku sheet dipakai dulu)

- Arti 212,5 dan 230 (dianggap menit standar per pcs), dan kenapa SELMA / SRI / ASTIN / DEV berbeda.
- SOP: "line SRI kurangi yang ada di tanda kurung, line VERA jangan dikurangi": belum diterapkan.
- Sumber angka SERVICE, OUTPUT SAMPLE REP dan QC SAMPLE DEV (diketik).
- Varian LINE kanban di luar sembilan line ("PARWATI - SRI", "PARWATI (1LINE)", "RINCE, RUPI"): penerimaannya
  tetap di bawah teks line kanban-nya dan tampil di "Diterima dari line di luar daftar".
