# Desain: Performa produksi

Permintaan user (2026-12-18): laporan Production Performance: (1) daily output pabrik, per line, per
operator, per section, per periode (mingguan, bulanan, tahunan) dengan rentang; (2) efisiensi dengan
pembagian yang sama; (3) transfer / penerimaan output line per jam; (4) WIP pabrik dan per line; (5)
estimasi WIP selesai; (6) balance shipment pabrik dan per line. Rumus dari user ("RUMUS HITUNG LINE
PRODUKSI – CONTOH IMA"), tampilan mengacu ke dashboard infashion.pages.dev (Analisa Factory, Trend
Penerimaan ST5, Estimasi WIP Habis).

Tab di Laporan produksi (`/laporan-produksi?tab=output`, admin; permintaan user 2026-12-18, sebelumnya layar
sendiri `/performa-produksi`, yang sekarang dialihkan ke sana), `app/performance_report.py`, API
`/api/v1/performance…`, tab Output · Efisiensi · Transfer per jam · WIP & estimasi, setelah
Realtime dan Analisis. Tanpa migrasi: semua dibaca
dari data yang sudah ada; `planning_efficiency` (0,85) ada di `DEFAULT_SETTINGS` dan Pengaturan.

## 1. Section

Empat kelompok manpower Kapasitas line (`line_capacity_days`): Rajut (`mp_rajut`, proses KNIT), Linking
(`mp_linking`, LINKING), Finishing (`mp_finishing`, FIN), QC (`mp_qc_leader`, QC). Output section = pcs
garmen selesai di proses utamanya (diputar ulang per bagian seperti Analisis, `progress.garments`), di line
stasiun yang men-scan. EMBRO, STAMP, ATT. HEADER, QC FINAL tidak masuk section. Menit standar section =
jumlah kolom "... Minute" sheet MINUTE PRODUCE (`standard_minutes.process_minutes`) yang judulnya memuat
KNIT / RAJUT → Rajut, LINK → Linking, QC → QC, kolom lain → Finishing (`section_of_column`; pemetaan tampil di
tab Efisiensi). Produk dicocokkan seperti Kapasitas line: kode produk, lalu style.

## 2. Rumus

| Angka | Rumus |
|---|---|
| Menit standar diperoleh | Σ (pcs selesai × menit standar per pcs section) |
| Efisiensi section | menit standar section ÷ (MP section × jam × 60), hari yang Kapasitas line-nya diisi |
| Efisiensi line / pabrik | menit standar semua section di stasiun line ÷ (total MP × jam × 60) |
| Efisiensi operator | menit standar lot yang ia tutup ÷ menit lot (`work_lots.work_seconds`); satu bagian mendapat menit garmen ÷ jumlah bagian style di proses itu; repair: menit tanpa pcs |
| Produktivitas | good garment diterima ST5 ÷ jam-orang (MP × jam); per operator = pcs ÷ Σ MP per hari |
| Kapasitas section | MP × jam × 60 × efisiensi planning ÷ rata-rata menit/pcs campuran WIP line; line = section terlemah; pcs utuh |
| Estimasi WIP selesai | beban = Σ (WIP belum lewat section × menit section); jam = beban ÷ (MP × efisiensi planning × 60); hari kerja = jam section terlama ÷ jam line; tanggal dari hari ini, Minggu dilewati |

Efisiensi periode dihitung dari jumlah menit, bukan rata-rata persen. Hari tanpa MP tidak ikut efisiensi
dan produktivitas (kolom "Tanpa MP"); pcs tanpa menit standar tidak memberi menit (kolom "Pcs tanpa menit").
WIP tanpa menit memakai rata-rata menit section line itu (tertimbang pcs), seperti dashboard acuan; tanpa
menit sama sekali atau tanpa MP: "belum lengkap".

## 3. Tab

- **Output / Efisiensi**: Per Pabrik / Line / Section / Operator, Periode Harian / Mingguan (Senin) / Bulanan
  / Tahunan, rentang tanggal (harian ≤ 92 hari, lainnya ≤ 3 tahun), Line. Output pabrik dan line = good
  garment diterima ST5 per line kanban job, dikurangi koreksi (seperti laporan output).
- **Transfer per jam**: Kirim ke ST5 (line pengirim) dan diterima ST5 (line kanban job) per jam WITA, per line
  dan per hari.
- **WIP & estimasi**: WIP sekarang (mulai, belum diterima ST5) per line kanban, di tiap section, setelah QC;
  estimasi selesai dan kapasitas memakai Kapasitas line terakhir yang diisi.
- **Balance shipment** (dihapus, permintaan user 2026-12-24; layar Shipment `/shipment` yang menunjukkan apa yang
  dikirim): order dengan tanggal kirim (T, else K) di rentang, per line plan dan per tanggal: qty order, diterima
  (maks qty order), balance, terlambat (tanggal sebelum hari ini), packed.

Tidak ada kalender pabrik di sistem: estimasi hanya melewati hari Minggu.
