/**
 * AQUAMIN — Apps Script pendamping
 * ─────────────────────────────────────────────────────────────
 * Dipasang di Google Sheets AQUAMIN (Extensions → Apps Script).
 *
 *  1. setupAquamin()   → sekali jalan: membuat Google Form input lapangan,
 *                       sheet "Log Pengukuran", dan semua pemicu otomatis.
 *  2. Notifikasi Telegram dan/atau WhatsApp (Fonnte) bila:
 *       • elevasi mencapai batas WASPADA / OVERFLOW pit itu,
 *       • elevasi naik lebih dari RISE_ALERT_M dalam RISE_WINDOW_DAYS hari,
 *     ditambah ringkasan harian (jam DAILY_HOUR) berisi pit yang
 *     datanya sudah basi.
 *
 * Panduan lengkap: apps-script/PANDUAN.md di repo WEBGIS.
 */

// ═══════════════ PENGATURAN ═══════════════
const CFG = {
  MASTER_SHEET: '',               // nama tab sheet utama (kosong = tab pertama)
  LOG_SHEET: 'Log Pengukuran',    // nama tab log (dibuat otomatis oleh setup)
  FORM_TITLE: 'AQUAMIN — Input Elevasi Air Pit',

  // Telegram: buat bot lewat @BotFather, masukkan bot ke grup, lalu isi:
  TELEGRAM_BOT_TOKEN: '',         // contoh: '123456:ABC-DEF...'
  TELEGRAM_CHAT_ID: '',           // contoh grup: '-1001234567890'

  // WhatsApp lewat Fonnte (layanan berbayar lokal, https://fonnte.com):
  FONNTE_TOKEN: '',
  FONNTE_TARGET: '',              // nomor 62812xxxx atau ID grup WhatsApp

  RISE_ALERT_M: 0.5,              // naik ≥ 0,5 m ...
  RISE_WINDOW_DAYS: 7,            // ... dalam 7 hari → kirim peringatan
  STALE_DAYS: 7,                  // pit tak diukur > 7 hari disebut di ringkasan
  DAILY_HOUR: 7,                  // ringkasan harian dikirim sekitar jam 07.00
  APP_URL: 'https://riskiguswanda08.github.io/WEBGIS/' // link AQUAMIN (GitHub Pages), untuk tautan di pesan
};

// ═══════════════ SETUP SEKALI JALAN ═══════════════
function setupAquamin() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const pits = getPitNames_();
  if (!pits.length) throw new Error('Kolom "Pit" di sheet utama kosong / tidak ditemukan.');

  // 1) Form input lapangan
  const form = FormApp.create(CFG.FORM_TITLE)
    .setDescription('Isi setiap kali mengukur elevasi air. Data langsung tampil di AQUAMIN.')
    .setCollectEmail(false)
    .setProgressBar(false);
  form.addListItem().setTitle('Pit').setChoiceValues(pits).setRequired(true);
  form.addDateTimeItem().setTitle('Tanggal pengukuran').setRequired(true);
  form.addTextItem().setTitle('Elevasi air (m)').setRequired(true)
    .setHelpText('Angka meter, boleh negatif. Contoh: -27.35')
    .setValidation(FormApp.createTextValidation().requireNumber()
      .setHelpText('Isi dengan angka, gunakan titik untuk desimal').build());
  form.addTextItem().setTitle('Petugas').setRequired(true);
  form.addParagraphTextItem().setTitle('Catatan').setHelpText('Mis. jumlah pompa jalan, hujan semalam, kondisi tanggul');
  // Catatan: pertanyaan "unggah file" (foto) tidak bisa dibuat lewat script —
  // tambahkan manual di editor Form dengan judul "Foto" bila diperlukan.

  form.setDestination(FormApp.DestinationType.SPREADSHEET, ss.getId());
  SpreadsheetApp.flush();
  Utilities.sleep(2000);
  // ganti nama sheet respons menjadi "Log Pengukuran"
  const formUrl = form.getPublishedUrl();
  ss.getSheets().forEach(sh => {
    const fu = sh.getFormUrl && sh.getFormUrl();
    if (fu && fu.indexOf(form.getId()) >= 0) {
      const old = ss.getSheetByName(CFG.LOG_SHEET);
      if (old && old.getSheetId() !== sh.getSheetId()) old.setName(CFG.LOG_SHEET + ' (lama)');
      sh.setName(CFG.LOG_SHEET);
    }
  });
  PropertiesService.getScriptProperties().setProperty('FORM_ID', form.getId());

  // 2) Pemicu otomatis
  ScriptApp.getProjectTriggers().forEach(t => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('onFormSubmitAquamin').forForm(form).onFormSubmit().create();
  ScriptApp.newTrigger('checkAllPits').timeBased().everyHours(1).create();
  ScriptApp.newTrigger('dailySummary').timeBased().atHour(CFG.DAILY_HOUR).everyDays(1).create();
  ScriptApp.newTrigger('refreshPitChoices').timeBased().atHour(5).everyDays(1).create();

  const msg = 'Setup selesai.\n\nLink Form untuk petugas lapangan:\n' + formUrl +
    '\n\nLangkah berikutnya: File → Share → Publish to web → pilih tab "' + CFG.LOG_SHEET +
    '" → CSV → Publish, lalu tempel link-nya ke LOG_SHEET_CSV di index.html.';
  Logger.log(msg);
  try { SpreadsheetApp.getUi().alert(msg); } catch (e) {}
}

