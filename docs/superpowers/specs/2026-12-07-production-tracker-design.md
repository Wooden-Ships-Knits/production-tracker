# Desain: Production Tracker — Prototype Fase 1 (Rep Sample F27)

- Tanggal: 2026-12-07
- Status: draft, menunggu review
- Sumber: `brief.md`, `Parwati 30 november 2026.xlsm` (macro + data), Google Sheet "F27 – REP SAMPLES SO LIST"

## 1. Tujuan

Prototype web yang menggantikan scan ke Excel (macro `Transaksi`) dengan scan langsung ke database,
dashboard realtime untuk line, dan **API summary yang bisa ditarik dashboard lain (web app internal)**.

Cakupan pilot: 1 line (PARWATI), produk rep sample F27 (sweater + hanging swatch), berjalan paralel
dengan Excel selama 1–2 minggu. Produk lain boleh ikut di-import dan di-scan, tapi summary bisa
difilter per season/koleksi.

## 2. Temuan dari data yang mengubah brief

| # | Temuan | Dampak ke desain |
|---|---|---|
| 1 | Di Excel operator mengisi ID NUMBER (NIK), PROCESS (stasiun), STATUS (MULAI/SELESAI), lalu scan CODE. Macro mencari CODE di DATABARANG kolom GENERATE CODE dan menambah baris log. | MULAI/SELESAI adalah **aksi per proses**, bukan awal/akhir produksi. Setiap event menyimpan `action`. |
| 2 | Barcode = GENERATE CODE per baris SO: 9–13 digit (ada 2 kode alfanumerik seperti `219151-EXC3`), dengan Qty (rep sample = 1, order lain s.d. 36). Ada 105 kode duplikat di DATABARANG. | Barcode per baris SO + kolom `qty`. Output dihitung dalam pcs (`SUM(qty)`). Import melaporkan duplikat. |
| 3 | Log 26–30 Nov: 1.753 scan, mayoritas hanya SELESAI (FINISHING 399 SELESAI vs 161 MULAI). | SELESAI boleh tanpa MULAI. |
| 4 | Stasiun & status diketik bebas (`fhinishing`, `swott`, `.SELESAI`, `mulai`); barcode beberapa kali ter-scan ke sel STATUS/ID. | Identitas stasiun di-pairing sekali; mode dipilih lewat tombol/kartu; NIK vs barcode dibedakan dari pola. |
| 5 | 195 scan ganda, 120 di antaranya < 5 detik. | Debounce 5 detik di klien **dan** server. |
| 6 | ±550 item hanya muncul di satu stasiun (cakupan scan belum lengkap, item sudah di tengah proses). | Mode validasi `warn` selama pilot + import status awal. |
| 7 | STATUS Persection punya 2 dropdown (sweater & swatch). Tab "Summary Status F27"/"Grid to PB" diketik manual. | Proses = STATUS Persection per tipe produk. Summary dihitung otomatis dan diekspos lewat API. |
| 8 | Knitter yang sama men-scan di RAJUT-BDN DPN dan SWOTCH; FINISHING & EMBRO SWOOT dikerjakan operator finishing. | SWOTCH = stasiun knit swatch; FINISHING = FIN (sweater) / Attach Header (swatch). |

## 3. Keputusan

| Topik | Keputusan |
|---|---|
| Barcode per pcs/bundle | Pakai GENERATE CODE yang sudah tercetak, satu per baris SO, dengan `qty`. |
| Proses & urutan | §5. Disimpan sebagai data (bisa diubah di admin tanpa ubah kode). |
| Line & stasiun | Pilot 1 line `PARWATI`, 8 stasiun seed (§5.3). Admin bisa tambah/nonaktifkan. |
| Hosting | Docker Compose (`db`, `backend`, `frontend`). Produksi di VM `reports-vm` seperti app lain: subdomain `*.pt-infashion.com` di belakang host nginx + certbot. Server LAN tetap bisa dengan compose yang sama. |
| Login operator | Scan kartu atau ketik NIK sekali per sesi di stasiun (seperti ID NUMBER di Excel). |
| Format barcode | Klien: `^\d{1,6}$` → NIK, `CMD-*` → perintah, selain itu → produk. Server: `^[0-9A-Z-]{6,16}$` lalu cek di `products`. Pola bisa diubah lewat env. |
| Mode scan | Mode MULAI/SELESAI dipilih di layar (tombol besar atau scan kartu `CMD-MULAI`/`CMD-SELESAI`), tersimpan per stasiun. |
| Validasi urutan | Setting global `sequence_mode`: `warn` (default selama pilot) atau `strict`. Scan mundur dan scan ganda selalu ditolak. |
| Dashboard lain | Web app internal → REST JSON `/api/v1/*` + API key (`X-API-Key`) + CORS allowlist + SSE. Kontrak OpenAPI otomatis dari FastAPI di `/api/docs`. |
| Zona waktu | `APP_TIMEZONE=Asia/Makassar` (WITA), sama dengan default project to-do-list. |
| Tech stack | Sama dengan project lain (to-do-list, im-matrix-master-app, wholesale-dashboard), §4. |

