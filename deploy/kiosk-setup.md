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

## Pertama kali di stasiun

1. Buka `/scan` di perangkat stasiun.
2. Ketuk stasiun tempat perangkat ini dipasang (mis. RAJUT). Tidak perlu kode. Stasiun yang sedang
   dipakai perangkat lain diberi tanda dan minta konfirmasi dulu.
3. Header menampilkan `LINE PARWATI – RAJUT` (line dan nama stasiun) dan proses bawaannya.
4. Operator scan kartu NIK (atau ketik NIK lalu **Masuk**).
5. Siapkan kartu di stasiun: MULAI, SELESAI, PULANG (kartu yang sudah ada terbaca; cetak yang
   kurang dari Admin > **Kartu MULAI/SELESAI**) dan kartu proses (Admin > **Kartu proses**).

Salah pilih stasiun: ketuk **Ganti stasiun** di pojok kanan atas (hanya bisa kalau semua scan di
perangkat sudah dikonfirmasi dan terkirim). Admin > Stasiun > **Cabut perangkat** memaksa perangkat
memilih stasiun lagi.

## Konfirmasi line leader

Scan worker menunggu di daftar "Belum dikonfirmasi" di perangkat (tidak hilang kalau browser
ditutup). Leader menekan **Konfirmasi**, memeriksa daftar, lalu **Konfirmasi & simpan**. Jumlah yang
belum dikonfirmasi tampil juga di dashboard line.

## Kalau jaringan putus

Scan dan konfirmasi tetap jalan; yang sudah dikonfirmasi disimpan di perangkat. Header menunjukkan
"N scan menunggu terkirim". Saat jaringan kembali, scan dikirim otomatis sesuai urutan; tidak ada
yang hilang dan tidak ada yang dobel. Jangan menutup browser dengan menghapus data situs.
