// ============================================================
// J&G - APP.JS
// ============================================================

const SCRIPT_URL =
  'https://script.google.com/macros/s/AKfycbxbVElWq2BqMUS91KGNe5_nrcFI9hF6Z6Su0emRA9nx2bS_rQEqOZQTulEIGES-THM2TQ/exec';


// ============================================================
// ELEMENTS
// ============================================================

const galleryInput = document.getElementById('galleryInput');

const startCamBtn = document.getElementById('startCamBtn');
const startGalleryBtn = document.getElementById('startGalleryBtn');

const cameraPanel = document.getElementById('cameraPanel');
const cameraVideo = document.getElementById('cameraVideo');
const cameraMessage = document.getElementById('cameraMessage');
const takePhotoBtn = document.getElementById('takePhotoBtn');
const closeCameraBtn = document.getElementById('closeCameraBtn');
const snapshotCanvas = document.getElementById('snapshotCanvas');

const uploadAllBtn = document.getElementById('uploadAllBtn');

const status = document.getElementById('status');

const pendingContainer = document.getElementById('pendingContainer');
const pendingPreview = document.getElementById('pendingPreview');
const pendingCount = document.getElementById('pendingCount');

const galleryContainer = document.getElementById('galleryContainer');
const refreshGalleryBtn = document.getElementById('refreshGalleryBtn');


// ============================================================
// VARIABLES
// ============================================================

let pendingFiles = [];
let allFiles = [];
let currentIndex = 0;

// Stream de la càmera integrada
let cameraStream = null;


// ============================================================
// STATUS
// ============================================================

function setStatus(message) {
  if (status) {
    status.textContent = message || '';
  }
}


// ============================================================
// CÀMERA INTEGRADA
// ============================================================

async function obrirCamera() {
  if (!cameraPanel || !cameraVideo) {
    return;
  }

  setStatus('');

  if (cameraMessage) {
    cameraMessage.style.display = 'none';
    cameraMessage.textContent = '';
  }

  // Comprovar compatibilitat
  if (
    !navigator.mediaDevices ||
    !navigator.mediaDevices.getUserMedia
  ) {
    mostrarErrorCamera(
      'Aquest navegador no permet obrir la càmera directament. ' +
      'Prova amb Safari o Chrome i assegura’t d’usar HTTPS.'
    );

    return;
  }

  try {
    // Si la càmera ja està oberta, no la tornem a obrir.
    if (cameraStream) {
      cameraPanel.style.display = 'block';

      try {
        await cameraVideo.play();
      } catch (error) {
        console.warn(
          'No s’ha pogut reprendre el vídeo:',
          error
        );
      }

      return;
    }

    // Demanar accés a la càmera
    cameraStream = await navigator.mediaDevices.getUserMedia({
      video: {
        facingMode: {
          ideal: 'environment'
        },
        width: {
          ideal: 1920
        },
        height: {
          ideal: 1080
        }
      },
      audio: false
    });

    // Connectar stream al vídeo
    cameraVideo.srcObject = cameraStream;

    cameraPanel.style.display = 'block';

    try {
      await cameraVideo.play();
    } catch (error) {
      console.warn(
        'No s’ha pogut iniciar automàticament el vídeo:',
        error
      );
    }

    setStatus(
      'Càmera oberta. Pots fer tantes fotos com vulguis.'
    );

  } catch (error) {
    console.error(
      'Error obrint la càmera:',
      error
    );

    let missatge =
      'No s’ha pogut obrir la càmera. Revisa que hagis donat permís al navegador.';

    if (
      error &&
      error.name === 'NotAllowedError'
    ) {
      missatge =
        'Permís de càmera denegat. Activa la càmera per a aquest lloc des de la configuració del navegador.';

    } else if (
      error &&
      error.name === 'NotFoundError'
    ) {
      missatge =
        'No s’ha trobat cap càmera disponible en aquest dispositiu.';

    } else if (
      error &&
      error.name === 'NotReadableError'
    ) {
      missatge =
        'La càmera està sent utilitzada per una altra aplicació. Tanca-la i torna-ho a provar.';

    } else if (
      error &&
      error.name === 'SecurityError'
    ) {
      missatge =
        'El navegador ha bloquejat l’accés a la càmera. Comprova que la pàgina utilitzi HTTPS.';
    }

    mostrarErrorCamera(missatge);
  }
}


