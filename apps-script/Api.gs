/**
 * AQUAMIN — Backend API (Google Sheets sebagai database)
 * ─────────────────────────────────────────────────────────────
 * File ini melengkapi Code.gs. Keduanya ditempel di proyek Apps Script
 * yang sama (Extensions → Apps Script di Google Sheets AQUAMIN).
 *
 * Langkah:
 *   1. Jalankan setupDatabase()  → membuat tab-tab database & pengaturan.
 *   2. Isi tab "Pengguna" (Email, Nama, Peran, PIN Baru). PIN otomatis
 *      di-hash begitu diketik (kolom PIN Baru langsung dikosongkan).
 *   3. Deploy → New deployment → Web app
 *        Execute as: Me · Who has access: Anyone
 *      Salin URL web app ke API_URL di index.html & publik.html.
 *   4. Matikan "Publish to web" di Google Sheets → data tidak lagi
 *      bisa dibaca tanpa login.
 *
 * Endpoint
 *   GET  ?action=public              ringkasan status untuk halaman publik (tanpa angka elevasi)
 *   POST {action:'login', email, pin}
 *   POST {action:'data',  token}     semua data untuk aplikasi internal
 *   POST {action:'submit',token, table, row}   input lapangan (peran admin/petugas)
 */

const DB = {
  users: 'Pengguna',
  pompa: 'Operasi Pompa',
  kualitas: 'Kualitas Air',
  manfaat: 'Pemanfaatan Air',
  desa: 'Desa',
  setting: 'Pengaturan',
  warn: 'Peringatan Dini',
  audit: 'Log Aktivitas',
  log: 'Log Pengukuran'
};
const HEADERS = {
  'Pengguna':        ['Email', 'Nama', 'Peran', 'PIN Baru', 'PIN Hash', 'Aktif', 'Terakhir Masuk'],
  'Operasi Pompa':   ['Waktu Input', 'Tanggal', 'Pit', 'Kode Pompa', 'Penggerak', 'Jam Operasi', 'Debit (m3/jam)', 'BBM (liter)', 'Listrik (kWh)', 'Petugas', 'Catatan'],
  'Kualitas Air':    ['Waktu Input', 'Tanggal', 'Titik', 'Jenis Titik', 'pH', 'TSS (mg/L)', 'Fe (mg/L)', 'Mn (mg/L)', 'Debit Keluar (m3/hari)', 'Metode', 'Petugas', 'Catatan'],
  'Pemanfaatan Air': ['Waktu Input', 'Tanggal', 'Sumber Pit', 'Penggunaan', 'Volume (m3)', 'Ritase', 'Petugas', 'Catatan'],
  'Desa':            ['Nama Desa', 'Area', 'Lat', 'Lon', 'Pit Terkait', 'Catatan'],
  'Pengaturan':      ['Kunci', 'Nilai', 'Keterangan'],
  'Peringatan Dini': ['Waktu', 'Wilayah', 'Status', 'Pesan', 'Dikirim Ke'],
  'Log Aktivitas':   ['Waktu', 'Email', 'Aksi', 'Detail'],
  'Log Pengukuran':  ['Timestamp', 'Pit', 'Tanggal pengukuran', 'Elevasi air (m)', 'Petugas', 'Catatan']
};
const DEFAULT_SETTINGS = [
  ['bm_ph_min', '6', 'Baku mutu pH minimum (Kepmen LH 113/2003)'],
  ['bm_ph_max', '9', 'Baku mutu pH maksimum (Kepmen LH 113/2003)'],
  ['bm_tss', '200', 'TSS mg/L — Pergub Kalsel 36/2008 (Kepmen LH 113/2003: 400 untuk penambangan)'],
  ['bm_fe', '7', 'Fe total mg/L (Kepmen LH 113/2003)'],
  ['bm_mn', '4', 'Mn total mg/L (Kepmen LH 113/2003)'],
  ['fe_solar_kgco2_l', '2.66', 'Faktor emisi solar (kg CO2/L): FE nasional ESDM solar CN48 73,28 tCO2/TJ × NCV 43,27 MJ/kg × densitas 0,84 kg/L — sesuaikan densitas aktual'],
  ['fe_listrik_kgco2_kwh', '', 'Faktor emisi grid setempat (kg CO2/kWh) — isi dari publikasi Ditjen Ketenagalistrikan ESDM'],
  ['baseline_tahun', '', 'Tahun dasar pembanding inovasi'],
  ['baseline_bbm_l_per_1000m3', '', 'Intensitas BBM pompa tahun dasar (liter per 1.000 m³ air dipompa)'],
  ['baseline_kwh_per_1000m3', '', 'Intensitas listrik pompa tahun dasar (kWh per 1.000 m³)'],
  ['baseline_tss_mgL', '', 'Rata-rata TSS di outlet tahun dasar (mg/L)'],
  ['debit_pompa_default', '450', 'Debit per pompa (m³/jam) bila belum ada data operasi'],
  ['bbm_pompa_default_l_jam', '', 'Konsumsi BBM per pompa (L/jam) bila belum ada data operasi'],
  ['koef_limpasan', '0.8', 'Koefisien limpasan untuk rencana aksi pompa'],
  ['faktor_tangkapan', '1.3', 'Daerah tangkapan = luas cekungan × faktor ini'],
  ['ambang_hujan_waspada_mm', '50', 'Hujan 3 hari (mm) → status WASPADA di halaman publik'],
  ['ambang_hujan_siaga_mm', '100', 'Hujan 3 hari (mm) → status SIAGA di halaman publik'],
  ['kontak_darurat', '', 'Nomor pos darurat yang tampil di halaman publik'],
  ['telegram_publik_chat_id', '', 'Kanal Telegram publik untuk peringatan dini warga (opsional)'],
  ['pesan_publik', '', 'Pesan tambahan di halaman publik (opsional)']
];
const TOKEN_HOURS = 12;

