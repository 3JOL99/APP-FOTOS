// ============================================================
// J&G - GOOGLE APPS SCRIPT
// Enganxa-ho a script.google.com (substitueix tot el codi) i torna a desplegar:
//   Implementar → Gestionar implementacions → ✏️ → Versió: Nova → Implementar
// Així la URL /exec no canvia.
//   · Executa com a: Jo
//   · Qui hi té accés: Qualsevol usuari
// ============================================================

// ID de la carpeta de Drive (només el tros després de /folders/, sense ?hl=...)
const FOLDER_ID = '1IyNGdirAW1ZMoR50Ap0AbDG7yEAe4_67';

// Contrasenya dels nuvis per esborrar fotos des de l'app. CANVIA-LA!
const ADMIN_PASSWORD = 'canvia-aquesta-contrasenya';

const CACHE_KEY = 'jg_files';
const CACHE_SECONDS = 30;
const CACHE_CHUNK = 90000; // la cache accepta com a molt 100 KB per clau

// ------------------------------------------------------------
// GET
//   ?action=getFiles  →  llista de fotos i vídeos
//   ?action=status    →  espai usat al Drive (per a vosaltres)
// ------------------------------------------------------------
function doGet(e) {
  const action = e && e.parameter && e.parameter.action;

  try {
    if (action === 'getFiles') return json(llistarFitxers());
    if (action === 'status') return json(estat());
    if (action === 'file') return json(llegirFitxer(e.parameter.id));
    return json({ ok: true, app: 'J&G' });
  } catch (err) {
    return json({ ok: false, error: String(err) });
  }
}

// ------------------------------------------------------------
// POST { data(base64), type, name, author, taken, hash }  →  desa a Drive
// Si la foto ja s'havia pujat (mateix hash), no la torna a desar.
// ------------------------------------------------------------
function doPost(e) {
  let body;
  try {
    body = JSON.parse(e.postData.contents);
  } catch (err) {
    return json({ ok: false, retry: false, error: 'Petició no vàlida' });
  }

  // Accions dels nuvis
  if (body.action === 'checkAdmin') {
    return json(comprovarPwd(body.password) ? { ok: true } : { ok: false, error: 'password' });
  }
  if (body.action === 'delete') {
    if (!comprovarPwd(body.password)) return json({ ok: false, error: 'password' });
    return json(esborrar(body.ids));
  }

  if (!body.data || !body.type) {
    return json({ ok: false, retry: false, error: 'Falten dades' });
  }

  if (body.type.indexOf('image/') !== 0 && body.type.indexOf('video/') !== 0) {
    return json({ ok: false, retry: false, error: 'Tipus de fitxer no permès' });
  }

  const hash = String(body.hash || '').replace(/[^a-fA-F0-9]/g, '').slice(0, 32).toLowerCase();
  const props = PropertiesService.getScriptProperties();

  // 1. Comprovar repetides (amb un bloqueig curt perquè dues pujades
  //    de la mateixa foto alhora no passin totes dues)
  if (hash) {
    const lock = LockService.getScriptLock();
    if (!lock.tryLock(15000)) {
      return json({ ok: false, retry: true, error: 'Massa gent pujant alhora' });
    }
    try {
      const anterior = props.getProperty('h_' + hash);
      if (anterior && encaraExisteix(anterior)) {
        return json({ ok: true, duplicate: true });
      }
      props.setProperty('h_' + hash, 'p:' + Date.now());
    } finally {
      lock.releaseLock();
    }
  }

  // 2. Desar el fitxer
  try {
    const nom = String(body.name || ('fitxer_' + Date.now())).slice(0, 120);
    const blob = Utilities.newBlob(Utilities.base64Decode(body.data), body.type, nom);
    const file = DriveApp.getFolderById(FOLDER_ID).createFile(blob);

    try {
      file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
    } catch (err) {
      // Si la carpeta ja és pública això no cal
    }

    // El nom de la persona, l'hora de la foto i el hash van a la descripció
    file.setDescription(JSON.stringify({
      a: String(body.author || '').slice(0, 60),
      t: Number(body.taken) || 0,
      h: hash
    }));

    if (hash) props.setProperty('h_' + hash, file.getId());
    esborrarCache();

    return json({ ok: true, file: descriure(file) });
  } catch (err) {
    if (hash) props.deleteProperty('h_' + hash);
    return json({ ok: false, retry: true, error: String(err) });
  }
}

// Una foto compta com a "ja pujada" si el fitxer encara és al Drive
// (o si s'està pujant ara mateix, fa menys de 10 minuts)
function encaraExisteix(valor) {
  if (valor.indexOf('p:') === 0) {
    return Date.now() - Number(valor.slice(2)) < 10 * 60 * 1000;
  }
  try {
    return !DriveApp.getFileById(valor).isTrashed();
  } catch (err) {
    return false;
  }
}