/** Memperbarui pilihan Pit di Form bila ada pit baru di sheet utama. */
function refreshPitChoices() {
  const id = PropertiesService.getScriptProperties().getProperty('FORM_ID');
  if (!id) return;
  const form = FormApp.openById(id);
  const item = form.getItems(FormApp.ItemType.LIST).find(i => i.getTitle() === 'Pit');
  if (item) item.asListItem().setChoiceValues(getPitNames_());
}

/** Uji kirim pesan ke Telegram / WhatsApp. */
function testNotifikasi() {
  notify_('✅ Uji notifikasi AQUAMIN berhasil. Pesan peringatan elevasi akan masuk ke sini.');
}

// ═══════════════ PEMERIKSAAN ═══════════════
function onFormSubmitAquamin(e) {
  try {
    const pit = e && e.namedValues && e.namedValues['Pit'] ? String(e.namedValues['Pit'][0]) : null;
    checkAllPits(pit);
  } catch (err) { console.error(err); }
}

/** Cek semua pit (atau satu pit) terhadap batas & kenaikan. */
function checkAllPits(onlyPit) {
  const master = readMaster_();
  const log = readLog_();
  const props = PropertiesService.getScriptProperties();
  const sent = JSON.parse(props.getProperty('SENT') || '{}');
  const now = new Date();
  const alerts = [];

  master.forEach(p => {
    if (onlyPit && norm_(p.pit) !== norm_(onlyPit)) return;
    const entries = log[norm_(p.pit)] || [];
    const last = entries.length ? entries[entries.length - 1] : (p.sheetElev !== null ? { t: p.sheetDate, v: p.sheetElev } : null);
    if (!last || last.v === null) return;

    // 1) batas per pit
    let level = null;
    if (p.overflow !== null && last.v >= p.overflow) level = 'OVERFLOW';
    else if (p.waspada !== null && last.v >= p.waspada) level = 'WASPADA';
    if (level) {
      const key = p.pit + '|' + level + '|' + (last.t ? last.t.toISOString().slice(0, 10) : '');
      if (!sent[key]) {
        const lim = level === 'OVERFLOW' ? p.overflow : p.waspada;
        alerts.push((level === 'OVERFLOW' ? '🔴' : '🟡') + ' <b>' + esc_(p.pit) + '</b> mencapai batas <b>' + level + '</b>\n' +
          'Elevasi ' + fmt_(last.v) + ' m (batas ' + fmt_(lim) + ' m)' + (last.t ? ' · diukur ' + tgl_(last.t) : '') +
          (p.area ? '\nArea: ' + esc_(p.area) : '') + link_(p.pit));
        sent[key] = now.getTime();
      }
    }

    // 2) kenaikan cepat
    if (entries.length >= 2) {
      const from = new Date(last.t.getTime() - CFG.RISE_WINDOW_DAYS * 864e5);
      const base = entries.filter(x => x.t >= from)[0];
      if (base && base !== last) {
        const rise = last.v - base.v;
        const key = p.pit + '|RISE|' + last.t.toISOString().slice(0, 10);
        if (rise >= CFG.RISE_ALERT_M && !sent[key]) {
          alerts.push('📈 <b>' + esc_(p.pit) + '</b> naik <b>' + fmt_(rise) + ' m</b> dalam ' +
            Math.round((last.t - base.t) / 864e5) + ' hari (' + fmt_(base.v) + ' → ' + fmt_(last.v) + ' m)' + link_(p.pit));
          sent[key] = now.getTime();
        }
      }
    }
  });

  // bersihkan catatan lama (> 30 hari)
  Object.keys(sent).forEach(k => { if (now - sent[k] > 30 * 864e5) delete sent[k]; });
  props.setProperty('SENT', JSON.stringify(sent));
  if (alerts.length) notify_('<b>⚠️ AQUAMIN — Peringatan elevasi air</b>\n\n' + alerts.join('\n\n'));
}

