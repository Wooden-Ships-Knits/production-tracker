# Desain: performa worker

- Tanggal: 2026-12-12
- Keputusan user: pilihan "Ringkasan + riwayat": yang ditonjolkan berapa lama worker bekerja dan di proses apa.
  Semua isi laporan ini bisa di-export ke Excel (user, 2026-12-12).
- Mengubah: bagian "Output per worker" di `/laporan` tab Output per line menjadi **Performa worker**, lalu (user,
  2026-12-12) dipindah ke layar sendiri `/performa-worker` di sidebar, kelompok Laporan, dengan filter periode dan
  line yang sama. Tab Output per line (sejak 2026-12-11 di Laporan `/dashboard-laporan?view=output`, tanpa kartu
  angka) hanya berisi laporan worker itu, jadi tab itu dihapus: link lama `/laporan?tab=output` dan
  `/dashboard-laporan?view=output` membuka `/performa-worker` dengan periode dan line-nya. Baris per
  worker × proses · bagian (`app/worker_report.py`, `worker_output`) tetap sama.

## Masalah

Output per worker hanya satu baris per worker × proses · bagian: tidak terlihat total jam kerja seorang worker,
apa saja yang dia kerjakan, dan kapan. Di kebiasaan Excel line, kebanyakan SELESAI tanpa MULAI, jadi banyak pcs
tanpa waktu; laporan harus memperlihatkannya, bukan menyembunyikannya.

## 1. Ringkasan per worker

Satu baris per worker untuk periode dan line yang dipilih di `/laporan` (`workers` di `GET /api/v1/report/workers`):

- Worker: nama (nickname, kalau tidak ada nama) dan NIK.
- **Total jam kerja**: jumlah `work_seconds` lot yang dia buka dan selesai di periode (jeda pulang tidak dihitung,
  `app/worktime.py`), dalam jam dengan satu desimal ("14,5 jam"). Tampil paling besar.
- **Proses**: label proses · bagian yang dia kerjakan, urut seperti baris per proses ("KNIT · Badan depan,
  FINISHING"). Tebal.
- Pcs selesai (jumlah barisnya), dengan "x pcs tanpa MULAI" di bawahnya bila ada (`untimed_qty`, §3), dengan
  tanda ⚠ dan kata, bukan warna saja.
- Menit/pcs dan Pcs/jam hanya atas pcs yang punya waktu (`timed_qty`); "–" bila tidak ada.
- Hari kerja: tanggal pabrik dengan scan worker itu, untuk semua proses (bukan jumlah hari per baris).

Urut: jam kerja terbanyak dulu, lalu pcs selesai terbanyak.

## 2. Buka seorang worker

Nama worker adalah tombol (klik / Enter) yang membuka **pop-up di tengah layar** (user, 2026-12-12: tidak di dalam
tabel, supaya daftar worker yang panjang tidak perlu digulir jauh; Esc, ✕ atau klik di luar menutupnya). Isinya:

1. Baris per proses · bagian worker itu (kolom yang sudah ada: line, pcs mulai, pcs selesai, hari, jam kerja dua
   desimal, menit/pcs, pcs/jam; tanpa jumlah kanban, seperti Output per worker sejak 2026-12-11).
2. **Riwayat kerja**, dimuat saat dibuka (`GET /api/v1/report/workers/{badge}/log?from=&to=&line=`, akses dan
   filter sama dengan `/report/workers`), satu baris per sesi, sesi terbuka paling atas lalu yang terbaru:
   tanggal, proses · bagian (repair ditandai "Repair"), barang (style · warna · ukuran, barcode, SO), jam mulai,
   jam selesai, durasi (menit), pcs, menit/pcs. Jam selalu jam pabrik (Asia/Makassar), bukan zona browser.

Sesi (`worker_sessions`):

- `done`: lot yang selesai di periode (seperti jam kerja di ringkasan); tanggal = tanggal selesai. Lot yang dimulai
  di hari lain menulis tanggal mulainya ("6/12 09.00").
- `open`: lot yang dibuka di periode dan belum selesai; selesai "sedang dikerjakan", durasi "berjalan", dengan sisa
  pcs bila sebagian sudah selesai.
- `untimed`: SELESAI dengan peringatan `NO_START` (§3); mulai "–", durasi "– (tanpa MULAI)".

Line = line stasiun tempat scan (lot: stasiun yang membuka lot).

## 3. Pcs tanpa MULAI

SELESAI dengan `NO_START` punya pcs lebih banyak dari lot terbuka worker di lajur itu, jadi ia menutup semua lot
itu (`finished_at` = `scanned_at`-nya). Pcs tanpa waktu = qty scan − qty lot yang ditutup pada saat itu (worker,
barcode, proses dan bagian sama); hanya yang lebih dari 0 yang dicatat. Repair tanpa MULAI ikut, ditandai Repair.

## 4. Excel

Pakai export server yang sudah ada di bagian ini (`app/report_export.py`, header tebal abu-abu, header tetap,
tombol filter Excel; jam sebagai tanggal Excel dalam jam pabrik; menit sebagai angka supaya bisa dijumlah):

- `GET /api/v1/report/workers.xlsx` (`performa-worker-<tanggal>.xlsx`): sheet **Ringkasan** (NIK, worker, line,
  total jam kerja, proses, pcs selesai, pcs tanpa MULAI, menit/pcs, pcs/jam, hari kerja), **Per proses** (kolom
  lama) dan **Riwayat kerja** (semua sesi semua worker: worker, NIK, tanggal, line, proses · bagian, repair, style,
  warna, ukuran, barcode, SO, mulai, selesai, durasi (menit), pcs, menit/pcs, keterangan Selesai / Sedang
  dikerjakan / Tanpa MULAI; baris tanpa MULAI berwarna oranye muda dan tetap bertulisan).
- `GET /api/v1/report/workers/{badge}/log.xlsx` (`riwayat-kerja-<NIK>-<tanggal>.xlsx`): Riwayat kerja satu worker,
  tombol "Export Excel riwayat" di bagian yang dibuka.

## 5. Tes

`backend/tests/test_worker_performance.py` (ringkasan, sesi di dalam / di luar periode, lot terbuka, SELESAI tanpa
MULAI seluruhnya dan sebagian, repair, filter line, batas hari pabrik WITA, akses, isi Excel) dan
`frontend/src/test/workerPerformance.test.ts` (format jam, durasi, jam pabrik).