// ============================================================
// ERROR DE CÀMERA
// ============================================================

function mostrarErrorCamera(message) {
  if (cameraMessage) {
    cameraMessage.textContent = message;
    cameraMessage.style.display = 'block';
  }

  if (cameraPanel) {
    cameraPanel.style.display = 'block';
  }

  setStatus(message);
}


// ============================================================
// TANCAR CÀMERA
// ============================================================

function tancarCamera() {
  if (cameraStream) {
    cameraStream
      .getTracks()
      .forEach(function (track) {
        track.stop();
      });

    cameraStream = null;
  }

  if (cameraVideo) {
    cameraVideo.pause();
    cameraVideo.srcObject = null;
  }

  if (cameraPanel) {
    cameraPanel.style.display = 'none';
  }
}


// ============================================================
// FER FOTO
// ============================================================

function ferFoto() {
  if (
    !cameraVideo ||
    !snapshotCanvas ||
    !cameraStream
  ) {
    setStatus(
      'Obre la càmera abans de fer una foto.'
    );

    return;
  }

  // Comprovar que el vídeo ja està preparat
  if (
    cameraVideo.readyState <
      HTMLMediaElement.HAVE_CURRENT_DATA ||
    cameraVideo.videoWidth === 0 ||
    cameraVideo.videoHeight === 0
  ) {
    setStatus(
      'La càmera encara no està preparada. Torna-ho a provar.'
    );

    return;
  }

  const width = cameraVideo.videoWidth;
  const height = cameraVideo.videoHeight;

  snapshotCanvas.width = width;
  snapshotCanvas.height = height;

  const context =
    snapshotCanvas.getContext('2d', {
      alpha: false
    });

  if (!context) {
    setStatus(
      'No s’ha pogut preparar la captura de la foto.'
    );

    return;
  }

  // Capturar el frame actual
  context.drawImage(
    cameraVideo,
    0,
    0,
    width,
    height
  );

  // Convertir la captura en JPEG
  snapshotCanvas.toBlob(
    function (blob) {
      if (!blob) {
        setStatus(
          'No s’ha pogut capturar la foto.'
        );

        return;
      }

      const ara = new Date();

      const nom =
        'foto_' +
        ara.getFullYear() +
        '-' +
        String(
          ara.getMonth() + 1
        ).padStart(2, '0') +
        '-' +
        String(
          ara.getDate()
        ).padStart(2, '0') +
        '_' +
        String(
          ara.getHours()
        ).padStart(2, '0') +
        '-' +
        String(
          ara.getMinutes()
        ).padStart(2, '0') +
        '-' +
        String(
          ara.getSeconds()
        ).padStart(2, '0') +
        '_' +
        Math.floor(
          Math.random() * 10000
        )
          .toString()
          .padStart(4, '0') +
        '.jpg';

      // Convertir el Blob en File
      const file = new File(
        [blob],
        nom,
        {
          type: 'image/jpeg',
          lastModified: Date.now()
        }
      );

      // Afegir a la cua de pendents
      afegirFitxers([file]);

      setStatus(
        'Foto afegida. Pots continuar fent fotos sense tancar la càmera.'
      );
    },
    'image/jpeg',
    0.92
  );
}


// ============================================================
// EVENTS DE LA CÀMERA
// ============================================================

if (startCamBtn) {
  startCamBtn.addEventListener(
    'click',
    function () {
      obrirCamera();
    }
  );
}


if (takePhotoBtn) {
  takePhotoBtn.addEventListener(
    'click',
    function () {
      ferFoto();
    }
  );
}


