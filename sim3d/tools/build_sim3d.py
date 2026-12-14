"""
AQUAMIN — siapkan data Simulasi 3D dari kontur topografi.

Pemakaian:
    pip install pyshp numpy scipy
    python build_sim3d.py --shp kontur.shp --pits titik.csv --out ../data

kontur.shp : garis kontur (PolylineZ/Polyline) dengan atribut "Elevation"
             (atau nilai Z), sistem koordinat UTM (meter) yang sama dengan
             Easting/Northing di AQUAMIN.
titik.csv  : ekspor sheet AQUAMIN; dipakai kolom Pit, Area, Easting,
             Northing dan kolom minggu (W..) terakhir yang terisi.

Hasil di --out: index.json + s1.bin, s2.bin, … (Int16, 2 cm per satuan).
Langkah: (1) kontur dipadatkan tiap 4 m, (2) DEM 5 m per situs dengan
interpolasi TIN (Delaunay), (3) priority-flood untuk elevasi titik limpas,
(4) kurva elevasi–luas–volume per titik dengan model "bak mandi".
"""
import argparse, csv, re
ap = argparse.ArgumentParser()
ap.add_argument('--shp', required=True); ap.add_argument('--pits', required=True); ap.add_argument('--out', default='../data')
ap.add_argument('--field', default='Elevation')
ARGS = ap.parse_args()
import numpy as np, json, heapq, os, time, sys
from scipy.spatial import cKDTree, Delaunay
from scipy.interpolate import LinearNDInterpolator
from scipy import ndimage


import shapefile
def densify(path, field, step=4.0):
    r = shapefile.Reader(path)
    fi = [f[0] for f in r.fields[1:]].index(field) if field in [f[0] for f in r.fields[1:]] else None
    xs, ys, zs = [], [], []
    for k, shp in enumerate(r.iterShapes()):
        p = np.asarray(shp.points, dtype=np.float64)
        if len(p) < 2: continue
        z = r.record(k)[fi] if fi is not None else (shp.z[0] if getattr(shp, 'z', None) else None)
        if z is None: continue
        seg = p[1:]-p[:-1]; L = np.hypot(seg[:,0], seg[:,1])
        n = np.maximum(1, np.ceil(L/step).astype(int))
        idx = np.repeat(np.arange(len(seg)), n)
        f = (np.arange(n.sum()) - np.repeat(np.cumsum(n)-n, n)) / np.repeat(n, n)
        q = np.vstack([p[idx] + seg[idx]*f[:,None], p[-1:]])
        xs.append(q[:,0]); ys.append(q[:,1]); zs.append(np.full(len(q), z, np.float32))
    return np.concatenate(xs), np.concatenate(ys), np.concatenate(zs)

def read_pits(path):
    rows = list(csv.DictReader(open(path, encoding='utf-8-sig')))
    out = []
    for k, r in enumerate(rows):
        g = lambda *ks: next((r[x] for x in r if x and x.strip().lower() in ks and str(r[x]).strip()), '')
        num = lambda v: float(str(v).replace(' ','').replace(',','.')) if re.match(r'^-?[\d.,\s]+$', str(v).strip() or 'x') else None
        e, n = num(g('easting')), num(g('northing'))
        if e is None or n is None or not g('pit'): continue
        wk = [x for x in r if x and re.match(r'^w\d+$', x.strip(), re.I)]
        lvl = None
        for x in reversed(wk):
            v = num(r[x]) if str(r[x]).strip() else None
            if v is not None: lvl = v; break
        out.append((k+1, g('pit').strip(), (g('area') or g('keterangan')).strip(), e, n, lvl if lvl is not None else float('nan')))
    return out

OUT = ARGS.out
os.makedirs(OUT, exist_ok=True)
PITS = read_pits(ARGS.pits)
_x, _y, Z = densify(ARGS.shp, ARGS.field)
X0, Y0 = float(_x.min()), float(_y.min())
X, Y = _x - X0, _y - Y0
tree = cKDTree(np.c_[X, Y])
MAXCELLS = 620  # sisi grid maksimum

# ── titik di dalam cakupan kontur
inside = []
for p in PITS:
    dist, _ = tree.query([p[3]-X0, p[4]-Y0])
    if dist < 60: inside.append(p)

# ── kelompokkan titik yang berdekatan (< 700 m) menjadi satu situs
groups = []
for p in inside:
    for g in groups:
        if any(np.hypot(p[3]-q[3], p[4]-q[4]) < 700 for q in g): g.append(p); break
    else: groups.append([p])
# gabung grup yang ternyata berdekatan
merged = True
while merged:
    merged = False
    for a in range(len(groups)):
        for b in range(a+1, len(groups)):
            if any(np.hypot(p[3]-q[3], p[4]-q[4]) < 700 for p in groups[a] for q in groups[b]):
                groups[a] += groups.pop(b); merged = True; break
        if merged: break

