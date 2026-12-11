# Desain v2: alur scan hasil diskusi (qty, konfirmasi leader, jeda malam, laporan gudang)

- Tanggal: 2026-12-07
- Mengubah: `2026-12-07-production-tracker-design.md` (bagian yang tidak disebut di sini tetap berlaku)
- Sumber: alur hasil diskusi + jawaban: konfirmasi di layar stasiun tanpa NIK, bagian rajut hanya
  dicatat, jam kerja fleksibel, laporan akhir berupa dashboard (SY vs Wholesale, per line, dll.)

## 1. Alur

Kanban (sheet DATABARANG: barang turun ke produksi + line) → barcode tercetak → worker scan:

1. **NIK** (sekali, tetap tersimpan sampai ganti orang atau scan kartu PULANG/`CMD-LOGOUT`).
2. **Barcode produk** → layar menampilkan produk dan progres per proses (mis. `KNIT 8/8, FIN 4/8`).
3. **Kartu MULAI / SELESAI** (kartu fisik yang sudah ada).
4. **Kartu proses** (mis. `RAJUT-BDN DPN`), untuk MULAI dan SELESAI.
   *Diubah 2026-12-08:* produk, aksi dan proses selalu di-scan, setiap kali dan di setiap stasiun
   (ST5 juga). Proses tidak lagi diambil dari pekerjaan terbuka atau proses bawaan stasiun, dan aksi
   serta kartu tidak terbawa ke barcode berikutnya.
5. **Qty** yang diambil/diselesaikan: numpad, terisi otomatis dengan sisa.
6. Masuk **daftar belum dikonfirmasi** di stasiun. **Line leader** menekan Konfirmasi di layar
   stasiun (tanpa NIK), bisa ubah qty atau hapus baris. Baru setelah itu data dikirim dan disimpan.

Urutan scan bebas (layar memandu barcode → kartu proses → MULAI/SELESAI): setiap scan dikenali dari isinya (NIK = 1–6 digit, barcode produk diawali angka,
MULAI/SELESAI, kartu proses = teks yang terdaftar). Stasiun gudang (ST5): barcode, kartu SELESAI,
kartu `GUDANG`, qty.

## 2. Kartu proses

Tabel `process_cards`: kode kartu (dinormalkan: huruf besar, spasi di sekitar `-` dibuang, titik di
ujung dibuang) → proses STATUS Persection + **bagian** (opsional). Bagian rajut hanya dicatat.
Seed dari nama di log Excel dan sheet station:

| Kartu | Proses | Bagian |
|---|---|---|
| RAJUT-BDN DPN, RAJUT-BADAN DEPAN | KNIT | Badan depan |
| RAJUT-BDN BLKNG, RAJUT-BADAN BELAKANG | KNIT | Badan belakang |
| RAJUT-LENGAN | KNIT | Lengan |
| RAJUT-KERAH | KNIT | Kerah |
| RAJUT-RIBS, RAJUT-RIBS BDN DPN, RAJUT-RIBS BDN BLKNG | KNIT | Ribs |
| RAJUT-KANTONG | KNIT | Kantong |
| SWOTCH, SWATCH | KNIT | Swatch |
| LINKING | LINKING | |
| FINISHING, STEAM, REPAIR | FIN | (Steam / Repair) |
| EMBRO, EMBRO SWOOT | EMBRO | |
| QC | QC | |
| QC FINAL | QC_FINAL | |
| ST5, GUDANG | ST5 | |

Admin bisa menambah/mengubah kartu. Kartu yang tidak terdaftar ditolak dengan pesan yang jelas.

## 3. Status berbasis qty

Satu barcode = satu baris kanban dengan `qty` (mis. 8). Status disimpan **per proses**:
`process_progress(barcode, process, started_qty, finished_qty)`, diperbarui dalam transaksi yang sama
dengan event. Barcode yang sama boleh di-scan berkali-kali selama total per proses ≤ qty.

Aturan per scan (selain format, debounce, barcode/UPC, alur seperti sebelumnya):

| Kode | Kondisi | Pesan |
|---|---|---|
| `UNKNOWN_CARD` | kartu proses tidak terdaftar | Kartu proses X tidak dikenal |
| `NEED_PROCESS` | scan tanpa kartu proses (MULAI maupun SELESAI) | Scan kartu proses dulu |
| `BAD_QTY` | qty < 1 | Qty harus 1 atau lebih |
| `OVER_QTY` | MULAI: mulai(P)+qty > qty barcode; SELESAI: selesai(P)+qty > qty barcode | Melebihi qty: sudah 6 dari 8, sisa 2 |
| `NOT_IN_ROUTE` | proses tidak ada di alur tipe produk | (tetap) |