if (closeCameraBtn) {
  closeCameraBtn.addEventListener(
    'click',
    function () {
      tancarCamera();
    }
  );
}


// Quan l'usuari abandona la pàgina,
// aturem la càmera.
window.addEventListener(
  'pagehide',
  function () {
    tancarCamera();
  }
);


// ============================================================
// BOTÓ GALERIA
// ============================================================

if (startGalleryBtn && galleryInput) {
  startGalleryBtn.addEventListener(
    'click',
    function () {
      setStatus('');

      galleryInput.value = '';

      galleryInput.click();
    }
  );
}


// ============================================================
// GALERIA: FITXERS SELECCIONATS
// ============================================================

if (galleryInput) {
  galleryInput.addEventListener(
    'change',
    function (event) {
      const files = Array.from(
        event.target.files || []
      );

      if (files.length > 0) {
        afegirFitxers(files);
      }

      galleryInput.value = '';
    }
  );
}


// ============================================================
// AFEGIR FITXERS A LA CUA
// ============================================================

function afegirFitxers(files) {
  files.forEach(function (file) {
    if (
      file.type.startsWith('image/') ||
      file.type.startsWith('video/')
    ) {
      pendingFiles.push(file);
    }
  });

  mostrarPendents();
}


// ============================================================
// MOSTRAR PENDENTS
// ============================================================

function mostrarPendents() {
  if (
    !pendingContainer ||
    !pendingPreview
  ) {
    return;
  }

  // Actualitzar comptador
  if (pendingCount) {
    pendingCount.textContent =
      pendingFiles.length;
  }

  // Netejar vista anterior
  pendingPreview.innerHTML = '';

  // Si no hi ha res pendent
  if (pendingFiles.length === 0) {
    pendingContainer.style.display =
      'none';

    return;
  }

  pendingContainer.style.display =
    'block';

  pendingFiles.forEach(
    function (file, index) {
      const wrapper =
        document.createElement('div');

      wrapper.className =
        'pending-thumb';

      let media;

      // Vídeo
      if (
        file.type.startsWith('video/')
      ) {
        media =
          document.createElement('video');

        media.muted = true;
        media.playsInline = true;
        media.preload = 'metadata';

      // Imatge
      } else {
        media =
          document.createElement('img');
      }

      const objectUrl =
        URL.createObjectURL(file);

      media.src = objectUrl;
      media.alt = file.name;

      wrapper.appendChild(media);

      // Botó eliminar
      const removeButton =
        document.createElement('button');

      removeButton.type = 'button';
      removeButton.className =
        'remove-thumb';

      removeButton.textContent = '×';

      removeButton.setAttribute(
        'aria-label',
        'Eliminar foto'
      );

      removeButton.addEventListener(
        'click',
        function () {
          URL.revokeObjectURL(
            objectUrl
          );

          pendingFiles.splice(
            index,
            1
          );

          mostrarPendents();
        }
      );

      wrapper.appendChild(
        removeButton
      );

      pendingPreview.appendChild(
        wrapper
      );
    }
  );
}


// ============================================================
// BOTÓ PUJAR TOTS
// ============================================================

if (uploadAllBtn) {
  uploadAllBtn.addEventListener(
    'click',
    function () {
      if (
        pendingFiles.length === 0
      ) {
        setStatus(
          'No hi ha fitxers pendents per pujar.'
        );

        return;
      }

      pujarFitxers();
    }
  );
}


// ============================================================
// PUJAR FITXERS
// ============================================================

