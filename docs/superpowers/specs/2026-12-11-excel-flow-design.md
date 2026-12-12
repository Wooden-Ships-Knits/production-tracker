# Desain: aturan scan mengikuti alur Excel line

- Tanggal: 2026-12-11
- Keputusan user: "sesuaikan dengan flow excelnya". Dasarnya workbook line `Parwati 30 november 2026.xlsm`
  (macro MENU, sheet TRANSAKSI 1.753 baris 26–30 Nov, sheet `station`) dan backfill `sample_transaksi.csv`:
  dari 446 scan asli, 102 ditolak, dan 223 dari 273 SELESAI tidak punya MULAI.
- Mengubah: v2 spec §3 (qty per proses), aturan kiosk `finishWithoutStart` dan `missing` (Jam Mulai).

## Alur Excel (yang ditiru)

Sheet MENU, urutan tetap: ID NUMBER → PROCESS (kartu) → STATUS (MULAI/SELESAI) → CODE. CODE menambah satu baris
(qty = qty kanban, bisa diubah leader sebelum disimpan). Tidak ada pemeriksaan: SELESAI tanpa MULAI, scan
ganda, dan setiap bagian rajut (badan depan, badan belakang, lengan, kerah, ribs) tercatat sebagai baris
sendiri. Sheet `station`: Knitting (rincian: bagian), Stamp, Linking, Finishing (Embro), Repair/Service, Steam,
Repair, QC, ST5. Stamp adalah proses sendiri.

## 1. Bagian (lane) per proses

Kartu dengan `part` (RAJUT-BDN DPN = Knit, Badan depan; SWOTCH = Knit, Swatch; CUCI = Fin, Cuci) dihitung per
bagian. Kartu tanpa part (KNITTING, FINISHING) adalah bagian `''` (utuh).

- Tabel baru `part_progress (barcode, process_code, part, started_qty, finished_qty, first_at, last_at,
  last_finished_at)`, PK `(barcode, process_code, part)`, `part = ''` untuk kartu tanpa part.
- Batas qty di tahap selain tahap terakhir: per bagian. MULAI: `bagian.started + qty <= qty job`; SELESAI:
  `bagian.finished + qty <= qty job`. Bagian lain tidak pernah membuat scan ditolak. Qty default: MULAI = qty job −
  bagian.started; SELESAI = lot terbuka worker itu di bagian itu, kalau tidak ada qty job − bagian.finished.
- `process_progress` tahap itu (yang dibaca semua ringkasan) dihitung ulang dari bagiannya setiap scan:
  `started = max(bagian.started)`, `finished = max(bagian''.finished, min(bagian bernama.finished))`. Contoh:
  badan depan 2/2 + badan belakang 1/2 → Knit selesai 1 dari 2.
- Tahap terakhir (ST5, terima gudang) tidak berubah: per proses, tanpa bagian (koreksi penerimaan
  mengubah `process_progress` langsung).
- Data lama: migrasi mengisi `part_progress` dari `scan_events` yang ACCEPTED (bukan tahap terakhir; MULAI
  dengan peringatan RESUMED tidak menambah qty, jadi tidak dihitung; scan repair dan bagian yang kartunya
  sekarang proses lain, mis. FIN "Stamp" / "Att. header" lama, juga tidak). `process_progress` lama tidak diubah.
  Import status awal (`import_initial_status`) ikut mengisi bagian `''`.
- Lot kerja: SELESAI menutup lot terbuka worker itu di proses **dan bagian** yang sama (FIFO).
- Edit scan di Daftar Produksi (`app/scan_corrections.py`, migrasi `0020`) lewat bagian juga: pcs yang
  diambil kembali mengurangi bagian scan itu (proses + part) lalu tahapnya dihitung ulang dari bagiannya
  (`progress.take_from_lane`), pcs yang ditambah masuk ke bagian yang sama dengan batas per bagian
  (`scans.add_pieces`); jadi scan berikutnya yang menghitung ulang tahap tetap memuat editnya. Scan repair
  tidak mengubah pcs; SELESAI yang tidak menutup lot (tanpa MULAI) tidak membuka lot lain. Data lama:
  migrasi `0021` mengisi bagian dari qty scan setelah editnya.

## 2. SELESAI tanpa MULAI diterima

- Kiosk: `finishWithoutStart` bukan masalah lagi (tidak memblokir), tapi catatan di kotak scan:
  "Belum di-MULAI: menit kerja tidak dihitung". `missing` (Daftar Produksi) tidak meminta Jam Mulai lagi; leader
  tetap boleh mengisinya (CompleteSheet) supaya menit kerja dihitung.
- Server: SELESAI di tahap selain tahap terakhir yang qty-nya tidak tertutup lot terbuka dan tanpa `started_at`
  diterima dengan peringatan `NO_START` ("Tanpa MULAI: menit kerja tidak dihitung").

## 3. STAMP dan ATT. HEADER proses sendiri

- Kartu `STAMP` → proses STAMP, `ATT. HEADER` → proses ATTACH_HEADER (tanpa part). Swatch: tahap STAMP dan
  ATTACH HEADER terisi dari kartu yang ada di papan.
- Alur SWEATER mendapat tahap STAMP opsional setelah KNIT (urutan Excel: Knitting, Stamp, Linking). ATT. HEADER
  untuk sweater ditolak `NOT_IN_ROUTE` (header hanya swatch).
- `master_data.py` (database baru) dan migrasi `0021` (database lama) memberi hasil yang sama.

## 4. Kartu REPAIR dicatat, tidak menambah pcs

