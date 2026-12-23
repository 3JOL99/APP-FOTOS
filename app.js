// ============================================================
// J&G - APP.JS
// ============================================================
'use strict';

const SCRIPT_URL =
  'https://script.google.com/macros/s/AKfycbxbVElWq2BqMUS91KGNe5_nrcFI9hF6Z6Su0emRA9nx2bS_rQEqOZQTulEIGES-THM2TQ/exec';

// ------------------------------------------------------------
// DATES DEL CASAMENT (hora del mòbil). Mesos: 0 = gener … 4 = maig
// ------------------------------------------------------------
const CASAMENT = {
  // Només es poden pujar fotos fetes en aquest interval
  // (fins a les 8 del matí de l'endemà, per la festa)
  fotoDes: new Date(2027, 4, 8, 0, 0),
  fotoFins: new Date(2027, 4, 9, 8, 0),
  // L'app deixa pujar fotos des del dia del casament fins al final de l'endemà
  pujarDes: new Date(2027, 4, 8, 0, 0),
  pujarFins: new Date(2027, 4, 10, 0, 0)
};

// Mode prova: obre l'app amb ?prova per saltar-te les dates (i ?prova=0 per treure'l)
const MODE_PROVA = (() => {
  try {
    const p = new URLSearchParams(location.search).get('prova');
    if (p === '0') localStorage.removeItem('jg_prova');
    else if (p !== null) localStorage.setItem('jg_prova', '1');
    return localStorage.getItem('jg_prova') === '1';
  } catch (e) {
    return /[?&]prova(?!=0)/.test(location.search);
  }
})();

// Ajustos
const MAX_IMG_SIDE = 2560;      // px del costat llarg en comprimir fotos
const JPEG_QUALITY = 0.88;      // qualitat JPEG en comprimir
const MAX_VIDEO_MB = 35;        // Apps Script no accepta peticions gaire més grans
const UPLOAD_CONCURRENCY = 2;   // fitxers que es pugen alhora des de cada mòbil
const ESPERES_REINTENT = [2, 5, 10, 20, 40]; // segons entre reintents
const AUTO_REFRESH_MS = 45000;  // refresc automàtic de la galeria i el rànquing
const AUTO_RETRY_MS = 60000;    // cada quant es tornen a provar les pendents

// ============================================================
// ELEMENTS
// ============================================================

const $ = (id) => document.getElementById(id);

const el = {
  installBtn: $('installBtn'),
  iosInstructions: $('iosInstructions'),
  authorInput: $('authorInput'),
  testBanner: $('testBanner'),
  dateNotice: $('dateNotice'),

  startCamBtn: $('startCamBtn'),
  startGalleryBtn: $('startGalleryBtn'),
  cameraInput: $('cameraInput'),
  galleryInput: $('galleryInput'),

  pendingContainer: $('pendingContainer'),
  pendingPreview: $('pendingPreview'),
  pendingCount: $('pendingCount'),
  pendingNote: $('pendingNote'),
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
  deleteBtn: $('deleteBtn'),
  closeModal: $('closeModal'),
  prevBtn: $('prevBtn'),
  nextBtn: $('nextBtn')
};

// ============================================================
// ESTAT
// ============================================================

// { id, file, url, error, taken, hash, autor, auto, added }
//   auto = la persona ja ha premut «Pujar»: si falla, es reintenta sola
let pending = [];
let allFiles = [];
let currentIndex = 0;
let uploading = false;
let processant = 0;
let refreshTimer = null;
let seleccionant = false;
const seleccio = new Set();
let adminPwd = '';
try { adminPwd = localStorage.getItem('jg_admin') || ''; } catch (e) { /* res */ }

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
    statusTimer = setTimeout(() => el.status.classList.remove('visible'), 5000);
  }
}

const esperar = (ms) => new Promise((r) => setTimeout(r, ms));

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

function claunom(nom) {
  return (nom || '')
    .trim()
    .toLowerCase()
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ');
}

// ============================================================
// FINESTRA DE DATES
// ============================================================

function estatFinestra() {
  if (MODE_PROVA) return 'prova';
  const ara = Date.now();
  if (ara < CASAMENT.pujarDes.getTime()) return 'abans';
  if (ara >= CASAMENT.pujarFins.getTime()) return 'tancat';
  return 'obert';
}

function fotoDelCasament(ms) {
  return ms >= CASAMENT.fotoDes.getTime() && ms < CASAMENT.fotoFins.getTime();
}

function aplicarFinestra() {
  const estat = estatFinestra();
  el.testBanner.hidden = estat !== 'prova';

  const tancada = estat === 'abans' || estat === 'tancat';
  el.startCamBtn.disabled = tancada || uploading;
  el.startGalleryBtn.disabled = tancada || uploading;

  if (estat === 'abans') {
    el.dateNotice.innerHTML =
      '<b>Ens veiem el 8 de maig! 💍</b><br>El dia del casament aquí podreu fer i pujar les fotos.';
    el.dateNotice.hidden = false;
  } else if (estat === 'tancat') {
    el.dateNotice.innerHTML =
      '<b>Ja s’ha tancat la pujada de fotos.</b><br>Moltes gràcies per tots els records! 💚';
    el.dateNotice.hidden = false;
  } else {
    el.dateNotice.hidden = true;
  }
}