async function pujarFitxers() {
  const filesToUpload =
    pendingFiles.slice();

  if (!uploadAllBtn) {
    return;
  }

  uploadAllBtn.disabled = true;

  try {
    for (
      let i = 0;
      i < filesToUpload.length;
      i++
    ) {
      const file =
        filesToUpload[i];

      setStatus(
        'Pujant ' +
        (i + 1) +
        ' de ' +
        filesToUpload.length +
        '...'
      );

      const base64 =
        await convertirABase64(file);

      const extensio =
        obtenirExtensio(file.name);

      const ara = new Date();

      const any =
        ara.getFullYear();

      const mes =
        String(
          ara.getMonth() + 1
        ).padStart(2, '0');

      const dia =
        String(
          ara.getDate()
        ).padStart(2, '0');

      const hores =
        String(
          ara.getHours()
        ).padStart(2, '0');

      const minuts =
        String(
          ara.getMinutes()
        ).padStart(2, '0');

      const segons =
        String(
          ara.getSeconds()
        ).padStart(2, '0');

      const random =
        Math.floor(
          Math.random() * 10000
        )
          .toString()
          .padStart(4, '0');

      const nomPersonalitzat =
        any +
        '-' +
        mes +
        '-' +
        dia +
        '_' +
        hores +
        '-' +
        minuts +
        '-' +
        segons +
        '_' +
        random +
        '.' +
        extensio;

      const resposta =
        await fetch(
          SCRIPT_URL,
          {
            method: 'POST',

            headers: {
              'Content-Type':
                'text/plain;charset=utf-8'
            },

            body: JSON.stringify({
              data: base64,
              type: file.type,
              name: nomPersonalitzat
            })
          }
        );

      if (!resposta.ok) {
        throw new Error(
          'Error HTTP ' +
          resposta.status
        );
      }
    }

    // Buidar cua
    pendingFiles = [];

    mostrarPendents();

    setStatus(
      'Tots els fitxers s’han pujat correctament.'
    );

    // Actualitzar galeria
    carregarGaleria();

  } catch (error) {
    console.error(
      'Error pujant fitxers:',
      error
    );

    setStatus(
      'Hi ha hagut un error en pujar els fitxers.'
    );

  } finally {
    uploadAllBtn.disabled = false;
  }
}


// ============================================================
// CONVERTIR A BASE64
// ============================================================

function convertirABase64(file) {
  return new Promise(
    function (resolve, reject) {
      const reader =
        new FileReader();

      reader.onload =
        function () {
          const resultat =
            reader.result;

          const base64 =
            resultat.split(',')[1];

          resolve(base64);
        };

      reader.onerror =
        function () {
          reject(
            new Error(
              'No s’ha pogut llegir el fitxer.'
            )
          );
        };

      reader.readAsDataURL(file);
    }
  );
}


// ============================================================
// OBTENIR EXTENSIÓ
// ============================================================

function obtenirExtensio(nom) {
  const parts =
    nom.split('.');

  if (parts.length < 2) {
    return 'jpg';
  }

  return parts
    .pop()
    .toLowerCase();
}


// ============================================================
// CARREGAR GALERIA
// ============================================================

async function carregarGaleria() {
  if (!galleryContainer) {
    return;
  }

  galleryContainer.innerHTML =
    '<p>Carregant galeria...</p>';

  try {
    const resposta =
      await fetch(
        SCRIPT_URL +
        '?action=getFiles&t=' +
        Date.now()
      );

    if (!resposta.ok) {
      throw new Error(
        'Error HTTP ' +
        resposta.status
      );
    }

    const dades =
      await resposta.json();

    if (!Array.isArray(dades)) {
      throw new Error(
        'La resposta no és una llista.'
      );
    }

    allFiles = dades;

    mostrarGaleria();

  } catch (error) {
    console.error(
      'Error carregant la galeria:',
      error
    );

    galleryContainer.innerHTML =
      '<p>No s’ha pogut carregar la galeria.</p>';
  }
}


// ============================================================
// MOSTRAR GALERIA
// ============================================================

