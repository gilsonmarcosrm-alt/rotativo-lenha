// Guarda o app e o leitor no celular para funcionar sem internet.
const CACHE = 'lenha-offline-1';
const ARQUIVOS = ['./', 'index.html', 'app.js', 'leitor.js', 'arquivos.js', 'manifest.json',
  'lib/ort.wasm.min.js', 'lib/ort-wasm-simd-threaded.wasm', 'lib/ort-wasm-simd-threaded.mjs',
  'modelos/det.onnx', 'modelos/rec.onnx', 'modelos/dict.json', '../img/logo.png', '../img/icone-180.png', '../img/icone-192.png'];
self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(ARQUIVOS.map(u => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith('lenha-offline') && k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin) return;
  if (/\/(lib|modelos)\//.test(u.pathname)) {   // leitor: pesado e nao muda
    e.respondWith(caches.match(e.request, { ignoreSearch: true }).then(r => r || fetch(e.request)));
    return;
  }
  // telas e codigo: internet primeiro (pega versao nova), sem internet usa a guardada
  e.respondWith(fetch(e.request, { cache: 'no-cache' }).then(r => { if (r.ok) { const c = r.clone(); caches.open(CACHE).then(k => k.put(e.request, c)); } return r; })
    .catch(() => caches.match(e.request, { ignoreSearch: true })));
});
