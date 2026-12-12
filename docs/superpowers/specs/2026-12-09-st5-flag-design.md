# Desain: penerimaan ST5 per potong dan scan yang ditahan (flag)

- Tanggal: 2026-12-09
- Mengubah: `2026-12-07-flow-v2-design.md` §3 (pemenuhan bertahap di ST5). Bagian lain tetap berlaku.
- Sumber: file `Example - OutputFinalLine20260702.xlsm` (sheet Menu, Master, SOP) + diskusi:
  setiap potong baju punya tag barcode (isi sama untuk satu job kanban, tanpa nomor urut), dan tag
  kadang salah tempel di baju lain (human error).

## 1. Kenapa

Di Excel, ST5 scan barcode di sheet Menu dan qty diambil dari Master. Barcode yang muncul dua kali
diwarnai merah ("jika kolom (D) ada yang merah itu berarti double", SOP) lalu dicek manual. Contoh
di file: `53021732156` (qty 5) di-scan 2 pcs lalu 3 pcs.

Dua kasus yang harus ditangani:

1. Kanban 8 pcs, yang dikirim ke gudang baru 2: gudang menerima 2, sisanya tetap terbuka.
2. Barcode yang sama muncul lagi di ST5: ditandai dan diputuskan oleh operator ST5.

## 2. Aturan

**Satu tag = satu potong (kiosk, stasiun dengan `default_action = SELESAI`, yaitu ST5).**
Qty awal 1. Scan tag barcode yang sama selama scan itu masih di layar menambah 1 potong (scan ulang
dalam 0,7 detik dianggap scanner membaca dua kali dan diabaikan). Kartu SELESAI/GUDANG tidak
mengosongkan hitungan. Qty tetap bisa diubah dengan − / +.

**Barcode yang sudah pernah diterima ditahan (server, `scans._repeat_receipt`).** SELESAI di tahap
terakhir route untuk barcode yang `finished_qty`-nya di tahap itu sudah > 0, atau yang masih punya
flag terbuka, disimpan dengan `status = FLAGGED`:

- tidak menambah `process_progress`, tidak dihitung diterima, order, laporan, atau dashboard;
- respons `result = "FLAGGED"`, `reason_code = "DUPLICATE_RECEIPT"`, teks
  "Barcode ini sudah pernah diterima di ST5 (2/8): ditahan, cek di Perlu dicek";
- diperiksa sebelum batas qty, jadi tag ke-9 untuk job 8 pcs juga masuk flag, tidak ditolak.

Penerimaan pertama tetap mengikuti aturan lama (OVER_QTY, ORDER_FULL, SHIPMENT_CLOSED). Tahap lain
tidak terkena: barang memang berpindah sebagian-sebagian.

Kiosk menebak hal yang sama (`lib/slot.ts`): kalau ST5 sudah > 0 atau ada draft barcode yang sama,
scan tetap bisa ditambah dengan judul kuning "! Barcode ini sudah pernah diterima".

**Operator ST5 memutuskan (`app/flags.py`).** Di layar `/scan` ST5, section "Perlu dicek (N)" di
bawah kotak scan selalu terlihat (stasiun lain hanya kalau ada flag). Isinya flag stasiun itu:
produk, siapa yang scan, dan penerimaan sebelumnya. Keputusan dicatat atas nama
operator yang sedang login (NIK):

- **Terima**: pcs dihitung lewat `scans.accept_held`, dengan batas yang sama seperti scan baru (qty
  job, qty order, shipment ditutup). Kalau melebihi, keputusan ditolak (409) dan flag tetap terbuka
  untuk dibuang. Server menambah event ACCEPTED baru pada `scanned_at` scan aslinya
  (`detail.resolves` = scan yang ditahan), jadi semua ringkasan yang membaca event ACCEPTED langsung
  benar.
- **Buang**: tidak dihitung (tag salah tempel, atau potong yang ter-scan dua kali).

**Halaman sendiri: Penerimaan ST5 (`/st5`).** Menu "Penerimaan ST5", terpisah dari Produksi
(`/scan`). Hanya stasiun dengan `default_action = SELESAI` yang bisa dipilih di sini, dan stasiun itu
tidak lagi muncul di `/scan`. Masing-masing layar menyimpan stasiunnya sendiri di perangkat.
Di `/st5` tidak perlu scan ID Karyawan: operator langsung scan tag barang (scan dicatat tanpa
`operator_badge`; keputusan flag dicatat atas stasiun, migrasi `0009`). SELESAI dan kartu GUDANG terisi sendiri
(scan kartu proses atau SELESAI di sini hanya diberi tahu "cukup scan tag barang"). Di bawah
kotak scan ada dua section:

