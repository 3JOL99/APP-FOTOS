// ============================================================
// J&G - APP.JS
// ============================================================
'use strict';

const SCRIPT_URL =
  'https://script.google.com/macros/s/AKfycbxbVElWq2BqMUS91KGNe5_nrcFI9hF6Z6Su0emRA9nx2bS_rQEqOZQTulEIGES-THM2TQ/exec';

// Ajustos
const MAX_IMG_SIDE = 2560;      // px del costat llarg en comprimir fotos
const JPEG_QUALITY = 0.88;      // qualitat JPEG en comprimir
const MAX_VIDEO_MB = 35;        // Apps Script no accepta peticions gaire més grans
const UPLOAD_CONCURRENCY = 2;   // fitxers que es pugen alhora
const AUTO_REFRESH_MS = 30000;  // refresc automàtic de la galeria i el rànquing

// ============================================================
// ELEMENTS
// ============================================================

const $ = (id) => document.getElementById(id);

const el = {
  installBtn: $('installBtn'),
  iosInstructions: $('iosInstructions'),
  authorInput: $('authorInput'),

  startCamBtn: $('startCamBtn'),
  startGalleryBtn: $('startGalleryBtn'),
  cameraInput: $('cameraInput'),
  galleryInput: $('galleryInput'),

  pendingContainer: $('pendingContainer'),
  pendingPreview: $('pendingPreview'),
  pendingCount: $('pendingCount'),
  progressWrap: $('progressWrap'),
  progressBar: $('progressBar'),
  uploadAllBtn: $('uploadAllBtn'),
  saveDeviceBtn: $('saveDeviceBtn'),

  galleryContainer: $('galleryContainer'),
  galleryCount: $('galleryCount'),
  refreshGalleryBtn: $('refreshGalleryBtn'),
  rankingContainer: $('rankingContainer'),

  status: $('status'),

  modal: $('imageModal'),
  modalStage: $('modalStage'),
  modalImage: $('modalImage'),
  modalVideo: $('modalVideo'),
  modalCaption: $('modalCaption'),
  modalCounter: $('modalCounter'),
  downloadBtn: $('downloadBtn'),
  closeModal: $('closeModal'),
  prevBtn: $('prevBtn'),
  nextBtn: $('nextBtn')
};

// ============================================================
// ESTAT
// ============================================================

let pending = [];          // { id, file, url, error }
let allFiles = [];         // fitxers de la galeria
let currentIndex = 0;
let uploading = false;
let refreshTimer = null;

// ============================================================
// UTILITATS
// ============================================================

let statusTimer = null;

function setStatus(message, opts) {
  const { persist = false, type = 'info' } = opts || {};
  clearTimeout(statusTimer);

  el.status.textContent = message || '';
  el.status.className = 'status ' + type + (message ? ' visible' : '');

  if (message && !persist) {
    statusTimer = setTimeout(() => el.status.classList.remove('visible'), 4000);
  }
}

function pad(n) {
  return String(n).padStart(2, '0');
}

function marcaTemps() {
  const d = new Date();
  return (
    d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) +
    '_' + pad(d.getHours()) + '-' + pad(d.getMinutes()) + '-' + pad(d.getSeconds()) +
    '_' + Math.floor(Math.random() * 10000).toString().padStart(4, '0')
  );
}

function idUnic() {
  return (window.crypto && crypto.randomUUID)
    ? crypto.randomUUID()
    : Date.now() + '-' + Math.random().toString(36).slice(2);
}

const MIME_PER_EXTENSIO = {
  jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif',
  webp: 'image/webp', heic: 'image/heic', heif: 'image/heif',
  mp4: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm', m4v: 'video/x-m4v', '3gp': 'video/3gpp'
};

function obtenirExtensio(nom, tipus) {
  const parts = (nom || '').split('.');
  if (parts.length > 1) return parts.pop().toLowerCase();
  const trobada = Object.keys(MIME_PER_EXTENSIO).find((k) => MIME_PER_EXTENSIO[k] === tipus);
  return trobada || 'jpg';
}

function tipusDe(file) {
  return file.type || MIME_PER_EXTENSIO[obtenirExtensio(file.name)] || '';
}

