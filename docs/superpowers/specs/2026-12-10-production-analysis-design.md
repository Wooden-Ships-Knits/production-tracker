# Desain: Dashboard laporan, section 2 (Analisis)

- Tanggal: 2026-12-10
- Lanjutan dari `2026-12-10-production-report-design.md` (section 1). Tata letak dipilih user: **B**,
  tab halaman **Realtime | Analisis**, dan Analisis dibagi 4 sub-tab.
- Belum termasuk: pembagian biasa vs sample (sementara ACCOUNT kanban), export Excel (bagian B).

## 1. Filter

Periode (7 / 14 / 30 hari atau tanggal sendiri; default 14 hari, paling panjang 92), tipe produk
(Semua / per tipe), line, season, ACCOUNT. Hari = hari pabrik (`APP_TIMEZONE`). Line = line job di
kanban, seperti laporan output. Setiap sub-tab memuat datanya sendiri dan ikut ter-update lewat stream.

## 2. Sub-tab

| Sub-tab | Pertanyaan | Isi | Endpoint |
|---|---|---|---|
| Tren output | Berapa pcs selesai per proses per hari? ST5 sesuai rencana? | Tabel proses × hari (pcs SELESAI diterima; tahap terakhir dikurangi koreksi UNRECEIVE seperti `output_report`); garis kumulatif diterima vs rencana harian (`summary.daily_summary`, hanya bila satu tipe dipilih) | `/api/v1/analysis/output` |
| Kinerja proses | Proses mana yang paling makan waktu? | Menit kerja per pcs garmen (`work_lots` selesai dalam periode; per job dan proses: detik semua lot, repair ikut, dibagi pcs garmen yang lot-nya mencatat waktu, dihitung seperti `process_progress`: bagian utuh, kalau tidak bagian bernama yang paling lambat, paling banyak qty job; lot repair menambah detik tanpa pcs; job tanpa pcs garmen tidak ikut; dijumlah semua job; diubah 2026-12-12, sebelumnya per pcs bagian); median waktu tunggu sebelum proses (per job: scan pertama di tahap ini − SELESAI pertama di tahap wajib sebelumnya, minimal 0, untuk job yang mulai di tahap ini dalam periode); tabel per proses | `/api/v1/analysis/processes` |
| Barang, SO & tipe | Barang dan SO mana yang tertinggal? | Posisi saat ini (tanpa periode): per style (semua, urut pcs belum diterima terbanyak; dulu 15 teratas): belum mulai / di line / diterima; per tipe dan per ACCOUNT; setiap SO dengan pcs belum diterima, terbanyak dulu (dulu 10) + aktivitas pertama | `/api/v1/analysis/products` |
| Worker | Siapa mengerjakan apa sekarang, berapa hasilnya? | Lot terbuka sekarang (worker, proses, SO, produk, pcs terbuka, sejak, tertunda semalam); worker × proses (pcs SELESAI dalam periode); tabel per worker: pcs, lot selesai, jam kerja, menit per pcs (usaha: per pcs bagian yang di-scan, seperti pivot Excel) | `/api/v1/analysis/workers` |

Angka "belum mulai / di line / diterima" memakai `summary._cum_cte` (sama dengan section 1). Scan tanpa
ID karyawan (`/st5`) tidak masuk analisis worker.

## 3. Tampilan: tabel

> Diganti 2026-12-21: grafik di atas tabel, tabel tetap (`2026-12-21-analysis-charts-design.md`).

Semua panel berupa **tabel biasa** (keputusan user 2026-12-10, menggantikan rancangan awal dengan
grafik): proses × hari dengan baris dan kolom total, rencana vs diterima per hari (harian, kumulatif,
selisih kumulatif dengan tanda), tabel per proses, per style / tipe / ACCOUNT (target, belum mulai, di
line, diterima, % diterima), SO tertinggal, pekerjaan terbuka, worker × proses, dan per worker. Angka
rata kanan; selisih kurang dari rencana ditandai "!" dan warna, tidak hanya warna.