## 4. Arsitektur & stack

```
Scanner HID → PC/tablet (Chrome kiosk, PWA /scan)
   └─ IndexedDB outbox → POST /api/scans (retry + backoff)
        → FastAPI → PostgreSQL (scan_events + product_status, 1 transaksi)
             └─ pg_notify → LISTEN di backend → SSE /api/v1/stream
                  → /dashboard (andon TV) dan dashboard lain (web app internal)
```

Stack mengikuti project lain (pola to-do-list, im-matrix-master-app, wholesale-dashboard), bukan
Node/Fastify dari brief, supaya tooling, deploy, dan cara maintain sama:

- **Backend (`backend/`):** Python 3.12, FastAPI + uvicorn, SQLAlchemy 2.0, Alembic, psycopg 3,
  Pydantic v2 + pydantic-settings. Layout `app/` seperti to-do-list (`config.py`, `db.py`,
  `main.py`, `routers/`, `errors.py`, `clock.py`, `seed.py`). Endpoint CRUD/scan sinkron (threadpool);
  SSE lewat `StreamingResponse` async. LISTEN/NOTIFY memakai koneksi async psycopg 3 di task
  `lifespan` yang membagikan event ke antrean per klien SSE. Import Excel pakai openpyxl
  (mode `read_only`). Lint: ruff + mypy strict.
- **Frontend (`frontend/`):** React 19 + Vite + TypeScript strict, Tailwind v4 dengan token tema
  sendiri, React Router 7, lucide-react; `idb` untuk IndexedDB, `vite-plugin-pwa` untuk app shell
  offline, `jsbarcode` untuk kartu perintah. Kontrak JSON di-mirror manual di `src/lib/api.ts`
  (seperti wholesale-dashboard). Lint: oxlint; `npm run build` (`tsc -b && vite build`) = typecheck.
- **Serving:** image frontend = build Vite → `nginx:1.27-alpine` (SPA fallback, proxy `/api` ke
  backend, `proxy_buffering off` untuk `/api/v1/stream`).
- **Compose:** `db` (postgres:16-alpine), `backend` (`alembic upgrade head && uvicorn` saat start),
  `frontend` (nginx). `docker-compose.dev.yml` untuk hot reload. `Makefile`: `dev`, `up`, `down`,
  `seed`, `reset-db`, `test`, `lint`. `CLAUDE.md` berisi aturan yang mengikat.

Pendekatan lain yang dipertimbangkan:
- *Node + Fastify (usulan brief)*: sama mampunya, tapi jadi satu-satunya backend Node di antara
  project lain.
- *Supabase*: backend lebih sedikit, tapi butuh internet stabil dan berbeda dari pola deploy VM.
- *Satu app + SQLite*: paling cepat untuk demo, tapi tanpa LISTEN/NOTIFY dan harus ditulis ulang.

Fondasi tetap siap untuk fase berikutnya (edge box MQTT, lapisan AI): kontrak API dan tabel event
netral terhadap device.

## 5. Proses, alur, dan stasiun

### 5.1 Proses (tabel `processes`)

`HDR_CREATE`, `HDR_PRINT`, `HDR_RECEIVED`, `KNIT`, `LINKING`, `FIN`, `EMBRO`, `QC`, `QC_FINAL`, `ST5`.

### 5.2 Alur per tipe produk (tabel `route_steps`)