const esVideo = (f) => (f.type || '').startsWith('video/');
const esImatge = (f) => (f.type || '').startsWith('image/');

const esIOS =
  /iphone|ipad|ipod/i.test(navigator.userAgent) ||
  (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

// Clau per agrupar noms al rànquing: "Tieta Montse" = "tieta montse " = "Tíeta Montse"
function claunom(nom) {
  return (nom || '')
    .trim()
    .toLowerCase()
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ');
}

// ============================================================
// NOM DE QUI PUJA (es recorda al mòbil)
// ============================================================

const AUTHOR_KEY = 'jg_author';

try {
  el.authorInput.value = localStorage.getItem(AUTHOR_KEY) || '';
} catch (e) { /* sense localStorage */ }

el.authorInput.addEventListener('input', () => {
  el.authorInput.classList.remove('needed');
  try {
    localStorage.setItem(AUTHOR_KEY, el.authorInput.value.trim());
  } catch (e) { /* res */ }
});

function autorActual() {
  return el.authorInput.value.trim().replace(/\s+/g, ' ');
}

// ============================================================
// CÀMERA DEL MÒBIL I GALERIA
// ============================================================

el.startCamBtn.addEventListener('click', () => {
  el.cameraInput.value = '';
  el.cameraInput.click();
});

el.cameraInput.addEventListener('change', (event) => {
  const files = Array.from(event.target.files || []);
  el.cameraInput.value = '';
  if (!files.length) return;

  afegirFitxers(files);
  el.startCamBtn.textContent = '📷 Fer-ne una altra';
  setStatus('Afegida ✅ Pots fer-ne tantes com vulguis.', { type: 'ok' });
});

el.startGalleryBtn.addEventListener('click', () => {
  el.galleryInput.value = '';
  el.galleryInput.click();
});

el.galleryInput.addEventListener('change', (event) => {
  const files = Array.from(event.target.files || []);
  el.galleryInput.value = '';
  if (files.length) afegirFitxers(files);
});

// ============================================================
// CUA DE PENDENTS
// ============================================================

function afegirFitxers(files) {
  let massaGrans = 0;
  let noValids = 0;

  files.forEach((original) => {
    const tipus = tipusDe(original);

    if (!tipus.startsWith('image/') && !tipus.startsWith('video/')) {
      noValids++;
      return;
    }

    if (tipus.startsWith('video/') && original.size > MAX_VIDEO_MB * 1024 * 1024) {
      massaGrans++;
      return;
    }

    const file = original.type
      ? original
      : new File([original], original.name, { type: tipus, lastModified: original.lastModified });

    pending.push({
      id: idUnic(),
      file,
      url: URL.createObjectURL(file),
      error: false
    });
  });

  if (massaGrans) {
    setStatus(
      massaGrans + ' vídeo(s) superen els ' + MAX_VIDEO_MB + ' MB i no es poden pujar. Prova amb vídeos més curts.',
      { type: 'error' }
    );
  } else if (noValids) {
    setStatus('Només es poden pujar fotos i vídeos.', { type: 'error' });
  }

  mostrarPendents();
}

function treurePendent(id) {
  const i = pending.findIndex((p) => p.id === id);
  if (i === -1) return;
  URL.revokeObjectURL(pending[i].url);
  pending.splice(i, 1);
}

function mostrarPendents() {
  el.pendingCount.textContent = pending.length;
  el.pendingContainer.hidden = pending.length === 0;
  el.uploadAllBtn.textContent = pending.some((p) => p.error)
    ? '🔁 Tornar a provar'
    : '🚀 Pujar-ho tot a la galeria';

  if (pending.length === 0) el.startCamBtn.textContent = '📷 Fer fotos';

  const frag = document.createDocumentFragment();

  pending.forEach((item) => {
    const wrapper = document.createElement('div');
    wrapper.className = 'pending-thumb' + (item.error ? ' error' : '');

    if (esVideo(item.file)) {
      const media = document.createElement('video');
      media.muted = true;
      media.playsInline = true;
      media.preload = 'metadata';
      media.src = item.url + '#t=0.1';

      const tag = document.createElement('span');
      tag.className = 'tag-video';
      tag.textContent = '▶';
      wrapper.appendChild(media);
      wrapper.appendChild(tag);
    } else {
      const media = document.createElement('img');
      media.src = item.url;
      media.alt = '';
      media.decoding = 'async';
      wrapper.appendChild(media);
    }

    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'remove-thumb';
    remove.textContent = '×';
    remove.disabled = uploading;
    remove.setAttribute('aria-label', 'Treure de la llista');
    remove.addEventListener('click', () => {
      treurePendent(item.id);
      mostrarPendents();
    });

    wrapper.appendChild(remove);
    frag.appendChild(wrapper);
  });

  el.pendingPreview.replaceChildren(frag);
}

// ============================================================
// DESAR AL MÒBIL
// A l'iPhone obre el menú de compartir → «Desar N imatges» les posa
// al carret. A Android es descarreguen i surten a la galeria.
// ============================================================

async function desarAlMobil() {
  if (!pending.length) return;
  const files = pending.map((p) => p.file);

  if (esIOS && navigator.canShare && navigator.canShare({ files })) {
    try {
      await navigator.share({ files });
      return;
    } catch (e) {
      if (e && e.name === 'AbortError') return;
      console.warn('Compartir no disponible:', e);
    }
  }

  files.forEach((file, i) => {
    setTimeout(() => {
      const url = URL.createObjectURL(file);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'JG_' + marcaTemps() + '.' + obtenirExtensio(file.name, file.type);
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10000);
    }, i * 400);
  });

  setStatus('Desant ' + files.length + ' fitxer(s) al mòbil…', { type: 'ok' });
}