// ============================================================
// DATA DE LA FOTO (EXIF) I DEL VÍDEO (mvhd)
// ============================================================

async function dataExif(file) {
  const buf = await file.slice(0, 256 * 1024).arrayBuffer();
  const v = new DataView(buf);
  if (v.byteLength < 4 || v.getUint16(0) !== 0xFFD8) return null;

  let off = 2;
  while (off + 4 < v.byteLength) {
    const marker = v.getUint16(off);
    if (marker === 0xFFDA) break;
    const mida = v.getUint16(off + 2);

    if (marker === 0xFFE1 && v.getUint32(off + 4) === 0x45786966) { // "Exif"
      const tiff = off + 10;
      const little = v.getUint16(tiff) === 0x4949;
      const u16 = (o) => v.getUint16(o, little);
      const u32 = (o) => v.getUint32(o, little);

      const llegirText = (entry) => {
        const n = u32(entry + 4);
        const o = n > 4 ? tiff + u32(entry + 8) : entry + 8;
        let s = '';
        for (let i = 0; i < n - 1 && o + i < v.byteLength; i++) s += String.fromCharCode(v.getUint8(o + i));
        return s;
      };

      const llegirIFD = (ifd) => {
        const tags = {};
        if (ifd + 2 > v.byteLength) return tags;
        const n = u16(ifd);
        for (let i = 0; i < n; i++) {
          const e = ifd + 2 + i * 12;
          if (e + 12 > v.byteLength) break;
          tags[u16(e)] = e;
        }
        return tags;
      };

      const ifd0 = llegirIFD(tiff + u32(tiff + 4));
      let text = null;
      if (ifd0[0x8769]) {
        const exif = llegirIFD(tiff + u32(ifd0[0x8769] + 8));
        if (exif[0x9003]) text = llegirText(exif[0x9003]);
        else if (exif[0x9004]) text = llegirText(exif[0x9004]);
      }
      if (!text && ifd0[0x0132]) text = llegirText(ifd0[0x0132]);

      const m = text && text.match(/^(\d{4}):(\d{2}):(\d{2}) (\d{2}):(\d{2}):(\d{2})/);
      if (m) {
        const d = new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]);
        if (!isNaN(d)) return d.getTime();
      }
      return null;
    }
    off += 2 + mida;
  }
  return null;
}

async function dataVideo(file) {
  const MIDA = 4 * 1024 * 1024;
  const trossos = [file.slice(0, MIDA)];
  if (file.size > MIDA) trossos.push(file.slice(Math.max(MIDA, file.size - MIDA)));

  for (const tros of trossos) {
    const v = new DataView(await tros.arrayBuffer());
    for (let i = 4; i + 20 < v.byteLength; i++) {
      if (v.getUint32(i) !== 0x6D766864) continue; // "mvhd"
      const versio = v.getUint8(i + 4);
      const segons = versio === 1
        ? v.getUint32(i + 8) * 4294967296 + v.getUint32(i + 12)
        : v.getUint32(i + 8);
      if (!segons) return null;
      const ms = (segons - 2082844800) * 1000; // des de 1904 (UTC)
      const any = new Date(ms).getFullYear();
      return any > 2000 && any < 2100 ? ms : null;
    }
  }
  return null;
}

async function dataPresa(file) {
  try {
    const t = esImatge(file) ? await dataExif(file) : esVideo(file) ? await dataVideo(file) : null;
    if (t) return t;
  } catch (e) {
    console.warn('No s’ha pogut llegir la data:', e);
  }
  return file.lastModified || Date.now();
}

function hex(buffer) {
  return Array.from(new Uint8Array(buffer)).map((b) => b.toString(16).padStart(2, '0')).join('');
}

// ============================================================
// CUA PERSISTENT (IndexedDB): les fotos no es perden si es tanca
// l'app o es perd la cobertura
// ============================================================

const DB_NAME = 'jg';
const DB_STORE = 'cua';
let dbPromesa = null;

