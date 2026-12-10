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
| Tren output | Berapa pcs selesai per proses per hari? ST5 sesuai rencana? | Heatmap proses × hari (pcs SELESAI diterima; tahap terakhir dikurangi koreksi UNRECEIVE seperti `output_report`); garis kumulatif diterima vs rencana harian (`summary.daily_summary`, hanya bila satu tipe dipilih) | `/api/v1/analysis/output` |
| Kinerja proses | Proses mana yang paling makan waktu? | Bar menit kerja per pcs (`work_lots` selesai dalam periode: jumlah `work_seconds` / jumlah qty); median waktu tunggu sebelum proses (per job: scan pertama di tahap ini − SELESAI pertama di tahap wajib sebelumnya, minimal 0, untuk job yang mulai di tahap ini dalam periode); tabel per proses | `/api/v1/analysis/processes` |
| Barang, SO & tipe | Barang dan SO mana yang tertinggal? | Posisi saat ini (tanpa periode): bar bertumpuk per style (15 teratas menurut pcs belum diterima): belum mulai / di line / diterima; bar 100% per tipe dan per ACCOUNT; 10 SO dengan pcs belum diterima terbanyak + aktivitas pertama | `/api/v1/analysis/products` |
| Worker | Siapa mengerjakan apa sekarang, berapa hasilnya? | Lot terbuka sekarang (worker, proses, SO, produk, pcs terbuka, sejak, tertunda semalam); heatmap worker × proses (pcs SELESAI dalam periode); tabel per worker: pcs, lot selesai, jam kerja, menit per pcs | `/api/v1/analysis/workers` |

Angka "belum mulai / di line / diterima" memakai `summary._cum_cte` (sama dengan section 1). Scan tanpa
ID karyawan (`/st5`) tidak masuk analisis worker.

## 3. Grafik

SVG buatan sendiri (seperti `/laporan`), mengikuti skill dataviz: satu sumbu, gradasi satu warna untuk
besaran (heatmap, bar), tiga gradasi berurutan untuk belum mulai / di line / diterima, tooltip saat
hover, legenda + label teks, angka di sel heatmap (sekaligus tampilan tabel).