el.saveDeviceBtn.addEventListener('click', desarAlMobil);

// ============================================================
// COMPRESSIÓ DE FOTOS
// ============================================================

async function carregarImatge(file) {
  if (window.createImageBitmap) {
    try {
      return await createImageBitmap(file, { imageOrientation: 'from-image' });
    } catch (e) { /* provem amb <img> */ }
  }

  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('No es pot llegir la imatge')); };
    img.src = url;
  });
}

async function prepararFitxer(file) {
  if (!esImatge(file) || file.type === 'image/gif') return file;

  try {
    const img = await carregarImatge(file);
    const w = img.width;
    const h = img.height;
    const escala = Math.min(1, MAX_IMG_SIDE / Math.max(w, h));

    if (escala === 1 && file.type === 'image/jpeg' && file.size < 2.5 * 1024 * 1024) {
      if (img.close) img.close();
      return file;
    }

    const c = document.createElement('canvas');
    c.width = Math.round(w * escala);
    c.height = Math.round(h * escala);
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    if (img.close) img.close();

    const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', JPEG_QUALITY));
    c.width = c.height = 0;

    if (!blob || blob.size >= file.size) return file;

    return new File([blob], 'foto.jpg', { type: 'image/jpeg' });
  } catch (e) {
    console.warn('No s’ha pogut comprimir, es puja l’original:', e);
    return file;
  }
}

function convertirABase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1]);
    reader.onerror = () => reject(new Error('No s’ha pogut llegir el fitxer.'));
    reader.readAsDataURL(file);
  });
}

// ============================================================
// PUJADA
// El nom del fitxer és només la data i l'hora; el nom de la persona
// es desa a part (descripció del fitxer a Drive) per al rànquing.
// ============================================================

async function pujarUn(item, autor) {
  const file = await prepararFitxer(item.file);
  const base64 = await convertirABase64(file);
  const nom = marcaTemps() + '.' + obtenirExtensio(file.name, file.type);

  const resposta = await fetch(SCRIPT_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify({ data: base64, type: file.type, name: nom, author: autor })
  });

  if (!resposta.ok) throw new Error('Error HTTP ' + resposta.status);

  let dades = null;
  try { dades = await resposta.json(); } catch (e) { /* resposta no JSON */ }

  if (dades && dades.ok === false) {
    throw new Error(dades.error || 'Error del servidor');
  }
}

function actualitzarProgres(fraccio) {
  el.progressBar.style.width = Math.round(fraccio * 100) + '%';
}

