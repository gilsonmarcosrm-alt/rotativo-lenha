// Leitor de etiquetas que roda DENTRO do celular, sem internet e sem o PC.
// Mesmo motor do leitor do PC (PaddleOCR PP-OCRv6 via onnxruntime), adaptado para o navegador.
// Regra do Gilson: nunca inventar. Sem certeza -> "duvida" (ele confere na tela).
const Leitor = (() => {
  let det = null, rec = null, dic = null;
  const PADRAO = /^(\d{1,4})([A-Za-z])$/, LOGO = /^5+S$/i;

  async function iniciar(aviso) {
    if (det) return;
    if (typeof WebAssembly !== 'object') throw new Error('SEM_WASM');
    ort.env.wasm.numThreads = 1;          // GitHub Pages nao libera varias threads
    ort.env.wasm.proxy = false;
    ort.env.wasm.wasmPaths = new URL('lib/', location.href).href;
    aviso && aviso('Preparando o leitor (só na primeira vez demora)...');
    dic = await (await fetch('modelos/dict.json')).json();
    // celular com pouca memoria: sem reserva extra de memoria
    const op = { executionProviders: ['wasm'], graphOptimizationLevel: 'all', enableCpuMemArena: false, enableMemPattern: false };
    try { det = await ort.InferenceSession.create('modelos/det.onnx', op); }
    catch (e) { ort.env.wasm.simd = false; det = await ort.InferenceSession.create('modelos/det.onnx', op); } // celular antigo
    rec = await ort.InferenceSession.create('modelos/rec.onnx', op);
  }

  // imagem (canvas) -> tensor float32 CHW, BGR, normalizado (x/255-0.5)/0.5
  function tensor(ctx, w, h, larguraTotal) {
    const px = ctx.getImageData(0, 0, w, h).data, W = larguraTotal || w, n = W * h;
    const f = new Float32Array(3 * n);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4, j = y * W + x;
      f[j] = px[i + 2] / 127.5 - 1; f[n + j] = px[i + 1] / 127.5 - 1; f[2 * n + j] = px[i] / 127.5 - 1;
    }
    return new ort.Tensor('float32', f, [1, 3, h, W]);
  }

  function tela(w, h) { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; }

  // acha as caixas de texto na foto
  async function caixas(img, lado) {
    const s = Math.min(1, lado / Math.max(img.width, img.height));
    const w = Math.max(32, Math.round(img.width * s / 32) * 32), h = Math.max(32, Math.round(img.height * s / 32) * 32);
    const c = tela(w, h), x = c.getContext('2d', { willReadFrequently: true });
    x.drawImage(img, 0, 0, w, h);
    const out = await det.run({ x: tensor(x, w, h) });
    const p = out[Object.keys(out)[0]].data;
    // mapa binario (limiar 0.3) com dilatacao 2x2
    const b = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) for (let i = 0; i < w; i++) if (p[y * w + i] > 0.3) {
      b[y * w + i] = 1; if (i + 1 < w) b[y * w + i + 1] = 1; if (y + 1 < h) { b[(y + 1) * w + i] = 1; if (i + 1 < w) b[(y + 1) * w + i + 1] = 1; }
    }
    const marca = new Int32Array(w * h), res = [], pilha = [];
    for (let k = 0; k < w * h; k++) {
      if (!b[k] || marca[k]) continue;
      let x0 = w, y0 = h, x1 = 0, y1 = 0, soma = 0, nPx = 0;
      marca[k] = 1; pilha.push(k);
      while (pilha.length) {
        const q = pilha.pop(), qy = (q / w) | 0, qx = q - qy * w;
        if (qx < x0) x0 = qx; if (qx > x1) x1 = qx; if (qy < y0) y0 = qy; if (qy > y1) y1 = qy;
        soma += p[q]; nPx++;
        for (const v of [q - 1, q + 1, q - w, q + w]) {
          if (v < 0 || v >= w * h) continue;
          if ((v === q - 1 && qx === 0) || (v === q + 1 && qx === w - 1)) continue;
          if (b[v] && !marca[v]) { marca[v] = 1; pilha.push(v); }
        }
      }
      const bw = x1 - x0 + 1, bh = y1 - y0 + 1;
      if (Math.min(bw, bh) < 3 || soma / nPx < 0.5) continue;
      const d = bw * bh * 1.6 / (2 * (bw + bh));   // "unclip" da caixa
      res.push({ x: Math.max(0, (x0 - d) / s * (img.width * s / w)), y: Math.max(0, (y0 - d) / s * (img.height * s / h)),
                 x2: Math.min(img.width, (x1 + 1 + d) / s * (img.width * s / w)), y2: Math.min(img.height, (y1 + 1 + d) / s * (img.height * s / h)) });
    }
    return res;
  }

  // le o texto de uma caixa
  async function texto(img, cx) {
    const cw = cx.x2 - cx.x, ch = cx.y2 - cx.y;
    if (cw < 4 || ch < 4) return { t: '', c: 0 };
    const H = 48, w = Math.min(1600, Math.ceil(H * cw / ch)), W = Math.max(320, w);
    const c = tela(w, H), x = c.getContext('2d', { willReadFrequently: true });
    x.drawImage(img, cx.x, cx.y, cw, ch, 0, 0, w, H);
    const out = await rec.run({ x: tensor(x, w, H, W) });
    const o = out[Object.keys(out)[0]], [, T, C] = o.dims, d = o.data;
    let t = '', ant = -1, conf = 0, nc = 0;
    for (let i = 0; i < T; i++) {
      let m = 0, mv = -1;
      for (let k = 0; k < C; k++) { const v = d[i * C + k]; if (v > mv) { mv = v; m = k; } }
      if (m !== 0 && m !== ant) { t += dic[m]; conf += mv; nc++; }
      ant = m;
    }
    return { t, c: nc ? conf / nc : 0 };
  }

  async function lerUmaVez(img, lado) {
    // a etiqueta impressa e o texto mais alto da foto: le so as caixas maiores (mais rapido)
    let cxs = (await caixas(img, lado)).map(c => ({ ...c, h: c.y2 - c.y })).sort((p, q) => q.h - p.h);
    if (cxs.length) cxs = cxs.filter(c => c.h >= cxs[0].h * 0.4).slice(0, 5);
    const lidos = [];
    for (const cx of cxs) {
      const r = await texto(img, cx);
      lidos.push({ ...cx, s: r.t.replace(/\s/g, '').replace(/\|/g, 'I').replace(/[.,]+$/, ''), c: r.c });
    }
    const achados = [];
    for (const r of lidos) {
      const m = r.s.match(PADRAO);
      if (m && !LOGO.test(r.s)) { achados.push({ n: Number(m[1]), l: m[2].toUpperCase(), c: r.c }); continue; }
      // circulo de caneta pode separar o numero da letra: junta "185" + "i" na mesma linha
      if (/^\d{2,4}$/.test(r.s)) for (const o of lidos) {
        if (o === r || !/^[A-Za-z]$/.test(o.s)) continue;
        const meio = (o.y + o.y2) / 2;
        if (meio > r.y && meio < r.y2 && o.x >= r.x2 - r.h && o.x - r.x2 < r.h * 1.5)
          achados.push({ n: Number(r.s), l: o.s.toUpperCase(), c: Math.min(r.c, o.c) * 0.97 });
      }
    }
    return achados;
  }

  function girar(img) {
    const c = tela(img.width, img.height), x = c.getContext('2d');
    x.translate(img.width, img.height); x.rotate(Math.PI); x.drawImage(img, 0, 0); return c;
  }

  // resultado: {numero, letra, certeza: 'ok'|'duvida'}  (duas leituras em tamanhos diferentes, como no PC)
  async function ler(img) {
    for (const fonte of [img, null]) {
      const im = fonte || girar(img);
      const a = await lerUmaVez(im, 736);
      const ca = [...new Set(a.map(r => r.n + r.l))];
      if (ca.length === 1 && a[0].n >= 10 && Math.min(...a.map(x => x.c)) >= 0.95)
        return { numero: a[0].n, letra: a[0].l, certeza: 'ok', conf: Math.min(...a.map(x => x.c)) };
      const b = await lerUmaVez(im, 960), todos = a.concat(b);
      const dif = [...new Set(todos.map(r => r.n + r.l))];
      if (dif.length === 1) {
        const r = todos[0], conf = Math.min(...todos.map(x => x.c));
        const ok = a.length && b.length && conf >= 0.85 && r.n >= 10;  // as duas concordam e leitura firme
        return { numero: r.n, letra: r.l, certeza: ok ? 'ok' : 'duvida', conf };
      }
      if (dif.length > 1) {
        const r = todos.sort((p, q) => q.c - p.c)[0];
        return { numero: r.n, letra: r.l, certeza: 'duvida', conf: 0 };
      }
    }
    return { numero: null, letra: null, certeza: 'duvida', conf: 0 };
  }

  return { iniciar, ler };
})();