- **Baru di-scan**: setiap tag masuk ke sini dulu (draft di perangkat), dengan masalahnya kalau ada
  (`lib/receiving.ts`, aturan sama dengan server): barcode tidak terdaftar, melebihi qty kanban,
  order penuh atau shipment ditutup (hanya bisa **Hapus**), atau barcode yang sudah pernah diterima
  / sudah ada di daftar (**Terima** = qty lain dari job ini, dikirim dengan `repeat_ok`; **Buang** = tag
  salah). Tombol **Simpan** baru aktif kalau semua masalah sudah selesai, lalu mengirim semua tag
  sekaligus. Yang ternyata ditahan atau ditolak server kembali ke daftar ini (Terima/Buang lewat
  API flag, atau Tutup), begitu juga flag terbuka dari sesi lain.
- **Sudah disimpan hari ini**: kolom seperti sheet Menu di Excel: CODE, DATE, TIME, SO, STYLE,
  COLOR, SIZE, QTY, ACCOUNT, LINE, STATUS (`GET /api/station/receipts`).

- **Output ST5 hari ini** (di samping kotak scan produk: kiri scan, kanan grafik; bertumpuk di
  layar sempit): grafik "ST 5" seperti di sheet Menu Excel, per line kolom SY dan WH0 berdampingan
  (Sample dan Swatch ikut kalau ada datanya), dari data yang sudah disimpan
  (`/api/v1/report/output`), diperbarui realtime lewat stream setiap ada penerimaan (dari perangkat
  mana pun). Kapasitas dan variance dari Excel tidak ditampilkan karena tidak ada data manpower.
  Grafik yang sama ada di `/laporan`, tab Output per line, untuk periode yang dipilih.

Scan dengan `repeat_ok` dihitung langsung dengan peringatan `REPEAT_CONFIRMED` (tetap dibatasi qty
job dan order). Penerimaan di tahap terakhir tidak terkena debounce: tag kedua beberapa detik
kemudian ditahan atau dikonfirmasi, bukan dibuang.

**Edit data yang sudah disimpan.** Tombol **Edit** di setiap baris "Sudah disimpan hari ini"
(`/st5`) dan di tab Log scan ST5 (`/laporan`). Pilihan: **Batalkan scan ini**, **Ubah qty**, atau
**Ganti barcode** (bisa diketik atau scan tag yang benar), dengan alasan wajib (pilihan cepat: Salah
scan, Tag salah tempel, Qty salah, Ter-scan dua kali, atau tulis sendiri). Dicatat atas nama admin /
leader yang login (leader hanya line-nya). Tidak ada data yang ditimpa: pengurangan jadi UNRECEIVE
yang terhubung ke scan aslinya, penambahan jadi penerimaan baru (dengan batas qty job dan order).
Daftar menampilkan qty setelah koreksi ("2 dari 3", "5 dari 3", "Dibatalkan") dan alasannya; laporan
menghitung koreksi pada hari scan aslinya. Penambahan (2026-12-12) termasuk penerimaan yang dikoreksi:
satu penerimaan tetap satu baris (qty = di-scan + ditambah − dikurangi, bukan baris "Hasil koreksi"
sendiri), di log `/laporan` baris SCAN-nya memuat pcs tambahan dan pengurangan tetap baris KOREKSI;
total tidak berubah. Ganti barcode tetap dua baris: yang lama dibatalkan, barcode baru penerimaan
sendiri (job lain).

## 3. Data

Migrasi `0008`:

- `scan_events.status` boleh `FLAGGED` (`reject_reason` tetap kosong; kode ada di `warnings`).
- `scan_flag_resolutions` (append-only, satu baris per flag): `scan_id`, `decision`
  (`ACCEPT`/`DISCARD`), `qty`, `operator_badge`/`operator_id`, `station_id`, `accepted_scan_id`
  (event ACCEPTED untuk ACCEPT), `resolved_at`.

## 4. API

- `POST /api/scans` → `result` bisa `FLAGGED`.
- `GET /api/station/flags` → flag terbuka di stasiun ini (`FlagOut`).
- `POST /api/stations/{id}/flags/{scan_id}/resolve` `{decision, qty?, operator_badge}` → `FlagResolved`.
  Keputusan yang sama diulang mengembalikan hasil tersimpan; keputusan berbeda 409. `qty` (ACCEPT)
  boleh lebih kecil dari yang di-scan.
- `GET /api/v1/scans/recent` dan feed SSE: `status` bisa `FLAGGED` (dashboard: "! Ditahan").

## 5. Belum termasuk

- Jumlah flag terbuka belum tampil di `/laporan`, dashboard andon, atau `/api/v1` selain feed scan.
- Memindahkan potong yang salah tag ke barcode lain: sekarang cukup "Buang" lalu scan barcode yang
  benar.
