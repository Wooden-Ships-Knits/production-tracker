# Brief: Sistem Tracking Produksi Realtime (Fase 1 – berbasis website)

## Konteks
Pabrik garmen (sweater rajut wanita). Saat ini setiap produk punya barcode yang sudah di-generate.
Di production line, operator men-scan barcode dengan scanner USB tipe kasir (mode HID/keyboard),
datanya masuk ke Excel secara offline, lalu disalin manual ke spreadsheet untuk dashboard.
Tujuan: ganti Excel dengan aplikasi web supaya setiap scan langsung masuk database dan tampil
di dashboard secara realtime.

Status proses per produk: MULAI → (proses tengah: KNIT, FIN, EMBRO, dll.) → SELESAI.
Ada banyak stasiun; tiap stasiun punya scanner sendiri dan mewakili satu proses di satu line.

## Arsitektur Fase 1
Scanner (HID) → PC/tablet stasiun, browser mode kiosk membuka halaman scan
→ HTTP POST /api/scans → API server → PostgreSQL → realtime push (Postgres LISTEN/NOTIFY → SSE
atau WebSocket) → halaman dashboard.

Fase berikutnya (JANGAN dibangun sekarang, tapi desain harus siap): edge box (Raspberry Pi) per
stasiun yang mengirim payload yang sama lewat MQTT, lalu lapisan AI (deteksi WIP macet, throughput
turun, prediksi selesai PO, alert ke WhatsApp). Karena itu kontrak API dan tabel event harus netral
terhadap jenis device.

## Keputusan terbuka – TANYAKAN ke saya sebelum mulai coding
1. Barcode per pcs atau per bundle (bundle ticket)? Kalau bundle, perlu kolom qty.
2. Daftar proses lengkap dan urutannya, serta proses mana yang opsional (mis. EMBRO).
3. Jumlah line dan stasiun.
4. Hosting: cloud (VPS/Supabase, kalau internet pabrik stabil) atau server lokal di LAN pabrik.
5. Apakah operator perlu login (scan barcode ID card) atau cukup identitas stasiun.
6. Format barcode (panjang/pola) untuk validasi di sisi klien.

## Stack default (boleh usulkan alternatif dengan alasan)
- Backend: Node.js + TypeScript (Fastify), PostgreSQL, realtime via SSE dari LISTEN/NOTIFY
- Frontend: React + Vite (halaman scan, dashboard, admin)
- Deploy: Docker Compose (api, db, web) agar bisa jalan di VPS maupun server lokal
- HTTPS wajib (dibutuhkan service worker/PWA); siapkan cara untuk sertifikat LAN

## Data model (minimal)
- processes(code PK, name, sequence, is_optional)
- lines(id, name)
- stations(id, line_id, process_code, name, device_token, last_seen_at)
- products(barcode PK, style, size, color, po_number, qty, created_at) – diisi via import CSV
- operators(id, badge_code, name) – jika login operator dipakai
- scan_events(scan_id UUID PK, barcode, station_id, process_code, operator_id NULL,
  scanned_at [waktu di device], received_at [waktu server], status ACCEPTED/REJECTED, reject_reason)
  → append-only, tidak pernah di-update
- product_status(barcode PK, current_process, last_station_id, updated_at) – status terkini,
  di-upsert dalam transaksi yang sama dengan insert event

## API
- POST /api/scans  body: {scan_id, barcode, station_id, operator_id?, scanned_at}
  → respons: {result: "OK" | "REJECTED", reason?, product: {style, size, color, current_process}}
  Idempoten: scan_id yang sama dikirim ulang mengembalikan hasil yang sama, tidak membuat event baru.
- GET /api/stream – SSE untuk dashboard (event scan baru + heartbeat stasiun)
- GET /api/dashboard/summary – WIP per proses per line, output per jam vs target, status stasiun
- POST /api/stations/:id/heartbeat – dipanggil halaman scan tiap 30 detik
- Admin: CRUD lines/stations/processes, import CSV products, generate device_token per stasiun

## Aturan validasi (di server, bukan hanya di klien)
1. Barcode harus ada di tabel products.
2. Urutan proses harus benar sesuai sequence; proses opsional boleh dilewati.
3. Tidak boleh scan proses yang sama dua kali untuk barcode yang sama (kecuali dikonfigurasi).
4. Debounce: scan identik dari stasiun yang sama dalam < 5 detik diabaikan.
5. Semua scan (termasuk yang ditolak) dicatat ke scan_events beserta alasannya.

## Halaman scan stasiun (requirement penting)
- Tangkap input scanner dengan listener keydown global di document (bukan bergantung pada fokus
  input). Bedakan scanner dari ketikan manusia dengan jeda antar karakter (< ~50 ms); scan selesai
  saat Enter. Pastikan tidak memunculkan keyboard virtual di tablet Android.
- Identitas stasiun di-setup sekali oleh admin (pairing dengan device_token), disimpan di browser,
  dan selalu tampil besar di header (mis. "LINE 2 – KNIT").
- Feedback besar: layar penuh hijau + bunyi untuk OK; merah + bunyi berbeda + alasan untuk REJECTED.
  Tampilkan detail produk (style/size/color) dan 10 scan terakhir.
- Offline-first: setiap scan diberi scan_id (UUID) di klien, disimpan dulu ke IndexedDB, lalu dikirim.
  Retry otomatis dengan backoff. Tampilkan indikator koneksi dan "N scan menunggu terkirim".
- Kirim heartbeat setiap 30 detik.
- Dokumentasikan setup kiosk: Chrome --kiosk, nonaktifkan sleep/screensaver, autostart saat boot.

## Dashboard (realtime, cocok juga untuk TV andon)
- WIP per proses per line
- Output per jam vs target per line
- Proses bottleneck (WIP tertinggi / durasi rata-rata terlama)
- Feed scan terbaru
- Status stasiun online/offline dari heartbeat (offline jika > 2 menit tidak ada heartbeat)
- Update via SSE tanpa refresh halaman; target latensi scan → dashboard < 1 detik

## Non-goals fase 1
MQTT, edge box/Raspberry Pi, lapisan AI, integrasi WhatsApp, sinkronisasi ke cloud.

## Urutan kerja
1. Konfirmasi keputusan terbuka di atas.
2. Skema database + migrasi + seed (proses, 1 line, beberapa stasiun, produk dummy).
3. POST /api/scans lengkap dengan validasi, idempotensi, dan test-nya.
4. Halaman scan stasiun (termasuk antrean offline).
5. SSE + dashboard.
6. Halaman admin + import CSV produk.
7. Docker Compose + README (cara deploy, setup kiosk, cara pilot).

## Kriteria selesai
- Scan di stasiun muncul di dashboard < 1 detik.
- Memutus jaringan 5 menit lalu menyambung lagi: tidak ada scan hilang dan tidak ada duplikat.
- Scan dengan urutan proses salah ditolak dengan alasan yang jelas.
- Siap pilot di 1 line, berjalan paralel dengan Excel selama 1–2 minggu.