function obrirDB() {
  if (!('indexedDB' in window)) return Promise.reject(new Error('Sense IndexedDB'));
  if (!dbPromesa) {
    dbPromesa = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => req.result.createObjectStore(DB_STORE, { keyPath: 'id' });
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  return dbPromesa;
}

async function dbFer(mode, accio) {
  const db = await obrirDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(DB_STORE, mode);
    const req = accio(tx.objectStore(DB_STORE));
    tx.oncomplete = () => resolve(req && req.result);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

function metaCua(item) {
  return {
    id: item.id,
    name: item.file.name,
    type: item.file.type,
    taken: item.taken,
    hash: item.hash,
    autor: item.autor || '',
    auto: !!item.auto,
    added: item.added
  };
}

// Guardem els bytes (ArrayBuffer), que és el que Safari desa millor
async function cuaGuardar(item, buf) {
  try {
    const dades = buf || await item.file.arrayBuffer();
    await dbFer('readwrite', (st) => st.put({ ...metaCua(item), buf: dades }));
  } catch (e) {
    console.warn('No s’ha pogut guardar a la cua:', e);
  }
}

async function cuaActualitzar(item) {
  try {
    const fila = await dbFer('readonly', (st) => st.get(item.id));
    if (fila) await dbFer('readwrite', (st) => st.put({ ...fila, ...metaCua(item) }));
  } catch (e) { /* res */ }
}

function cuaEsborrar(id) {
  return dbFer('readwrite', (st) => st.delete(id)).catch(() => {});
}

async function cuaRecuperar() {
  try {
    const files = (await dbFer('readonly', (st) => st.getAll())) || [];
    files.sort((a, b) => a.added - b.added);

    files.forEach((f) => {
      if (pending.some((p) => p.id === f.id)) return;
      const file = new File([f.buf], f.name, { type: f.type });
      pending.push({
        id: f.id,
        file,
        url: URL.createObjectURL(file),
        error: false,
        taken: f.taken,
        hash: f.hash,
        autor: f.autor,
        auto: f.auto,
        added: f.added
      });
    });
    return files.length;
  } catch (e) {
    return 0;
  }
}

// ============================================================
// NOM DE QUI PUJA (es recorda al mòbil)
// ============================================================

// Es guarda a dos llocs (localStorage i una galeta d'un any), perquè si
// el navegador n'esborra un, encara quedi l'altre.
const AUTHOR_KEY = 'jg_author';
const authorField = $('authorField');
const authorSaved = $('authorSaved');
const authorName = $('authorName');

function llegirNomGuardat() {
  let nom = '';
  try { nom = localStorage.getItem(AUTHOR_KEY) || ''; } catch (e) { /* res */ }
  if (!nom) {
    const m = document.cookie.match(/(?:^|; )jg_author=([^;]*)/);
    if (m) {
      try { nom = decodeURIComponent(m[1]); } catch (e) { nom = ''; }
    }
  }
  return nom.trim();
}

function guardarNom(nom) {
  try {
    if (nom) localStorage.setItem(AUTHOR_KEY, nom);
    else localStorage.removeItem(AUTHOR_KEY);
  } catch (e) { /* res */ }
  document.cookie = 'jg_author=' + encodeURIComponent(nom) +
    '; max-age=' + (nom ? 60 * 60 * 24 * 400 : 0) + '; path=/; SameSite=Lax' +
    (location.protocol === 'https:' ? '; Secure' : '');
}

function autorActual() {
  return el.authorInput.value.trim().replace(/\s+/g, ' ');
}

// Amb el nom ja posat, s'amaga el camp i només es veu «Hola, Laia · canviar»
function mostrarNom() {
  const nom = autorActual();
  authorName.textContent = nom;
  authorSaved.hidden = !nom;
  authorField.hidden = !!nom;
}

function confirmarNom() {
  const nom = autorActual();
  el.authorInput.value = nom;
  guardarNom(nom);
  if (nom) {
    mostrarNom();
    mostrarRanquing();
  }
}

el.authorInput.value = llegirNomGuardat();
guardarNom(autorActual()); // refresca la galeta
mostrarNom();

el.authorInput.addEventListener('input', () => {
  el.authorInput.classList.remove('needed');
  guardarNom(autorActual());
});

el.authorInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    e.preventDefault();
    el.authorInput.blur();
  }
});

el.authorInput.addEventListener('blur', confirmarNom);

$('authorEdit').addEventListener('click', () => {
  authorSaved.hidden = true;
  authorField.hidden = false;
  el.authorInput.focus();
  el.authorInput.select();
});

function demanarNom() {
  authorSaved.hidden = true;
  authorField.hidden = false;
  el.authorInput.classList.add('needed');
  el.authorInput.scrollIntoView({ behavior: 'smooth', block: 'center' });
  el.authorInput.focus();
}

// ============================================================
// CÀMERA DEL MÒBIL I GALERIA
// ============================================================

el.startCamBtn.addEventListener('click', () => {
  el.cameraInput.value = '';
  el.cameraInput.click();
});

