# Bunian Jokna — Kasir & Stok

Aplikasi kasir multi-toko lokal: satu akun memiliki satu toko, dengan data produk dan transaksi terpisah. Antarmuka HTML/CSS/JavaScript menggunakan backend Node.js + SQLite. Node.js 22.13 atau lebih baru diperlukan karena aplikasi menggunakan modul bawaan `node:sqlite`.

## Menjalankan

Dari folder proyek, jalankan:

```sh
node server.js
```

Lalu buka **http://localhost:8000** di browser pada perangkat yang sama. Biarkan proses server berjalan selama aplikasi digunakan. Tekan `Ctrl+C` di Termux untuk menghentikannya.

## Login

Daftar dengan nama toko, email, dan sandi minimal 8 karakter, lalu masukkan OTP yang dikirim lewat email. Setiap akun hanya dapat mengakses data tokonya sendiri. Lupa sandi juga memakai OTP email; kode berlaku 15 menit dan maksimal 5 kali percobaan.

## Konfigurasi email OTP

Salin `.env.example` menjadi `.env`, lalu isi SMTP email pengirim. Contoh menggunakan Gmail SMTP pada port 465: aktifkan verifikasi 2 langkah di akun Google, buat App Password, lalu masukkan email dan App Password ke `SMTP_USER`, `SMTP_PASS`, dan `SMTP_FROM`. Jangan gunakan atau kirim kata sandi utama akun email. Mulai ulang server setelah mengubah `.env`.

## Fitur

- Daftar dan login email dengan OTP verifikasi, serta reset sandi melalui OTP email.
- Menu terpisah untuk pilih produk, keranjang, dan tambah produk.
- Cari dan filter produk berdasarkan kategori.
- Tambah, edit, dan hapus produk, termasuk foto produk.
- Keranjang memeriksa ketersediaan stok.
- Pembayaran tunai menerima nominal manual, menghitung kembalian, mengurangi stok, dan menyimpan transaksi secara atomik.
- Resi transaksi bisa dicetak melalui dialog print browser.
- Ringkasan penjualan hari ini dan peringatan stok menipis.
- Foto diperkecil otomatis lalu disimpan di database SQLite.
- Laporan penjualan berdasarkan periode tanggal.
- Cetak laporan dan cetak banyak resi terpilih sekaligus pada thermal 58 mm.
- Ekspor daftar stok ke CSV.

Database dibuat otomatis sebagai `kasir.sqlite` di folder proyek. Produk contoh dimasukkan saat database pertama kali dibuat. Jangan hapus file database jika ingin mempertahankan data.

Logo toko tersimpan di `assets/bunian-jokna-logo.png`.

## GitHub dan deploy otomatis

Project ini siap dijalankan sebagai layanan Node.js. `npm start` menjalankan server. Versi Node.js minimal 22.13 diperlukan. Pada hosting, arahkan `DB_PATH` ke file di dalam disk persisten (contoh Render: `/var/data/kasir.sqlite`) dan gunakan `HOST=0.0.0.0`. Simpan `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, dan `SMTP_FROM` sebagai environment variables rahasia di dashboard hosting; jangan masukkan `.env` ke GitHub.

Untuk deploy otomatis, hubungkan repository GitHub ke layanan hosting sebagai Web Service, set build command `npm install` dan start command `npm start`, pilih auto deploy saat push ke branch utama, serta pasang persistent disk pada direktori yang berisi `DB_PATH`. Tanpa disk persisten, file SQLite dapat hilang saat restart atau deploy. Akun dan data yang sekarang ada di perangkat lokal tidak otomatis berpindah ke hosting; database harus dipindahkan secara terpisah setelah layanan siap.