function mostrarGaleria() {
  if (!galleryContainer) {
    return;
  }

  galleryContainer.innerHTML = '';

  if (allFiles.length === 0) {
    galleryContainer.innerHTML =
      '<p>Encara no hi ha fotos ni vídeos.</p>';

    return;
  }

  allFiles.forEach(
    function (file, index) {
      const item =
        document.createElement('div');

      item.className =
        'gallery-item';

      // IMATGE
      if (
        file.type &&
        file.type.startsWith(
          'image/'
        )
      ) {
        const img =
          document.createElement(
            'img'
          );

        img.src = file.url;
        img.alt =
          file.name || 'Foto';

        img.loading = 'lazy';

        img.addEventListener(
          'click',
          function () {
            obrirModal(index);
          }
        );

        item.appendChild(img);

      // VÍDEO
      } else if (
        file.type &&
        file.type.startsWith(
          'video/'
        )
      ) {
        const video =
          document.createElement(
            'video'
          );

        video.src = file.url;
        video.muted = true;
        video.playsInline = true;
        video.preload = 'metadata';

        video.addEventListener(
          'click',
          function () {
            obrirModal(index);
          }
        );

        item.appendChild(video);

      // ALTRES FITXERS
      } else {
        const link =
          document.createElement(
            'a'
          );

        link.href = file.url;
        link.target = '_blank';

        link.textContent =
          file.name ||
          'Obrir fitxer';

        item.appendChild(link);
      }

      galleryContainer.appendChild(
        item
      );
    }
  );
}


// ============================================================
// REFRESCAR GALERIA
// ============================================================

if (refreshGalleryBtn) {
  refreshGalleryBtn.addEventListener(
    'click',
    function () {
      carregarGaleria();
    }
  );
}


// ============================================================
// MODAL
// ============================================================

const imageModal =
  document.getElementById(
    'imageModal'
  );

const closeModal =
  document.getElementById(
    'closeModal'
  );

const downloadBtn =
  document.getElementById(
    'downloadBtn'
  );

const modalContent =
  document.getElementById(
    'modalContent'
  );

const modalVideoContent =
  document.getElementById(
    'modalVideoContent'
  );

const prevBtn =
  document.getElementById(
    'prevBtn'
  );

const nextBtn =
  document.getElementById(
    'nextBtn'
  );


// ============================================================
// MOSTRAR FITXER AL MODAL
// ============================================================

function mostrarFitxerModal() {
  if (
    !imageModal ||
    allFiles.length === 0
  ) {
    return;
  }

  if (currentIndex < 0) {
    currentIndex =
      allFiles.length - 1;
  }

  if (
    currentIndex >=
    allFiles.length
  ) {
    currentIndex = 0;
  }

  const file =
    allFiles[currentIndex];

  // Amagar imatge
  if (modalContent) {
    modalContent.style.display =
      'none';

    modalContent.src = '';
  }

  // Aturar/amagar vídeo
  if (modalVideoContent) {
    modalVideoContent.pause();

    modalVideoContent.style.display =
      'none';

    modalVideoContent.src = '';
  }

  // IMATGE
  if (
    file.type &&
    file.type.startsWith(
      'image/'
    )
  ) {
    if (modalContent) {
      modalContent.src =
        file.url;

      modalContent.alt = '';

      modalContent.style.display =
        'block';
    }

  // VÍDEO
  } else if (
    file.type &&
    file.type.startsWith(
      'video/'
    )
  ) {
    if (modalVideoContent) {
      modalVideoContent.src =
        file.url;

      modalVideoContent.controls =
        true;

      modalVideoContent.style.display =
        'block';
    }
  }

  // Actualitzar descàrrega
  if (downloadBtn) {
    downloadBtn.href =
      file.url;

    downloadBtn.download =
      file.name || 'fitxer';
  }
}


// ============================================================
// OBRIR MODAL
// ============================================================

function obrirModal(index) {
  if (!imageModal) {
    return;
  }

  if (
    allFiles.length === 0 ||
    index < 0 ||
    index >= allFiles.length
  ) {
    return;
  }

  currentIndex = index;

  mostrarFitxerModal();

  imageModal.style.display =
    'flex';
}


// ============================================================
// TANCAR MODAL
// ============================================================

function tancarModal() {
  if (!imageModal) {
    return;
  }

  imageModal.style.display =
    'none';

  if (modalContent) {
    modalContent.src = '';
  }

  if (modalVideoContent) {
    modalVideoContent.pause();
    modalVideoContent.src = '';
  }
}


