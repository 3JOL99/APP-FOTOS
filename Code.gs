// ============================================================
// J&G - GOOGLE APPS SCRIPT
// Enganxa-ho a script.google.com (substitueix el codi actual),
// posa l'ID de la carpeta de Drive i torna a desplegar:
//   Implementar → Gestionar implementacions → ✏️ → Versió: Nova → Implementar
// Així la URL /exec no canvia.
//   · Executa com a: Jo
//   · Qui hi té accés: Qualsevol usuari
// ============================================================

// ID de la carpeta: és el tros de la URL de Drive després de /folders/
const FOLDER_ID = '1IyNGdirAW1ZMoR50Ap0AbDG7yEAe4_67';

const CACHE_KEY = 'jg_files';
const CACHE_SECONDS = 20;

// ------------------------------------------------------------
// GET  ?action=getFiles  →  llista de fotos i vídeos
// ------------------------------------------------------------
function doGet(e) {
  const action = e && e.parameter && e.parameter.action;

  if (action === 'getFiles') {
    return json(llistarFitxers());
  }

  return json({ ok: true, app: 'J&G' });
}

// ------------------------------------------------------------
// POST { data(base64), type, name, author }  →  desa a Drive
// ------------------------------------------------------------
function doPost(e) {
  try {
    const body = JSON.parse(e.postData.contents);

    if (!body.data || !body.type) {
      return json({ ok: false, error: 'Falten dades' });
    }

    if (body.type.indexOf('image/') !== 0 && body.type.indexOf('video/') !== 0) {
      return json({ ok: false, error: 'Tipus de fitxer no permès' });
    }

    const nom = String(body.name || ('fitxer_' + Date.now())).slice(0, 120);
    const blob = Utilities.newBlob(Utilities.base64Decode(body.data), body.type, nom);

    const file = DriveApp.getFolderById(FOLDER_ID).createFile(blob);

    try {
      file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
    } catch (err) {
      // Si la carpeta ja és pública això no cal
    }

    if (body.author) {
      file.setDescription(String(body.author).slice(0, 60));
    }

    CacheService.getScriptCache().remove(CACHE_KEY);

    return json({ ok: true, file: descriure(file) });
  } catch (err) {
    return json({ ok: false, error: String(err) });
  }
}

// ------------------------------------------------------------
function llistarFitxers() {
  const cache = CacheService.getScriptCache();
  const enCache = cache.get(CACHE_KEY);
  if (enCache) return JSON.parse(enCache);

  const it = DriveApp.getFolderById(FOLDER_ID).getFiles();
  const llista = [];

  while (it.hasNext()) {
    const f = it.next();
    const tipus = f.getMimeType();
    if (tipus.indexOf('image/') === 0 || tipus.indexOf('video/') === 0) {
      llista.push(descriure(f));
    }
  }

  llista.sort(function (a, b) { return b.date - a.date; });

  try {
    cache.put(CACHE_KEY, JSON.stringify(llista), CACHE_SECONDS);
  } catch (err) {
    // La cache té un límit de 100 KB; si n'hi ha moltes, simplement no es guarda
  }

  return llista;
}

function descriure(f) {
  const id = f.getId();
  return {
    id: id,
    name: f.getName(),
    type: f.getMimeType(),
    date: f.getDateCreated().getTime(),
    author: f.getDescription() || '',
    url: 'https://lh3.googleusercontent.com/d/' + id
  };
}

function json(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}
