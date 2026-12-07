# Production Tracker

Pengganti macro scan Excel (file kerja line, mis. `Parwati 30 november 2026.xlsm`): setiap scan
langsung masuk database, tampil di dashboard line dalam < 1 detik, dan ringkasan rep sample (seperti
tab "Grid to PB" di Google Sheet F27) bisa diambil dashboard lain lewat API.

- **Stasiun scan** `/scan`: scanner USB mode keyboard, mode MULAI/SELESAI, tetap jalan saat offline.
- **Dashboard line** `/dashboard?line=PARWATI`: untuk TV, update realtime.
- **Admin** `/admin`: stasiun dan pairing, alur proses, import produk dari Excel, target, API key.
- **API** `/api/v1/*` untuk dashboard lain; dokumentasi di `/api/docs`.

Desain dan aturan lengkap: `docs/superpowers/specs/2026-12-07-production-tracker-design.md`.

## Menjalankan di komputer sendiri

Butuh Docker.

```bash
make up        # db + backend + frontend (nginx) di http://localhost:8098
make seed      # data demo: 200 produk F27, operator 1001-1010, scan contoh; mencetak 1 API key
```

Buka `http://localhost:8098/admin` (password `ADMIN_PASSWORD` di `.env`, dibuat dari `.env.example`
saat `make` pertama kali). Ganti `ADMIN_PASSWORD` dan `SESSION_SECRET` sebelum dipakai sungguhan.

Mode pengembangan dengan hot reload: `make dev` (Vite di :5190, API di :8040).

## Pilot di line PARWATI

1. **Produk dan operator**: Admin > Produk dan import > upload file kerja `.xlsm` line. Sheet
   `DATABARANG` menjadi produk (barcode = GENERATE CODE, kode `SWATCH…` menjadi hanging swatch,
   Product Family `F27 - LUXE` menjadi season F27 koleksi LUXE); sheet `EMPLOYE` menjadi operator.
   Isi "Hanya Product Family" dengan `F27` untuk rep sample saja.
2. **Rep per SO** (opsional, untuk ringkasan per rep): upload CSV `so_number,rep_name`.
3. **Produk yang sudah di tengah proses**: upload CSV `barcode,process_code,action` di "Status awal",
   supaya tidak terhitung antre.
4. **Stasiun**: siapkan perangkat sesuai `deploy/kiosk-setup.md`, lalu pairing dari Admin > Stasiun.
5. **Kartu perintah**: cetak dari Admin > Kartu perintah dan tempel di tiap stasiun.
6. **Target**: Admin > Target dan rencana (target per jam per proses, rencana selesai per hari).
7. Jalankan paralel dengan Excel 1–2 minggu. Mode urutan "Terima dengan catatan" (default) mencatat
   tahap yang terlewat tanpa menolak scan; ganti ke "Tolak" di Pengaturan setelah semua stasiun ikut.

Alur proses mengikuti dropdown STATUS Persection:

- **Sweater**: KNIT, LINKING, FIN, EMBRO (boleh dilewati), QC, QC FINAL, ST5.
- **Hanging swatch**: Created Header, Print Header, Header Received (tahap PPIC, boleh dilewati),
  Knit, Attach Header, EMBRO (boleh dilewati), QC Final, Done.

Stasiun FINISHING mencatat FIN untuk sweater dan Attach Header untuk swatch. Semua bisa diubah di
Admin > Alur proses.

## API untuk dashboard lain

Buat key di Admin > API key (satu key per dashboard, ditampilkan sekali). Kirim di header `X-API-Key`.
Kalau dashboard membaca dari browser di domain lain, tambahkan origin-nya ke `CORS_ORIGINS` di `.env`.

```bash
KEY=ptk_...
BASE=https://tracker.pt-infashion.com
# Sweater per koleksi: TOTAL / QUEUE / WIP / QC FINAL / DONE (ST5) / NOT DONE / %
curl -H "X-API-Key: $KEY" "$BASE/api/v1/summary/collections?product_type=SWEATER&season=F27"
# Hanging swatch per tahap: done / not yet
curl -H "X-API-Key: $KEY" "$BASE/api/v1/summary/stages?product_type=SWATCH&season=F27"
# Rencana vs aktual harian
curl -H "X-API-Key: $KEY" "$BASE/api/v1/summary/daily?product_type=SWATCH&season=F27&from=2026-11-23"
# Status per produk (pengganti kolom STATUS Persection)
curl -H "X-API-Key: $KEY" "$BASE/api/v1/items?season=F27&status=wip&limit=100"
```

| Endpoint | Isi |
|---|---|
| `/api/v1/summary/collections` | Per koleksi (atau `group_by=rep|line|so`): total, queue, wip, qc_final, done, not_done, % |
| `/api/v1/summary/stages` | Per tahap alur: done / not_yet |
| `/api/v1/summary/daily` | Per tanggal: plan, kumulatif, actual, selisih, sisa |
| `/api/v1/items`, `/api/v1/items/{barcode}` | Status per produk dan riwayat scan |
| `/api/v1/wip`, `/api/v1/output/hourly`, `/api/v1/stations`, `/api/v1/scans/recent` | Data andon |
| `/api/v1/dashboard` | Semua data andon dalam satu request |
| `/api/v1/stream` | Realtime (Server-Sent Events): event `scan` dan `station` |

Realtime dari browser (EventSource tidak bisa mengirim header, jadi key lewat query):

```js
const events = new EventSource(`${BASE}/api/v1/stream?line=PARWATI&api_key=${KEY}`)
events.addEventListener('scan', (e) => console.log(JSON.parse(e.data)))
```

Definisi angka (pcs = jumlah `qty`): **queue** belum ada scan di tahap wajib pertama; **wip** =
total − queue; **qc_final** sudah di QC FINAL atau lebih jauh; **done** tahap terakhir SELESAI;
**completion_pct** = done / total.

## Deploy ke reports-vm

```bash
git clone <repo> production-tracker && cd production-tracker
cp .env.example .env    # isi ADMIN_PASSWORD, SESSION_SECRET, CORS_ORIGINS, COOKIE_SECURE=true
docker compose up -d --build
```

Port container hanya di `127.0.0.1`. Host nginx + certbot: `deploy/host-nginx.conf` (termasuk lokasi
`/api/v1/stream` tanpa buffering). Deploy ulang: `git pull` lalu `docker compose up -d --build`.

Server lokal di LAN pabrik juga bisa: `BIND_ADDR=0.0.0.0` di `.env`. Halaman scan butuh HTTPS untuk
service worker dan wake lock; di LAN pakai sertifikat (mis. mkcert) yang dipasang di tiap perangkat.

## Tes

```bash
make test       # pytest (Postgres asli, database tracker_test) + vitest
make lint       # ruff + mypy, oxlint + tsc
make simulate   # latensi scan sampai dashboard pada stack yang jalan (target < 1 detik)
```

## Belum termasuk (fase berikutnya)

MQTT/edge box, lapisan AI, WhatsApp, tulis balik ke Google Sheet, ekspor CSV, detail produk saat
stasiun offline. Kontrak API dan kolom `scan_events.source` sudah disiapkan untuk edge box.
