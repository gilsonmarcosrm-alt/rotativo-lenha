// Guarda o app e o leitor no celular para funcionar sem internet.
const CACHE = 'lenha-offline-2';
// celular novo usa o motor "simd"; celular antigo usa o simples. Guarda so o que o aparelho usa.
const SIMD = (() => { try { return WebAssembly.validate(new Uint8Array([0,97,115,109,1,0,0,0,1,5,1,96,0,1,123,3,2,1,0,10,10,1,8,0,65,0,253,15,253,98,11])); } catch (e) { return false; } })();
const ARQUIVOS = ['./', 'index.html', 'app.js', 'leitor.js', 'arquivos.js', 'manifest.json',
  'lib/ort.wasm.min.js', SIMD ? 'lib/ort-wasm-simd.wasm' : 'lib/ort-wasm.wasm',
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
    e.respondWith(caches.match(e.request, { ignoreSearch: true }).then(r => r || fetch(e.request).then(n => {
      if (n.ok) { const c = n.clone(); caches.open(CACHE).then(k => k.put(e.request, c)); } return n; })));
    return;
  }
  // telas e codigo: internet primeiro (pega versao nova), sem internet usa a guardada
  e.respondWith(fetch(e.request, { cache: 'no-cache' }).then(r => { if (r.ok) { const c = r.clone(); caches.open(CACHE).then(k => k.put(e.request, c)); } return r; })
    .catch(() => caches.match(e.request, { ignoreSearch: true })));
});