| Seq | SWEATER | | SWATCH | |
|---|---|---|---|---|
| | proses | label | proses | label |
| 1 | KNIT | KNIT | HDR_CREATE ° | Created Header |
| 2 | LINKING | LINKING | HDR_PRINT ° | Print Header |
| 3 | FIN | FIN | HDR_RECEIVED ° | Header Received |
| 4 | EMBRO * | EMBRO | KNIT | Knit |
| 5 | QC | QC | FIN | Attach Header |
| 6 | QC_FINAL | QC FINAL | EMBRO * | EMBRO |
| 7 | ST5 | ST5 | QC_FINAL | QC Final |
| 8 | | | ST5 | Done |

`*` opsional (boleh dilewati). `°` tahap PPIC/kantor, opsional; dianggap selesai saat item sudah
melewati tahap itu (logika funnel kumulatif, §8.2). Label = nilai STATUS Persection untuk tipe itu.
Kolom `allow_rescan` (default `false`) disiapkan untuk rework di masa depan.

Tipe produk ditentukan saat import: Product Code berawalan `SWATCH` → `SWATCH`, selain itu `SWEATER`.

### 5.3 Stasiun seed (line PARWATI)

| Stasiun | Proses | Asal di Excel |
|---|---|---|
| RAJUT | KNIT | RAJUT-BDN DPN/BLKNG/LENGAN/KERAH/RIBS/KANTONG |
| SWOTCH | KNIT | SWOTCH, swott |
| LINKING | LINKING | LINKING |
| FINISHING | FIN | FINISHING, fhinishing |
| EMBRO | EMBRO | EMBRO SWOOT |
| QC | QC | – |
| QC FINAL | QC_FINAL | – |
| ST5 | ST5 | – |

Satu stasiun = satu proses. Satu proses boleh punya banyak stasiun. Stasiun FINISHING melayani
sweater (label FIN) dan swatch (label Attach Header) karena prosesnya sama (`FIN`).

## 6. Model data

```sql
lines(id serial PK, code text UNIQUE, name text, created_at)
processes(code text PK, name text, sort_order int)
route_steps(product_type text, process_code text FK, seq int, label text,
            is_optional bool, allow_rescan bool,
            PK(product_type, process_code), UNIQUE(product_type, seq))
stations(id serial PK, line_id FK, process_code FK, name text,
         device_token_hash text NULL, pairing_code text NULL, pairing_expires_at timestamptz NULL,
         last_seen_at timestamptz NULL, last_heartbeat jsonb NULL, active bool, created_at)
products(barcode text PK, product_type text, so_number text, product_code text,
         style text, color text, size text, qty int DEFAULT 1,
         season text, collection text, rep_name text NULL, line_id FK NULL,
         upc text NULL, sku text NULL, created_at, updated_at)
operators(id serial PK, badge_code text UNIQUE, name text, nickname text, line_id FK NULL, active bool)
scan_events(scan_id uuid PK, barcode text, station_id FK NULL, line_id int NULL, process_code text,
            action text CHECK IN ('MULAI','SELESAI'), operator_id FK NULL, operator_badge text NULL,
            qty int NULL, scanned_at timestamptz, received_at timestamptz DEFAULT now(),
            status text CHECK IN ('ACCEPTED','REJECTED'), reject_reason text NULL,
            warnings text[] NULL, detail jsonb NULL, source text DEFAULT 'station')
product_status(barcode text PK FK, current_process text, current_seq int, current_action text,
               last_station_id int, last_scan_id uuid, last_scanned_at timestamptz,
               started_at timestamptz, done_at timestamptz NULL, updated_at timestamptz)
hourly_targets(line_id FK, process_code FK, qty_per_hour int, PK(line_id, process_code))
daily_plans(season text, product_type text, plan_date date, planned_qty int,
            PK(season, product_type, plan_date))
api_keys(id serial PK, name text, key_prefix text, key_hash text UNIQUE,
         created_at, last_used_at NULL, revoked_at NULL)
settings(key text PK, value jsonb)   -- sequence_mode, debounce_seconds, offline_after_seconds,
                                     -- dashboard_season
```

Catatan:
- Skema, seed master (proses, alur, line, stasiun), dan trigger dibuat lewat migrasi Alembic;
  model SQLAlchemy di `app/models.py`.
- `scan_events` **append-only**: trigger menolak `UPDATE`/`DELETE`. `barcode` tanpa FK supaya scan
  barcode tak dikenal tetap tercatat. `station_id`/`line_id` kosong untuk event `source='import'`. `line_id`, `process_code`, `qty` adalah snapshot saat scan.
