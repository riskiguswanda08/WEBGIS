// AQUAMIN service worker — membuat aplikasi bisa dipasang di HP dan tetap
// terbuka saat sinyal lemah. Halaman utama: ambil versi terbaru dulu
// (network-first), pustaka CDN: dari cache dulu (cache-first).
// Data Google Sheets / BMKG / Open-Meteo TIDAK disimpan di sini — aplikasi
// sudah menyimpan data terakhir sendiri (localStorage).
const VERSION = 'aquamin-v2-1';
const SHELL = ['./', './index.html', './manifest.webmanifest', './icons/icon-192.png', './icons/icon-512.png'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(VERSION).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== VERSION).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  const sameOrigin = url.origin === self.location.origin;
  const isCdn = /(^|\.)cdnjs\.cloudflare\.com$|(^|\.)cdn\.jsdelivr\.net$|(^|\.)fonts\.(googleapis|gstatic)\.com$/.test(url.hostname);
  if (sameOrigin) {
    // network-first untuk file aplikasi
    e.respondWith(fetch(req).then(res => {
      const copy = res.clone(); caches.open(VERSION).then(c => c.put(req, copy)); return res;
    }).catch(() => caches.match(req).then(r => r || caches.match('./index.html'))));
  } else if (isCdn) {
    e.respondWith(caches.match(req).then(r => r || fetch(req).then(res => {
      const copy = res.clone(); caches.open(VERSION).then(c => c.put(req, copy)); return res;
    })));
  }
  // lainnya (Google Sheets, BMKG, Open-Meteo, tile peta): langsung ke jaringan
});