el.cameraInput.addEventListener('change', async (event) => {
  const files = Array.from(event.target.files || []);
  el.cameraInput.value = '';
  if (!files.length) return;

  const afegides = await afegirFitxers(files);
  if (afegides) {
    el.startCamBtn.textContent = '📷 Fer-ne una altra';
    setStatus('Afegida ✅ Pots fer-ne tantes com vulguis.', { type: 'ok' });
  }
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
// AFEGIR A LA CUA (amb comprovació de data i de repetides)
// ============================================================

async function afegirFitxers(files) {
  let massaGrans = 0;
  let noValids = 0;
  let foraDeData = 0;
  let repetides = 0;
  let afegides = 0;

  processant++;
  el.uploadAllBtn.disabled = true;
  if (files.length > 3) setStatus('Comprovant ' + files.length + ' fitxers…', { persist: true });

  const hashesCua = new Set(pending.map((p) => p.hash).filter(Boolean));
  const hashesPujats = new Set(allFiles.map((f) => f.hash).filter(Boolean));

  for (const original of files) {
    const tipus = tipusDe(original);

    if (!tipus.startsWith('image/') && !tipus.startsWith('video/')) {
      noValids++;
      continue;
    }

    if (tipus.startsWith('video/') && original.size > MAX_VIDEO_MB * 1024 * 1024) {
      massaGrans++;
      continue;
    }

    const file = original.type
      ? original
      : new File([original], original.name, { type: tipus, lastModified: original.lastModified });

    const taken = await dataPresa(file);
    if (!MODE_PROVA && !fotoDelCasament(taken)) {
      foraDeData++;
      continue;
    }

    let buf = null;
    let hash = '';
    try {
      buf = await file.arrayBuffer();
      if (window.crypto && crypto.subtle) {
        hash = hex(await crypto.subtle.digest('SHA-256', buf)).slice(0, 32);
      }
    } catch (e) {
      console.warn('No s’ha pogut calcular el hash:', e);
    }

    if (hash && (hashesCua.has(hash) || hashesPujats.has(hash))) {
      repetides++;
      continue;
    }
    if (hash) hashesCua.add(hash);

    const item = {
      id: idUnic(),
      file,
      url: URL.createObjectURL(file),
      error: false,
      taken,
      hash,
      autor: '',
      auto: false,
      added: Date.now()
    };
    pending.push(item);
    afegides++;
    await cuaGuardar(item, buf);
  }

  processant--;
  el.uploadAllBtn.disabled = uploading || processant > 0;

  const avisos = [];
  if (foraDeData) {
    avisos.push(foraDeData === 1
      ? '1 foto no és del dia del casament'
      : foraDeData + ' fotos no són del dia del casament');
  }
  if (repetides) avisos.push(repetides + (repetides === 1 ? ' ja hi era' : ' ja hi eren'));
  if (massaGrans) avisos.push(massaGrans + ' vídeo(s) de més de ' + MAX_VIDEO_MB + ' MB');
  if (noValids) avisos.push(noValids + ' no són fotos ni vídeos');

  if (avisos.length) {
    setStatus(avisos.join(' · ') + '. No s’han afegit.', { type: 'error' });
  } else if (files.length > 3) {
    setStatus('');
  }

  mostrarPendents();
  return afegides;
}

function treurePendent(id) {
  const i = pending.findIndex((p) => p.id === id);
  if (i === -1) return;
  URL.revokeObjectURL(pending[i].url);
  pending.splice(i, 1);
  cuaEsborrar(id);
}

function mostrarPendents() {
  el.pendingCount.textContent = pending.length;
  el.pendingContainer.hidden = pending.length === 0;
  el.uploadAllBtn.textContent = pending.some((p) => p.error)
    ? '🔁 Tornar a provar ara'
    : '🚀 Pujar-ho tot a la galeria';

  if (pending.length === 0) el.startCamBtn.textContent = '📷 Fer fotos';

  const esperant = pending.filter((p) => p.auto && p.error).length;
  if (esperant && !uploading) {
    el.pendingNote.textContent = navigator.onLine
      ? '⏳ Es tornaran a provar soles d’aquí a una estona. No cal que facis res, però deixa l’app oberta.'
      : '📶 Sense cobertura. Es pujaran soles quan tornis a tenir senyal (amb l’app oberta).';
    el.pendingNote.hidden = false;
  } else {
    el.pendingNote.hidden = true;
  }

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
// PUJADA (amb reintents automàtics)
// ============================================================

class ErrorPujada extends Error {
  constructor(missatge, reintentar) {
    super(missatge);
    this.reintentar = reintentar;
  }
}

async function enviar(cos) {
  let resposta;
  try {
    resposta = await fetch(SCRIPT_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: cos
    });
  } catch (e) {
    throw new ErrorPujada('Sense connexió', true);
  }

  if (!resposta.ok) throw new ErrorPujada('Error HTTP ' + resposta.status, true);

  let dades = null;
  try { dades = await resposta.json(); } catch (e) { /* Google ha tornat una pàgina d'error */ }

  if (!dades) throw new ErrorPujada('Resposta estranya del servidor', true);
  if (dades.ok === false) throw new ErrorPujada(dades.error || 'Error del servidor', dades.retry !== false);
  return dades;
}

async function pujarUn(item) {
  const file = await prepararFitxer(item.file);
  const base64 = await convertirABase64(file);

  const cos = JSON.stringify({
    data: base64,
    type: file.type,
    name: marcaTemps() + '.' + obtenirExtensio(file.name, file.type),
    author: item.autor,
    taken: item.taken,
    hash: item.hash
  });

  for (let intent = 0; ; intent++) {
    try {
      return await enviar(cos);
    } catch (e) {
      const ultim = intent >= ESPERES_REINTENT.length;
      if (!e.reintentar || ultim || !navigator.onLine) throw e;
      // Si hi ha molta gent pujant alhora, esperem una mica (i no tots el mateix temps)
      const ms = ESPERES_REINTENT[intent] * 1000 * (0.7 + Math.random() * 0.6);
      setStatus('Hi ha molta gent pujant fotos… ho tornem a provar en ' + Math.round(ms / 1000) + ' s', { persist: true });
      await esperar(ms);
    }
  }
}

function actualitzarProgres(fraccio) {
  el.progressBar.style.width = Math.round(fraccio * 100) + '%';
}

async function pujarFitxers(opts) {
  const { auto = false } = opts || {};
  if (uploading || processant > 0) return;

  let cua;

  if (auto) {
    cua = pending.filter((p) => p.auto);
    if (!cua.length || !navigator.onLine) return;
  } else {
    if (!pending.length) return;

    const estat = estatFinestra();
    if (estat === 'abans' || estat === 'tancat') {
      setStatus(estat === 'abans' ? 'Encara no es poden pujar fotos.' : 'La pujada de fotos ja s’ha tancat.', { type: 'error' });
      return;
    }

    const autor = autorActual();
    if (!autor) {
      demanarNom();
      setStatus('Escriu el teu nom per entrar al rànquing 🏆', { type: 'error' });
      return;
    }

    pending.forEach((p) => {
      if (!p.autor) p.autor = autor;
      p.auto = true;
      cuaActualitzar(p);
    });
    cua = pending.slice();
  }

  uploading = true;
  cua.forEach((p) => { p.error = false; });
  mostrarPendents();
  aplicarFinestra();

  el.uploadAllBtn.disabled = true;
  el.saveDeviceBtn.disabled = true;
  el.progressWrap.hidden = false;
  actualitzarProgres(0);

  const total = cua.length;
  let fets = 0;
  let repetides = 0;
  let errors = 0;

  setStatus('Pujant 0 de ' + total + '…', { persist: true });

  async function treballador() {
    while (cua.length) {
      const item = cua.shift();
      try {
        const res = await pujarUn(item);
        if (res && res.duplicate) repetides++; else fets++;
        treurePendent(item.id);
      } catch (error) {
        console.error('Error pujant', item.file.name, error);
        item.error = true;
        errors++;
      }
      actualitzarProgres((fets + repetides + errors) / total);
      setStatus('Pujant ' + (fets + repetides + errors) + ' de ' + total + '…', { persist: true });
      mostrarPendents();
    }
  }

  const n = Math.min(UPLOAD_CONCURRENCY, total);
  await Promise.all(Array.from({ length: n }, treballador));

  uploading = false;
  el.uploadAllBtn.disabled = false;
  el.saveDeviceBtn.disabled = false;
  el.progressWrap.hidden = true;
  aplicarFinestra();
  mostrarPendents();

  if (errors === 0) {
    let msg = '✅ ' + fets + (fets === 1 ? ' pujada' : ' pujades') + '. Gràcies!';
    if (repetides) msg += ' (' + repetides + ' ja hi eren)';
    setStatus(msg, { type: 'ok' });
  } else if (!navigator.onLine) {
    setStatus('📶 Sense cobertura. Les fotos estan guardades i es pujaran soles quan tornis a tenir senyal.', { type: 'error', persist: true });
  } else {
    setStatus(
      fets + ' pujades, ' + errors + ' pendents. Es tornaran a provar soles d’aquí a una estona.',
      { type: 'error', persist: true }
    );
  }

  carregarGaleria({ silent: true });
}

el.uploadAllBtn.addEventListener('click', () => pujarFitxers());

// Reintents automàtics: quan torna la cobertura, quan es torna a l'app i cada minut
function reintentarPendents() {
  if (!uploading && navigator.onLine && pending.some((p) => p.auto)) {
    pujarFitxers({ auto: true });
  }
}

window.addEventListener('online', () => {
  mostrarPendents();
  setTimeout(reintentarPendents, 1500);
});
window.addEventListener('offline', mostrarPendents);
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) setTimeout(reintentarPendents, 1000);
});
setInterval(reintentarPendents, AUTO_RETRY_MS);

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
    taken: Number(f.taken) || 0,
    hash: f.hash || '',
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
    let dades = null;
    for (let intent = 0; intent < 3 && !Array.isArray(dades); intent++) {
      if (intent) await esperar(2000 * intent + Math.random() * 1000);
      try {
        const resposta = await fetch(SCRIPT_URL + '?action=getFiles&t=' + Date.now());
        if (resposta.ok) dades = await resposta.json();
      } catch (e) { /* reintentem */ }
    }
    if (!Array.isArray(dades)) throw new Error('No s’ha pogut obtenir la llista.');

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
    item.className = 'gallery-item' + (seleccio.has(file.id) ? ' selected' : '');
    item.dataset.id = file.id;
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

    const check = document.createElement('span');
    check.className = 'check';
    check.textContent = '✓';
    item.appendChild(check);

    item.addEventListener('click', () => {
      if (seleccionant) commutarSeleccio(file.id, item);
      else obrirModal(index);
    });
    frag.appendChild(item);
  });

  el.galleryContainer.replaceChildren(frag);
  el.galleryContainer.classList.toggle('selecting', seleccionant);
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
// Només compten les fotos fetes el dia del casament, amb nom, i
// cada foto una sola vegada.
// ============================================================