/** Ringkasan harian: status umum + pit yang datanya basi. */
function dailySummary() {
  const master = readMaster_();
  const log = readLog_();
  const now = new Date();
  let over = [], warn = [], stale = [];
  master.forEach(p => {
    const e = log[norm_(p.pit)] || [];
    const last = e.length ? e[e.length - 1] : (p.sheetElev !== null ? { t: p.sheetDate, v: p.sheetElev } : null);
    if (!last) { stale.push(p.pit + ' (belum ada data)'); return; }
    if (p.overflow !== null && last.v >= p.overflow) over.push(p.pit);
    else if (p.waspada !== null && last.v >= p.waspada) warn.push(p.pit);
    if (last.t) {
      const age = (now - last.t) / 864e5;
      if (age > CFG.STALE_DAYS) stale.push(p.pit + ' (' + Math.floor(age) + ' hari)');
    }
  });
  const L = ['<b>☀️ AQUAMIN — Ringkasan harian</b>', tgl_(now), ''];
  L.push('🔴 Overflow: ' + (over.length ? over.map(esc_).join(', ') : 'tidak ada'));
  L.push('🟡 Waspada: ' + (warn.length ? warn.map(esc_).join(', ') : 'tidak ada'));
  L.push('⏳ Belum diukur > ' + CFG.STALE_DAYS + ' hari: ' + (stale.length ? stale.length + ' pit — ' + stale.slice(0, 15).map(esc_).join(', ') + (stale.length > 15 ? ', …' : '') : 'tidak ada'));
  if (CFG.APP_URL) L.push('\nBuka AQUAMIN: ' + CFG.APP_URL);
  notify_(L.join('\n'));
}