// ------------------------------------------------------------
// LLISTA (amb cache repartida en trossos)
// ------------------------------------------------------------
function llistarFitxers() {
  const enCache = llegirCache();
  if (enCache) return enCache;

  const it = DriveApp.getFolderById(FOLDER_ID).getFiles();
  const llista = [];

  while (it.hasNext()) {
    const f = it.next();
    const tipus = f.getMimeType();
    if (f.isTrashed()) continue;
    if (tipus.indexOf('image/') === 0 || tipus.indexOf('video/') === 0) {
      llista.push(descriure(f));
    }
  }

  llista.sort(function (a, b) { return b.date - a.date; });
  escriureCache(llista);
  return llista;
}

function descriure(f) {
  const id = f.getId();
  const desc = f.getDescription() || '';
  let meta = {};

  if (desc.charAt(0) === '{') {
    try { meta = JSON.parse(desc); } catch (err) { meta = {}; }
  } else {
    meta.a = desc; // fitxers antics: la descripció era només el nom
  }

  return {
    id: id,
    name: f.getName(),
    type: f.getMimeType(),
    date: f.getDateCreated().getTime(),
    author: meta.a || '',
    taken: meta.t || 0,
    hash: meta.h || '',
    url: 'https://lh3.googleusercontent.com/d/' + id
  };
}

function llegirCache() {
  const cache = CacheService.getScriptCache();
  const n = Number(cache.get(CACHE_KEY + '_n'));
  if (!n) return null;

  const claus = [];
  for (let i = 0; i < n; i++) claus.push(CACHE_KEY + '_' + i);
  const trossos = cache.getAll(claus);

  let text = '';
  for (let i = 0; i < n; i++) {
    const t = trossos[CACHE_KEY + '_' + i];
    if (t == null) return null;
    text += t;
  }
  try { return JSON.parse(text); } catch (err) { return null; }
}

function escriureCache(llista) {
  try {
    const text = JSON.stringify(llista);
    const valors = {};
    let n = 0;
    for (let i = 0; i < text.length; i += CACHE_CHUNK) {
      valors[CACHE_KEY + '_' + n] = text.slice(i, i + CACHE_CHUNK);
      n++;
    }
    valors[CACHE_KEY + '_n'] = String(n);
    CacheService.getScriptCache().putAll(valors, CACHE_SECONDS);
  } catch (err) {
    // si no hi cap, simplement no es guarda
  }
}

function esborrarCache() {
  CacheService.getScriptCache().remove(CACHE_KEY + '_n');
}

// ------------------------------------------------------------
// NUVIS: contrasenya i esborrar (van a la paperera, 30 dies)
// ------------------------------------------------------------
function comprovarPwd(pwd) {
  const ok = typeof pwd === 'string' && pwd === ADMIN_PASSWORD &&
    ADMIN_PASSWORD !== 'canvia-aquesta-contrasenya';
  if (!ok) Utilities.sleep(1500); // fa més lent provar contrasenyes
  return ok;
}

function esDeLaCarpeta(file) {
  const pares = file.getParents();
  while (pares.hasNext()) {
    if (pares.next().getId() === FOLDER_ID) return true;
  }
  return false;
}

function esborrar(ids) {
  const fets = [];
  (Array.isArray(ids) ? ids : []).slice(0, 500).forEach(function (id) {
    try {
      const f = DriveApp.getFileById(String(id));
      if (esDeLaCarpeta(f)) {
        f.setTrashed(true);
        fets.push(String(id));
      }
    } catch (err) {
      // ja no existeix
    }
  });
  esborrarCache();
  return { ok: true, deleted: fets };
}

// ------------------------------------------------------------
// DESCARREGAR un fitxer (per a la descàrrega múltiple de l'app)
// ------------------------------------------------------------
function llegirFitxer(id) {
  const f = DriveApp.getFileById(String(id || ''));
  if (!esDeLaCarpeta(f) || f.isTrashed()) return { ok: false, error: 'No trobat' };
  const blob = f.getBlob();
  return {
    ok: true,
    name: f.getName(),
    type: f.getMimeType(),
    data: Utilities.base64Encode(blob.getBytes())
  };
}

// ------------------------------------------------------------
// ESTAT: obre .../exec?action=status per veure l'espai del Drive
// ------------------------------------------------------------
function estat() {
  const usat = DriveApp.getStorageUsed();
  const limit = DriveApp.getStorageLimit();
  return {
    ok: true,
    fitxers: llistarFitxers().length,
    usat_GB: Math.round(usat / 1e7) / 100,
    limit_GB: Math.round(limit / 1e7) / 100,
    lliure_GB: Math.round((limit - usat) / 1e7) / 100
  };
}

// ------------------------------------------------------------
// Opcional: executa-la a mà des de l'editor per oblidar totes les
// fotos ja pujades (per exemple després de les proves).
// ------------------------------------------------------------
function esborrarHashes() {
  const props = PropertiesService.getScriptProperties();
  Object.keys(props.getProperties()).forEach(function (k) {
    if (k.indexOf('h_') === 0) props.deleteProperty(k);
  });
  esborrarCache();
}

function json(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}