function compta(f) {
  if (!claunom(f.author)) return false;
  return MODE_PROVA || (f.taken && fotoDelCasament(f.taken));
}

function calcularRanquing() {
  const grups = new Map();
  const vistes = new Set();

  allFiles.forEach((f) => {
    if (!compta(f)) return;
    if (f.hash) {
      if (vistes.has(f.hash)) return;
      vistes.add(f.hash);
    }

    const clau = claunom(f.author);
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
      nom: Object.keys(g.noms).sort((a, b) => g.noms[b] - g.noms[a])[0],
      total: g.fotos + g.videos
    }))
    .sort((a, b) => b.total - a.total || a.darrera - b.darrera);
}

function mostrarRanquing() {
  const llista = calcularRanquing();
  const jo = claunom(autorActual());

  if (llista.length === 0) {
    el.rankingContainer.innerHTML = estatFinestra() === 'abans'
      ? '<p class="empty">El rànquing començarà el dia del casament. Prepara la càmera! 🏆</p>'
      : '<p class="empty">Encara no hi ha ningú al rànquing. Puja la primera foto i lidera! 🥇</p>';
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

  const meva = llista.findIndex((g) => g.clau === jo);
  if (jo && meva > 2) {
    const nota = document.createElement('p');
    nota.className = 'ranking-note';
    const falten = llista[meva - 1].total - llista[meva].total + 1;
    nota.textContent = 'Ets el número ' + (meva + 1) +
      (falten === 1 ? '. Et falta 1 foto' : '. Et falten ' + falten + ' fotos') +
      ' per avançar un lloc! 📸';
    frag.appendChild(nota);
  } else if (jo && meva === -1) {
    const nota = document.createElement('p');
    nota.className = 'ranking-note';
    nota.textContent = 'Encara no hi surts. Puja la teva primera foto! 📸';
    frag.appendChild(nota);
  }

  const peu = document.createElement('p');
  peu.className = 'ranking-foot';
  peu.textContent = 'Compten les fotos i vídeos fets el dia del casament. Les repetides només compten una vegada.';
  frag.appendChild(peu);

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

  modalDescarrega.reset();
  el.deleteBtn.hidden = !adminPwd;

  const parts = [];
  if (f.author) parts.push('📷 ' + f.author);
  const hora = f.taken || f.date;
  if (hora) parts.push(formatarData(hora));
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
// DESCARREGAR (una foto o moltes)
// A l'iPhone, compartir s'ha de fer just després d'un toc: per això
// primer es preparen les fotos i després es toca «Desar».
// ============================================================

const LOT_IOS = 20; // fotos per cada «Desar» a l'iPhone (més poden penjar Safari)

function nomDescarrega(f, i) {
  const d = new Date(f.taken || f.date || Date.now());
  const ext = obtenirExtensio(f.name, f.type) || (esVideo(f) ? 'mp4' : 'jpg');
  return 'JG_' + d.getFullYear() + pad(d.getMonth() + 1) + pad(d.getDate()) + '_' +
    pad(d.getHours()) + pad(d.getMinutes()) + pad(d.getSeconds()) + '_' + (i + 1) + '.' + ext;
}

function base64ABlob(b64, tipus) {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type: tipus });
}

