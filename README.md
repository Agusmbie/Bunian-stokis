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
- SKU internal berupa kode singkat berurutan yang dibuat otomatis; kombinasi nama produk, tipe motor, dan variasi yang sama ditolak agar tidak dobel. Tipe motor dan variasi benang bisa dipilih atau ditambahkan manual.
- Simpan harga beli dan harga jual per produk/variasi. Laporan menghitung omzet, modal, dan laba kotor dari harga jual dikurangi harga beli; biaya/komisi platform belum dihitung.
- Keranjang memeriksa ketersediaan stok.
- Pembayaran tunai menerima nominal manual, menghitung kembalian, mengurangi stok, dan menyimpan transaksi secara atomik.
- Resi transaksi bisa dicetak melalui dialog print browser.
- Ringkasan penjualan hari ini dan peringatan stok menipis.
- Foto diperkecil otomatis lalu disimpan di database SQLite.
- Laporan penjualan berdasarkan periode tanggal, termasuk rekap jumlah terjual per SKU.
- Nomor pesanan/resi eksternal dapat dicatat saat transaksi; nomor yang sama ditolak agar tidak terhitung ganda.
- Cetak laporan dan cetak banyak resi terpilih sekaligus pada thermal 58 mm.
- Ekspor daftar stok ke CSV.

Database lokal dibuat otomatis sebagai `kasir.sqlite` di folder proyek. Produk contoh dibuat saat akun toko pertama didaftarkan ke database yang masih kosong. Jangan hapus file database jika ingin mempertahankan data.

Logo toko tersimpan di `public/assets/bunian-jokna-logo.png`.

## Deploy otomatis

Hubungkan repository GitHub ke Vercel dan aktifkan auto deploy untuk branch `main`. Setiap `git push` baru akan memicu deploy. Ikuti pengaturan database Turso dan environment variables di bagian berikut. File `.env` dan database SQLite lokal tidak diunggah.

## Deploy Vercel dengan Turso

Project menyajikan frontend dari folder `public/` dan API melalui Vercel Function. Database lokal tetap memakai `kasir.sqlite`; pada Vercel, sambungkan Turso Cloud agar aplikasi memakai database jarak jauh. Setelah Turso terhubung ke project Vercel, pastikan variabel `TURSO_DATABASE_URL` dan `TURSO_AUTH_TOKEN` tersedia untuk Production, Preview, dan Development sesuai kebutuhan.

Tambahkan konfigurasi SMTP sebagai Environment Variables di Vercel (`SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM`) agar OTP email berfungsi. Jangan commit `.env` atau token.

Database Turso yang baru terhubung terpisah dari database SQLite perangkat ini. Akun, produk, dan transaksi lokal tidak disalin otomatis; akun harus didaftarkan ulang pada situs deploy. Produk contoh dibuat pada database baru saat akun pertama kali didaftarkan.
