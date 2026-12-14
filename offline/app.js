// Inventario Lenha - versao offline: fotos, leitura, conferencia, Excel, PDF e e-mail, tudo no celular.
const $ = id => document.getElementById(id);
const VERSAO = 'versão offline 2';

// ---------- banco no celular ----------
let banco;
function abrirBanco() {
  return new Promise((ok, erro) => {
    const r = indexedDB.open('lenhaOffline', 1);
    r.onupgradeneeded = () => { r.result.createObjectStore('fotos'); r.result.createObjectStore('dados', { keyPath: 'id' }); };
    r.onsuccess = () => { banco = r.result; ok(); }; r.onerror = () => erro(r.error);
  });
}
const tx = (loja, modo, fn) => new Promise((ok, erro) => {
  const t = banco.transaction(loja, modo); let res; const r = fn(t.objectStore(loja));
  if (r) r.onsuccess = () => res = r.result;
  t.oncomplete = () => ok(res); t.onerror = () => erro(t.error);
});
const pegarFoto = id => tx('fotos', 'readonly', s => s.get(id));
const salvarDado = d => tx('dados', 'readwrite', s => s.put(d));

let dados = [];  // tudo que nao e a foto (fica na memoria)
async function carregar() { dados = (await tx('dados', 'readonly', s => s.getAll())) || []; dados.sort((a, b) => a.id - b.id); }

// ---------- quais fotos o Gilson precisa conferir ----------
function rotulos() { const r = new Map(); for (const d of dados) if (d.numero && d.estado !== 'duvida') { const k = d.letra; r.set(k, (r.get(k) || new Set()).add(d.numero)); } r.total = [...r.values()].reduce((s, x) => s + x.size, 0); return r; }
function precisaConferir(d, rot) {
  if (d.estado === 'nova') return false;
  if (d.estado === 'duvida') return true;
  if (d.estado !== 'ok') return false;           // conferida pelo Gilson ou ilegivel
  const n = String(d.numero), mesma = rot.get(d.letra) || new Set();
  if (rot.total >= 100 && mesma.size < 3) return true; // letra rara (so vale em contagem grande)
  if (d.numero > 1100) return true;                // fora da faixa das etiquetas
  for (const n2 of mesma) {                        // pedaco de outro numero (ex.: 52H quando existe 752H)
    const s = String(n2);
    if (s.length === n.length + 1) for (let i = 0; i < s.length; i++) if (s.slice(0, i) + s.slice(i + 1) === n) return true;
  }
  return false;
}
const listaConferir = () => { const r = rotulos(); return dados.filter(d => precisaConferir(d, r)); };

// ---------- tela inicial ----------
function atualizar(msg) {
  const lidas = dados.filter(d => d.estado !== 'nova').length, conf = listaConferir().length, novas = dados.length - lidas;
  $('nFotos').textContent = dados.length; $('nLidas').textContent = lidas; $('nConferir').textContent = conf;
  $('btnConferir').hidden = !conf;
  $('btnRelatorio').disabled = !dados.length || novas > 0 || conf > 0 || lendo || importando;
  if (msg !== undefined) { $('situacao').textContent = msg; $('situacao').className = 'info'; return; }
  const s = $('situacao');
  if (!dados.length) { s.textContent = ''; s.className = '';  /* 14/12/2026 (Gilson): sem mensagem de boas-vindas */ }
  else if (novas) { s.textContent = `Faltam ler ${novas} fotos.`; s.className = 'info'; }
  else if (conf) { s.textContent = `Leitura terminada. Confira ${conf} fotos duvidosas antes do relatório.`; s.className = 'info alerta'; }
  else { s.textContent = 'Tudo lido e conferido. Pode gerar o relatório.'; s.className = 'info ok'; }
}

function barra(fracao) { $('barra').hidden = fracao == null; if (fracao != null) $('barra').firstElementChild.style.width = (100 * fracao) + '%'; }

