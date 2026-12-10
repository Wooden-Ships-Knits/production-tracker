# Setup stasiun scan (kiosk)

Satu stasiun = satu perangkat (PC mini atau tablet) + satu scanner USB/Bluetooth mode keyboard (HID).

## Scanner

- Mode **keyboard / HID**, layout keyboard **US**.
- Akhiran (suffix) **Enter** setelah setiap barcode. Ini sama dengan setting yang dipakai Excel sekarang.
- Tidak perlu awalan (prefix).
- Cek cepat: buka Notepad, scan satu barcode produk. Harus muncul angka lalu pindah baris.

## PC Windows

1. Pasang Google Chrome.
2. Buat shortcut dengan target:

   ```
   "C:\Program Files\Google\Chrome\Application\chrome.exe" --kiosk https://tracker.pt-infashion.com/scan --autoplay-policy=no-user-gesture-required --overscroll-history-navigation=0 --disable-pinch --noerrdialogs --disable-session-crashed-bubble
   ```

   `--autoplay-policy` supaya bunyi OK/ditolak langsung keluar tanpa klik dulu.
3. Taruh shortcut itu di folder Startup (`Win+R`, ketik `shell:startup`) supaya terbuka otomatis saat PC menyala.
4. Settings > System > Power: layar dan sleep **Never**. Matikan screensaver.
5. Keluar dari mode kiosk: `Alt+F4`.

## Tablet Android

1. Chrome: buka `https://tracker.pt-infashion.com/scan`, menu > **Add to Home screen**. Ikon Tracker
   membuka halaman scan layar penuh.
2. Settings > Display: Screen timeout paling lama. Halaman scan juga meminta layar tetap menyala.
3. Kunci tablet ke aplikasi ini dengan **Screen pinning** (Settings > Security), atau pakai aplikasi
   kiosk seperti Fully Kiosk Browser dengan start URL di atas.
4. Scanner Bluetooth: pasangkan sebagai keyboard. Keyboard virtual tidak akan muncul karena halaman
   scan tidak punya kolom isian.

## HP Android sebagai scanner (simulasi, atau stasiun tanpa scanner USB)