- Melompati tahap wajib (qty yang dimulai di P lebih besar dari yang sudah selesai di tahap wajib
  sebelumnya) → `warn`: diterima + `SKIPPED_STEPS`; `strict`: ditolak `PREVIOUS_NOT_DONE`.
- SELESAI tanpa MULAI tetap boleh.
- `ALREADY_STARTED`/`ALREADY_DONE`/`BACKWARD` lama digantikan oleh batas qty (`OVER_QTY`).
- **Pemenuhan bertahap** (mis. ST5 menerima 2, lalu 4, lalu 2): masing-masing diterima, tampil
  `2/8`, `6/8`, `8/8`. Selama belum penuh ditandai kuning "belum lengkap" di stasiun, dashboard dan
  laporan. *Diubah 2026-12-09:* penerimaan kedua dst. di ST5 ditahan sampai operator ST5 menerima
  atau membuangnya, lihat `2026-12-09-st5-flag-design.md`.

Ringkasan (pcs, per produk dengan qty Q):
- `reached(S)` = min(Q, maks mulai/selesai di S atau tahap setelahnya)
- `done(S)` = min(Q, maks(selesai(S), mulai/selesai di tahap setelah S))
- queue = Q − reached(tahap wajib pertama); wip = Q − queue; qc_final = reached(QC FINAL);
  done = selesai di tahap terakhir (ST5); funnel per tahap memakai `done(S)`.
- WIP andon (produk yang sudah mulai): dikerjakan(P) = mulai(P) − selesai(P) (≥ 0);
  antre(P) = done(tahap wajib sebelumnya) − reached(P) (≥ 0; tahap pertama: Q − reached).

## 4. Pekerjaan worker dan jeda malam (jam fleksibel)

Setiap MULAI membuat **lot kerja** milik worker: `work_lots(barcode, proses, bagian, worker, qty,
qty_terbuka, mulai, selesai)`. SELESAI menutup lot worker itu untuk barcode+proses (FIFO).

Jam pulang fleksibel, jadi jeda tidak diambil dari jadwal tetapi dari **aktivitas worker**:
- Stasiun mengirim event `LOGIN` saat NIK di-scan dan `LOGOUT` saat kartu PULANG/`CMD-LOGOUT`
  atau ganti operator. Saat tanggal berganti, stasiun otomatis meminta NIK lagi.
- **Jeda** = setiap celah di antara dua aktivitas worker yang berbeda tanggal (aktivitas terakhir
  hari itu, LOGOUT bila ada, sampai aktivitas pertama hari berikutnya, biasanya LOGIN).
- **Durasi kerja lot** = selesai − mulai − jeda di dalamnya.
- **Lanjutan otomatis**: saat worker login, stasiun menampilkan lot miliknya yang masih terbuka
  dari hari sebelumnya ("Lanjutan dari kemarin, dijeda 16.40–07.05"). Scan MULAI ulang untuk lot
  itu dicatat sebagai lanjutan (`RESUMED`), bukan pekerjaan baru dan bukan scan ganda.

## 5. Konfirmasi leader

Scan worker disimpan dulu di perangkat stasiun sebagai **draft** (IndexedDB), seperti sheet MENU di
Excel. Draft tampil di **Daftar Produksi** di bawah kotak scan: leader cek, ubah qty, hapus, lalu
menekan **Konfirmasi (N)** di daftar itu; satu pop-up bertanya sekali lagi ("Ya, konfirmasi" /
Batal), lalu semua draft dikonfirmasi sekaligus.
Baris terkonfirmasi tetap tampil hari itu dengan tandanya; scan berikutnya untuk job yang sama
(misalnya SELESAI setelah MULAI) adalah draft baru yang dikonfirmasi lagi. Draft tanpa SO, atau
SELESAI tanpa Jam Mulai, ditahan: leader mengisi SO / Jam Mulai dulu ("Lengkapi data dulu"). Nilai
itu dikirim bersama scan (`so_number`, `started_at`), disimpan di `detail` scan itu saja (data
produk tidak berubah); `started_at` membuat lot tertutup untuk pcs yang tidak tertutup MULAI, jadi
waktu kerjanya terhitung. `started_at` setelah Jam Selesai ditolak (`START_AFTER_FINISH`). Draft terkonfirmasi masuk outbox yang sama (offline-first, idempoten) lalu ke
`POST /api/scans`. Jadi `scan_events` hanya berisi data yang sudah dikonfirmasi; `confirmed_at`
dicatat. Jumlah draft per stasiun dikirim lewat heartbeat dan tampil di dashboard sebagai
"N belum dikonfirmasi".