// ---------- trazer fotos ----------
let importando = false;
// abre a foto; celular antigo (sem createImageBitmap) usa o jeito simples
async function abrirImagem(blob) {
  if (window.createImageBitmap) try { return await createImageBitmap(blob); } catch (e) {}
  return new Promise((ok, erro) => {
    const u = URL.createObjectURL(blob), im = new Image();
    im.onload = () => { URL.revokeObjectURL(u); ok(im); }; im.onerror = () => { URL.revokeObjectURL(u); erro(new Error('foto')); };
    im.src = u;
  });
}
async function reduzir(arquivo) {
  const im = await abrirImagem(arquivo);
  const s = Math.min(1, 1024 / Math.max(im.width, im.height));
  const c = document.createElement('canvas'); c.width = Math.round(im.width * s); c.height = Math.round(im.height * s);
  c.getContext('2d').drawImage(im, 0, 0, c.width, c.height); im.close && im.close();
  const b = await new Promise(ok => c.toBlob(ok, 'image/jpeg', 0.6));
  c.width = c.height = 0;
  if (!b) throw new Error('foto vazia');
  return new Uint8Array(await b.arrayBuffer());
}
async function hash(bytes) { const h = new Uint8Array(await crypto.subtle.digest('SHA-1', bytes)); return Array.from(h.slice(0, 10), x => x.toString(16).padStart(2, '0')).join(''); }

async function importar(arquivos) {
  const lista = [...arquivos]; if (!lista.length) return;
  importando = true; atualizar(`Trazendo ${lista.length} fotos...`); barra(0);
  let prox = Math.max(0, ...dados.map(d => d.id)) + 1, feitos = 0, perdidas = 0;
  const fila = lista.map(f => ({ f, id: prox++ }));
  async function trabalhador() {
    while (fila.length) {
      const { f, id } = fila.shift(); let ok = false;
      for (let t = 0; t < 3 && !ok; t++) {
        try {
          if (t) await new Promise(r => setTimeout(r, 1500 * t));
          const bytes = await reduzir(f);
          const d = { id, estado: 'nova', numero: null, letra: null, auto: null, hash: await hash(bytes), orig: f.name, tam: f.size, mod: f.lastModified };
          await tx('fotos', 'readwrite', s => s.put(bytes, id)); await salvarDado(d); dados.push(d); ok = true;
        } catch (e) { if (t === 2) perdidas++; }
      }
      feitos++; barra(feitos / lista.length);
      if (feitos % 10 === 0 || feitos === lista.length) atualizar(`Trazendo ${feitos} de ${lista.length} fotos...`);
    }
  }
  await Promise.all([trabalhador(), trabalhador()]);
  dados.sort((a, b) => a.id - b.id); importando = false; barra(null);
  if (perdidas) alert(`${perdidas} fotos não conseguiram entrar. Tente trazer de novo só essas.`);
  lerTudo();
}

// ---------- leitura das etiquetas ----------
let lendo = false, trava = null;
async function lerTudo() {
  if (lendo || fluxo) return;   // com a camera aberta nao le: camera fica rapida
  const fila = dados.filter(d => d.estado === 'nova'); if (!fila.length) { atualizar(); return; }
  lendo = true; atualizar('Preparando o leitor...');
  try { trava = await navigator.wakeLock?.request('screen'); } catch (e) {}
  try { await Leitor.iniciar(m => atualizar(m)); }
  catch (e) { lendo = false; atualizar(motivoLeitor(e)); return; }
  const t0 = Date.now(); let feitas = 0;
  for (const d of fila) {
    if (fluxo) break;           // abriu a camera: para e continua depois
    try {
      const bytes = await pegarFoto(d.id);
      const im = await abrirImagem(new Blob([bytes], { type: "image/jpeg" }));
      const c = document.createElement('canvas'); c.width = im.width; c.height = im.height; c.getContext('2d').drawImage(im, 0, 0); im.close && im.close();
      const r = await Leitor.ler(c); c.width = c.height = 0;
      d.auto = r; d.numero = r.numero; d.letra = r.letra; d.estado = r.certeza === 'ok' ? 'ok' : 'duvida';
    } catch (e) { d.estado = 'duvida'; }
    await salvarDado(d); feitas++;
    barra(feitas / fila.length);
    const falta = Math.round((Date.now() - t0) / feitas * (fila.length - feitas) / 60000);
    atualizar(`Lendo ${feitas} de ${fila.length}... falta ${falta < 1 ? 'menos de 1 min' : 'uns ' + falta + ' min'}. Deixe o app aberto.`);
  }
  lendo = false; barra(null); try { trava && trava.release(); } catch (e) {}
  atualizar();
}

