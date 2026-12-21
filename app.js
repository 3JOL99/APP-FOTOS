// ============================================================
// J&G - APP.JS
// ============================================================
'use strict';

const SCRIPT_URL =
  'https://script.google.com/macros/s/AKfycbxbVElWq2BqMUS91KGNe5_nrcFI9hF6Z6Su0emRA9nx2bS_rQEqOZQTulEIGES-THM2TQ/exec';

// Ajustos
const MAX_IMG_SIDE = 2560;      // px del costat llarg en comprimir fotos
const JPEG_QUALITY = 0.88;      // qualitat JPEG en comprimir
const MAX_VIDEO_MB = 35;        // Apps Script no accepta peticions gaire més grans (~50 MB amb base64)
const UPLOAD_CONCURRENCY = 2;   // fitxers que es pugen alhora
const AUTO_REFRESH_MS = 30000;  // refresc automàtic de la galeria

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
  galleryInput: $('galleryInput'),

  cameraPanel: $('cameraPanel'),
  cameraVideo: $('cameraVideo'),
  cameraFlash: $('cameraFlash'),
  cameraMessage: $('cameraMessage'),
  shotCounter: $('shotCounter'),
  switchCamBtn: $('switchCamBtn'),
  takePhotoBtn: $('takePhotoBtn'),
  closeCameraBtn: $('closeCameraBtn'),
  snapshotCanvas: $('snapshotCanvas'),

  pendingContainer: $('pendingContainer'),
  pendingPreview: $('pendingPreview'),
  pendingCount: $('pendingCount'),
  progressWrap: $('progressWrap'),
  progressBar: $('progressBar'),
  uploadAllBtn: $('uploadAllBtn'),

  galleryContainer: $('galleryContainer'),
  galleryCount: $('galleryCount'),
  refreshGalleryBtn: $('refreshGalleryBtn'),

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

let cameraStream = null;
let facingMode = 'environment';
let shotCount = 0;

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

function netejarNom(text) {
  return text
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 30);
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
const esTactil = () => window.matchMedia('(pointer: coarse)').matches;

// ============================================================
// NOM DE QUI PUJA (es recorda al mòbil)
// ============================================================

const AUTHOR_KEY = 'jg_author';

try {
  el.authorInput.value = localStorage.getItem(AUTHOR_KEY) || '';
} catch (e) { /* sense localStorage */ }

el.authorInput.addEventListener('input', () => {
  try {
    localStorage.setItem(AUTHOR_KEY, el.authorInput.value.trim());
  } catch (e) { /* res */ }
});

// ============================================================
// CÀMERA INTEGRADA
// ============================================================

function mostrarErrorCamera(message) {
  el.cameraMessage.textContent = message;
  el.cameraMessage.hidden = false;
  el.cameraPanel.hidden = false;
}

function missatgeErrorCamera(error) {
  switch (error && error.name) {
    case 'NotAllowedError':
      return 'Permís de càmera denegat. Activa la càmera per a aquest lloc a la configuració del navegador.';
    case 'NotFoundError':
    case 'OverconstrainedError':
      return 'No s’ha trobat cap càmera disponible en aquest dispositiu.';
    case 'NotReadableError':
      return 'La càmera l’està fent servir una altra aplicació. Tanca-la i torna-ho a provar.';
    case 'SecurityError':
      return 'El navegador ha bloquejat la càmera. La pàgina ha d’anar per HTTPS.';
    default:
      return 'No s’ha pogut obrir la càmera. Revisa els permisos del navegador.';
  }
}

async function obrirCamera() {
  el.cameraMessage.hidden = true;

  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    mostrarErrorCamera(
      'Aquest navegador no pot obrir la càmera aquí. Fes servir «Triar de la galeria» o prova amb Safari/Chrome.'
    );
    return;
  }

  el.cameraPanel.hidden = false;

  if (cameraStream) {
    el.cameraVideo.play().catch(() => {});
    return;
  }

  try {
    cameraStream = await navigator.mediaDevices.getUserMedia({
      video: {
        facingMode: { ideal: facingMode },
        width: { ideal: 1920 },
        height: { ideal: 1080 }
      },
      audio: false
    });

    el.cameraVideo.srcObject = cameraStream;
    el.cameraVideo.classList.toggle('mirror', facingMode === 'user');
    await el.cameraVideo.play().catch(() => {});

    el.cameraPanel.scrollIntoView({ behavior: 'smooth', block: 'center' });
  } catch (error) {
    console.error('Error obrint la càmera:', error);
    cameraStream = null;
    mostrarErrorCamera(missatgeErrorCamera(error));
  }
}

function aturarStream() {
  if (cameraStream) {
    cameraStream.getTracks().forEach((t) => t.stop());
    cameraStream = null;
  }
  el.cameraVideo.srcObject = null;
}

function tancarCamera() {
  aturarStream();
  el.cameraPanel.hidden = true;
}

async function canviarCamera() {
  facingMode = facingMode === 'environment' ? 'user' : 'environment';
  aturarStream();
  await obrirCamera();
}

function ferFlash() {
  el.cameraFlash.classList.remove('on');
  void el.cameraFlash.offsetWidth; // reinicia l'animació
  el.cameraFlash.classList.add('on');
  if (navigator.vibrate) navigator.vibrate(30);
}