async function obtenirFitxer(f, i) {
  let blob = null;

  // 1. Directe de Google (ràpid, només fotos)
  if (esImatge(f) && f.id) {
    try {
      const r = await fetch(urlOriginal(f), { referrerPolicy: 'no-referrer' });
      if (r.ok) {
        const b = await r.blob();
        if (b.size && (b.type || '').startsWith('image/')) blob = b;
      }
    } catch (e) { /* provem pel script */ }
  }

  // 2. A través del Google Script (fotos i vídeos)
  if (!blob && f.id) {
    for (let intent = 0; intent < 3 && !blob; intent++) {
      if (intent) await esperar(2000 * intent);
      try {
        const r = await fetch(SCRIPT_URL + '?action=file&id=' + encodeURIComponent(f.id));
        const d = r.ok ? await r.json() : null;
        if (d && d.ok && d.data) blob = base64ABlob(d.data, d.type || f.type);
      } catch (e) { /* reintentem */ }
    }
  }

  if (!blob) throw new Error('No s’ha pogut descarregar');
  return new File([blob], nomDescarrega(f, i), { type: blob.type || f.type });
}

async function prepararFitxers(llista, onProgres) {
  const resultat = new Array(llista.length);
  let fets = 0;
  let errors = 0;
  let seg = 0;

  async function treballador() {
    while (seg < llista.length) {
      const i = seg++;
      try {
        resultat[i] = await obtenirFitxer(llista[i], i);
      } catch (e) {
        errors++;
      }
      fets++;
      if (onProgres) onProgres(fets, llista.length);
    }
  }

  await Promise.all([treballador(), treballador(), treballador()]);
  return { fitxers: resultat.filter(Boolean), errors };
}

function desarDirecte(fitxers) {
  fitxers.forEach((file, i) => {
    setTimeout(() => {
      const url = URL.createObjectURL(file);
      const a = document.createElement('a');
      a.href = url;
      a.download = file.name;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 30000);
    }, i * 500);
  });
}