async function pujarFitxers() {
  if (uploading || pending.length === 0) return;

  const autor = autorActual();
  if (!autor) {
    el.authorInput.classList.add('needed');
    el.authorInput.scrollIntoView({ behavior: 'smooth', block: 'center' });
    el.authorInput.focus();
    setStatus('Escriu el teu nom per entrar al rànquing 🏆', { type: 'error' });
    return;
  }

  uploading = true;
  pending.forEach((p) => { p.error = false; });
  mostrarPendents();

  el.uploadAllBtn.disabled = true;
  el.saveDeviceBtn.disabled = true;
  el.startGalleryBtn.disabled = true;
  el.startCamBtn.disabled = true;
  el.progressWrap.hidden = false;
  actualitzarProgres(0);

  const cua = pending.slice();
  const total = cua.length;
  let fets = 0;
  let errors = 0;

  setStatus('Pujant 0 de ' + total + '…', { persist: true });

  async function treballador() {
    while (cua.length) {
      const item = cua.shift();
      try {
        await pujarUn(item, autor);
        treurePendent(item.id);
        fets++;
      } catch (error) {
        console.error('Error pujant', item.file.name, error);
        item.error = true;
        errors++;
      }
      actualitzarProgres((fets + errors) / total);
      setStatus('Pujant ' + (fets + errors) + ' de ' + total + '…', { persist: true });
      mostrarPendents();
    }
  }

  const n = Math.min(UPLOAD_CONCURRENCY, total);
  await Promise.all(Array.from({ length: n }, treballador));

  uploading = false;
  el.uploadAllBtn.disabled = false;
  el.saveDeviceBtn.disabled = false;
  el.startGalleryBtn.disabled = false;
  el.startCamBtn.disabled = false;
  el.progressWrap.hidden = true;
  mostrarPendents();

  if (errors === 0) {
    setStatus('✅ ' + fets + ' pujades. Gràcies, ' + autor + '!', { type: 'ok' });
  } else {
    setStatus(
      fets + ' pujades, ' + errors + ' amb error (marcades en vermell). Torna-ho a provar.',
      { type: 'error', persist: true }
    );
  }

  carregarGaleria({ silent: true });
}

el.uploadAllBtn.addEventListener('click', pujarFitxers);

window.addEventListener('beforeunload', (e) => {
  if (uploading) {
    e.preventDefault();
    e.returnValue = '';
  }
});

// ============================================================
// GALERIA
// ============================================================

function extreureId(url) {
  if (!url) return '';
  const m = url.match(/\/d\/([\w-]{20,})/) || url.match(/[?&]id=([\w-]{20,})/);
  return m ? m[1] : '';
}

function normalitzar(f) {
  const date = typeof f.date === 'number' ? f.date : Date.parse(f.date || '') || 0;
  return {
    id: f.id || extreureId(f.url),
    url: f.url || '',
    name: f.name || '',
    type: f.type || f.mimeType || '',
    author: (f.author || '').trim(),
    date
  };
}

function urlMiniatura(f) {
  if (!f.id) return f.url;
  return esVideo(f)
    ? 'https://drive.google.com/thumbnail?id=' + f.id + '&sz=w400'
    : 'https://lh3.googleusercontent.com/d/' + f.id + '=w400';
}

function urlGran(f) {
  return f.id ? 'https://lh3.googleusercontent.com/d/' + f.id + '=w2000' : f.url;
}

function urlOriginal(f) {
  return f.id ? 'https://lh3.googleusercontent.com/d/' + f.id + '=s0' : f.url;
}

function urlVideo(f) {
  return f.id ? 'https://drive.google.com/file/d/' + f.id + '/preview' : f.url;
}

function urlDescarrega(f) {
  return f.id ? 'https://drive.google.com/uc?export=download&id=' + f.id : f.url;
}

function actualitzarComptador() {
  el.galleryCount.textContent = allFiles.length;
  el.galleryCount.hidden = allFiles.length === 0;
}