// ═══════════════ SETUP ═══════════════
function setupDatabase() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  Object.keys(HEADERS).forEach(name => {
    let sh = ss.getSheetByName(name);
    if (!sh) sh = ss.insertSheet(name, ss.getNumSheets());
    if (sh.getLastRow() === 0) {
      sh.getRange(1, 1, 1, HEADERS[name].length).setValues([HEADERS[name]]).setFontWeight('bold').setBackground('#E8F0FE');
      sh.setFrozenRows(1);
    }
  });
  const st = ss.getSheetByName(DB.setting);
  const have = st.getLastRow() > 1 ? st.getRange(2, 1, st.getLastRow() - 1, 1).getValues().map(r => r[0]) : [];
  DEFAULT_SETTINGS.filter(r => have.indexOf(r[0]) < 0).forEach(r => st.appendRow(r));
  const props = PropertiesService.getScriptProperties();
  if (!props.getProperty('SECRET')) props.setProperty('SECRET', Utilities.getUuid() + Utilities.getUuid());
  // PIN otomatis di-hash saat diketik di kolom "PIN Baru"
  ScriptApp.getProjectTriggers().filter(t => t.getHandlerFunction() === 'onEditPengguna').forEach(t => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('onEditPengguna').forSpreadsheet(ss).onEdit().create();
  ScriptApp.getProjectTriggers().filter(t => t.getHandlerFunction() === 'peringatanDiniDesa').forEach(t => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('peringatanDiniDesa').timeBased().everyHours(1).create();
  const msg = 'Database AQUAMIN siap.\n\n1) Isi tab "Pengguna": Email, Nama, Peran (admin / petugas / viewer), Aktif = YA, dan ketik PIN di kolom "PIN Baru" (min. 6 angka).\n2) Isi tab "Desa" untuk peringatan dini warga.\n3) Deploy sebagai Web app (Execute as: Me, Who has access: Anyone) dan salin URL-nya ke API_URL.';
  Logger.log(msg);
  try { SpreadsheetApp.getUi().alert(msg); } catch (e) {}
}

function onEditPengguna(e) {
  try {
    const sh = e.range.getSheet();
    if (sh.getName() !== DB.users || e.range.getRow() < 2) return;
    const H = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0];
    const cPin = H.indexOf('PIN Baru') + 1, cHash = H.indexOf('PIN Hash') + 1, cMail = H.indexOf('Email') + 1;
    if (e.range.getColumn() !== cPin) return;
    const row = e.range.getRow(), pin = String(e.range.getValue()).trim();
    if (!pin) return;
    const email = String(sh.getRange(row, cMail).getValue()).trim().toLowerCase();
    if (!email || pin.length < 6) { e.range.setNote('PIN minimal 6 karakter & Email wajib diisi'); return; }
    sh.getRange(row, cHash).setValue(hashPin_(email, pin));
    e.range.setValue('').setNote('PIN tersimpan (ter-hash) ' + new Date().toLocaleString('id-ID'));
  } catch (err) { console.error(err); }
}