Untuk umpan balik saat scan (sebelum konfirmasi), stasiun memanggil
`GET /api/station/products/{barcode}`: produk, alur, progres per proses, lot terbuka.

## 6. Laporan gudang (dashboard)

Halaman `/laporan` + `GET /api/v1/report/st5?from&to&channel&line&season`:
- Kanal dari kolom ACCOUNT kanban: `SY` → SY; `WH0`, `SAMPLE WH0` → Wholesale; lainnya
  (mis. PHOTOSHOOT) tampil apa adanya.
- Angka: pcs diterima gudang di periode, pcs kanban, % terpenuhi, barcode lengkap vs belum lengkap.
- Per kanal (SY vs Wholesale), per line, per koleksi, per hari (diterima per hari).
- Daftar **belum lengkap** (0 < diterima < qty): SO, style, warna, ukuran, line, `4/8`,
  terakhir diterima.

## 7. Perubahan data

- `products`: + `account`, `channel`, `kanban_date`, `note` (kolom STOCK?).
- `stations`: `process_code` jadi opsional (proses stasiun; sejak 2026-12-08 tidak lagi mengisi
  proses scan) + `default_action` (mis. ST5 = hanya SELESAI; membatasi, tidak mengisi).
- Baru: `process_cards`, `process_progress`, `work_lots`, `operator_events` (append-only).
- `scan_events`: + `part`, `lot_id`, `confirmed_at`; `qty` = qty yang di-scan.
- `product_status` dihapus (digantikan `process_progress`).
- API scan: `{scan_id, barcode, station_id, action, qty, process_card?, process_code?,
  scanned_at, confirmed_at, operator_badge}`.

## 8. Di luar cakupan v2

Identitas leader saat konfirmasi (sesuai jawaban: tanpa NIK), sub-alur per bagian rajut, cetak
barcode kanban (tetap di sticker-generator), ekspor Excel laporan.

## 9. Catatan implementasi

- *Sejak 2026-12-08:* setiap scan dimulai kosong; aksi dan kartu proses **tidak** terbawa ke barcode
  berikutnya. Kartu yang di-scan sebelum barcode tetap milik scan itu (urutan bebas).
- Scan barcode berikutnya **menambahkan scan sebelumnya ke daftar** bila sudah lengkap; scan yang
  belum lengkap dibuang dengan pesan. Hal yang sama saat scan NIK lain, PULANG, atau Konfirmasi.
- Kiosk memeriksa sisa qty sendiri (`frontend/src/lib/slot.ts`: progres saat barcode di-scan dikurangi
  draft yang belum dikonfirmasi), jadi `OVER_QTY` biasanya sudah terlihat sebelum leader menyimpan.
  Saat offline qty boleh kosong: server memakai sisa.
- Pop-up "Informasi" (pekerjaan lanjutan dari kemarin) memakai jawaban event LOGIN: lot terbuka yang dimulai sebelum hari ini,
  dengan `paused_since` = aktivitas terakhir worker sebelum hari ini.
- Scanner: semburan tombol < 50 ms dihitung scan berapa pun panjangnya (NIK bisa 2 digit, mis. 16).
- **Tanpa kode pairing** (permintaan 2026-12-08): `/scan` menampilkan daftar stasiun aktif
  (`GET /api/stations/choices`), perangkat memilih satu (`POST /api/stations/{id}/claim`) dan
  mendapat token perangkat seperti sebelumnya. **Banyak perangkat per stasiun** (permintaan
  2026-12-09, migrasi 0007 `station_devices`): setiap perangkat yang memilih stasiun mendapat token
  sendiri, tidak ada yang mencabut perangkat lain, dan semuanya bisa scan bersamaan (scan tetap
  dikunci per barcode). Ganti stasiun melepas token perangkat itu (`POST /api/station/release`);
  Admin "Cabut perangkat" mencabut semua perangkat stasiun. Dashboard menggabungkan perangkat
  online (karyawan dan antrean dijumlah). HP di `/hp` memilih komputer ("Komputer N"; nomor ini tidak lagi tampil di header layar scan)
  bila stasiun dibuka di beberapa komputer, supaya satu kode tidak diproses dua kali. Batas keamanannya jaringan
  pabrik: siapa pun yang bisa membuka `/scan` bisa memilih stasiun, tetapi setiap scan tetap butuh
  NIK dan konfirmasi leader. Kolom `pairing_code` dihapus (migrasi 0004).