- `source` (`station` | `edge` | `admin` | `import`) membuat tabel netral terhadap jenis device.
- `season`/`collection` dipecah dari Product Family (`F27 - LUXE` → `F27` / `LUXE`).
- `po_number` di brief = `so_number` (istilah pabrik).
- Index: `scan_events(barcode, scanned_at)`, `(station_id, scanned_at)`, `(received_at DESC)`,
  `(status, scanned_at)`.

## 7. Aturan scan (`POST /api/scans`)

Body: `{scan_id, barcode, station_id, action, scanned_at, operator_badge?, operator_id?}`
Header: `Authorization: Bearer <device_token>` (harus milik `station_id`, stasiun aktif).

Langkah di server, dalam satu transaksi:

1. `pg_advisory_xact_lock(hashtext(barcode))` — serialisasi per barcode.
2. **Idempoten:** jika `scan_id` sudah ada → kembalikan hasil tersimpan, tanpa event baru.
3. Resolusi operator dari badge/id. NIK tak dikenal → `operator_id` NULL + warning `UNKNOWN_OPERATOR`.
4. Validasi, berhenti di aturan pertama yang gagal (→ `REJECTED` + alasan):

| Kode | Kondisi | Pesan di layar |
|---|---|---|
| `INVALID_FORMAT` | tidak cocok pola server | Format barcode tidak valid |
| `DEBOUNCED` | event barcode+stasiun+aksi sama dengan selisih `scanned_at` < 5 detik | Scan ganda diabaikan |
| `UPC_NOT_ALLOWED` | tidak ada di `products`, tapi sama dengan salah satu `products.upc` | Ini barcode UPC — scan barcode produksi |
| `UNKNOWN_BARCODE` | tidak ada di `products` | Barcode tidak terdaftar |
| `NOT_IN_ROUTE` | proses stasiun tidak ada di alur tipe produk | LINKING tidak ada di alur SWATCH |
| `ALREADY_STARTED` | MULAI di proses yang sedang MULAI | Sudah MULAI di Knit |
| `ALREADY_DONE` | MULAI/SELESAI di proses yang sudah SELESAI | Sudah SELESAI di Knit |
| `BACKWARD` | proses di belakang posisi sekarang | Urutan salah: produk sudah di Attach Header |
| `PREVIOUS_NOT_DONE` | (hanya `strict`) ada tahap wajib sebelumnya yang belum SELESAI | Urutan salah: Knit belum selesai |

5. Aturan posisi (k = seq proses stasiun, p = `current_seq`, 0 jika belum pernah di-scan):
   - **k > p (maju):** tahap terlewat = tahap wajib dengan p < seq < k, ditambah tahap p bila
     aksinya masih MULAI. Kosong → terima. Tidak kosong → `warn`: terima + warning
     `SKIPPED_STEPS` (daftar label di `detail`); `strict`: tolak `PREVIOUS_NOT_DONE`.
   - **k = p:** SELESAI setelah MULAI → terima. Kombinasi lain → `ALREADY_STARTED`/`ALREADY_DONE`.
   - **k < p (mundur):** jika `scanned_at` lebih awal dari `last_scanned_at` produk dan aksi itu
     belum pernah tercatat → terima + warning `LATE` **tanpa mengubah status** (scan offline yang
     terlambat terkirim). Selain itu → `ALREADY_DONE` atau `BACKWARD`.
   - `allow_rescan = true` melewati cek ganda/mundur (rework, tidak dipakai di seed).
6. Terima → insert event `ACCEPTED` + upsert `product_status` (posisi, aksi, `started_at` pertama,
   `done_at` saat SELESAI di tahap terakhir). Tolak → insert event `REJECTED` + alasan.
7. `pg_notify('scan_event', payload ringkas)` di transaksi yang sama, lalu commit.

Respons:

```json
{
  "scan_id": "…", "result": "OK", "reason_code": null, "reason": null,
  "warnings": [{"code": "SKIPPED_STEPS", "message": "Tahap terlewat: Knit"}],
  "action": "SELESAI", "process": {"code": "FIN", "label": "Attach Header"},
  "product": {"barcode": "…", "product_type": "SWATCH", "style": "…", "color": "…", "size": null,
              "qty": 1, "so_number": "SO-261119-0074124", "collection": "LUXE",
              "current_process": "FIN", "current_label": "Attach Header", "current_action": "SELESAI"},
  "server_time": "2026-12-07T09:12:03.120+08:00"
}
```