async function carregarGaleria(opts) {
  const { silent = false } = opts || {};

  if (!silent && allFiles.length === 0) {
    el.galleryContainer.innerHTML = '<p class="empty">Carregant records…</p>';
  }

  el.refreshGalleryBtn.disabled = true;

  try {
    const resposta = await fetch(SCRIPT_URL + '?action=getFiles&t=' + Date.now());
    if (!resposta.ok) throw new Error('Error HTTP ' + resposta.status);

    const dades = await resposta.json();
    if (!Array.isArray(dades)) throw new Error('La resposta no és una llista.');

    const nous = dades
      .map(normalitzar)
      .filter((f) => (f.id || f.url) && (esImatge(f) || esVideo(f)))
      .sort((a, b) => b.date - a.date);

    const canvi =
      nous.length !== allFiles.length ||
      (nous[0] && allFiles[0] && nous[0].id !== allFiles[0].id);

    allFiles = nous;
    actualitzarComptador();

    if (canvi || !silent || el.galleryContainer.querySelector('.empty')) {
      mostrarGaleria();
    }
    mostrarRanquing();
  } catch (error) {
    console.error('Error carregant la galeria:', error);
    if (!silent) {
      el.galleryContainer.innerHTML =
        '<p class="empty">No s’ha pogut carregar la galeria. Torna-ho a provar.</p>';
    }
  } finally {
    el.refreshGalleryBtn.disabled = false;
  }
}

function mostrarGaleria() {
  if (allFiles.length === 0) {
    el.galleryContainer.innerHTML =
      '<p class="empty">Encara no hi ha fotos ni vídeos. Sigues el primer! 📸</p>';
    return;
  }

  const frag = document.createDocumentFragment();

  allFiles.forEach((file, index) => {
    const item = document.createElement('button');
    item.type = 'button';
    item.className = 'gallery-item';
    item.setAttribute('aria-label', esVideo(file) ? 'Vídeo' : 'Foto');

    const img = document.createElement('img');
    img.src = urlMiniatura(file);
    img.alt = '';
    img.loading = 'lazy';
    img.decoding = 'async';
    img.referrerPolicy = 'no-referrer';
    img.addEventListener('error', () => { img.style.visibility = 'hidden'; });
    item.appendChild(img);

    if (esVideo(file)) {
      const badge = document.createElement('span');
      badge.className = 'play-badge';
      badge.textContent = '▶';
      item.appendChild(badge);
    }

    item.addEventListener('click', () => obrirModal(index));
    frag.appendChild(item);
  });

  el.galleryContainer.replaceChildren(frag);
}

el.refreshGalleryBtn.addEventListener('click', () => carregarGaleria());

function iniciarAutoRefresc() {
  aturarAutoRefresc();
  refreshTimer = setInterval(() => {
    if (!document.hidden && el.modal.hidden) carregarGaleria({ silent: true });
  }, AUTO_REFRESH_MS);
}

function aturarAutoRefresc() {
  clearInterval(refreshTimer);
  refreshTimer = null;
}

// ============================================================
// RÀNQUING
// ============================================================

function calcularRanquing() {
  const grups = new Map();

  allFiles.forEach((f) => {
    const clau = claunom(f.author);
    if (!clau) return; // fotos antigues sense nom

    if (!grups.has(clau)) {
      grups.set(clau, { clau, noms: {}, fotos: 0, videos: 0, darrera: 0 });
    }
    const g = grups.get(clau);
    g.noms[f.author] = (g.noms[f.author] || 0) + 1;
    if (esVideo(f)) g.videos++; else g.fotos++;
    g.darrera = Math.max(g.darrera, f.date);
  });

  return Array.from(grups.values())
    .map((g) => ({
      ...g,
      // es mostra com ho ha escrit més vegades
      nom: Object.keys(g.noms).sort((a, b) => g.noms[b] - g.noms[a])[0],
      total: g.fotos + g.videos
    }))
    // empat: guanya qui hi ha arribat abans
    .sort((a, b) => b.total - a.total || a.darrera - b.darrera);
}

