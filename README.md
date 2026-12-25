# Production Tracker

Pengganti macro scan Excel (file kerja line, mis. `Parwati 30 november 2026.xlsm`): setiap scan
langsung masuk database, tampil di dashboard line dalam < 1 detik, dan ringkasan rep sample (seperti
tab "Grid to PB" di Google Sheet F27) bisa diambil dashboard lain lewat API.

- **Stasiun scan** `/scan`: scanner USB mode keyboard, atau HP Android lewat `/hp` (`deploy/kiosk-setup.md`).
- **Scanner HP** `/hp`: kamera HP sebagai scanner untuk komputer stasiun; kode langsung muncul di
  `/scan` komputer itu, qty dan konfirmasi tetap di komputer. Worker scan ID Karyawan, barcode, kartu MULAI/SELESAI,
  kartu proses, lalu isi qty; line leader mengonfirmasi di layar stasiun sebelum data disimpan.
  Tetap jalan saat offline.
- **Penerimaan Benang** `/terima-benang` (akun **Gudang benang** dan admin; leader hanya melihat line-nya sendiri): benang
  yang diberikan gudang benang ke line, dalam gram, per kanban: gudang scan barcode kanban, benang yang dibutuhkan dan
  gramnya langsung muncul, lalu **Sudah diberikan ke leader**. Di akun leader kanban itu otomatis jadi **Sudah diterima**,
  tanpa scan atau konfirmasi lagi. Daftar benangnya dari kolom BOM di kanban, atau dari BOM Salesforce menurut SKU (`SALESFORCE_DATABASE_URL`,
  lihat "FCL / AIR"); tanpa daftar, permintaannya diketik. Sisa yang menyusul dicatat lewat **Beri sisa**. Kalau
  benangnya kurang: tombol **Tambah benang** di kanban yang sama (juga dicatat gudang), dengan alasan
  (daftar pilihan, juga untuk benang yang tidak ada di daftar, atau Lainnya), penjelasan, dan worker-nya kalau itu kesalahan worker. Kanban yang discan
  lagi ditanya alasannya (**Batal** membatalkan scan itu, jadi tidak dihitung); barisnya jadi oranye, dan **Detail**
  menampilkan jam dan alasan setiap scan.
  Kotak scan bisa dikecilkan, scan berikutnya membukanya lagi. Kedua daftar bisa diekspor ke Excel. Terpisah dari
  alur Produksi.
- **Persiapan Benang** `/siapkan-benang` (akun **Gudang benang**, dan admin): kanban yang benangnya perlu disiapkan per
  HARI dan line. Benang dan gramnya tampil di bawah tiap baris, lalu **Tandai siap**: leader line melihatnya di
  Penerimaan Benang (**Siap diambil**). Barisnya menjadi hijau dan tetap di tempatnya sampai daftar atau filternya
  diganti. Tanda yang salah bisa dibatalkan. Setelah diberikan, statusnya jadi Sudah
  diberikan dengan sendirinya. Akunnya dibuat di Pengaturan > Pengguna, tanpa line, dan hanya bisa membuka dua layar
  benang ini.
- **Dashboard line** `/dashboard?line=PARWATI`: untuk TV, update realtime.
- **Laporan produksi** `/laporan-produksi` (admin): Realtime dan Analisis, lihat di bawah.
- **Laporan gudang** `/laporan-gudang` (admin dan gudang): barang yang diterima ST5 dibanding kanban, per kanal SY dan
  Wholesale, per line, koleksi dan hari, plus daftar barcode yang baru diterima sebagian (mis. 4/8).
  Tab lain seperti file OutputFinal: output per line per tanggal (SY / WH0 / Sample / Swatch), rekap
  bulanan, log semua scan ST5 dengan pivot per SO/style/color/size, dan sisa shipment per tanggal.
