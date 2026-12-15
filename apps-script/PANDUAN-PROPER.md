# AQUAMIN v3: backend, login, dan modul PROPER

Versi ini menjadikan Google Sheets AQUAMIN sebagai **database** dan Apps Script sebagai **backend API**. Semuanya gratis. Setelah backend aktif:

- Aplikasi internal (`index.html`) wajib login. Data dibaca lewat API, jadi Sheet **tidak perlu lagi "Publish to web"**.
- Petugas bisa menginput data lapangan dari HP (elevasi, operasi pompa, kualitas air, pemanfaatan air). Input yang dibuat saat tidak ada sinyal disimpan dulu di HP, lalu terkirim otomatis.
- Tab **Kinerja Lingkungan** menghitung angka untuk PROPER: efisiensi energi & emisi, efisiensi air, beban pencemar, peringatan dini, dan ketanggapan bencana.
- `publik.html` menampilkan status kesiagaan per desa dan wilayah untuk masyarakat, **tanpa** angka elevasi atau data operasional.

Sebelum `API_URL` diisi, aplikasi tetap berjalan seperti sebelumnya (mode CSV) dan modul PROPER bisa dicoba dengan tombol **Lihat dengan data contoh**.

---

## 1. Pasang backend (±15 menit)

1. Buka Google Sheets AQUAMIN, lalu pilih **Extensions → Apps Script**.
2. Pastikan `Code.gs` (v2) sudah ada. Tambahkan file baru bernama **`Api.gs`** dan tempel isi `apps-script/Api.gs`.
3. Pilih fungsi **`setupDatabase`**, lalu klik **Run** dan izinkan aksesnya. Fungsi ini membuat tab berikut:

   | Tab | Isi |
   |---|---|
   | Pengguna | akun login (email, nama, peran, PIN ter-hash) |
   | Operasi Pompa | jam operasi, debit, solar/kWh per pompa per hari |
   | Kualitas Air | pH, TSS, Fe, Mn, debit keluar per titik penaatan |
   | Pemanfaatan Air | air tambang yang dipakai ulang (penyiraman jalan, nursery, dll.) |
   | Desa | desa sekitar: nama, area, koordinat, pit terkait |
   | Pengaturan | baku mutu, faktor emisi, baseline, ambang peringatan |
   | Peringatan Dini | riwayat peringatan otomatis yang terkirim |
   | Log Aktivitas | siapa login/menginput apa dan kapan |

   Setup juga memasang dua pemicu: *hash PIN otomatis* dan *cek peringatan dini desa tiap jam*.
4. **Deploy → New deployment → Web app**, dengan *Execute as:* **Me** dan *Who has access:* **Anyone**. Salin URL yang berakhiran `/exec`.

   "Anyone" hanya berarti URL itu bisa dipanggil. Data internal tetap butuh token login. Tanpa login, yang bisa diambil hanya ringkasan publik (status per desa/wilayah).
5. Tempel URL tersebut ke `const API_URL = '...'` di **`index.html`** dan **`publik.html`**, lalu commit.
6. Matikan publikasi lama di Google Sheets: **File → Share → Publish to web → Stop publishing**. Setelah langkah ini, data hanya bisa dibaca lewat login.

## 2. Buat akun pengguna

Isi tab **Pengguna** dengan satu baris per orang:

| Email | Nama | Peran | PIN Baru | PIN Hash | Aktif |
|---|---|---|---|---|---|
| budi@arutmin.com | Budi | petugas | 482913 | *(otomatis)* | YA |

- Ada tiga peran. **admin** dan **petugas** boleh menginput data. **viewer** hanya melihat.
- Ketik PIN (minimal 6 karakter) di kolom **PIN Baru**. Begitu Enter ditekan, PIN di-hash ke kolom *PIN Hash* dan kolom PIN Baru dikosongkan otomatis. PIN asli tidak pernah tersimpan.
- Untuk menonaktifkan akun, ubah *Aktif* menjadi `TIDAK`. Sesi login berlaku 12 jam.
- Login dikunci 15 menit setelah 5 kali salah PIN.

## 3. Isi Pengaturan (sekali saja)

| Kunci | Arti | Contoh |
|---|---|---|
| `bm_ph_min`, `bm_ph_max`, `bm_tss`, `bm_fe`, `bm_mn` | baku mutu air limbah tambang | 6, 9, 200, 7, 4 |
| `fe_solar_kgco2_l` | faktor emisi solar (kg CO₂/L) | 2.66 |
| `fe_listrik_kgco2_kwh` | faktor emisi grid setempat | *(isi dari ESDM)* |
| `baseline_tahun` | tahun dasar inovasi | 2025 |
| `baseline_bbm_l_per_1000m3` | solar per 1.000 m³ air dipompa pada tahun dasar | *(hitung dari data tahun dasar)* |
| `baseline_tss_mgL` | rata-rata TSS outlet pada tahun dasar | *(dari laporan RKL-RPL)* |
| `debit_pompa_default` | debit pompa bila belum diukur | 450 |
| `bbm_pompa_default_l_jam` | konsumsi solar per jam pompa | *(dari spesifikasi/hour meter)* |
| `koef_limpasan`, `faktor_tangkapan` | parameter rencana aksi pompa | 0.8, 1.3 |
| `ambang_hujan_waspada_mm`, `ambang_hujan_siaga_mm` | hujan 3 hari pemicu peringatan desa | 50, 100 |
| `kontak_darurat` | nomor pos darurat di halaman publik | 0812… |
| `telegram_publik_chat_id` | kanal Telegram warga (opsional) | -100… |