// ═══════════════ HTTP ═══════════════
function doGet(e) {
  const action = (e && e.parameter && e.parameter.action) || 'ping';
  try {
    if (action === 'public') return json_(publicSummary_());
    return json_({ ok: true, service: 'AQUAMIN API' });
  } catch (err) { return json_({ ok: false, error: String(err.message || err) }); }
}

function doPost(e) {
  let body = {};
  try { body = JSON.parse((e && e.postData && e.postData.contents) || '{}'); } catch (err) { return json_({ ok: false, error: 'Format permintaan tidak valid' }); }
  try {
    switch (body.action) {
      case 'login':  return json_(login_(body));
      case 'data':   return json_(withUser_(body, u => allData_(u)));
      case 'submit': return json_(withUser_(body, u => submit_(u, body)));
      default:       return json_({ ok: false, error: 'Aksi tidak dikenal' });
    }
  } catch (err) {
    console.error(err);
    return json_({ ok: false, error: String(err.message || err) });
  }
}

function json_(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }

// ═══════════════ LOGIN & TOKEN ═══════════════
function hashPin_(email, pin) {
  const pepper = PropertiesService.getScriptProperties().getProperty('SECRET') || '';
  const raw = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, email.toLowerCase() + ':' + pin + ':' + pepper, Utilities.Charset.UTF_8);
  return Utilities.base64Encode(raw);
}
function sign_(payload) {
  const secret = PropertiesService.getScriptProperties().getProperty('SECRET');
  return Utilities.base64EncodeWebSafe(Utilities.computeHmacSha256Signature(payload, secret)).replace(/=+$/, '');
}
function makeToken_(email) {
  const payload = email + '|' + (Date.now() + TOKEN_HOURS * 3600e3);
  return Utilities.base64EncodeWebSafe(payload).replace(/=+$/, '') + '.' + sign_(payload);
}
function readToken_(token) {
  if (!token || token.indexOf('.') < 0) return null;
  const parts = token.split('.');
  let payload;
  try { payload = Utilities.newBlob(Utilities.base64DecodeWebSafe(parts[0] + '==='.slice((parts[0].length + 3) % 4))).getDataAsString(); } catch (e) { return null; }
  if (sign_(payload) !== parts[1]) return null;
  const [email, exp] = payload.split('|');
  if (Date.now() > +exp) return null;
  return email;
}
function users_() {
  const sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(DB.users);
  const v = sh.getDataRange().getValues(), H = v[0];
  return v.slice(1).map((r, i) => {
    const o = { _row: i + 2 }; H.forEach((h, k) => o[h] = r[k]); return o;
  }).filter(u => String(u.Email).trim());
}
function login_(b) {
  const email = String(b.email || '').trim().toLowerCase(), pin = String(b.pin || '').trim();
  if (!email || !pin) return { ok: false, error: 'Email dan PIN wajib diisi' };
  const cache = CacheService.getScriptCache(), k = 'fail_' + email, fails = +(cache.get(k) || 0);
  if (fails >= 5) return { ok: false, error: 'Terlalu banyak percobaan. Coba lagi 15 menit lagi.' };
  const u = users_().find(x => String(x.Email).trim().toLowerCase() === email);
  const active = u && /^(ya|y|yes|true|aktif|1)$/i.test(String(u.Aktif).trim());
  if (!u || !active || !u['PIN Hash'] || u['PIN Hash'] !== hashPin_(email, pin)) {
    cache.put(k, String(fails + 1), 900);
    return { ok: false, error: 'Email atau PIN salah, atau akun belum aktif' };
  }
  cache.remove(k);
  const sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(DB.users);
  const H = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0];
  sh.getRange(u._row, H.indexOf('Terakhir Masuk') + 1).setValue(new Date());
  audit_(email, 'login', '');
  return { ok: true, token: makeToken_(email), user: { email: email, nama: u.Nama || email, peran: String(u.Peran || 'viewer').toLowerCase() } };
}
function withUser_(b, fn) {
  const email = readToken_(b.token);
  if (!email) return { ok: false, error: 'Sesi berakhir, silakan masuk lagi', auth: false };
  const u = users_().find(x => String(x.Email).trim().toLowerCase() === email);
  if (!u || !/^(ya|y|yes|true|aktif|1)$/i.test(String(u.Aktif).trim())) return { ok: false, error: 'Akun tidak aktif', auth: false };
  return fn({ email: email, nama: u.Nama || email, peran: String(u.Peran || 'viewer').toLowerCase() });
}
function audit_(email, aksi, detail) {
  try { SpreadsheetApp.getActiveSpreadsheet().getSheetByName(DB.audit).appendRow([new Date(), email, aksi, detail]); } catch (e) {}
}