- **Kapasitas line** `/kapasitas-line`, menu sendiri di bawah Kanban: sheet Menu, per line per hari. Manpower dan jam terisi
  dari scan (tiap operator di bagiannya menurut data HR, atau bagian scan pertamanya bila data HR tidak menyebutnya) dan bisa diketik di sel kuning seperti di Excel (admin dan gudang semua line, leader line-nya sendiri); actual
  dari ST5, capacity, variance dan debt dihitung. Admin dan gudang juga melihat total Actual / Kapasitas / Variance dan
  mengisi Data HR di halaman yang sama.
- **Laporan produksi › Realtime** (dulu `/dashboard-laporan` dan `/laporan`, sekarang dialihkan ke `/laporan-produksi`): target
  kanban vs produksi di line, realtime, per tipe produk
  (Sweater / Swatch): pcs yang sudah melewati tiap tahap dibanding target, per SO, dan daftar masalah
  (pcs belum sampai ST5, penerimaan ditahan, job macet, qty kanban beda dengan order). Filter line,
  season, ACCOUNT kanban. Data dari `/api/v1/report/production`. Tab **Analisis** (periode 7/14/30
  hari atau tanggal sendiri), semuanya tabel: Tren output (pcs per proses × hari, diterima ST5 vs rencana harian),
  Kinerja proses (menit kerja per pcs, median waktu tunggu), Barang, SO & tipe (belum mulai / di line /
  diterima per style, tipe, ACCOUNT; SO paling tertinggal) dan Worker (sedang dikerjakan sekarang, pcs
  per worker × proses, jam kerja, menit per pcs). Data dari `/api/v1/analysis/*`.
- **Penerimaan ST5** `/st5`: layar gudang, tanpa ID Karyawan; satu scan tag = 1 qty, barcode
  yang sudah pernah diterima ditahan di "Perlu dicek".
- **Shipment**: tidak ada layar sendiri lagi. Rencana shipment (import), packing, koreksi
  penerimaan dan tutup shipment di Admin > Shipment; sisa per tanggal shipment di `/laporan-gudang`, tab
  Sisa shipment.
- **Pengaturan** `/admin`: alur proses, kartu proses, import produk dari Excel, target, API key.
  Stasiun tidak diatur di sini: daftarnya dari master data (migration), dan perangkat memilih
  stasiunnya sendiri di `/scan`.
- **API** `/api/v1/*` untuk dashboard lain; dokumentasi di `/api/docs`.

Desain dan aturan: `docs/superpowers/specs/2026-12-07-production-tracker-design.md` (dasar) dan
`docs/superpowers/specs/2026-12-07-flow-v2-design.md` (alur v2: qty per proses, kartu proses,
konfirmasi leader, jeda malam, laporan gudang).

## Alur di stasiun

1. Worker scan **kartu ID Karyawan**, di awal **setiap** scan: begitu satu scan selesai masuk daftar
   (tombol Simpan, lihat langkah 4), layar kosong lagi dan scan berikutnya mulai
   dari kartu ID Karyawan.
   Kalau ada pekerjaannya yang belum selesai dari kemarin, layar menampilkan pop-up "Informasi"
   berisi pekerjaan itu, dan waktu semalam otomatis dijeda.
2. Scan **barcode produk**: layar menampilkan produk dan progres per proses (mis. `KNIT 8/8`,
   `FIN 4/8`; kuning = baru sebagian).
3. Scan **kartu proses** seperti `RAJUT-BDN DPN` (juga untuk SELESAI), lalu kartu **MULAI** atau
   **SELESAI**. Produk, proses dan aksi selalu di-scan, setiap kali dan di setiap stasiun: tidak ada
   isian otomatis dari stasiun atau dari scan sebelumnya. Layar meminta urutan barcode → proses →
   aksi, tapi urutan lain tetap diterima.
4. **Satu klik**: jumlah produk tampil di bawah nama produk. Begitu keempat scan lengkap, worker
   menekan **Simpan** di kotak Aksi dan scan masuk daftar leader dengan qty = sisa. Worker tidak
   mengisi qty; qty diubah leader saat konfirmasi (langkah 5).
