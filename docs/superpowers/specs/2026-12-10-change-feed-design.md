# Desain: change feed untuk dashboard lain (event-driven)

- Tanggal: 2026-12-10
- Menambah: `/api/v1/stream` (spec dasar §9) dan endpoint baru `/api/v1/changes`. Aturan scan,
  definisi summary dan JSON endpoint lain tidak berubah.

## 1. Kenapa

Dashboard lain harus menampilkan semua data secara realtime. Sebelumnya:

- hanya scan (`scan_event`) dan status stasiun (`station_status`) yang memanggil `pg_notify`;
  packing, unreceive, tutup shipment, keputusan flag, import dan perubahan master data tidak
  memberi tahu siapa pun;
- event SSE tidak punya `id:`, jadi dashboard yang putus sebentar kehilangan event tanpa tahu;
- tidak ada jalur untuk konsumen server-side (BI, backend dashboard lain) selain polling semua
  endpoint.

Broker eksternal (Kafka, RabbitMQ) tidak dipakai: satu pabrik, satu Postgres, dan Postgres sudah
menjadi sumber kebenaran. Polanya **transactional outbox** di Postgres.

## 2. Tabel `change_events` (migrasi `0012`)

| Kolom | Isi |
|---|---|
| `seq` | `bigserial`, kursor global; urutan = urutan commit |
| `type` | `scan`, `flag`, `warehouse`, `shipment`, `import`, `master` |
| `line_code` | line yang terkena, `NULL` = semua line |
| `keys` | `jsonb` kecil: id yang berubah (scan_id, barcode, order_key, plan_date, ...) |
| `created_at` | waktu ditulis, tepat sebelum commit (UTC) |

- Kode memanggil `changes.record(session, type, line_id=..., **keys)` di tempat fakta ditulis. Baris
  baru ditulis **tepat sebelum commit** (hook `before_commit`: flush dulu, lalu
  `pg_advisory_xact_lock(CHANGE_LOCK)`, insert, `pg_notify('change', row)`). Rollback membuang yang
  tertunda.
- Kunci itu membuat `seq` naik sesuai urutan commit: baris yang belum terlihat selalu punya `seq`
  lebih besar dari semua yang sudah terlihat, jadi kursor `seq > after` tidak pernah melompati
  data. Kunci diambil paling akhir, jadi tidak ada deadlock dengan kunci barcode/order.
- Disimpan 30 hari (`changes.prune`, tiap jam di backend); baris terbaru tidak pernah dihapus.
- Status stasiun (heartbeat, login, pilih stasiun, admin melepas perangkat) tetap event `station`
  tanpa `seq`: sering dan sementara, tidak disimpan. Setelah reconnect, ambil ulang
  `/api/v1/stations`.

## 3. Jenis perubahan

| type | Kapan | keys |
|---|---|---|
| `scan` | baris `scan_events` baru (diterima, ditolak, ditahan; juga terima flag dan hasil koreksi) dan penerimaan yang qty-nya dikoreksi | `scan_id`, `barcode`, `status`, `action`, `process_code` |
| `flag` | operator ST5 memutuskan scan yang ditahan | `scan_id`, `barcode`, `decision`, `accepted_scan_id` |
| `warehouse` | PACK / UNPACK / UNRECEIVE | `event_id`, `kind`, `order_key`, `barcode`, `qty`, `scan_id`, `plan_date` |
| `transfer` | leader menekan Kirim ke ST5 (satu per scan SELESAI QC FINAL yang dikirim, `st5_transfers`) | `scan_id`, `barcode`, `qty` |
| `yarn` | benang diterima, ditambah atau dibatalkan di Terima benang (2026-12-23) | `barcode` (kanban yang benangnya diterima atau ditambah; sejak 2026-12-24), `batch` hanya untuk pembatalan di batch lama, `what` |
| `shipment` | tanggal shipment ditutup | `plan_date`, `kind = CLOSED` |
| `import` | import kanban, SO→rep, status awal, rencana shipment (satu per file; baris status awal bukan `scan` sendiri-sendiri) | `what` |
| `master` | admin mengubah line, stasiun, alur, kartu, operator, target, rencana harian, pengaturan | `what` |

Akun pengguna dan API key tidak masuk (bukan data dashboard).

## 4. Cara membaca

**Browser (SSE)** `/api/v1/stream?line=&api_key=`:

- setiap event yang tersimpan membawa `id: <seq>`; event `scan` tetap berisi FeedItem seperti
  sebelumnya, jenis lain berisi objek Change (`seq`, `type`, `line_code`, `keys`, `created_at`);
- saat terhubung tanpa kursor, server mengirim `event: ready` dengan `id` = seq terakhir, jadi
  reconnect otomatis EventSource selalu membawa `Last-Event-ID`;
- dengan `Last-Event-ID` (atau `?after=`), server mengirim ulang yang terlewat (paling banyak
  1000), lalu `ready`, lalu live. Kalau kursor terlalu lama (sudah dihapus, lebih dari 1000) atau
  di depan database (database di-reset), server mengirim `event: reset`: ambil ulang semua snapshot.

Urutan di klien: buka stream dulu, baru ambil snapshot REST; setiap event = tanda untuk mengambil
ulang endpoint yang relevan (dengan jeda ~1 detik). Summary tetap dihitung server (`app/summary.py`),
bukan di dashboard lain.

**Server-side (polling)** `GET /api/v1/changes?after=<seq>&line=&limit=` →
`{changes, last_seq, has_more, reset}`. Tanpa `after`: hanya `last_seq` (titik awal setelah ambil
snapshot). Simpan `last_seq`, panggil lagi dengan `after=last_seq`. `reset = true`: ambil ulang
snapshot lalu lanjut dari `last_seq`.