HP hanya scanner, sisanya di komputer (`/hp`). Komputer stasiun membuka `/scan` seperti
biasa (pilih stasiun, mis. EMBRO). Di HP buka `/hp`, pilih stasiun yang sama (tanda "Komputer
aktif"), lalu arahkan kamera ke kartu ID Karyawan, barcode, kartu proses, lalu kartu MULAI/SELESAI.
Setiap kode langsung muncul di komputer, sama persis seperti scan dari scanner USB; qty, Tambah dan
konfirmasi leader dilakukan di komputer. HP menampilkan per kode "Terkirim ke komputer", atau
"Belum sampai" kalau komputer stasiun itu belum membuka `/scan` (scan lagi setelah dibuka). Kode
tidak disimpan di HP: kalau gagal terkirim, scan ulang. (`/scan` sendiri tidak punya tombol kamera.)

Satu label dibaca sekali selama masih di depan kamera; untuk scan ulang label yang
sama, jauhkan dulu kamera sebentar.

Kartu bisa di-scan dari kertas cetakan atau langsung dari layar laptop (Admin > Kartu proses,
Admin > Kartu MULAI/SELESAI).

Chrome hanya mengizinkan kamera di HTTPS atau `localhost`. Pilih salah satu:

**A. Lewat Wi-Fi dengan HTTPS lokal (tanpa flag Chrome, tanpa kabel)**

Sekali di laptop:
1. `brew install mkcert`, lalu `make certs` (memakai IP Wi-Fi laptop; atau `make certs IP=192.168.10.71`).
   Sertifikat masuk `data/local/certs/` (tidak ikut git). Root CA-nya ada di `$(mkcert -CAROOT)/rootCA.pem`.
2. Di `.env`: `BIND_ADDR=0.0.0.0`, `COMPOSE_FILE=docker-compose.yml:docker-compose.https.yml`,
   `HTTPS_PORT=8443`, lalu `make up`. App terbuka untuk jaringan lokal: ganti password Admin dulu
   kalau jaringannya dipakai bersama.

Sekali di HP:
3. Kirim `rootCA.pem` ke HP (mis. `adb push`, Google Drive, atau sementara lewat
   `docker compose cp "$(mkcert -CAROOT)/rootCA.pem" frontend:/usr/share/nginx/html/production-tracker-rootCA.crt`
   lalu buka `http://<ip-laptop>:8098/production-tracker-rootCA.crt` di HP; hilang lagi setelah `make up`).
4. Pasang sebagai sertifikat CA: Settings > Security and privacy > More security settings > Install from
   device storage > **CA certificate** (nama menu beda sedikit per merek HP), pilih file tadi.

Setelah itu:
5. Buka `https://<ip-laptop>:8443/hp` di Chrome HP, izinkan kamera. Tidak ada peringatan keamanan.

Dengan hot reload (`make dev`, atau `make dev-bg` di latar belakang): kalau sertifikat ada, `make dev`
juga menyalakan `https://<ip-laptop>:8443` di depan Vite (`docker-compose.dev-https.yml`), jadi HP dan
komputer lain di Wi-Fi ikut ter-update sendiri setiap kode diubah. Root CA bisa diunduh langsung di
`https://<ip-laptop>:8443/rootCA.crt` setelah `cp "$(mkcert -CAROOT)/rootCA.pem" data/local/certs/`
(hanya bagian publik; jangan pernah menyalin `rootCA-key.pem`). Komputer lain: pasang file yang sama
sebagai root CA tepercaya (macOS: Keychain Access > System; Windows: Trusted Root Certification
Authorities), lalu buka `https://<ip-laptop>:8443/scan`.

Kalau IP laptop berubah (Wi-Fi lain), jalankan `make certs` lagi dan `make up`. Root CA di HP tetap
berlaku. Kalau HP tidak bisa membuka halaman: cek firewall macOS (System Settings > Network >
Firewall) mengizinkan Docker.

**B. Lewat kabel USB (tanpa flag, tanpa ubah `BIND_ADDR`)**

1. HP: Settings > About phone, ketuk Build number 7 kali; lalu Developer options > **USB debugging**.
2. Laptop: pasang `adb` (`brew install --cask android-platform-tools`), colok HP, izinkan debugging di HP.
3. `make phone` (meneruskan port 8098 dan 5190 HP ke laptop).
4. Di Chrome HP buka `http://localhost:8098/hp` (`:5190` untuk `make dev`).

Tanpa kamera, HP bisa juga dipakai sebagai scanner untuk stasiun di laptop/PC dengan aplikasi yang
mengirim hasil scan sebagai ketikan keyboard (mode keyboard Bluetooth). Halaman scan hanya menerima
ketikan yang sangat cepat (setiap huruf dalam 50 ms) dan diakhiri Enter; pastikan aplikasinya mengirim
sekaligus, bukan huruf demi huruf dengan jeda.

## Pertama kali di stasiun

1. Buka `/scan` di perangkat stasiun.
2. Ketuk stasiun tempat perangkat ini dipasang (mis. RAJUT). Tidak perlu kode. Stasiun yang sedang
   dipakai perangkat lain diberi tanda dan minta konfirmasi dulu.
3. Header menampilkan `LINE PARWATI – RAJUT` (line dan nama stasiun) dan apa yang harus di-scan.
4. Operator scan kartu ID Karyawan.
5. Siapkan kartu di stasiun: MULAI, SELESAI, PULANG (kartu yang sudah ada terbaca; cetak yang
   kurang dari Admin > **Kartu MULAI/SELESAI**) dan kartu proses (Admin > **Kartu proses**).

Salah pilih stasiun: ketuk **Ganti stasiun** di pojok kanan atas (hanya bisa kalau semua scan di
perangkat sudah dikonfirmasi dan terkirim). Admin > Stasiun > **Cabut perangkat** memaksa perangkat
memilih stasiun lagi.

## Konfirmasi line leader

Scan worker menunggu di daftar "Belum dikonfirmasi" di perangkat (tidak hilang kalau browser
ditutup). Leader menekan **Konfirmasi**, memeriksa daftar, lalu **Konfirmasi & Simpan**. Jumlah yang
belum dikonfirmasi tampil juga di dashboard line.

## Kalau jaringan putus

Scan dan konfirmasi tetap jalan; yang sudah dikonfirmasi disimpan di perangkat. Header menunjukkan
"N scan menunggu terkirim". Saat jaringan kembali, scan dikirim otomatis sesuai urutan; tidak ada
yang hilang dan tidak ada yang dobel. Jangan menutup browser dengan menghapus data situs.