5. **Line leader** memeriksa **Daftar Produksi** di bawah kotak scan (tanpa ID Karyawan), mengubah qty
   atau menghapus yang salah, lalu menekan **Konfirmasi (N)** di daftar itu dan menjawab pop-up
   konfirmasi ("Ya, konfirmasi"): semua scan yang belum dikonfirmasi dikirim ke server. Baris yang sudah dikonfirmasi tetap tampil
   hari itu (tanda "Terkonfirmasi"); scan berikutnya untuk barang yang sama (misalnya SELESAI) masuk
   sebagai baris baru yang dikonfirmasi lagi. Scan tanpa SO, atau SELESAI tanpa Jam Mulai (tidak ada
   MULAI yang di-scan), belum bisa dikonfirmasi: leader mengisinya dulu di pop-up "Lengkapi data
   dulu". Isian itu hanya disimpan di scan tersebut; Jam Mulai yang diisi ikut dihitung sebagai waktu
   kerja. Kiosk menolak SELESAI untuk produk yang prosesnya belum pernah di-MULAI (misalnya SO baru),
   dengan pesan error; worker scan MULAI dulu. Stasiun yang hanya mencatat SELESAI (ST5) tidak kena
   aturan ini.
6. Gudang (stasiun ST5, hanya SELESAI) scan barcode, kartu SELESAI dan kartu proses `GUDANG`, lalu
   qty. Barang yang datang bertahap
   (2, lalu 4, lalu 2 dari 8) tercatat semuanya dan tampil "belum lengkap" sampai 8/8.

Gudang menerima per **order** (SO + style + warna + size), bukan per barcode: semua barcode kanban
order itu, dari line mana pun, menambah satu saldo yang tidak boleh melebihi qty order (AM) dari rencana
shipment. UPC boleh di-scan kalau hanya dipakai satu kanban. Setelah diterima: packing (tidak melebihi
yang diterima), koreksi penerimaan dengan alasan, lalu tutup shipment (jumlah box, cek dokumen) setelah
semua order dipacking penuh; tanggal yang ditutup terkunci.

Jam pulang fleksibel: kartu PULANG mencatat jam pulang. Jeda = waktu antara aktivitas terakhir
worker di satu hari dan aktivitas pertamanya di hari berikutnya (biasanya scan ID Karyawan); tanpa jadwal shift.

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
   Product Family `F27 - LUXE` menjadi season F27 koleksi LUXE, ACCOUNT `SY` / `SAMPLE WH0` / `WH0`
   menjadi kanal SY / Wholesale); sheet `EMPLOYE` menjadi operator, dengan
   `POSITION` sebagai bagiannya di Kapasitas line (juga bisa lewat Upload Data HR di sana). Isi "Hanya Product Family"
   dengan `F27` untuk rep sample saja.
2. **Rep per SO** (opsional, untuk ringkasan per rep): upload CSV `so_number,rep_name`.
3. **Produk yang sudah di tengah proses**: upload CSV `barcode,process_code,action,qty` di "Status
   awal" (qty kosong = semua pcs), supaya tidak terhitung antre.
4. **Kartu proses**: Admin > Kartu proses berisi nama kartu dari log Excel (RAJUT-BDN DPN, LINKING,
   STEAM, QC FINAL, ...). Tambahkan kartu yang belum ada; kartu yang tidak terdaftar ditolak.
5. **Stasiun**: siapkan perangkat sesuai `deploy/kiosk-setup.md`, buka `/scan` lalu pilih stasiunnya
   (tanpa kode).
   Worker selalu scan kartu proses; ST5 hanya menerima SELESAI.
6. **Kartu MULAI/SELESAI/PULANG**: kartu yang sudah ada di line terbaca; cetak yang kurang dari
   Admin > Semua kartu (semua kartu perintah dan kartu proses, dengan barcode atau sebagai daftar).