// ============================================================
// BOTÓ TANCAR MODAL
// ============================================================

if (closeModal) {
  closeModal.addEventListener(
    'click',
    function () {
      tancarModal();
    }
  );
}


// ============================================================
// TANCAR MODAL FENT CLIC FORA
// ============================================================

if (imageModal) {
  imageModal.addEventListener(
    'click',
    function (event) {
      if (
        event.target ===
        imageModal
      ) {
        tancarModal();
      }
    }
  );
}


// ============================================================
// ANTERIOR
// ============================================================

if (prevBtn) {
  prevBtn.addEventListener(
    'click',
    function () {
      if (
        allFiles.length === 0
      ) {
        return;
      }

      currentIndex--;

      if (currentIndex < 0) {
        currentIndex =
          allFiles.length - 1;
      }

      mostrarFitxerModal();
    }
  );
}


// ============================================================
// SEGÜENT
// ============================================================

if (nextBtn) {
  nextBtn.addEventListener(
    'click',
    function () {
      if (
        allFiles.length === 0
      ) {
        return;
      }

      currentIndex++;

      if (
        currentIndex >=
        allFiles.length
      ) {
        currentIndex = 0;
      }

      mostrarFitxerModal();
    }
  );
}


// ============================================================
// TECLAT
// ============================================================

document.addEventListener(
  'keydown',
  function (event) {
    if (
      !imageModal ||
      imageModal.style.display ===
        'none'
    ) {
      return;
    }

    if (event.key === 'Escape') {
      tancarModal();
    }

    if (
      event.key === 'ArrowLeft'
    ) {
      if (prevBtn) {
        prevBtn.click();
      }
    }

    if (
      event.key === 'ArrowRight'
    ) {
      if (nextBtn) {
        nextBtn.click();
      }
    }
  }
);


// ============================================================
// DESCARREGAR
// ============================================================

function descarregarFitxer(file) {
  if (
    !file ||
    !file.url
  ) {
    return;
  }

  const link =
    document.createElement('a');

  link.href = file.url;
  link.target = '_blank';
  link.rel = 'noopener';
  link.download =
    file.name || '';

  document.body.appendChild(
    link
  );

  link.click();

  link.remove();
}


// ============================================================
// POPUP D'INSTRUCCIONS
// ============================================================

const downloadInstructions =
  document.getElementById(
    'downloadInstructions'
  );

const closeDownloadInstructions =
  document.getElementById(
    'closeDownloadInstructions'
  );


if (closeDownloadInstructions) {
  closeDownloadInstructions.addEventListener(
    'click',
    function () {
      if (downloadInstructions) {
        downloadInstructions.style.display =
          'none';
      }
    }
  );
}


if (downloadInstructions) {
  downloadInstructions.addEventListener(
    'click',
    function (event) {
      if (
        event.target ===
        downloadInstructions
      ) {
        downloadInstructions.style.display =
          'none';
      }
    }
  );
}


// ============================================================
// PESTANYES
// ============================================================

const tabButtons =
  document.querySelectorAll(
    '.tab-btn'
  );

const tabContents =
  document.querySelectorAll(
    '.tab-content'
  );


tabButtons.forEach(
  function (button) {
    button.addEventListener(
      'click',
      function () {
        const targetId =
          button.getAttribute(
            'data-tab'
          );

        tabButtons.forEach(
          function (btn) {
            btn.classList.remove(
              'active'
            );
          }
        );

        tabContents.forEach(
          function (content) {
            content.classList.remove(
              'active'
            );
          }
        );

        button.classList.add(
          'active'
        );

        const target =
          document.getElementById(
            targetId
          );

        if (target) {
          target.classList.add(
            'active'
          );
        }

        if (
          targetId ===
          'galleryTab'
        ) {
          carregarGaleria();
        }
      }
    );
  }
);


// ============================================================
// INICI
// ============================================================

mostrarPendents();

console.log(
  'J&G: app.js carregat correctament.'
);