Catatan pada angka default:
- **Baku mutu.** TSS default 200 mg/L mengikuti Pergub Kalsel 36/2008, yang lebih ketat dari Kepmen LH 113/2003 (400 mg/L). Sesuaikan dengan izin pembuangan air limbah (PPLH/Persetujuan Teknis) masing-masing titik.
- **Faktor emisi solar 2,66 kg CO₂/L.** Angka ini dari faktor emisi nasional solar CN48 (73,28 tCO₂/TJ) dan NCV 43,27 MJ/kg, dengan asumsi densitas 0,84 kg/L. Ganti densitas dengan nilai aktual dari pemasok BBM bila ada.
- **Baseline.** Tanpa baseline, aplikasi tetap menampilkan nilai absolut, tetapi persentase penghematan dan penurunan beban tidak dihitung.

## 4. Data yang perlu mulai dicatat

| Aspek PROPER | Data | Siapa / kapan |
|---|---|---|
| Efisiensi energi & emisi | Operasi pompa: jam (hour meter), solar/kWh, debit | operator pompa, harian |
| Efisiensi air | Pemanfaatan air: volume per penggunaan (ritase × kapasitas WT) | pengawas water truck, harian |
| Beban pencemar | Kualitas air outlet: pH, TSS, Fe, Mn, debit keluar | tim lingkungan, mingguan + hasil lab |
| Peringatan dini | Tab Desa: koordinat & pit terkait | admin, sekali (perbarui bila berubah) |
| Ketanggapan bencana | Elevasi air (sudah berjalan) | petugas, harian |

Data lama juga boleh ditempel langsung ke tab-tab tersebut di Google Sheets. Format kolom harus sama dengan baris judul.

## 5. Cara kerja perhitungan

- **Air dipompa** = jam operasi × debit. Bila debit kosong, dipakai `debit_pompa_default`.
- **Intensitas solar** = solar ÷ air dipompa (pompa diesel saja) × 1.000. Penghematan = (baseline − intensitas) × air dipompa ÷ 1.000.
- **Emisi** = solar × faktor solar + kWh × faktor grid (bila diisi).
- **Beban TSS** = TSS (mg/L) × debit keluar (m³/hari) ÷ 1.000, hasilnya dalam kg/hari.
- **Ketaatan baku mutu** = jumlah parameter yang memenuhi ÷ jumlah parameter yang diuji.
- **Rencana aksi pompa 3 hari.** Dihitung untuk setiap sump/pit yang punya model 3D kontur:
  - Air masuk = prakiraan hujan 3 hari dari stasiun terdekat × (luas cekungan pada elevasi spill × `faktor_tangkapan`) × `koef_limpasan`.
  - Ruang tersisa = volume pada batas waspada − volume pada elevasi kini, keduanya dari kurva volume model 3D.
  - Bila air masuk ≤ ruang tersisa, pemompaan bisa ditunda. Bila lebih, jam pompa = kelebihan ÷ (debit × jumlah pompa).
  - Titik culvert/saluran tidak dihitung.
  - Ini **perkiraan untuk membantu keputusan**, bukan pengganti penilaian lapangan.
- **Status desa**:
  - **WASPADA/BAHAYA** bila pit terkait mendekati atau melewati batas.
  - **WASPADA/SIAGA** bila prakiraan hujan 3 hari melewati ambang.
  - Backend memeriksa tiap jam dan hanya mengirim pesan saat status **memburuk**.

## 6. Menghubungkan ke dokumen PROPER

Tab **Kinerja Lingkungan → Ringkasan untuk dokumen PROPER** menyusun narasi berisi angka periode terpilih. Tab yang sama menyediakan tombol **Unduh CSV ringkasan** dan **Cetak/PDF** untuk lampiran.

Yang tetap perlu disiapkan tim di luar aplikasi:
- Penetapan baseline dan perhitungan absolut yang diverifikasi.
- Bukti pendukung (foto, berita acara, hasil lab terakreditasi).
- Untuk peringkat Emas, dokumen inovasi sosial yang melibatkan masyarakat. Contohnya sosialisasi halaman publik dan kanal peringatan di desa, atau pelatihan relawan desa.

## 7. Keamanan: hal yang masih perlu diputuskan

- **Repo GitHub `WEBGIS` masih publik.** Kode (`index.html`, Apps Script) tidak berisi data. Folder `sim3d/data/` berisi model topografi dari kontur, dan file itu bisa diunduh siapa saja selama repo publik.
- Pilihan yang disarankan:
  - Hapus `sim3d/data/` dari repo publik dan sajikan model 3D dari lokasi yang butuh login, misalnya Google Drive yang dibaca lewat API.
  - Atau pindahkan hosting ke layanan yang mendukung repo privat dengan kontrol akses, misalnya Cloudflare Pages + Cloudflare Access.
- Setelah langkah 1.6 (Stop publishing), data elevasi tidak bisa lagi dibaca tanpa login.