7. **Target**: target harian datang dari kolom HARI di kanban (pcs yang harus selesai hari itu),
   terisi saat kanban di-import; Admin > Target hanya untuk target per jam per proses (andon).
8. Jalankan paralel dengan Excel 1–2 minggu. Mode urutan "Terima dengan catatan" (default) mencatat
   tahap yang terlewat tanpa menolak scan; ganti ke "Tolak" di Pengaturan setelah semua stasiun ikut.

Alur proses mengikuti dropdown STATUS Persection:

- **Sweater**: KNIT, LINKING, FIN, EMBRO (boleh dilewati), QC, QC FINAL, ST5.
- **Hanging swatch**: Created Header, Print Header, Header Received (tahap PPIC, boleh dilewati),
  Knit, Finishing, EMBRO (boleh dilewati), QC, STAMP, Attach Header, QC Final, ST5.

Kartu proses berlaku untuk semua tipe produk, kecuali kartu khusus: SWATCH-KNIT, SWATCH-FINISHING,
SWATCH-QC, SWATCH-STAMP, SWATCH-ATTACH HEADER dan SWATCH-QC FINAL hanya untuk swatch (di-scan untuk
sweater ditolak). Proses, alur dan kartu bisa ditambah dan diubah di Admin > Alur proses dan Admin >
Kartu proses (`docs/superpowers/specs/2026-12-10-swatch-processes-design.md`).

## API untuk dashboard lain

Buat key di Admin > API key (satu key per dashboard, ditampilkan sekali). Kirim di header `X-API-Key`.
Kalau dashboard membaca dari browser di domain lain, tambahkan origin-nya ke `CORS_ORIGINS` di `.env`.

```bash
KEY=ptk_...
BASE=https://production.pt-infashion.com
# Sweater per koleksi: TOTAL / QUEUE / WIP / QC FINAL / DONE (ST5) / NOT DONE / %
curl -H "X-API-Key: $KEY" "$BASE/api/v1/summary/collections?product_type=SWEATER&season=F27"
# Hanging swatch per tahap: done / not yet
curl -H "X-API-Key: $KEY" "$BASE/api/v1/summary/stages?product_type=SWATCH&season=F27"
# Rencana vs aktual harian
curl -H "X-API-Key: $KEY" "$BASE/api/v1/summary/daily?product_type=SWATCH&season=F27&from=2026-11-23"
# Status per produk (pengganti kolom STATUS Persection), mis. "Attach Header 4/8, 2 dikerjakan"
curl -H "X-API-Key: $KEY" "$BASE/api/v1/items?season=F27&status=wip&limit=100"
# Laporan gudang: SY vs Wholesale, per line, koleksi, hari, dan barcode belum lengkap (4/8)
curl -H "X-API-Key: $KEY" "$BASE/api/v1/report/st5?season=F27&from=2026-12-01&to=2026-12-14"
```