function ferFoto() {
  const v = el.cameraVideo;

  if (!cameraStream || v.readyState < 2 || !v.videoWidth) {
    setStatus('La càmera encara no està preparada. Torna-ho a provar.');
    return;
  }

  const c = el.snapshotCanvas;
  c.width = v.videoWidth;
  c.height = v.videoHeight;

  const ctx = c.getContext('2d', { alpha: false });
  if (!ctx) {
    setStatus('No s’ha pogut capturar la foto.', { type: 'error' });
    return;
  }

  // Amb la càmera frontal guardem la foto tal com es veu a la pantalla
  if (facingMode === 'user') {
    ctx.translate(c.width, 0);
    ctx.scale(-1, 1);
  }
  ctx.drawImage(v, 0, 0, c.width, c.height);
  ctx.setTransform(1, 0, 0, 1, 0, 0);

  ferFlash();

  c.toBlob((blob) => {
    if (!blob) {
      setStatus('No s’ha pogut capturar la foto.', { type: 'error' });
      return;
    }

    const file = new File([blob], 'foto_' + marcaTemps() + '.jpg', {
      type: 'image/jpeg',
      lastModified: Date.now()
    });

    afegirFitxers([file]);

    shotCount++;
    el.shotCounter.textContent = '📸 ' + shotCount;
    el.shotCounter.hidden = false;
  }, 'image/jpeg', 0.92);
}

el.startCamBtn.addEventListener('click', obrirCamera);
el.takePhotoBtn.addEventListener('click', ferFoto);
el.closeCameraBtn.addEventListener('click', tancarCamera);
el.switchCamBtn.addEventListener('click', canviarCamera);

// Quan l'app va a segon pla, alliberem la càmera; si tornem i el panell
// era obert, la tornem a encendre.
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    aturarStream();
  } else if (!el.cameraPanel.hidden && el.cameraMessage.hidden) {
    obrirCamera();
  }
});

window.addEventListener('pagehide', aturarStream);

// ============================================================
// SELECCIONAR DE LA GALERIA DEL MÒBIL
// ============================================================

el.startGalleryBtn.addEventListener('click', () => {
  el.galleryInput.value = '';
  el.galleryInput.click();
});

el.galleryInput.addEventListener('change', (event) => {
  const files = Array.from(event.target.files || []);
  if (files.length) afegirFitxers(files);
  el.galleryInput.value = '';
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

  const frag = document.createDocumentFragment();

  pending.forEach((item) => {
    const wrapper = document.createElement('div');
    wrapper.className = 'pending-thumb' + (item.error ? ' error' : '');

    let media;
    if (esVideo(item.file)) {
      media = document.createElement('video');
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
      media = document.createElement('img');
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
// COMPRESSIÓ DE FOTOS (puja molt més ràpid i no omple el Drive)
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

    // Ja és un JPEG petit: no cal tocar-lo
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
    c.width = c.height = 0; // allibera memòria (important a iOS)

    if (!blob || blob.size >= file.size) return file;

    return new File([blob], file.name.replace(/\.[^.]+$/, '') + '.jpg', { type: 'image/jpeg' });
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
// ============================================================

async function pujarUn(item) {
  const file = await prepararFitxer(item.file);
  const base64 = await convertirABase64(file);

  const autor = el.authorInput.value.trim();
  const prefix = autor ? netejarNom(autor) + '_' : '';
  const nom = prefix + marcaTemps() + '.' + obtenirExtensio(file.name, file.type);

  const resposta = await fetch(SCRIPT_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify({ data: base64, type: file.type, name: nom, author: autor })
  });

  if (!resposta.ok) throw new Error('Error HTTP ' + resposta.status);

  // El nou Apps Script respon { ok: true/false }. Si és l'antic, no passa res.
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

  uploading = true;
  pending.forEach((p) => { p.error = false; });
  mostrarPendents();

  el.uploadAllBtn.disabled = true;
  el.startGalleryBtn.disabled = true;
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
        await pujarUn(item);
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
  el.startGalleryBtn.disabled = false;
  el.progressWrap.hidden = true;
  shotCount = 0;
  el.shotCounter.hidden = true;
  mostrarPendents();

  if (errors === 0) {
    setStatus('✅ ' + fets + ' fitxer(s) pujats. Gràcies!', { type: 'ok' });
  } else {
    setStatus(
      fets + ' pujats, ' + errors + ' amb error (marcats en vermell). Torna-ho a provar.',
      { type: 'error', persist: true }
    );
  }

  carregarGaleria({ silent: true });
}

el.uploadAllBtn.addEventListener('click', pujarFitxers);

// Avisa si es tanca la pàgina enmig d'una pujada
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
    author: f.author || '',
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

  // Precarrega la següent foto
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

// Lliscar amb el dit per passar fotos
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
    tancarModal(); // lliscar cap avall tanca
  }
}, { passive: true });

// ============================================================
// DESCARREGAR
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

      // Al mòbil: menú de compartir → "Desar la imatge" la posa al carret
      if (esTactil() && navigator.canShare && navigator.canShare({ files: [file] })) {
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
        setStatus(''); // l'usuari ha cancel·lat el menú de compartir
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

    if (targetId === 'galleryTab') {
      tancarCamera();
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

const esIOS =
  /iphone|ipad|ipod/i.test(navigator.userAgent) ||
  (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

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
carregarGaleria({ silent: true }); // per tenir el comptador de la pestanya

console.log('J&G: app.js carregat correctament.');