// Un «descarregador» per botó: el del visor i el de la barra de selecció
function crearDescarregador(boto, textInicial, obtenirLlista, enAcabar) {
  let lots = [];
  let ocupat = false;

  function reset() {
    lots = [];
    ocupat = false;
    boto.disabled = false;
    boto.textContent = textInicial();
  }

  async function clic() {
    if (ocupat) return;

    // iPhone: ja preparades → compartir (dins del toc)
    if (lots.length) {
      const lot = lots[0];
      try {
        await navigator.share({ files: lot });
      } catch (e) {
        if (e && e.name === 'AbortError') return;
        desarDirecte(lot); // si compartir falla, provem de descarregar
      }
      lots.shift();
      if (lots.length) {
        boto.textContent = '💾 Desar les següents ' + lots[0].length;
      } else {
        reset();
        setStatus('Fet ✅', { type: 'ok' });
        if (enAcabar) enAcabar();
      }
      return;
    }

    const llista = obtenirLlista();
    if (!llista.length) return;

    ocupat = true;
    boto.disabled = true;
    setStatus('Preparant ' + llista.length + (llista.length === 1 ? ' fitxer…' : ' fitxers…'), { persist: true });

    const { fitxers, errors } = await prepararFitxers(llista, (n, total) => {
      boto.textContent = '⏳ ' + n + ' / ' + total;
    });

    ocupat = false;
    boto.disabled = false;

    if (!fitxers.length) {
      reset();
      setStatus('No s’ha pogut descarregar. Torna-ho a provar.', { type: 'error' });
      return;
    }

    const avisErrors = errors ? ' (' + errors + ' no s’han pogut baixar)' : '';

    if (esIOS && navigator.canShare && navigator.canShare({ files: fitxers.slice(0, 1) })) {
      for (let i = 0; i < fitxers.length; i += LOT_IOS) lots.push(fitxers.slice(i, i + LOT_IOS));
      boto.textContent = '💾 Desar ' + (lots.length > 1 ? 'les primeres ' + lots[0].length : 'al mòbil');
      setStatus('A punt! Toca «💾 Desar» i després «Desar imatges»' + avisErrors, { type: 'ok', persist: true });
    } else {
      desarDirecte(fitxers);
      reset();
      setStatus('Descarregant ' + fitxers.length + ' fitxer(s)…' + avisErrors, { type: 'ok' });
      if (enAcabar) enAcabar();
    }
  }

  boto.addEventListener('click', clic);
  return { reset };
}

const modalDescarrega = crearDescarregador(
  el.downloadBtn,
  () => '📥 Descarregar',
  () => (allFiles[currentIndex] ? [allFiles[currentIndex]] : [])
);

// ============================================================
// SELECCIÓ DE FOTOS A LA GALERIA
// ============================================================

const selectBtn = $('selectBtn');
const selectBar = $('selectBar');
const selectCount = $('selectCount');
const selectAllBtn = $('selectAllBtn');
const selectDownloadBtn = $('selectDownloadBtn');
const selectDeleteBtn = $('selectDeleteBtn');
const selectCancelBtn = $('selectCancelBtn');

const seleccioDescarrega = crearDescarregador(
  selectDownloadBtn,
  () => '📥 Descarregar',
  () => allFiles.filter((f) => seleccio.has(f.id)),
  () => sortirSeleccio()
);

function actualitzarBarra() {
  const n = seleccio.size;
  selectCount.textContent = n === 0 ? 'Toca les fotos' : n + (n === 1 ? ' triada' : ' triades');
  selectAllBtn.textContent = n === allFiles.length && n > 0 ? 'Cap' : 'Totes';
  seleccioDescarrega.reset();
  selectDownloadBtn.disabled = n === 0;
  selectDeleteBtn.disabled = n === 0;
  selectDeleteBtn.hidden = !adminPwd;
}

function entrarSeleccio() {
  seleccionant = true;
  seleccio.clear();
  selectBar.hidden = false;
  selectBtn.hidden = true;
  el.galleryContainer.classList.add('selecting');
  document.body.classList.add('with-bar');
  actualitzarBarra();
}

function sortirSeleccio() {
  if (!seleccionant) return;
  seleccionant = false;
  seleccio.clear();
  selectBar.hidden = true;
  selectBtn.hidden = false;
  el.galleryContainer.classList.remove('selecting');
  document.body.classList.remove('with-bar');
  el.galleryContainer.querySelectorAll('.selected').forEach((n) => n.classList.remove('selected'));
}

function commutarSeleccio(id, node) {
  if (seleccio.has(id)) seleccio.delete(id); else seleccio.add(id);
  if (node) node.classList.toggle('selected', seleccio.has(id));
  actualitzarBarra();
}

selectBtn.addEventListener('click', entrarSeleccio);
selectCancelBtn.addEventListener('click', sortirSeleccio);

selectAllBtn.addEventListener('click', () => {
  const totes = seleccio.size === allFiles.length;
  seleccio.clear();
  if (!totes) allFiles.forEach((f) => seleccio.add(f.id));
  el.galleryContainer.querySelectorAll('.gallery-item').forEach((n) => {
    n.classList.toggle('selected', seleccio.has(n.dataset.id));
  });
  actualitzarBarra();
});

// ============================================================
// MODE NUVIS (esborrar fotos)
// ============================================================

const adminBtn = $('adminBtn');