| Endpoint | Isi |
|---|---|
| `/api/v1/summary/collections` | Per koleksi (atau `group_by=rep|line|so|channel`): total, queue, wip, qc_final, done, not_done, % |
| `/api/v1/summary/stages` | Per tahap alur: done / not_yet |
| `/api/v1/summary/daily` | Per tanggal: plan, kumulatif, actual, selisih, sisa |
| `/api/v1/items`, `/api/v1/items/{barcode}` | Status per produk (`status=queue|wip|done|partial`), progres per proses, pekerjaan terbuka, riwayat scan |
| `/api/v1/shipment?date=&channel=` | Papan shipment: order, diterima, WIP, dipacking per order, line, kanal, klasifikasi (`channel=Wholesale` atau `SY`: hanya order kanal itu) |
| `/api/v1/report/output`, `/report/output/monthly`, `/report/output/log` | Output ST5 per line per hari / bulan (SY, WH0, Sample, Swatch) dan log scan + pivot |
| `/api/v1/report/production?product_type=` | Dashboard laporan: target kanban vs pcs per tahap, per SO, dan masalah (belum sampai ST5, ditahan, macet, qty tidak cocok) |
| `/api/v1/analysis/output`, `/processes`, `/products`, `/workers`, `/options` | Analisis: pcs selesai per proses per hari + rencana, kinerja proses, posisi barang/SO/tipe, worker |
| `/api/v1/report/st5` | Laporan gudang: diterima vs kanban per kanal, line, koleksi, hari; `stages` (WIP, dikirim ke ST5, belum lengkap, done) dengan daftarnya |
| `/api/v1/wip`, `/api/v1/output/hourly`, `/api/v1/stations`, `/api/v1/scans/recent` | Data andon (`/scans/recent?channel=` hanya scan produk kanal itu; tiap baris membawa `product.channel` dan `so_number`) |
| `/api/v1/dashboard` | Semua data andon dalam satu request |
| `/api/v1/stream` | Realtime (Server-Sent Events): setiap perubahan (`scan`, `flag`, `warehouse`, `shipment`, `import`, `master`) dengan `id`, plus `station`; yang terlewat dikirim ulang setelah reconnect |
| `/api/v1/changes?after=` | Perubahan yang sama untuk dashboard yang polling dari server |

**Realtime** (`docs/superpowers/specs/2026-12-10-change-feed-design.md`): setiap perubahan data
punya nomor urut (`seq`). Event adalah tanda untuk mengambil ulang endpoint di atas, bukan data untuk
dihitung sendiri. Buka stream dulu, baru ambil data awal:

```js
// EventSource tidak bisa mengirim header, jadi key lewat query.
const events = new EventSource(`${BASE}/api/v1/stream?line=PARWATI&api_key=${KEY}`)
let timer
const refresh = () => { clearTimeout(timer); timer = setTimeout(loadEverything, 1000) }
for (const type of ['scan', 'flag', 'warehouse', 'shipment', 'import', 'master']) {
  events.addEventListener(type, refresh)
}
events.addEventListener('reset', loadEverything)  // terlalu banyak yang terlewat: ambil ulang semua
loadEverything()
```

Event `scan` berisi baris feed (sama dengan `/scans/recent`), jenis lain berisi
`{seq, type, line_code, keys, created_at}`. Kalau koneksi putus, browser otomatis menyambung lagi
dengan `Last-Event-ID` dan server mengirim ulang yang terlewat (paling banyak 1000; lebih dari itu
event `reset`).

Dari server (tanpa koneksi terbuka), simpan `last_seq` lalu tanya lagi:

```bash
curl -H "X-API-Key: $KEY" "$BASE/api/v1/changes"            # {"changes": [], "last_seq": 1520, ...}
curl -H "X-API-Key: $KEY" "$BASE/api/v1/changes?after=1520" # yang berubah sejak itu, urut seq
```

`reset: true` berarti kursor sudah terlalu lama (riwayat disimpan 30 hari) atau database di-reset:
ambil ulang data, lalu lanjut dari `last_seq`.

Definisi angka dalam pcs, dihitung per proses (satu barcode = satu baris kanban dengan `qty`):
**queue** belum mulai di tahap wajib pertama; **wip** = total − queue; **qc_final** sudah sampai QC
FINAL atau lebih jauh; **done** pcs yang SELESAI di tahap terakhir (diterima gudang);
**completion_pct** = done / total. Kanal: ACCOUNT `SY` = SY, `WH0`/`SAMPLE WH0` = Wholesale.

## Deploy ke reports-vm