// ═══════════════ DATA ═══════════════
function sheetCsv_(sh) {
  if (!sh || sh.getLastRow() < 1) return '';
  return sh.getDataRange().getDisplayValues().map(r => r.map(c => /[",\n]/.test(c) ? '"' + c.replace(/"/g, '""') + '"' : c).join(',')).join('\n');
}
function sheetRows_(name) {
  const sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(name);
  if (!sh || sh.getLastRow() < 2) return [];
  const v = sh.getDataRange().getValues(), H = v[0];
  return v.slice(1).filter(r => r.some(c => c !== '')).map(r => {
    const o = {}; H.forEach((h, k) => { const x = r[k]; o[h] = x instanceof Date ? x.toISOString() : x; }); return o;
  });
}
function settings_() {
  const o = {}; sheetRows_(DB.setting).forEach(r => { if (r.Kunci) o[String(r.Kunci).trim()] = r.Nilai; }); return o;
}
function allData_(u) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const master = CFG.MASTER_SHEET ? ss.getSheetByName(CFG.MASTER_SHEET) : ss.getSheets()[0];
  return {
    ok: true, user: u,
    master_csv: sheetCsv_(master),
    log_csv: sheetCsv_(ss.getSheetByName(DB.log)),
    pompa: sheetRows_(DB.pompa),
    kualitas: sheetRows_(DB.kualitas),
    manfaat: sheetRows_(DB.manfaat),
    desa: sheetRows_(DB.desa),
    peringatan: sheetRows_(DB.warn).slice(-50),
    settings: settings_(),
    serverTime: new Date().toISOString()
  };
}

// ═══════════════ INPUT LAPANGAN ═══════════════
const TABLES = {
  elevasi:  { sheet: DB.log, req: ['Pit', 'Tanggal pengukuran', 'Elevasi air (m)'], num: ['Elevasi air (m)'] },
  pompa:    { sheet: DB.pompa, req: ['Tanggal', 'Pit', 'Jam Operasi'], num: ['Jam Operasi', 'Debit (m3/jam)', 'BBM (liter)', 'Listrik (kWh)'] },
  kualitas: { sheet: DB.kualitas, req: ['Tanggal', 'Titik'], num: ['pH', 'TSS (mg/L)', 'Fe (mg/L)', 'Mn (mg/L)', 'Debit Keluar (m3/hari)'] },
  manfaat:  { sheet: DB.manfaat, req: ['Tanggal', 'Penggunaan', 'Volume (m3)'], num: ['Volume (m3)', 'Ritase'] }
};
function submit_(u, b) {
  if (['admin', 'petugas'].indexOf(u.peran) < 0) return { ok: false, error: 'Peran Anda (' + u.peran + ') tidak boleh menginput data' };
  const t = TABLES[b.table]; if (!t) return { ok: false, error: 'Tabel tidak dikenal' };
  const row = b.row || {};
  for (const k of t.req) if (row[k] === undefined || String(row[k]).trim() === '') return { ok: false, error: 'Kolom "' + k + '" wajib diisi' };
  for (const k of t.num) if (row[k] !== undefined && String(row[k]).trim() !== '' && !isFinite(+String(row[k]).replace(',', '.'))) return { ok: false, error: 'Kolom "' + k + '" harus angka' };
  const lock = LockService.getScriptLock(); lock.waitLock(10000);
  try {
    const sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(t.sheet);
    if (!sh) return { ok: false, error: 'Tab "' + t.sheet + '" belum ada — jalankan setupDatabase()' };
    const H = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0];
    const out = H.map(h => {
      if (h === 'Waktu Input' || /^(timestamp|stempel waktu)$/i.test(String(h).trim())) return new Date();
      if (h === 'Petugas') return row[h] || u.nama;
      const v = row[h]; if (v === undefined) return '';
      if (t.num.indexOf(h) >= 0 && String(v).trim() !== '') return +String(v).replace(',', '.');
      if (/tanggal/i.test(h) && /^\d{4}-\d{2}-\d{2}/.test(String(v))) { const p = String(v).match(/^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2}))?/); return new Date(+p[1], +p[2] - 1, +p[3], +(p[4] || 0), +(p[5] || 0)); }
      return String(v).slice(0, 500);
    });
    sh.appendRow(out);
  } finally { lock.releaseLock(); }
  audit_(u.email, 'input ' + b.table, JSON.stringify(row).slice(0, 300));
  if (b.table === 'elevasi') { try { checkAllPits(row.Pit); } catch (e) {} }
  return { ok: true };
}