// explica em portugues simples por que o leitor nao abriu neste celular
function motivoLeitor(e) {
  const m = String((e && e.message) || e || ''), ios = /iPhone|iPad|iPod/.test(navigator.userAgent);
  if (m === 'SEM_WASM' || typeof WebAssembly !== 'object')
    return ios ? 'Este iPhone bloqueou o leitor. Se o "Modo de Isolamento" estiver ligado (Ajustes > Privacidade), desligue para este site, ou atualize o iPhone.'
               : 'O navegador deste celular não roda o leitor. Abra o link no Google Chrome atualizado.';
  if (!navigator.onLine) return 'Sem internet na primeira vez. Abra o app uma vez com internet para ele baixar o leitor (uns 40 MB).';
  if (/memory|memória|allocation|out of/i.test(m)) return 'Este celular ficou sem memória para o leitor. Feche os outros apps e abra de novo.';
  return 'Não consegui abrir o leitor (' + m.slice(0, 120) + '). Feche e abra o app com internet. Se repetir, mande um print desta tela.';
}

// ---------- camera: igual ao app antigo (foto deitada, rapida, sem travas) ----------
let fluxo = null, fotosTela = 0, gravX = 0;
addEventListener('devicemotion', e => { const g = e.accelerationIncludingGravity; if (g) gravX = g.x || 0; });
function girar90(c, sentido) {
  const g = document.createElement('canvas'); g.width = c.height; g.height = c.width;
  const x = g.getContext('2d'); x.translate(g.width / 2, g.height / 2); x.rotate(sentido * Math.PI / 2);
  x.drawImage(c, -c.width / 2, -c.height / 2); return g;
}
async function abrirCamera() {
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) { $('galeria').click(); return; } // sem camera no app: usa a do celular
  mostrar('telaCamera'); fotosTela = 0; $('contaCam').textContent = '0';
  // iOS pede movimento para saber se o celular esta deitado
  try { if (window.DeviceMotionEvent && DeviceMotionEvent.requestPermission) DeviceMotionEvent.requestPermission().catch(() => {}); } catch (e) {}
  try {
    fluxo = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } }, audio: false });
    $('video').srcObject = fluxo;
    try { await $('video').play(); } catch (e) {} // iPhone: sem isso a tela da camera fica preta
    const trilha = fluxo.getVideoTracks()[0];
    let cap = {}; try { cap = trilha.getCapabilities ? trilha.getCapabilities() : {}; } catch (e) {}
    const z = $('zooms'); z.innerHTML = '';
    if (cap.zoom && cap.zoom.max > 1) {
      const niveis = [cap.zoom.min < 1 ? cap.zoom.min : null, 1, 2, cap.zoom.max >= 4 ? 4 : null].filter(n => n && n >= cap.zoom.min && n <= cap.zoom.max);
      for (const n of niveis) {
        const b = document.createElement('button'); b.className = 'mini'; b.style.minWidth = '64px'; b.textContent = (Math.round(n * 10) / 10) + 'x';
        b.onclick = async () => { try { await trilha.applyConstraints({ advanced: [{ zoom: n }] }); } catch (e) {}
          z.querySelectorAll('button').forEach(x => x.style.background = 'rgba(0,0,0,.5)'); b.style.background = '#e37400'; };
        if (n === 1) b.style.background = '#e37400';
        z.append(b);
      }
      z.hidden = false;
    } else z.hidden = true;
    const bt = $('lanterna'); bt.hidden = !cap.torch; let acesa = false; bt.textContent = '🔦 Lanterna';
    bt.onclick = async () => { acesa = !acesa;
      try { await trilha.applyConstraints({ advanced: [{ torch: acesa }] }); bt.textContent = acesa ? '🔦 Apagar' : '🔦 Lanterna'; } catch (e) { acesa = false; } };
  } catch (e) {
    fecharCamera();
    alert('Não consegui abrir a câmera. Libere o acesso à câmera para este site nas configurações do celular. Por enquanto, use "Trazer fotos da galeria".');
  }
}
function fecharCamera() {
  if (fluxo) fluxo.getTracks().forEach(t => t.stop());
  fluxo = null; $('video').srcObject = null; mostrar('telaInicio'); atualizar(); lerTudo();
}
// foto inteira, sem corte, 1024 px; se sair em pe, deita (igual ao app antigo)
async function disparar() {
  const v = $('video'); if (!v.videoWidth) return;
  const s = Math.min(1, 1024 / Math.max(v.videoWidth, v.videoHeight));
  let c = document.createElement('canvas'); c.width = Math.round(v.videoWidth * s); c.height = Math.round(v.videoHeight * s);
  c.getContext('2d').drawImage(v, 0, 0, c.width, c.height);
  if (c.height > c.width) c = girar90(c, Math.abs(gravX) > 6 && gravX < 0 ? 1 : -1);
  const f = $('flash'); f.classList.add('on'); setTimeout(() => f.classList.remove('on'), 60);
  try { navigator.vibrate && navigator.vibrate(30); } catch (e) {}
  fotosTela++; $('contaCam').textContent = fotosTela;
  const blob = await new Promise(ok => c.toBlob(ok, 'image/jpeg', 0.6)); c.width = c.height = 0;
  if (!blob) return;
  const m = $('miniatura'); if (m._url) URL.revokeObjectURL(m._url); m._url = URL.createObjectURL(blob); m.src = m._url; m.style.visibility = 'visible';
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const id = Math.max(0, ...dados.map(d => d.id)) + 1;
  const d = { id, estado: 'nova', numero: null, letra: null, auto: null, hash: await hash(bytes), orig: 'camera', tam: bytes.length, mod: Date.now() };
  dados.push(d); // reserva o numero antes de gravar (foto rapida em seguida)
  try { await tx('fotos', 'readwrite', st => st.put(bytes, id)); await salvarDado(d); }
  catch (e) { dados = dados.filter(x => x !== d); fotosTela--; $('contaCam').textContent = fotosTela; alert('Não consegui guardar a foto. Tire de novo.'); }
}

