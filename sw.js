/* 다모아 접수 — 앱 설치용 (화면 파일만 저장해 둠. 접수 내용은 저장하지 않음) */
const V = 'damoa-v3.5.1';
const SHELL = ['./', 'index.html', 'js/config.js', 'js/core.js', 'js/pdf.js', 'js/app.js', 'vendor/jspdf.umd.min.js', 'manifest.webmanifest', 'icons/icon-192.png', 'icons/icon-512.png'];
const HEAVY = ['fonts/mj.ttf', 'fonts/gb.ttf'];
self.addEventListener('install', e => { e.waitUntil(caches.open(V).then(c => c.addAll(SHELL)).then(() => self.skipWaiting())); });
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== V).map(k => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin) return;           // 서버(구글)·로그인은 그대로 보냄
  const heavy = HEAVY.some(p => u.pathname.endsWith(p)) || u.pathname.includes('/fonts/') || u.pathname.includes('/vendor/') || u.pathname.includes('/icons/');
  if (heavy) {                                                                       // 글꼴·라이브러리: 저장본 먼저
    e.respondWith(caches.open(V).then(c => c.match(e.request).then(hit => hit || fetch(e.request).then(r => { if (r.ok) c.put(e.request, r.clone()); return r; }))));
    return;
  }
  e.respondWith(fetch(e.request).then(r => {                                          // 화면 파일: 새 버전 먼저, 안 되면 저장본
    if (r.ok) { const cp = r.clone(); caches.open(V).then(c => c.put(e.request, cp)); }
    return r;
  }).catch(() => caches.match(e.request).then(hit => hit || caches.match('index.html'))));
});
