// ============================================================================
// 台灣沿海船難海污模擬系統 - PWA Service Worker
// 快取核心 App Shell 靜態資源以提升啟動速度並支援離線操作
// ============================================================================

const CACHE_NAME = 'tw-spill-sim-pwa-v2';

const APP_SHELL_ASSETS = [
  './',
  './index.html',
  './style.css',
  './physics-engine.js',
  './app.js',
  './tide-data.js',
  './taiwan-geojson.js',
  './taiwan.geojson',
  './lib/leaflet.css',
  './lib/leaflet.js',
  './manifest.webmanifest',
  './app.ico',
  './icons/apple-touch-icon-180.png',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-maskable-512.png'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => cache.addAll(APP_SHELL_ASSETS))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(
        keys
          .filter((key) => key !== CACHE_NAME)
          .map((key) => caches.delete(key))
      ))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);

  // 忽略本機桌面版 heartbeat 與非 http(s) 請求
  if (!url.protocol.startsWith('http') || url.pathname.startsWith('/api/')) {
    return;
  }

  // 同源 App Shell 資源：Network-First（有網路時優先取最新版，離線時自動回退快取）
  if (url.origin === self.location.origin) {
    // 大型 PDF 採用 Network-First 並於下載後順手快取
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res && res.ok) {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(req, copy)).catch(() => {});
          }
          return res;
        })
        .catch(() => caches.match(req, { ignoreSearch: true }).then((cached) => cached || caches.match('./index.html')))
    );
    return;
  }

  // 跨源圖磚或外部資源：有網路直接載入並快取近期圖磚，離線時提供已快取圖磚
  event.respondWith(
    fetch(req)
      .then((res) => {
        if (res && (res.ok || res.type === 'opaque')) {
          const copy = res.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(req, copy)).catch(() => {});
        }
        return res;
      })
      .catch(() => caches.match(req))
  );
});