// celular sem o icone na tela: ensina a instalar (igual ao app antigo)
function mostrarInstalar() {
  const inst = window.matchMedia('(display-mode: standalone)').matches || navigator.standalone;
  if (inst) return;
  const ua = navigator.userAgent, ios = /iPhone|iPad|iPod/.test(ua), dentroApp = /FBAN|FBAV|Instagram|WhatsApp|Line\//.test(ua);
  const el = $('instalar'); el.hidden = false;
  if (dentroApp && !ios) el.innerHTML = '<b>Abra este link no Google Chrome</b> (3 pontinhos > Abrir no Chrome). Dentro do WhatsApp o app não funciona direito.';
  else if (ios && (dentroApp || !/Safari/.test(ua) || /CriOS|FxiOS/.test(ua)))
    el.innerHTML = '<b>Abra este link no Safari.</b> Depois toque em Compartilhar (quadrado com seta) e em <b>Adicionar à Tela de Início</b>.';
  else if (ios) el.innerHTML = '<b>Para instalar:</b> toque em Compartilhar (quadrado com seta) e depois em <b>Adicionar à Tela de Início</b>.';
  else el.innerHTML = '<b>Para instalar:</b> toque nos 3 pontinhos do Chrome e depois em <b>Instalar app</b> ou <b>Adicionar à tela inicial</b>.';
}

// qualquer erro inesperado aparece na tela (para mandar print)
addEventListener('error', e => { try { $('situacao').textContent = 'Erro: ' + (e.message || e); } catch (x) {} });
addEventListener('unhandledrejection', e => { try { const m = (e.reason && e.reason.message) || e.reason; $('situacao').textContent = 'Erro: ' + m; } catch (x) {} });

// ---------- conferencia na tela ----------
let conf = [], ci = 0, urlConf = null;
function abrirConferir() { conf = listaConferir(); ci = 0; if (!conf.length) return atualizar(); mostrar('telaConferir'); verConf(); }
async function verConf() {
  if (ci >= conf.length) { conf = listaConferir(); ci = 0; if (!conf.length) { mostrar('telaInicio'); return atualizar(); } }
  const d = conf[ci];
  if (urlConf) URL.revokeObjectURL(urlConf);
  urlConf = URL.createObjectURL(new Blob([await pegarFoto(d.id)], { type: 'image/jpeg' })); $('fotoConf').src = urlConf;
  $('confPos').textContent = `Foto ${posicao(d)} · conferindo ${ci + 1} de ${conf.length}`;
  $('confLeu').innerHTML = d.numero ? `O app leu: <b>${d.numero} ${d.letra}</b>` : 'O app <b>não conseguiu ler</b>. Digite o número e a letra.';
  $('confNumero').value = d.numero || ''; $('confLetra').value = d.letra || '';
}
async function confSalvar(ilegivel) {
  const d = conf[ci];
  if (ilegivel) { d.estado = 'ilegivel'; d.numero = null; d.letra = null; }
  else {
    const n = parseInt($('confNumero').value, 10), l = ($('confLetra').value || '').trim().toUpperCase();
    if (!(n > 0 && n < 10000) || !/^[A-Z]$/.test(l)) { alert('Digite o número e uma letra.'); return; }
    d.numero = n; d.letra = l; d.estado = 'conferida';
  }
  await salvarDado(d); ci++; verConf();
}