def build_dem(cx, cy, half, res=None, thin=2.0):
    res = res or max(5.0, round(2*half/MAXCELLS, 1))
    n = int(round(2*half/res))
    gx0, gy0 = cx-half, cy-half
    m = 250
    sel = (X > gx0-X0-m) & (X < gx0-X0+2*half+m) & (Y > gy0-Y0-m) & (Y < gy0-Y0+2*half+m)
    px, py, pz = X[sel], Y[sel], Z[sel]
    # tipiskan titik (maks ~1 per 2 m) agar Delaunay cepat
    key = (np.floor(px/thin).astype(np.int64)*1000003 + np.floor(py/thin).astype(np.int64))
    _, ui = np.unique(key, return_index=True)
    px, py, pz = px[ui], py[ui], pz[ui]
    gxs = gx0-X0 + (np.arange(n)+0.5)*res
    gys = gy0-Y0 + (np.arange(n)+0.5)*res
    GX, GY = np.meshgrid(gxs, gys)   # baris = y naik (selatan → utara)
    interp = LinearNDInterpolator(Delaunay(np.c_[px, py]), pz)
    dem = interp(GX, GY).astype(np.float32)
    # sel yang jauh dari kontur → tanpa data
    dist, _ = cKDTree(np.c_[px, py]).query(np.c_[GX.ravel(), GY.ravel()], distance_upper_bound=80)
    far = (dist > 75).reshape(n, n) | np.isnan(dem)
    # hanya celah yang terhubung ke tepi jendela yang jadi "tanpa data";
    # lubang di tengah (mis. dasar pit datar tanpa kontur) tetap diinterpolasi
    lab, _ = ndimage.label(far)
    edge_lbl = set(np.unique(np.r_[lab[0,:], lab[-1,:], lab[:,0], lab[:,-1]])) - {0}
    ext = np.isin(lab, list(edge_lbl)) | np.isnan(dem)
    dem[ext] = np.nan
    return dem, res, n, gx0, gy0

def priority_flood(dem):
    """Isi cekungan (Barnes): tepi grid & sel tanpa data = jalan keluar."""
    h, w = dem.shape
    filled = np.where(np.isnan(dem), -1e9, dem).astype(np.float64)
    done = np.zeros((h, w), bool)
    pq = []
    nan = np.isnan(dem)
    edge = np.zeros((h, w), bool); edge[0,:]=edge[-1,:]=edge[:,0]=edge[:,-1]=True
    # sel bersebelahan dengan nodata juga jadi tepi
    edge |= ndimage.binary_dilation(nan) & ~nan
    for j, i in zip(*np.nonzero(edge & ~nan)):
        heapq.heappush(pq, (filled[j, i], j, i)); done[j, i] = True
    done |= nan
    while pq:
        z, j, i = heapq.heappop(pq)
        for dj, di in ((1,0),(-1,0),(0,1),(0,-1),(1,1),(1,-1),(-1,1),(-1,-1)):
            jj, ii = j+dj, i+di
            if 0 <= jj < h and 0 <= ii < w and not done[jj, ii]:
                done[jj, ii] = True
                v = filled[jj, ii]
                if v < z: filled[jj, ii] = z; v = z
                heapq.heappush(pq, (v, jj, ii))
    filled[nan] = np.nan
    return filled.astype(np.float32)

def component(mask, seed):
    lab, _ = ndimage.label(mask, structure=np.ones((3,3)))
    k = lab[seed]
    return lab == k if k else np.zeros_like(mask)