function mostrarRanquing() {
  const llista = calcularRanquing();
  const jo = claunom(autorActual());

  if (llista.length === 0) {
    el.rankingContainer.innerHTML =
      '<p class="empty">Encara no hi ha ningú al rànquing. Puja la primera foto i lidera! 🥇</p>';
    return;
  }

  const medalles = ['🥇', '🥈', '🥉'];
  const maxim = llista[0].total;
  const frag = document.createDocumentFragment();

  const resum = document.createElement('p');
  resum.className = 'ranking-summary';
  const totalAmbNom = llista.reduce((s, g) => s + g.total, 0);
  resum.textContent = llista.length + ' fotògrafs · ' + totalAmbNom + ' records';
  frag.appendChild(resum);

  const ol = document.createElement('ol');
  ol.className = 'ranking-list';

  llista.forEach((g, i) => {
    const li = document.createElement('li');
    li.className = 'ranking-row' + (g.clau === jo ? ' me' : '') + (i < 3 ? ' top' : '');

    const pos = document.createElement('span');
    pos.className = 'ranking-pos';
    pos.textContent = medalles[i] || (i + 1);

    const info = document.createElement('div');
    info.className = 'ranking-info';

    const nom = document.createElement('span');
    nom.className = 'ranking-name';
    nom.textContent = g.nom + (g.clau === jo ? ' (tu)' : '');

    const detall = document.createElement('span');
    detall.className = 'ranking-detail';
    const parts = [g.fotos + (g.fotos === 1 ? ' foto' : ' fotos')];
    if (g.videos) parts.push(g.videos + (g.videos === 1 ? ' vídeo' : ' vídeos'));
    detall.textContent = parts.join(' · ');

    const barra = document.createElement('span');
    barra.className = 'ranking-bar';
    const fill = document.createElement('span');
    fill.style.width = Math.max(4, Math.round((g.total / maxim) * 100)) + '%';
    barra.appendChild(fill);

    info.append(nom, detall, barra);

    const total = document.createElement('span');
    total.className = 'ranking-total';
    total.textContent = g.total;

    li.append(pos, info, total);
    ol.appendChild(li);
  });

  frag.appendChild(ol);

  // On sóc jo, si no surto al podi
  const meva = llista.findIndex((g) => g.clau === jo);
  if (jo && meva > 2) {
    const nota = document.createElement('p');
    nota.className = 'ranking-note';
    const falten = llista[meva - 1].total - llista[meva].total + 1;
    nota.textContent = 'Ets el número ' + (meva + 1) + (falten === 1 ? '. Et falta 1 foto' : '. Et falten ' + falten + ' fotos') + ' per avançar un lloc! 📸';
    frag.appendChild(nota);
  } else if (jo && meva === -1) {
    const nota = document.createElement('p');
    nota.className = 'ranking-note';
    nota.textContent = 'Encara no hi surts. Puja la teva primera foto! 📸';
    frag.appendChild(nota);
  }

  el.rankingContainer.replaceChildren(frag);
}

// ============================================================
// MODAL
// ============================================================

function formatarData(ms) {
  if (!ms) return '';
  const d = new Date(ms);
  return d.toLocaleDateString('ca-ES', { day: 'numeric', month: 'short' }) +
    ' · ' + pad(d.getHours()) + ':' + pad(d.getMinutes());
}

function mostrarFitxerModal() {
  const n = allFiles.length;
  if (!n) return;

  currentIndex = (currentIndex + n) % n;
  const f = allFiles[currentIndex];

  if (esVideo(f)) {
    el.modalImage.hidden = true;
    el.modalImage.removeAttribute('src');
    el.modalVideo.hidden = false;
    el.modalVideo.src = urlVideo(f);
  } else {
    el.modalVideo.hidden = true;
    el.modalVideo.src = 'about:blank';
    el.modalImage.hidden = false;
    el.modalImage.src = urlGran(f);
  }

  el.modalCounter.textContent = (currentIndex + 1) + ' / ' + n;

  const parts = [];
  if (f.author) parts.push('📷 ' + f.author);
  if (f.date) parts.push(formatarData(f.date));
  el.modalCaption.textContent = parts.join('  ·  ');

  const seguent = allFiles[(currentIndex + 1) % n];
  if (seguent && esImatge(seguent)) {
    new Image().src = urlGran(seguent);
  }
}

function obrirModal(index) {
  if (index < 0 || index >= allFiles.length) return;
  currentIndex = index;
  mostrarFitxerModal();
  el.modal.hidden = false;
  document.body.classList.add('no-scroll');
}

function tancarModal() {
  el.modal.hidden = true;
  el.modalImage.removeAttribute('src');
  el.modalVideo.src = 'about:blank';
  document.body.classList.remove('no-scroll');
}

function anterior() { currentIndex--; mostrarFitxerModal(); }
function seguent() { currentIndex++; mostrarFitxerModal(); }