// ---------- relatorio ----------
const posicao = d => dados.indexOf(d) + 1;
const hoje = () => { const t = new Date(); return [t.getDate(), t.getMonth() + 1].map(x => String(x).padStart(2, '0')).join('/') + '/' + t.getFullYear(); };
const hojeArq = () => { const t = new Date(); return `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}`; };
let prontos = null, resumoTxt = '';

async function gerarRelatorio() {
  $('btnRelatorio').disabled = true; $('btnEnviar').hidden = true; $('links').innerHTML = '';
  const unicos = new Map(), semId = [], manual = [];
  for (const d of dados) {
    if (!d.numero) { semId.push(posicao(d)); continue; }
    const k = d.numero + d.letra; if (!unicos.has(k)) unicos.set(k, [d.numero, d.letra]);
    if (d.estado === 'conferida' && !(d.auto && d.auto.numero === d.numero && d.auto.letra === d.letra)) manual.push(posicao(d));
  }
  const paletes = [...unicos.values()].sort((a, b) => a[0] - b[0] || a[1].localeCompare(b[1]));
  const total = dados.length, rep = total - paletes.length - semId.length;
  const copias = total - new Set(dados.map(d => d.hash)).size;
  const obs = ['Observação', `Fotos lidas: ${total}`, `Fotos repetidas: ${rep}`, `Paletes sem repetir: ${paletes.length}`, `Data da última leitura: ${hoje()}`,
    `Fotos lidas na conferência manual (leitor automático não leu ou leu errado): ${manual.length}`, 'Arquivo: ' + (manual.length ? manual.join(', ') : 'nenhuma'),
    `Fotos que não foi possível a identificação: ${semId.length}`, 'Arquivo: ' + (semId.length ? semId.join(', ') : 'nenhuma')];
  const xlsx = new File([Arquivos.excel(paletes, obs)], `Inventario Lenha ${hojeArq()}.xlsx`, { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  const pdfs = await montarPdfs(semId);
  prontos = [xlsx, ...pdfs];
  resumoTxt = `Inventário Lenha – ${hoje()}\n\nFotos lidas: ${total}\nFotos repetidas: ${rep}` + (copias ? ` (${copias} são a mesma foto repetida)` : '') +
    `\nPaletes sem repetir: ${paletes.length}\nFotos que não foi possível a identificação: ${semId.length}` + (semId.length ? ` (fotos ${semId.join(', ')})` : '') +
    `\n\nAnexos: Excel e ${pdfs.length} PDF de conferência das fotos.`;
  // sem e-mail no aparelho (ex.: computador): oferece para baixar
  $('links').innerHTML = prontos.map((f, i) => `<a class="btn cinza" style="display:block;text-align:center;text-decoration:none;margin-top:8px" download="${f.name}" href="${URL.createObjectURL(f)}">⬇ ${f.name}</a>`).join('');
  $('btnEnviar').hidden = false; $('btnRelatorio').disabled = false;
  atualizar(`Relatório pronto: ${paletes.length} paletes. Toque em "Enviar por e-mail".`); barra(null);
}

async function montarPdfs(semId) {
  const COLS = 4, W = 450, H = 330, POR = 20, grande = dados.length > 400, q = grande ? 0.28 : 0.7;
  const listas = [];
  if (semId.length) listas.push({ itens: semId.map(n => dados[n - 1]), titulo: () => `FOTOS SEM IDENTIFICAÇÃO (${semId.length}) - conferir na pilha` });
  listas.push({ itens: dados, titulo: (k, n) => `Inventário Lenha ${hoje()} - conferência das fotos ${k + 1} a ${Math.min(k + POR, n)} de ${n}` });
  const totalPag = listas.reduce((s, l) => s + Math.ceil(l.itens.length / POR), 0);
  const paginas = []; let feitas = 0;
  for (const l of listas) for (let k = 0; k < l.itens.length; k += POR) {
    const c = document.createElement('canvas'); c.width = COLS * W; c.height = 50 + 5 * H;
    const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height);
    x.fillStyle = '#000'; x.font = 'bold 26px Arial, Helvetica, sans-serif'; x.textBaseline = 'top'; x.fillText(l.titulo(k, l.itens.length), 10, 10);
    for (let i = 0; i < Math.min(POR, l.itens.length - k); i++) {
      const d = l.itens[k + i], px = (i % COLS) * W, py = 50 + Math.floor(i / COLS) * H;
      try {
        const im = await abrirImagem(new Blob([await pegarFoto(d.id)], { type: "image/jpeg" }));
        const s = Math.min((W - 10) / im.width, (H - 55) / im.height);
        x.drawImage(im, px + 5, py, im.width * s, im.height * s); im.close && im.close();
      } catch (e) {}
      x.fillStyle = '#e00000'; x.font = 'bold 32px Arial, Helvetica, sans-serif';
      x.fillText(`${posicao(d)})  ${d.numero ? d.numero + ' ' + d.letra : '???'}`, px + 8, py + H - 50);
    }
    const b = await new Promise(ok => c.toBlob(ok, 'image/jpeg', q));
    paginas.push({ jpeg: new Uint8Array(await b.arrayBuffer()), w: c.width, h: c.height });
    c.width = c.height = 0; feitas++; barra(feitas / totalPag); atualizar(`Montando o PDF: página ${feitas} de ${totalPag}...`);
  }
  // padrao do Gilson: "Conferencia Fotos PDF 1, 2, 3..." com ate 30 paginas cada
  const arqs = [];
  for (let i = 0, n = 1; i < paginas.length; i += 30, n++) arqs.push(new File([Arquivos.pdf(paginas.slice(i, i + 30))], `Conferencia Fotos PDF ${n}.pdf`, { type: 'application/pdf' }));
  return arqs;
}

async function enviar() {
  if (!prontos) return;
  const dadosShare = { files: prontos, title: `Inventário Lenha – ${hoje()}`, text: resumoTxt };
  if (navigator.canShare && navigator.canShare({ files: prontos })) {
    try { await navigator.share(dadosShare); } catch (e) { if (e.name !== 'AbortError') alert('Não consegui abrir o compartilhar: ' + e.message); }
  } else alert('Este aparelho não envia arquivos direto. Use os botões de baixar abaixo.');
}

// ---------- telas e botoes ----------
function mostrar(id) { document.querySelectorAll('.tela').forEach(t => t.classList.toggle('ativa', t.id === id)); window.scrollTo(0, 0); }
async function iniciar() {
  $('versao').textContent = VERSAO;
  // 14/12/2026 (Gilson): aviso de instalar tirado da tela
  try { await abrirBanco(); await carregar(); }
  catch (e) { $('situacao').textContent = 'Este navegador não deixa o app guardar as fotos (aba anônima?). Abra o link numa aba normal do Safari ou do Chrome.'; return; }
  try { navigator.storage && navigator.storage.persist && navigator.storage.persist(); } catch (e) {}
  $('btnGaleria').onclick = () => $('galeria').click();
  $('galeria').onchange = e => { importar(e.target.files); e.target.value = ''; };
  $('btnCamera').onclick = abrirCamera;
  $('fecharCamera').onclick = fecharCamera;
  $('disparo').onclick = disparar;
  $('btnConferir').onclick = abrirConferir;
  $('confCerto').onclick = () => confSalvar(false);
  $('confIlegivel').onclick = () => confSalvar(true);
  $('confAnterior').onclick = () => { if (ci > 0) { ci--; verConf(); } };
  $('confSair').onclick = () => { mostrar('telaInicio'); atualizar(); };
  $('btnRelatorio').onclick = () => gerarRelatorio().catch(e => { alert('Erro ao montar o relatório: ' + e.message); atualizar(); });
  $('btnEnviar').onclick = enviar;
  $('btnNova').onclick = async () => {
    if (!dados.length || !confirm(`Apagar as ${dados.length} fotos e começar uma contagem nova?`)) return;
    await tx('fotos', 'readwrite', s => s.clear()); await tx('dados', 'readwrite', s => s.clear());
    dados = []; prontos = null; $('btnEnviar').hidden = true; $('links').innerHTML = ''; atualizar();
  };
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
  atualizar();
  lerTudo();   // se o app fechou no meio da leitura, continua de onde parou
}
iniciar();