sites, pits_out = [], []
t0 = time.time()
for gi, g in enumerate(groups):
    cx = np.mean([p[3] for p in g]); cy = np.mean([p[4] for p in g])
    spread = max(max(abs(p[3]-cx), abs(p[4]-cy)) for p in g)
    # 1) DEM analisis besar (10 m, ±2,6 km) → elevasi limpas yang tidak terpotong tepi jendela
    A_half = 2600.0
    adem, ares, an, ax0, ay0 = build_dem(cx, cy, A_half, res=10.0, thin=6.0)
    afill = priority_flood(adem)
    bx0, by0, bx1, by1 = [], [], [], []
    spills = {}
    for p in g:
        i = int((p[3]-ax0)//ares); j = int((p[4]-ay0)//ares)
        r = 6
        win = adem[max(0,j-r):j+r+1, max(0,i-r):i+r+1]
        if np.all(np.isnan(win)): continue
        jj, ii = np.unravel_index(np.nanargmin(win), win.shape)
        sd = (max(0,j-r)+jj, max(0,i-r)+ii)
        sp = float(afill[sd]); spills[p[0]] = sp
        bas = component(np.nan_to_num(adem, nan=1e9) < sp - 1e-3, sd) if sp > float(adem[sd]) + 0.05 else None
        if bas is not None and bas.any():
            js, is_ = np.nonzero(bas)
            bx0.append(ax0+is_.min()*ares); bx1.append(ax0+(is_.max()+1)*ares); by0.append(ay0+js.min()*ares); by1.append(ay0+(js.max()+1)*ares)
        bx0.append(p[3]); bx1.append(p[3]); by0.append(p[4]); by1.append(p[4])
    # 2) jendela tampilan = seluruh cekungan + 300 m (min 1,8 km, maks 5 km)
    ex0, ex1, ey0, ey1 = min(bx0)-300, max(bx1)+300, min(by0)-300, max(by1)+300
    cx, cy = (ex0+ex1)/2, (ey0+ey1)/2
    half = float(np.clip(max(ex1-ex0, ey1-ey0)/2, 900, 2500))
    dem, res, n, gx0, gy0 = build_dem(cx, cy, half)
    info = []
    for p in g:
        i = int((p[3]-gx0)//res); j = int((p[4]-gy0)//res)
        r = int(np.ceil(60/res))
        win = dem[max(0,j-r):j+r+1, max(0,i-r):i+r+1]
        if np.all(np.isnan(win)) or p[0] not in spills: info.append(None); continue
        jj, ii = np.unravel_index(np.nanargmin(win), win.shape)
        seed = (max(0,j-r)+jj, max(0,i-r)+ii)
        floor = float(dem[seed]); spill = max(spills[p[0]], floor)
        basin = component(np.nan_to_num(dem, nan=1e9) < spill - 1e-3, seed) if spill > floor + 0.05 else np.zeros_like(dem, bool)
        info.append((p, seed, spill, floor, basin))
    sid = f's{gi+1}'
    base = float(np.nanmin(dem)) - 1; scale = 0.02
    q = np.where(np.isnan(dem), -32768, np.clip(np.round((dem-base)/scale), -32767, 32767)).astype('<i2')
    q.tofile(f'{OUT}/{sid}.bin')
    names = [p[1] for p in g]
    sites.append(dict(id=sid, x0=round(gx0,2), y0=round(gy0,2), res=res, w=n, h=n, base=round(base,3), scale=scale,
                      zmin=round(float(np.nanmin(dem)),2), zmax=round(float(np.nanmax(dem)),2), area=g[0][2], pits=names))
    for it in info:
        if it is None: continue
        p, seed, spill, floor, basin = it
        # spillway: sel tepi cekungan dengan elevasi terendah di atas spill
        sp = None
        if basin.any():
            ring = ndimage.binary_dilation(basin, structure=np.ones((3,3))) & ~basin & ~np.isnan(dem)
            rj, ri = np.nonzero(ring)
            k = np.argmin(dem[rj, ri]); sp = [int(ri[k]), int(rj[k])]
        # kurva elevasi–volume
        curve = []; local = None
        if basin.any():
            js, is_ = np.nonzero(basin); sl = (slice(js.min(), js.max()+1), slice(is_.min(), is_.max()+1))
            sub = np.nan_to_num(dem[sl], nan=1e9); s2 = (seed[0]-js.min(), seed[1]-is_.min())
            step = 0.25 if spill-floor <= 40 else 0.5
            L = np.floor(floor/step)*step + step
            prev = None; local = None
            while L <= spill + 1e-6:
                c = component(sub < L, s2)
                if local is None and prev is not None:
                    new = c & ~prev
                    lowNew = new & (sub < L - 1.0)
                    if lowNew.sum()*res*res >= 2000: local = float(L - step)
                prev = c
                a = c.sum()*res*res; v = float(((L - sub)[c]).sum()*res*res)
                curve.append([round(float(L),2), round(float(a)), round(v)])
                L += step
        lvl = p[5]
        pits_out.append(dict(no=p[0], name=p[1], area=p[2], site=sid, e=p[3], n=p[4], seed=[int(seed[1]), int(seed[0])],
                             floor=round(floor,2), spill=round(spill,2), localSpill=(round(local,2) if local is not None else None), spillCell=sp, lvlSheet=lvl,
                             depth=round(spill-floor,2), capacity=curve[-1][2] if curve else 0, curve=curve))
    print(f'{sid} {names} half={half:.0f} res={res} n={n}  t={time.time()-t0:.0f}s', flush=True)
    for it in info:
        if it: 
            po=[q for q in pits_out if q['name']==it[0][1]][0]
            print(f"    {it[0][1]:32s} floor={it[3]:8.2f} local={po['localSpill']} spill={it[2]:8.2f} lvl={it[0][5]:8.2f} basin_ha={it[4].sum()*res*res/1e4:7.2f} cap={po['capacity']:,}", flush=True)

for p in pits_out:
    lvl, fl, sp = p['lvlSheet'], p['floor'], p['spill']
    p['fit'] = 'nobasin' if sp-fl < 0.5 else 'below' if lvl < fl-0.5 else 'above' if lvl > sp+3 else 'ok'
    p['kind'] = 'saluran' if re.search(r'culvert|inlet|outlet|paritan|jalur|^ch\d|overflow', p['name'], re.I) else 'pit'
json.dump(dict(crs='UTM (sama dengan Easting/Northing AQUAMIN)', source=os.path.basename(ARGS.shp),
               sites=sites, pits=pits_out), open(f'{OUT}/index.json','w'), separators=(',',':'))
print('done', time.time()-t0)