**Push ke `main` = deploy ke produksi.** GitHub Actions (`.github/workflows/ci.yml`) menjalankan cek
backend (ruff, mypy, pytest dengan Postgres) dan frontend (oxlint, vitest, build) di setiap push dan PR.
Push ke `main` yang lolos membangun image backend dan frontend ke GHCR
(`ghcr.io/wooden-ships-knits/production-tracker-{backend,frontend}:<commit>`). Setelah
image jadi, job `deploy` masuk ke VM lewat SSH dan menjalankan `deploy/update.sh`: ia menarik image commit
itu, membuat `pg_dump` ke `backups/`, memindahkan checkout ke commit itu, lalu `docker compose up` (migrasi
jalan saat backend start). Tidak ada cron. CI merah = tidak ada image = tidak deploy. Log: job `deploy` di
tab Actions GitHub.

Sekali di VM, di `~/production-tracker` (user `ai_automation`; Docker di VM sudah login ke `ghcr.io`):

```bash
cp .env.example .env && chmod 600 .env
# isi: ADMIN_PASSWORD, SESSION_SECRET (openssl rand -hex 32), POSTGRES_PASSWORD (openssl rand -hex 24,
# sebelum start pertama), FRONTEND_PORT=8230 (8098 sudah dipakai di VM),
# COMPOSE_FILE=docker-compose.yml:docker-compose.prod.yml
sh deploy/update.sh                   # deploy pertama (butuh CI main sudah hijau sekali)

sudo cp deploy/host-nginx.conf /etc/nginx/sites-available/production-tracker
sudo ln -s /etc/nginx/sites-available/production-tracker /etc/nginx/sites-enabled/
sudo nginx -t && sudo systemctl reload nginx
sudo certbot --nginx -d production.pt-infashion.com
# lalu COOKIE_SECURE=true di .env dan: docker compose up -d backend

```

Key untuk job `deploy` (sekali, di komputer admin). `restrict,command=...` membuat key ini hanya bisa
menjalankan `update.sh`, bukan membuka shell di VM:

```bash
ssh-keygen -t ed25519 -N "" -C github-actions-production-tracker -f deploy_key
echo "restrict,command=\"sh /home/ai_automation/production-tracker/deploy/update.sh\" $(cat deploy_key.pub)" |
  ssh reports-vm 'cat >> ~/.ssh/authorized_keys'
# isi file deploy_key -> GitHub: Settings > Secrets and variables > Actions > secret DEPLOY_SSH_KEY
rm deploy_key deploy_key.pub
```

- **Port** container hanya di `127.0.0.1`; host nginx memberi HTTPS (`deploy/host-nginx.conf`, termasuk
  lokasi `/api/v1/stream` tanpa buffering).
- **Backup**: service `backup` (`docker-compose.prod.yml`) menulis `pg_dump` tiap malam pukul 02:00 WITA
  ke `backups/`, plus satu sebelum setiap deploy; 14 hari disimpan.
- **Deploy gagal** (backend tidak sehat dalam 5 menit, `pg_dump` gagal, checkout bentrok): job `deploy`
  merah. Push perbaikan, atau "Re-run failed jobs" di Actions untuk mencoba lagi.
- **Rollback**: isi `DEPLOY_PIN=<commit>` di `.env` lalu `sh deploy/update.sh` di VM (migrasi tidak dibalik: kembali ke
  sebelum migrasi = restore `backups/pre-deploy-*.dump`); hapus baris itu dan jalankan lagi untuk ikut `main`.
- Di VM tidak ada `--build` dan tidak ada edit kode: checkout-nya diatur `update.sh`. Jangan `make seed`.
- **Layar Shipment**: isi di `.env` `WH0_SHEET_ID` (ID sheet PROBLEM LIST - REPS dari URL-nya, tab Shipment Plan:
  WH0 untuk sekarang), `SHOPIFY_DRIVE_FILE_ID` (file LIST SHIPMENT SHOPIFY) dan
  `GOOGLE_CREDENTIALS_PATH=/run/credentials/<file>.json`. Taruh key service account Google (yang dipakai web-apps,
  dialy-report-bot) di `~/production-tracker/credentials/`; sheet dan file itu harus dibagikan ke service account itu
  (`client_email` di file key-nya). Lalu `docker compose up -d backend`. Kosong = layar Shipment menulis "Sumber data
  shipment belum disetel." Tanpa `WH0_SHEET_ID` WH0 dibaca dari export paid-orders wholesale-dashboard
  (`WHOLESALE_API_URL` = alamat wholesale-dashboard, `WHOLESALE_API_KEY` = `EXPORT_API_KEY` di sana; perlu branch
  `feat/paid-open-orders-exclude` lalu `feat/paid-orders-export` terdeploy, kalau tidak layar menulis
  "wholesale-dashboard menjawab 404").