Kartu yang kodenya diawali `REPAIR` (REPAIR, REPAIR FINISHING, REPAIR/SERVICE, REPAIR RAJUT-…) adalah repair:
diterima di proses kartunya (harus ada di alur), qty per scan paling banyak qty job, MULAI membuka lot dan SELESAI
menutupnya (menit kerja tercatat), tapi tidak mengubah `part_progress` maupun `process_progress`. Peringatan
`REPAIR` ("Repair: dicatat, tidak menambah pcs"). Kiosk: sisa qty untuk kartu repair = qty job.

## 5. Kiosk dan API

`product_brief.steps[]` mendapat `parts: [{part, started_qty, finished_qty}]` (dari `part_progress`), dicerminkan
di `frontend/src/lib/api.ts`. `lib/slot.ts` `remainingQty` memakai bagian kartu yang di-scan (dan draft dengan
kartu yang bagiannya sama), kartu repair memakai qty job.

## 6. Laporan: output per worker dan Analisis

- Output per worker (`/laporan`, `app/worker_report.py`) mengikuti pivot Excel (Sum of QTY per WORKER × STATION ×
  STYLE): satu baris per worker × proses × bagian kartu × line, `part` null untuk kartu tanpa bagian, repair baris
  sendiri (`repair`). Label "KNIT · Badan depan" / "FINISHING · Repair" di tabel dan Excel. Menit kerja dari
  `work_lots` dengan pengelompokan yang sama. Total worker = jumlah barisnya (usaha, seperti Excel).
- Analisis (`app/analysis_report.py`): pcs per proses per hari (Tren output) dan pcs Per proses di tahap selain
  tahap terakhir adalah pcs garmen seperti `process_progress`: SELESAI tiap job diputar ulang per bagian menurut
  waktu (riwayat sebelum periode ikut, scan repair tidak), dan hari scan itu mendapat kenaikan
  `max(bagian '', min bagian bernama)` (paling banyak qty job). Kalau bagian baru masih di belakang (angkanya
  turun), tidak ada yang dikurangi; hari itu mendapat 0. Tahap terakhir tetap penerimaan dikurangi koreksi.
  Pcs per worker di Analisis tetap usaha (semua bagian), tanpa repair.
- Menit kerja / pcs di Analisis "Per proses" (2026-12-12) per pcs garmen: per job dan proses, detik semua lot
  (repair ikut) dibagi pcs garmen dari qty lot per bagian (`max(bagian '', min bagian bernama)`); badan depan 2
  dalam 30 menit + badan belakang 2 dalam 30 menit = 30 menit per sweater, bukan 15. Menit / pcs per worker tetap
  per pcs bagian (usaha).
- Catatan: tanpa daftar bagian per job, badan depan 2 saja sudah membuat Knit selesai 2 (`combine`); badan
  belakang 2 keesokan harinya tidak menambah apa-apa.

## Bagian apa yang dimiliki sebuah style (dicatat 2026-12-11, diputuskan 2026-12-12)

**Keputusan user 2026-12-12: cukup seperti Excel dulu.** Setiap bagian dicatat dan dijumlah sendiri (laporan
Output per worker per kartu, seperti pivot Excel); status Knit per job tetap perkiraan dari bagian yang sudah
di-scan. Daftar bagian per style bukan syarat untuk mengikuti Excel: itu peningkatan di atasnya, ditambahkan nanti
kalau status per job perlu lebih akurat (pilihan di bawah tetap berlaku untuk saat itu).

Sistem tidak tahu bagian rajut apa saja yang dimiliki sebuah style: kanban tidak mencatatnya, dan Excel juga
tidak (Excel hanya mencatat baris per kartu dan menjumlah qty di pivot; tidak ada status per job). Akibatnya Knit
"selesai" dihitung dari bagian yang **sudah di-scan** saja (§1):

- Style yang memang hanya punya badan depan dan style badan depan + belakang yang baru di-scan badan depannya
  terlihat sama: Knit selesai.
- Bagian yang di-scan belakangan dan masih kurang menurunkan Knit (badan depan 2/2, lalu badan belakang 1/2 → Knit
  1/2). Tren harian Analisis tidak menarik kembali angka yang sudah tercatat, jadi totalnya bisa lebih tinggi dari
  `process_progress` (log asli 26–30 Nov: Knit sweater 29 di tren, 21 di status job).
- Di log asli: CHRISTMAS TREE CREW CHUNKY 6 bagian, MERRY CREW 3, FULL OF HEART / SHAMROCK 2, DAISY ROLLNECK
  hanya badan depan (2 job: memang begitu, atau belakang belum?). Satu job CHRISTMAS TREE (sweater) di-scan
  dengan kartu SWOTCH (kartu swatch) dan kini dihitung sebagai bagian "Swatch".

Pilihan yang dibahas: (1) daftar bagian per style diisi manual (Pengaturan / kolom import kanban); (2) dipelajari
dari riwayat (bagian yang pernah di-scan di job lain dengan style yang sama dianggap wajib; job pertama style baru
tetap tidak tahu, salah kartu ikut dipelajari); (3) gabungan: dipelajari otomatis, admin bisa melihat dan
mengoreksi per style (saran). Perlu dicek juga: apakah line / PPIC punya daftar bagian per style (tech pack).
Terkait: kartu khusus swatch (SWOTCH) yang di-scan untuk sweater mungkin perlu ditolak seperti `CARD_WRONG_TYPE`.

## Belum (menunggu jawaban line)

- QTY 7 / 14 pada swatch 1 pcs (diubah leader di Excel): tetap ditolak `OVER_QTY`.
- QC FINAL dan LINKING yang tidak ada / jarang di Excel: alur tidak diubah.