// ═══════════════ PUBLIK & PERINGATAN DINI ═══════════════
function statusPit_(p, last) {
  if (!last) return 'TIDAK ADA DATA';
  if (p.overflow !== null && last.v >= p.overflow) return 'BAHAYA';
  if (p.waspada !== null && last.v >= p.waspada) return 'WASPADA';
  return 'AMAN';
}
const RANK = { 'AMAN': 0, 'TIDAK ADA DATA': 0, 'WASPADA': 1, 'SIAGA': 2, 'BAHAYA': 3 };
function rain3d_(lat, lon) {
  const key = 'rain_' + (+lat).toFixed(3) + '_' + (+lon).toFixed(3), c = CacheService.getScriptCache(), hit = c.get(key);
  if (hit !== null) return hit === '' ? null : +hit;
  try {
    const r = UrlFetchApp.fetch('https://api.open-meteo.com/v1/forecast?latitude=' + lat + '&longitude=' + lon + '&daily=precipitation_sum&forecast_days=4&timezone=Asia%2FMakassar', { muteHttpExceptions: true });
    const j = JSON.parse(r.getContentText()); const d = (j.daily && j.daily.precipitation_sum) || [];
    const s = d.slice(1, 4).reduce((a, x) => a + (+x || 0), 0);
    c.put(key, String(s), 3600); return s;
  } catch (e) { c.put(key, '', 600); return null; }
}
function publicSummary_() {
  const cache = CacheService.getScriptCache(), hit = cache.get('public_v1');
  if (hit) return JSON.parse(hit);
  const S = settings_(), master = readMaster_(), log = readLog_();
  const wasp = +S.ambang_hujan_waspada_mm || 50, siag = +S.ambang_hujan_siaga_mm || 100;
  const pitStatus = {};
  master.forEach(p => {
    const e = log[norm_(p.pit)] || [];
    const last = e.length ? e[e.length - 1] : (p.sheetElev !== null ? { v: p.sheetElev } : null);
    pitStatus[norm_(p.pit)] = { status: statusPit_(p, last), area: p.area };
  });
  const desa = sheetRows_(DB.desa).map(d => {
    const pits = String(d['Pit Terkait'] || '').split(/[,;]/).map(norm_).filter(Boolean);
    let st = 'AMAN', sebab = [];
    pits.forEach(k => { const s = pitStatus[k]; if (s && RANK[s.status] > RANK[st]) { st = s.status; } if (s && s.status !== 'AMAN' && s.status !== 'TIDAK ADA DATA') sebab.push('air tambang di sekitar berstatus ' + s.status.toLowerCase()); });
    const lat = +String(d.Lat).replace(',', '.'), lon = +String(d.Lon).replace(',', '.');
    const h = isFinite(lat) && isFinite(lon) ? rain3d_(lat, lon) : null;
    if (h !== null && h >= siag && RANK[st] < RANK.SIAGA) { st = 'SIAGA'; sebab.push('prakiraan hujan lebat ' + Math.round(h) + ' mm dalam 3 hari'); }
    else if (h !== null && h >= wasp && RANK[st] < RANK.WASPADA) { st = 'WASPADA'; sebab.push('prakiraan hujan ' + Math.round(h) + ' mm dalam 3 hari'); }
    return { nama: d['Nama Desa'], area: d.Area, lat: isFinite(lat) ? lat : null, lon: isFinite(lon) ? lon : null, status: st, hujan3h: h, sebab: sebab };
  });
  const areas = {};
  Object.keys(pitStatus).forEach(k => { const s = pitStatus[k], a = s.area || '—'; areas[a] = areas[a] || { area: a, status: 'AMAN', titik: 0 }; areas[a].titik++; if (RANK[s.status] > RANK[areas[a].status]) areas[a].status = s.status; });
  desa.forEach(d => { const a = areas[d.area]; if (a && RANK[d.status] > RANK[a.status]) a.status = d.status; });
  const out = { ok: true, updated: new Date().toISOString(), wilayah: Object.keys(areas).map(k => areas[k]), desa: desa,
    kontak: S.kontak_darurat || '', pesan: S.pesan_publik || '' };
  cache.put('public_v1', JSON.stringify(out), 300);
  return out;
}