- **FCL / AIR di /st5** dibaca dari salinan Salesforce milik web-apps (database `shopify` di container
  `warehouse-postgres`, yang juga dibaca wholesale dashboard), hanya tabel `salesforce.sales_order`. Sekali di
  VM: buat role read-only, isi alamatnya di `.env`, lalu deploy ulang. `update.sh` menambah
  `docker-compose.warehouse.yml` (backend ikut jaringan `report-generator_default`) hanya bila
  `SALESFORCE_DATABASE_URL` terisi; kosong = tidak ada FCL / AIR, sisanya jalan seperti biasa.

  ```bash
  docker exec -i warehouse-postgres psql -U postgres -d shopify -v pw="'<password>'" < deploy/warehouse-role.sql
  # role yang sudah ada (dibuat sebelum 2026-12-24) belum boleh membaca daftar benang; sekali saja:
  #   docker exec -i warehouse-postgres psql -U postgres -d shopify \
  #     -c "GRANT SELECT ON salesforce.product, salesforce.product_detail TO tracker_reader"
  # .env (produksi, dan staging di ~/production-tracker-dev bila ikut):
  #   SALESFORCE_DATABASE_URL=postgresql://tracker_reader:<password>@postgres:5432/shopify
  sh deploy/update.sh   # atau deploy berikutnya; commit yang sama: docker compose -f ... up -d backend
  docker compose exec backend python -c "from app import sf_shipping; sf_shipping.refresh(); print(sf_shipping.status())"
  ```

Server lokal di LAN pabrik juga bisa: `BIND_ADDR=0.0.0.0` di `.env`. Halaman scan butuh HTTPS untuk
service worker dan wake lock; di LAN pakai sertifikat (mis. mkcert) yang dipasang di tiap perangkat.

## Staging di reports-vm

**Push ke `dev` = deploy ke staging**, salinan terpisah di VM yang sama untuk mencoba perubahan (dan
migrasinya) pada data produksi sebelum masuk `main`: https://production-dev.34-101-92-203.sslip.io (dan
production-dev.pt-infashion.com setelah DNS-nya ada). CI sama seperti `main`; job `deploy-staging` menjalankan
`deploy/update.sh` di `~/production-tracker-dev`, yang `.env`-nya berisi `DEPLOY_ENV=staging`: ikut branch
`dev`, project compose sendiri `production-tracker-dev` (`docker-compose.staging.yml`: container, network dan
volume database sendiri, image `:deployed-staging`), tanpa backup malam dan tanpa `pg_dump` sebelum deploy.
Produksi dan staging tidak pernah deploy bersamaan (satu lock `~/.production-tracker-deploy.lock`).

- **Data**: `sh deploy/staging-refresh-db.sh` di `~/production-tracker-dev` mengganti database staging dengan
  salinan produksi (`pg_dump` dari container db produksi, hanya dibaca), lalu backend memigrasikannya ke commit
  staging. Semua yang dibuat di staging sejak refresh terakhir hilang. Akun, password dan API key ikut tersalin:
  login staging sama dengan produksi (kecuali `admin`, yang memakai `ADMIN_PASSWORD` staging).