`result` hanya `OK` atau `REJECTED` (sesuai brief). Waktu: klien mengirim `scanned_at` yang sudah
dikoreksi selisih jam device vs `server_time` terakhir, supaya debounce dan deteksi `LATE` tidak
tertipu jam device yang salah.

## 8. API

### 8.1 Stasiun (device token)

- `POST /api/stations/pair {pairing_code}` → `{station, device_token}`. Kode 6 digit dari admin,
  berlaku 10 menit, sekali pakai.
- `GET /api/station/me` → konfigurasi stasiun + label alur.
- `POST /api/scans` (§7).
- `POST /api/stations/:id/heartbeat {queue_length, operator_badge, mode, app_version}` → `{server_time}`.
  Dipanggil tiap 30 detik. Stasiun offline jika > 2 menit tanpa heartbeat.
- `GET /api/operators/by-badge/:badge` → nama operator (untuk tampilan saat login).

### 8.2 Read API v1 (dashboard internal + dashboard lain)

Auth: header `X-API-Key` (atau sesi admin). Khusus SSE boleh `?api_key=` karena EventSource tidak bisa
mengirim header. CORS hanya untuk `/api/v1/*`, origin dari env `CORS_ORIGINS`. Semua respons
memuat `as_of`. Filter umum: `season`, `collection`, `line`, `so_number`, `rep`.
Filter `line` pada summary/items/WIP memakai line produk (`products.line_id`); pada output per jam
dan feed memakai line stasiun yang men-scan (`scan_events.line_id`). Pengelompokan per jam/hari
memakai `scanned_at` dalam zona `APP_TIMEZONE`. Grup tanpa nilai (mis. rep kosong) muncul sebagai `(kosong)`.

| Endpoint | Isi |
|---|---|
| `GET /api/v1/summary/collections?product_type=SWEATER&group_by=collection\|rep\|line\|so` | Per grup: `total_qty`, `queue_qty`, `wip_qty`, `qc_final_qty`, `done_qty`, `not_done_qty`, `completion_pct` + baris total (tabel atas "Grid to PB") |
| `GET /api/v1/summary/stages?product_type=SWATCH&group_by=…` | Per grup × tahap alur: `done`, `not_yet` (funnel swatch "Grid to PB") |
| `GET /api/v1/summary/daily?product_type=&season=&from=&to=` | Per tanggal: `plan_qty`, `cum_plan_qty`, `actual_qty`, `cum_actual_qty`, `ctd_variance_qty`, `running_balance_qty` |
| `GET /api/v1/items?…&status=&limit=&offset=` | Daftar item + `status_label` (pengganti kolom STATUS Persection) |
| `GET /api/v1/items/:barcode` | Detail item + timeline event |
| `GET /api/v1/wip?line=` | Per proses: `waiting_qty`, `in_progress_qty`, `avg_minutes_today`, `is_bottleneck` |
| `GET /api/v1/output/hourly?line=&date=` | Per proses × jam: qty SELESAI + target per jam |
| `GET /api/v1/stations?line=` | Status online/offline, operator, mode, antrean |
| `GET /api/v1/scans/recent?line=&limit=` | Feed scan terbaru (termasuk yang ditolak) |
| `GET /api/v1/dashboard?line=` | Gabungan wip + output + stations + feed untuk andon (satu request) |
| `GET /api/v1/stream` | SSE: event `scan`, `station`, `ping` tiap 15 detik |

Definisi (semua dalam pcs = `SUM(qty)`, posisi item = tahap terjauh di alurnya):
- `queue`: belum ada scan diterima, atau masih sebelum tahap wajib pertama (KNIT).
- `wip`: `total − queue` (sudah mulai; termasuk yang sudah QC/selesai, sama seperti sheet).
- `qc_final`: sudah di QC_FINAL atau lebih jauh.
- `done`: SELESAI di tahap terakhir (ST5/Done). `not_done = total − done`; `completion_pct = done / total`.
- Funnel tahap: `done` jika posisi > tahap itu, atau posisi = tahap itu dengan aksi SELESAI.
- Harian: `actual` = jumlah `done` dengan `done_at` di tanggal itu; plan dari `daily_plans`;
  `running_balance = total − cum_actual`.