// ═══════════════ BACA DATA ═══════════════
function getPitNames_() {
  return [...new Set(readMaster_().map(p => p.pit))].sort();
}
function masterSheet_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  return CFG.MASTER_SHEET ? ss.getSheetByName(CFG.MASTER_SHEET) : ss.getSheets()[0];
}
function readMaster_() {
  const v = masterSheet_().getDataRange().getValues();
  if (v.length < 2) return [];
  const H = v[0].map(h => String(h).trim().toLowerCase());
  const col = names => { for (const n of names) { const i = H.indexOf(n); if (i >= 0) return i; } return -1; };
  const cPit = col(['pit']), cArea = col(['area']);
  const cW = col(['batas waspada (m)', 'batas waspada', 'elevasi waspada', 'elevasi waspada (m)']);
  const cO = col(['batas overflow (m)', 'batas overflow', 'elevasi overflow', 'elevasi overflow (m)', 'elevasi spillway', 'elevasi spillway (m)']);
  const cD = col(['tanggal update terakhir', 'tanggal update']);
  const weekCols = H.map((h, i) => /^w\d+$/.test(h) ? i : -1).filter(i => i >= 0);
  return v.slice(1).filter(r => String(r[cPit] || '').trim()).map(r => {
    let sheetElev = null;
    for (let k = weekCols.length - 1; k >= 0; k--) { const x = num_(r[weekCols[k]]); if (x !== null) { sheetElev = x; break; } }
    const d = cD >= 0 ? r[cD] : '';
    return {
      pit: String(r[cPit]).trim(), area: cArea >= 0 ? String(r[cArea]).trim() : '',
      waspada: cW >= 0 ? num_(r[cW]) : null, overflow: cO >= 0 ? num_(r[cO]) : null,
      sheetElev: sheetElev, sheetDate: d instanceof Date ? d : null
    };
  });
}
function readLog_() {
  const sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(CFG.LOG_SHEET);
  const out = {};
  if (!sh) return out;
  const v = sh.getDataRange().getValues();
  if (v.length < 2) return out;
  const H = v[0].map(h => String(h).trim().toLowerCase());
  const f = names => { for (const n of names) { const i = H.indexOf(n); if (i >= 0) return i; } return -1; };
  const cP = f(['pit', 'lokasi']), cT = f(['tanggal pengukuran', 'tanggal', 'timestamp', 'stempel waktu']);
  const cV = f(['elevasi air (m)', 'elevasi (m)', 'elevasi', 'level']);
  v.slice(1).forEach(r => {
    const t = r[cT] instanceof Date ? r[cT] : (r[cT] ? new Date(r[cT]) : null);
    const x = num_(r[cV]);
    if (!r[cP] || x === null || !t || isNaN(t)) return;
    (out[norm_(r[cP])] = out[norm_(r[cP])] || []).push({ t: t, v: x });
  });
  Object.keys(out).forEach(k => out[k].sort((a, b) => a.t - b.t));
  return out;
}

// ═══════════════ KIRIM ═══════════════
function notify_(html) {
  if (CFG.TELEGRAM_BOT_TOKEN && CFG.TELEGRAM_CHAT_ID) {
    UrlFetchApp.fetch('https://api.telegram.org/bot' + CFG.TELEGRAM_BOT_TOKEN + '/sendMessage', {
      method: 'post', contentType: 'application/json', muteHttpExceptions: true,
      payload: JSON.stringify({ chat_id: CFG.TELEGRAM_CHAT_ID, text: html, parse_mode: 'HTML', disable_web_page_preview: true })
    });
  }
  if (CFG.FONNTE_TOKEN && CFG.FONNTE_TARGET) {
    const plain = html.replace(/<b>(.*?)<\/b>/g, '*$1*').replace(/<[^>]+>/g, '');
    UrlFetchApp.fetch('https://api.fonnte.com/send', {
      method: 'post', muteHttpExceptions: true, headers: { Authorization: CFG.FONNTE_TOKEN },
      payload: { target: CFG.FONNTE_TARGET, message: plain }
    });
  }
  if (!CFG.TELEGRAM_BOT_TOKEN && !CFG.FONNTE_TOKEN) Logger.log('[belum ada saluran notifikasi]\n' + html);
}

// ═══════════════ UTIL ═══════════════
function num_(x) {
  if (x === null || x === undefined || x === '') return null;
  if (typeof x === 'number') return isFinite(x) ? x : null;
  const n = parseFloat(String(x).replace(/\s/g, '').replace(',', '.'));
  return isFinite(n) ? n : null;
}
function norm_(s) { return String(s || '').trim().toLowerCase(); }
function fmt_(n) { return (Math.round(n * 100) / 100).toFixed(2); }
function tgl_(d) { return Utilities.formatDate(d, Session.getScriptTimeZone(), 'dd MMM yyyy HH:mm'); }
function esc_(s) { return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }
function link_(pit) { return CFG.APP_URL ? '\n' + CFG.APP_URL + '?pit=' + encodeURIComponent(pit) : ''; }