el.closeModal.addEventListener('click', tancarModal);
el.prevBtn.addEventListener('click', anterior);
el.nextBtn.addEventListener('click', seguent);

el.modalStage.addEventListener('click', (e) => {
  if (e.target === el.modalStage) tancarModal();
});

document.addEventListener('keydown', (e) => {
  if (el.modal.hidden) return;
  if (e.key === 'Escape') tancarModal();
  if (e.key === 'ArrowLeft') anterior();
  if (e.key === 'ArrowRight') seguent();
});

let touchX = 0;
let touchY = 0;

el.modalStage.addEventListener('touchstart', (e) => {
  touchX = e.changedTouches[0].clientX;
  touchY = e.changedTouches[0].clientY;
}, { passive: true });

el.modalStage.addEventListener('touchend', (e) => {
  const dx = e.changedTouches[0].clientX - touchX;
  const dy = e.changedTouches[0].clientY - touchY;

  if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy)) {
    if (dx < 0) seguent(); else anterior();
  } else if (dy > 120 && Math.abs(dy) > Math.abs(dx)) {
    tancarModal();
  }
}, { passive: true });

// ============================================================
// DESCARREGAR DES DE LA GALERIA
// ============================================================

async function descarregarActual() {
  const f = allFiles[currentIndex];
  if (!f) return;

  const nom = f.name || (esVideo(f) ? 'video.mp4' : 'foto.jpg');

  if (esImatge(f) && f.id) {
    try {
      setStatus('Preparant la descàrrega…', { persist: true });

      const resposta = await fetch(urlOriginal(f), { referrerPolicy: 'no-referrer' });
      if (!resposta.ok) throw new Error('HTTP ' + resposta.status);
      const blob = await resposta.blob();
      const file = new File([blob], nom, { type: blob.type || f.type });

      if (esIOS && navigator.canShare && navigator.canShare({ files: [file] })) {
        await navigator.share({ files: [file] });
        setStatus('');
        return;
      }

      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = nom;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10000);
      setStatus('Descarregada ✅', { type: 'ok' });
      return;
    } catch (error) {
      if (error && error.name === 'AbortError') {
        setStatus('');
        return;
      }
      console.warn('Descàrrega directa no disponible, s’obre Drive:', error);
    }
  }

  setStatus('');
  const a = document.createElement('a');
  a.href = urlDescarrega(f);
  a.target = '_blank';
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
}

el.downloadBtn.addEventListener('click', descarregarActual);

// ============================================================
// PESTANYES
// ============================================================

const tabButtons = document.querySelectorAll('.tab-btn');
const tabContents = document.querySelectorAll('.tab-content');

tabButtons.forEach((button) => {
  button.addEventListener('click', () => {
    const targetId = button.getAttribute('data-tab');

    tabButtons.forEach((b) => b.classList.toggle('active', b === button));
    tabContents.forEach((c) => c.classList.toggle('active', c.id === targetId));

    if (targetId === 'galleryTab' || targetId === 'rankingTab') {
      mostrarRanquing();
      carregarGaleria({ silent: allFiles.length > 0 });
      iniciarAutoRefresc();
    } else {
      aturarAutoRefresc();
    }

    window.scrollTo({ top: 0, behavior: 'smooth' });
  });
});

// ============================================================
// INSTAL·LACIÓ COM A APP
// ============================================================

const esStandalone =
  window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;

if (esIOS && !esStandalone) {
  el.iosInstructions.hidden = false;
}

let installPrompt = null;

window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  installPrompt = e;
  if (!esStandalone) el.installBtn.hidden = false;
});

el.installBtn.addEventListener('click', async () => {
  if (!installPrompt) return;
  installPrompt.prompt();
  try { await installPrompt.userChoice; } catch (e) { /* res */ }
  installPrompt = null;
  el.installBtn.hidden = true;
});

window.addEventListener('appinstalled', () => {
  el.installBtn.hidden = true;
  setStatus('App instal·lada 🎉', { type: 'ok' });
});

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('sw.js').catch((e) => console.warn('SW:', e));
  });
}

// ============================================================
// INICI
// ============================================================

mostrarPendents();
carregarGaleria({ silent: true });

console.log('J&G: app.js carregat correctament.');