function aplicarAdmin() {
  adminBtn.textContent = adminPwd ? '🔓 Mode nuvis actiu · sortir' : '🔒 Accés nuvis';
  adminBtn.classList.toggle('on', !!adminPwd);
  el.deleteBtn.hidden = !adminPwd || el.modal.hidden;
  if (seleccionant) actualitzarBarra();
}

async function cridarAdmin(cos) {
  const r = await fetch(SCRIPT_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify(cos)
  });
  return r.json();
}

adminBtn.addEventListener('click', async () => {
  if (adminPwd) {
    if (!confirm('Vols sortir del mode nuvis en aquest mòbil?')) return;
    adminPwd = '';
    try { localStorage.removeItem('jg_admin'); } catch (e) { /* res */ }
    aplicarAdmin();
    return;
  }

  const pwd = (prompt('Contrasenya dels nuvis:') || '').trim();
  if (!pwd) return;

  try {
    const d = await cridarAdmin({ action: 'checkAdmin', password: pwd });
    if (!d || !d.ok) throw new Error('mal');
    adminPwd = pwd;
    try { localStorage.setItem('jg_admin', pwd); } catch (e) { /* res */ }
    aplicarAdmin();
    setStatus('🔓 Mode nuvis activat. Ja podeu esborrar fotos.', { type: 'ok' });
  } catch (e) {
    setStatus('Contrasenya incorrecta', { type: 'error' });
  }
});

async function esborrarFitxers(ids) {
  if (!ids.length || !adminPwd) return false;
  const n = ids.length;
  if (!confirm('Esborrar ' + (n === 1 ? 'aquesta foto' : 'aquestes ' + n + ' fotos') +
    '?\n\nAniran a la paperera del vostre Drive (s’hi poden recuperar durant 30 dies).')) return false;

  setStatus('Esborrant…', { persist: true });
  try {
    const d = await cridarAdmin({ action: 'delete', password: adminPwd, ids });
    if (d && d.error === 'password') {
      adminPwd = '';
      try { localStorage.removeItem('jg_admin'); } catch (e) { /* res */ }
      aplicarAdmin();
      setStatus('La contrasenya ha canviat. Torna a entrar al mode nuvis.', { type: 'error' });
      return false;
    }
    if (!d || !d.ok) throw new Error(d && d.error);

    const fora = new Set(d.deleted || ids);
    allFiles = allFiles.filter((f) => !fora.has(f.id));
    actualitzarComptador();
    mostrarGaleria();
    mostrarRanquing();
    setStatus('🗑️ ' + fora.size + (fora.size === 1 ? ' esborrada' : ' esborrades'), { type: 'ok' });
    return true;
  } catch (e) {
    setStatus('No s’ha pogut esborrar. Torna-ho a provar.', { type: 'error' });
    return false;
  }
}

selectDeleteBtn.addEventListener('click', async () => {
  const ok = await esborrarFitxers(Array.from(seleccio));
  if (ok) sortirSeleccio();
});

el.deleteBtn.addEventListener('click', async () => {
  const f = allFiles[currentIndex];
  if (!f) return;
  const ok = await esborrarFitxers([f.id]);
  if (!ok) return;
  if (!allFiles.length) tancarModal();
  else mostrarFitxerModal();
});

aplicarAdmin();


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

    if (targetId !== 'galleryTab') sortirSeleccio();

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

// Truc amagat: tocar el logotip 5 vegades seguides activa o desactiva el mode prova
(function () {
  const logo = $('logo');
  if (!logo) return;
  let tocs = 0;
  let timer = null;
  logo.addEventListener('click', () => {
    tocs++;
    clearTimeout(timer);
    timer = setTimeout(() => { tocs = 0; }, 1500);
    if (tocs < 5) return;
    tocs = 0;
    try {
      if (MODE_PROVA) localStorage.removeItem('jg_prova');
      else localStorage.setItem('jg_prova', '1');
    } catch (e) { /* res */ }
    setStatus(MODE_PROVA ? 'Mode prova desactivat' : '🧪 Mode prova activat', { type: 'ok' });
    setTimeout(() => location.reload(), 900);
  });
})();

// Demana al navegador que no esborri la cua de fotos pendents
if (navigator.storage && navigator.storage.persist) {
  navigator.storage.persist().catch(() => {});
}

// ============================================================
// INICI
// ============================================================

(async function inici() {
  aplicarFinestra();
  mostrarPendents();

  const recuperades = await cuaRecuperar();
  if (recuperades) {
    mostrarPendents();
    const auto = pending.some((p) => p.auto);
    setStatus(
      auto
        ? '📤 Tenies ' + recuperades + ' fotos pendents. Les pugem ara…'
        : 'Tens ' + recuperades + ' fotos guardades per pujar.',
      { type: 'ok' }
    );
    if (auto) setTimeout(reintentarPendents, 1500);
  }

  await carregarGaleria({ silent: true });
  // Si es reobre l'app el dia del casament, s'actualitza el missatge de dates
  setInterval(aplicarFinestra, 60000);
})();

console.log('J&G: app.js carregat correctament.' + (MODE_PROVA ? ' (mode prova)' : ''));
