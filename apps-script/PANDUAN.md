# Panduan setup AQUAMIN v2

Panduan ini untuk tiga hal yang dikerjakan di luar `index.html`:

1. **Form input lapangan.** Petugas mengisi elevasi dari HP, lalu datanya masuk ke sheet "Log Pengukuran".
2. **Sambungkan sheet log ke AQUAMIN.** Riwayat jadi per tanggal, bukan per minggu.
3. **Notifikasi Telegram / WhatsApp.** Peringatan dikirim otomatis saat elevasi menyentuh batas atau naik cepat.

Semua langkah bersifat **opsional**. Tanpa langkah-langkah ini, AQUAMIN tetap berjalan memakai kolom minggu (W24, W25, …) seperti sebelumnya.

---

## A. Tambahkan batas per pit di sheet utama (disarankan)

Di sheet utama AQUAMIN, tambahkan dua kolom baru (nama persis seperti ini):

| Batas Waspada (m) | Batas Overflow (m) |
|---|---|
| -24.00 | -22.50 |

Mulai saat itu, untuk setiap pit yang kolomnya terisi, **status overflow/waspada dihitung otomatis dari angka elevasi**. Teks "Kondisi" tidak lagi dipakai untuk menentukan status pit itu. Garis batasnya juga tampil di grafik halaman Lokasi.

Pit yang kolomnya dibiarkan kosong tetap memakai cara lama.

## B. Buat Form input lapangan + sheet log

1. Buka Google Sheets AQUAMIN, lalu pilih **Extensions → Apps Script**.
2. Hapus isi editor, lalu tempel seluruh isi file `Code.gs` dari folder ini. Simpan (ikon disket).
3. Isi bagian `CFG` di atas file. Minimal isi `APP_URL` dengan alamat AQUAMIN Anda, misalnya `https://riskiguswanda08.github.io/WEBGIS/`.
4. Pilih fungsi **`setupAquamin`** di menu atas, lalu tekan **Run**. Izinkan akses saat diminta.
5. Setelah selesai, akan muncul pesan berisi **link Form**. Bagikan link itu ke petugas lapangan, atau simpan sebagai pintasan di HP mereka.

Fungsi itu membuat:
- Google Form dengan isian: Pit (pilihan), Tanggal pengukuran, Elevasi air (m), Petugas, Catatan.
- Tab sheet **"Log Pengukuran"** yang terisi otomatis setiap kali Form dikirim.
- Pemicu otomatis: pengecekan setiap jam, ringkasan harian jam 07.00, dan pembaruan daftar pit tiap pagi.

> Ingin ada foto? Buka Form di editor, lalu tambahkan pertanyaan **Unggah file** dengan judul **Foto**. (Jenis pertanyaan ini tidak bisa dibuat lewat script.)

## C. Sambungkan sheet log ke AQUAMIN

1. Di Google Sheets, pilih **File → Share → Publish to web**.
2. Pilih tab **Log Pengukuran**, format **Comma-separated values (.csv)**, lalu tekan **Publish**. Salin link-nya.
3. Di `index.html`, cari baris berikut:
   ```js
   const LOG_SHEET_CSV = '';
   ```
   lalu tempel link tadi di antara tanda kutip. Commit ke GitHub.

Hasilnya:
- Elevasi terbaru setiap pit diambil dari pengukuran terakhir di log, kalau itu lebih baru dari sheet utama.
- Halaman **Lokasi** menampilkan riwayat per tanggal, beserta nama petugas dan catatannya.
- **Perubahan antar periode** di tab Tren bisa memakai tanggal mana saja.

Kolom yang dikenali di log, tidak peka huruf besar/kecil:
`Tanggal pengukuran` / `Tanggal` / `Timestamp`, `Pit` / `Lokasi`, `Elevasi air (m)` / `Elevasi`, `Petugas`, `Catatan`, `Foto`.

Format tanggal dikenali otomatis (31/12/2026 atau 12/31/2026). Kalau ternyata keliru, ubah `LOG_DATE_ORDER` di `index.html` menjadi `'dmy'` atau `'mdy'`.

## D. Notifikasi Telegram (gratis)

1. Di Telegram, chat **@BotFather**, kirim `/newbot`, ikuti langkahnya, lalu salin **token** bot.
2. Masukkan bot ke grup tim. Kirim satu pesan apa saja di grup itu.
3. Buka alamat `https://api.telegram.org/bot<TOKEN>/getUpdates` di browser. Cari `"chat":{"id":-100…}`, lalu salin angka id itu.
4. Isi `TELEGRAM_BOT_TOKEN` dan `TELEGRAM_CHAT_ID` di `Code.gs`, lalu simpan.
5. Jalankan fungsi **`testNotifikasi`**. Kalau pesan uji masuk ke grup, berarti notifikasi sudah berjalan.

## E. Notifikasi WhatsApp (opsional, berbayar)

WhatsApp tidak menyediakan cara gratis untuk mengirim pesan otomatis. `Code.gs` sudah mendukung **Fonnte** (https://fonnte.com), layanan lokal. Daftar di sana, sambungkan nomor WhatsApp pengirim, lalu isi `FONNTE_TOKEN` dan `FONNTE_TARGET` (nomor `62812…` atau ID grup).

Telegram dan WhatsApp bisa aktif bersamaan.

### Kapan pesan dikirim?

| Kejadian | Pesan |
|---|---|
| Elevasi ≥ Batas Overflow | 🔴 sekali per pit per tanggal pengukuran |
| Elevasi ≥ Batas Waspada | 🟡 sekali per pit per tanggal pengukuran |
| Naik ≥ `RISE_ALERT_M` (0,5 m) dalam `RISE_WINDOW_DAYS` (7 hari) | 📈 |
| Setiap hari jam `DAILY_HOUR` (07.00) | Ringkasan harian: overflow, waspada, pit yang belum diukur > 7 hari |

Pengecekan dijalankan setiap jam, **dan** langsung setiap kali Form dikirim.

## F. Pasang AQUAMIN di HP seperti aplikasi

Buka AQUAMIN di Chrome (Android) atau Safari (iPhone):
- **Android:** menu ⋮, lalu **Tambahkan ke Layar utama** / **Instal aplikasi**.
- **iPhone:** tombol Bagikan, lalu **Tambah ke Layar Utama**.

Setelah itu AQUAMIN terbuka seperti aplikasi biasa (layar penuh, ada ikon sendiri). Data terakhir tetap tampil walau sinyal di lapangan lemah.

## G. Keamanan data

Sheet yang di-*Publish to web* bisa dibaca siapa saja yang mengetahui link-nya. Repo GitHub `WEBGIS` saat ini bersifat **publik**, jadi link itu ikut terlihat. Kalau data elevasi termasuk data internal, pertimbangkan dua hal:
- Jadikan repo **private**. GitHub Pages untuk repo private memerlukan paket GitHub berbayar.
- Atau sajikan AQUAMIN dari server intranet perusahaan.
