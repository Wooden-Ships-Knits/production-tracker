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

1. Admin > **Stasiun** > pilih stasiun > **Buat kode pairing**. Kode berlaku 10 menit.
2. Di perangkat stasiun: ketik 6 angka itu, atau scan barcode kode di layar admin.
3. Header menampilkan `LINE PARWATI – KNIT` (line dan proses stasiun).
4. Operator scan kartu NIK (atau ketik NIK lalu **Masuk**).
5. Tempel kartu perintah (Admin > **Kartu perintah**): `CMD-MULAI`, `CMD-SELESAI`, `CMD-LOGOUT`.

## Kalau jaringan putus

Scan tetap diterima dan disimpan di perangkat (layar biru "Tersimpan"). Header menunjukkan
"N scan menunggu terkirim". Saat jaringan kembali, scan dikirim otomatis sesuai urutan; tidak ada
yang hilang dan tidak ada yang dobel. Jangan menutup browser dengan menghapus data situs.