/** Dijalankan tiap jam: kirim peringatan bila status desa memburuk. */
function peringatanDiniDesa() {
  CacheService.getScriptCache().remove('public_v1');
  const sum = publicSummary_(), S = settings_();
  const props = PropertiesService.getScriptProperties(), prev = JSON.parse(props.getProperty('DESA_STATUS') || '{}'), now = {};
  const sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(DB.warn);
  const naik = [];
  sum.desa.forEach(d => {
    now[d.nama] = d.status;
    if (RANK[d.status] > RANK[prev[d.nama] || 'AMAN'] && RANK[d.status] >= RANK.WASPADA) naik.push(d);
  });
  props.setProperty('DESA_STATUS', JSON.stringify(now));
  if (!naik.length) return;
  const ikon = { WASPADA: '🟡', SIAGA: '🟠', BAHAYA: '🔴' };
  const msg = '<b>📢 Peringatan Dini AQUAMIN</b>\n\n' + naik.map(d => ikon[d.status] + ' <b>' + esc_(d.nama) + '</b>: ' + d.status + (d.sebab.length ? ' — ' + esc_(d.sebab.join('; ')) : '')).join('\n') +
    (S.kontak_darurat ? '\n\nKontak darurat: ' + esc_(S.kontak_darurat) : '') + (CFG.APP_URL ? '\nInfo: ' + CFG.APP_URL.replace(/\/?$/, '/') + 'publik.html' : '');
  const tujuan = [];
  if (CFG.TELEGRAM_BOT_TOKEN && S.telegram_publik_chat_id) {
    UrlFetchApp.fetch('https://api.telegram.org/bot' + CFG.TELEGRAM_BOT_TOKEN + '/sendMessage', { method: 'post', contentType: 'application/json', muteHttpExceptions: true,
      payload: JSON.stringify({ chat_id: S.telegram_publik_chat_id, text: msg, parse_mode: 'HTML', disable_web_page_preview: true }) });
    tujuan.push('Telegram publik');
  }
  notify_(msg); tujuan.push('grup internal');
  naik.forEach(d => sh.appendRow([new Date(), d.nama, d.status, d.sebab.join('; '), tujuan.join(', ')]));
}