- WIP andon: hanya item yang sudah punya scan dan belum selesai. Aksi MULAI di P → `in_progress[P]`;
  SELESAI di P → `waiting[tahap wajib berikutnya]`. Bottleneck = `waiting` tertinggi (sejak 2026-12-24;
  sebelumnya `waiting + in_progress`), tanpa proses pertama (belum mulai) dan ST5 (menunggu diterima),
  seri → durasi rata-rata MULAI→SELESAI hari ini terlama.

Contoh `GET /api/v1/summary/collections?product_type=SWEATER&season=F27`:

```json
{
  "as_of": "2026-12-07T10:15:00+08:00",
  "filters": {"product_type": "SWEATER", "season": "F27", "group_by": "collection"},
  "rows": [{"key": "GAME DAY", "total_qty": 25, "queue_qty": 0, "wip_qty": 25,
            "qc_final_qty": 12, "done_qty": 12, "not_done_qty": 13, "completion_pct": 48.0}],
  "total": {"key": "TOTAL", "total_qty": 25, "queue_qty": 0, "wip_qty": 25,
            "qc_final_qty": 12, "done_qty": 12, "not_done_qty": 13, "completion_pct": 48.0}
}
```

### 8.3 Admin (sesi cookie, `POST /api/admin/login {password}` dari env `ADMIN_PASSWORD`)

CRUD lines, stations (+ buat kode pairing, cabut device), routes per tipe, operators, hourly targets,
daily plans, API keys (key ditampilkan sekali, disimpan sebagai hash), settings (`sequence_mode`).
Import:
- **Produk & operator:** upload CSV (template) atau XLSX/XLSM. Jika ada sheet `DATABARANG` →
  produk (GENERATE CODE→barcode, SO (5 digits)→so_number, Product Code, Product Name→style, COLOR,
  SIZE, Qty, Product Family→season+collection, LINE→line, UPC BARCODE, SKU). Jika ada sheet
  `EMPLOYE` → operator (NIK, NAME, Nick Name). Upsert; hasil import melaporkan jumlah baru/update,
  duplikat, dan nilai LINE yang tidak dikenal. Filter opsional: awalan Product Family (mis. `F27`).
- **Mapping SO → rep:** CSV `so_number,rep_name` (35 SO rep sample F27).
- **Status awal:** CSV `barcode,process_code,action` → event `source='import'`, untuk item yang
  sudah di tengah proses saat go-live.

## 9. Halaman scan stasiun (`/scan`, kiosk)

- **Input scanner:** listener `keydown` global di `document`; karakter dikumpulkan bila jeda antar
  tombol < 50 ms (bisa diatur); Enter menutup scan; ketikan manusia diabaikan. Tidak ada `<input>`
  yang fokus → keyboard virtual Android tidak muncul. Input manual lewat numpad di layar.
- **Pairing:** layar pertama meminta kode pairing (numpad atau scan). Token disimpan di browser.
  Header selalu menampilkan besar: `LINE PARWATI — KNIT · RAJUT`.
- **Operator:** tanpa operator, layar meminta "Scan kartu NIK / ketik NIK". Pola NIK mengganti
  operator; `CMD-LOGOUT` keluar.
- **Mode:** tombol MULAI/SELESAI besar + kartu `CMD-MULAI`/`CMD-SELESAI`. Mode terakhir tersimpan.
- **Feedback:** layar penuh hijau + bunyi (OK); hijau dengan pita kuning (OK + warning);
  merah + bunyi berbeda + alasan (REJECTED); biru "Tersimpan offline" (belum terkirim); toast kecil
  untuk `DEBOUNCED`. Bunyi dibuat dengan Web Audio (tanpa file audio). Panel detail produk
  (style/size/color/SO/qty) + 10 scan terakhir dengan statusnya.
- **Offline-first:** `scan_id` = UUID di klien → simpan ke IndexedDB → kirim FIFO satu per satu,
  retry backoff eksponensial (1 s → 30 s + jitter). Indikator koneksi + "N scan menunggu terkirim".
  App shell di-cache service worker supaya halaman tetap terbuka setelah device restart tanpa jaringan.
- **Lainnya:** heartbeat 30 detik; Screen Wake Lock agar layar tidak mati; debounce 5 detik di klien.

## 10. Dashboard internal (`/dashboard?line=PARWATI`, cocok untuk TV andon)

- Antrean per proses: angka besar = pcs selesai di proses sebelumnya dan belum dikerjakan di sini, di bawahnya yang
  sedang dikerjakan dan durasi rata-rata; antrean terpanjang = bottleneck, disorot; klik angka = daftar jobnya
  (2026-12-24). Filter Line di kanan atas (`?line=`).