- **Bar demo** (ubah status job tanpa scan, admin saja): `DEMO_TOOLS=true` di `~/production-tracker-dev/.env`, lalu
  `sh deploy/staging-refresh-db.sh` (menulis penanda database yang juga dibutuhkan bar ini). Produksi tidak punya
  keduanya, jadi bar ini tidak pernah muncul di sana. Lokal: `make dev-demo` (database sendiri `tracker_demo`),
  `make dev-demo-reset` untuk mulai dari awal, `make dev-bg` kembali ke database biasa.
- **Coba branch fitur**: `git push -f origin feat/xyz:dev`. Migrasi yang sudah jalan di staging tidak dibalik:
  kalau branch berikutnya tidak punya migrasi itu, refresh dulu databasenya.
- **Stack lokal di database staging**: `docker-compose.staging-db.yml` di `COMPOSE_FILE` `.env` Mac (ganti
  `docker-compose.prod-db.yml`) dan `STAGING_POSTGRES_PASSWORD` = `POSTGRES_PASSWORD` staging, lalu `make up`:
  tunnel SSH ke port 5463 VM (psql di 127.0.0.1:15463), tanpa migrasi (staging bermigrasi lewat deploy `dev`).
- Dropbox, sinkron kanban dan Google Sheet mati di staging selama `.env`-nya tidak berisi link / key; isi
  kalau perlu (semuanya hanya membaca dari luar, menulis ke database staging saja).
- **Layar Shipment** di staging: setelan yang sama seperti produksi di `~/production-tracker-dev/.env`, key di
  `~/production-tracker-dev/credentials/`.

Sekali di VM (`ai_automation`):

```bash
git clone https://github.com/Wooden-Ships-Knits/production-tracker.git ~/production-tracker-dev
cd ~/production-tracker-dev && cp .env.example .env && chmod 600 .env
# isi: DEPLOY_ENV=staging, COMPOSE_FILE=docker-compose.yml:docker-compose.prod.yml:docker-compose.staging.yml,
# FRONTEND_PORT=8240, BACKEND_PORT=8041, DB_PORT=5463 (8230/8040/5462 milik produksi),
# ADMIN_PASSWORD, SESSION_SECRET, POSTGRES_PASSWORD baru (bukan milik produksi), COOKIE_SECURE=true
sh deploy/staging-refresh-db.sh       # database = salinan produksi (app jalan setelah deploy pertama)

sudo cp deploy/host-nginx-staging.conf /etc/nginx/sites-available/production-tracker-dev
sudo ln -s /etc/nginx/sites-available/production-tracker-dev /etc/nginx/sites-enabled/
sudo nginx -t && sudo systemctl reload nginx
sudo certbot --nginx -d production-dev.34-101-92-203.sslip.io
```

Key untuk job `deploy-staging` (sekali, di komputer admin), hanya bisa menjalankan `update.sh` staging:

```bash
ssh-keygen -t ed25519 -N "" -C github-actions-production-tracker-staging -f staging_key
echo "restrict,command=\"sh /home/ai_automation/production-tracker-dev/deploy/update.sh\" $(cat staging_key.pub)" |
  ssh reports-vm 'cat >> ~/.ssh/authorized_keys'
gh secret set STAGING_DEPLOY_SSH_KEY < staging_key
rm staging_key staging_key.pub
```

Lalu buat branch `dev` (`git push origin main:dev`): CI-nya membangun image dan men-deploy staging.

## Tes

```bash
make test       # pytest (Postgres asli, database tracker_test) + vitest
make lint       # ruff + mypy, oxlint + tsc
make simulate   # latensi scan sampai dashboard pada stack yang jalan (target < 1 detik)
```

## Belum termasuk (fase berikutnya)

MQTT/edge box, lapisan AI, WhatsApp, tulis balik ke Google Sheet, ekspor CSV/Excel laporan, detail
produk saat stasiun offline, identitas leader saat konfirmasi, alur terpisah per bagian rajut. Kontrak API dan kolom `scan_events.source` sudah disiapkan untuk edge box.
