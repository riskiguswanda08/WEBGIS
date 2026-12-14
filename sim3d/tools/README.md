# Data Simulasi 3D AQUAMIN

Folder `sim3d/data/` berisi permukaan pit hasil olahan kontur topografi:
- `index.json` — daftar titik AQUAMIN, elevasi dasar, elevasi titik limpas, dan kurva elevasi–volume;
- `s1.bin … sN.bin` — DEM per lokasi, resolusi 5 m, dalam format Int16 (1 satuan = 2 cm).

Halaman `sim3d/index.html` membaca data ini. AQUAMIN akan menampilkan tombol **🧊 Simulasi 3D** untuk setiap pit yang ada di `index.json`. Pencocokan dilakukan lewat nama pit, atau lewat Easting/Northing kalau jaraknya kurang dari 30 m.

## Memperbarui data (kontur baru / pit baru)

```bash
pip install pyshp numpy scipy
cd sim3d/tools
python build_sim3d.py --shp /path/kontur.shp --pits /path/aquamin.csv --out ../data
```

- `--shp`: shapefile garis kontur yang punya atribut `Elevation`. Koordinatnya harus UTM yang sama dengan Easting/Northing di AQUAMIN. Data saat ini memakai WGS 84 / UTM 50S.
- `--pits`: ekspor CSV dari sheet AQUAMIN (File → Download → CSV).
- Untuk data Satui–Mulia–Jumbang, proses ini memakan waktu sekitar 2 menit.

Setelah selesai, commit isi `sim3d/data/` ke GitHub.

## Cara kerja singkat

1. Kontur dipadatkan menjadi titik setiap 4 m, lalu diinterpolasi linear (TIN/Delaunay) menjadi DEM 5 m untuk setiap kelompok titik AQUAMIN yang berdekatan.
2. Algoritme *priority-flood* dijalankan pada DEM 10 m seluas ±2,6 km untuk mencari **elevasi titik limpas** setiap cekungan, yaitu elevasi saat air mulai keluar dari cekungan.
3. Air diisi dari titik terendah di dekat setiap titik AQUAMIN, naik bertahap 0,25 m (atau 0,5 m untuk cekungan dalam). Pada setiap level dihitung luas dan volume. Kalau di tengah jalan genangan bergabung dengan cekungan lain, elevasi itu dicatat sebagai **"menyatu dengan cekungan sebelah"**.
4. Kolom `fit` menandai titik yang tidak cocok dengan permukaan kontur:
   - `below`: elevasi air berada di bawah dasar kontur;
   - `nobasin`: titik tidak berada di cekungan;
   - `above`: elevasi air jauh di atas titik limpas.

   Biasanya ini berarti kontur adalah permukaan rencana, atau lapangan sudah berubah.

> Model ini bersifat "bak mandi": air hanya mengisi cekungan secara datar, bukan simulasi aliran. Bagian di bawah kontur terendah dianggap datar. Hasilnya sangat bergantung pada kesesuaian kontur dengan kondisi aktual.