- Sejak 2026-12-24 tiap bagian adalah kartu yang bisa diatur, ditambah Bottleneck per line dan Barang di antrean:
  lihat `2026-12-24-dashboard-line-design.md`.
- Tabel output per jam per proses vs target (sel hijau/merah).
- Ringkasan rep sample F27: tabel koleksi sweater + funnel swatch (data sama dengan API v1).
- Feed scan terbaru (termasuk yang ditolak beserta alasan) dan status stasiun online/offline.
- Update lewat SSE tanpa refresh: event `scan` langsung masuk feed, summary di-fetch ulang
  (debounce 300 ms). Target scan → dashboard < 1 detik. Akses dengan `?key=<api key>` sekali
  (disimpan di browser) atau sesi admin.

## 11. Keamanan

- Device token acak 32 byte, disimpan sebagai SHA-256. API key `ptk_…`, disimpan sebagai hash,
  bisa dicabut.
- Admin (prototype): satu password dari env `ADMIN_PASSWORD`, sesi cookie `httpOnly` +
  `SameSite=Lax` (`COOKIE_SECURE=true` di belakang TLS). Seperti to-do-list, request tulis dari
  browser wajib header `X-Requested-With: fetch` (anti-CSRF); request ber-device-token atau API key
  dikecualikan. Akun per user (seperti to-do-list) bisa menyusul saat produksi.
- HTTPS dari host nginx + certbot di VM (sertifikat asli, jadi tablet tidak perlu memasang CA
  sendiri; service worker dan Wake Lock butuh HTTPS). Untuk server LAN: sertifikat self-signed/mkcert
  yang dipasang di tiap device. `localhost` tetap bisa untuk development.

## 12. Deploy & kiosk

- Lokal: `make up` → `http://localhost:<FRONTEND_PORT>/scan`, `/dashboard`, `/admin`, `/api/docs`.
- Produksi: clone di `reports-vm`, `docker compose up -d --build`, port container hanya di
  `127.0.0.1`, host nginx + certbot untuk subdomain (contoh di `deploy/host-nginx.conf`, termasuk
  blok `/api/v1/stream` tanpa buffering). Deploy ulang = `git pull` + rebuild service yang berubah.
- Env: `DATABASE_URL`, `APP_TIMEZONE`, `CORS_ORIGINS`, `COOKIE_SECURE`, `ADMIN_PASSWORD`,
  `SESSION_SECRET`, `LOG_LEVEL`.
- README: setup kiosk (Chrome `--kiosk`, nonaktifkan sleep/screensaver, autostart saat boot; Android
  via mode kiosk), pairing stasiun, import data, cara pilot paralel Excel, dan apa yang terjadi saat
  internet pabrik putus (antrean offline).

## 13. Testing & kriteria selesai

- **Backend (pytest + Postgres asli, database `tracker_test`, pola conftest to-do-list):** matriks
  validasi §7 (setiap kode alasan), idempoten (scan_id sama 2×/bersamaan → 1 event), LATE, mode
  `warn` vs `strict`, trigger append-only, perhitungan summary/funnel/harian/WIP dengan data fixture,
  import DATABARANG/EMPLOYE. `make lint`: ruff + mypy.
- **Frontend (vitest):** deteksi scanner vs ketikan manusia, outbox (gagal N kali lalu sukses →
  terkirim sekali, urutan terjaga) dengan `fake-indexeddb`. `npm run build` + oxlint.
- **Skrip penerimaan:** `backend/scripts/simulate_scans.py` mengirim scan dan mengukur latensi
  sampai event SSE diterima (< 1 detik).
- **Kriteria selesai (brief):** scan muncul di dashboard < 1 detik; jaringan putus 5 menit lalu
  tersambung → tidak ada scan hilang/duplikat; urutan salah ditolak dengan alasan jelas
  (scan mundur selalu, lompatan saat `strict`); siap pilot 1 line paralel dengan Excel.

## 14. Di luar cakupan fase 1

MQTT/edge box, lapisan AI, WhatsApp, sinkronisasi cloud, tulis balik ke Google Sheet, ekspor CSV,
cache katalog produk di device (detail produk saat offline), UI rework, rollout multi-line
(cukup lewat konfigurasi). Kontrak API dan `scan_events.source` sudah netral untuk edge box.
