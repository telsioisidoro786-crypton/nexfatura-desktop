/**
 * app.js a Mini-PDV Offline (NexFatura)
 * Main SPA shell: routing between modules, global state, shared UI helpers
 * (currency formatting, toasts, confirm dialogs, splash screen handler).
 */

// Global state
var App = {
  state: {
    currentView: 'pdv',
    activeRegisterSession: null,
    currentUser: null,
    cart: [],
    lowStockDefault: 5, // v1.14 a cache do settings.lowStockDefault (0 = alertas off)
  },
  views: [
    'pdv',
    'dashboard',
    'products',
    'register',
    'customers',
    'deliveries',
    'purchases',
    'fiscal',
    'proforma',
    'reports',
    'expenses',
    'labels',
    'tour',
    'settings',
  ],
  updateConfig: {
    manifestUrl: 'https://telsioisidoro786-crypton.github.io/nexfatura-updates/update.json',
    version: '1.27.8',
    versionCode: 12708,
    checkIntervalMs: 24 * 60 * 60 * 1000,
    otaPublicKey: '6WMGAW44RVcmarZqLfbGN/Ee6WQsA5YENvyxL4MxfXw=',
  },
};

// -----------------------------------------------------------------------
// Onboarding Handler
// -----------------------------------------------------------------------
var currentSlide = 1;
var totalSlides = 3;

function initOnboarding() {
  var onboardingEl = document.getElementById('app-onboarding');
  var btnNext = document.getElementById('btn-next-onboarding');
  var btnSkip = document.getElementById('btn-skip-onboarding');

  if (!onboardingEl) return;

  var hasSeenOnboarding = localStorage.getItem('nexfatura_onboarding_seen');
  if (hasSeenOnboarding) {
    onboardingEl.classList.add('hidden');
    return;
  }

  onboardingEl.classList.remove('hidden');

  function showSlide(index) {
    currentSlide = index;
    document.querySelectorAll('.onboarding-slide').forEach(function (slide) {
      slide.classList.toggle('active', parseInt(slide.getAttribute('data-slide')) === index);
    });
    document.querySelectorAll('.onboarding-dots .dot').forEach(function (dot) {
      dot.classList.toggle('active', parseInt(dot.getAttribute('data-target')) === index);
    });

    if (currentSlide === totalSlides) {
      btnNext.textContent = 'Começar a Usar';
    } else {
      btnNext.textContent = 'Próximo';
    }
  }

  function finishOnboarding() {
    localStorage.setItem('nexfatura_onboarding_seen', 'true');
    onboardingEl.classList.add('hidden');
    document.dispatchEvent(new CustomEvent('onboarding:done'));
  }

  if (btnNext) {
    btnNext.addEventListener('click', function () {
      if (currentSlide < totalSlides) {
        showSlide(currentSlide + 1);
      } else {
        finishOnboarding();
      }
    });
  }

  if (btnSkip) {
    btnSkip.addEventListener('click', finishOnboarding);
  }
}

// -----------------------------------------------------------------------
// Currency (Kwanza)
// -----------------------------------------------------------------------
App.formatKz = function (value) {
  var n = Number(value) || 0;
  var fixed = n.toFixed(2).replace('.', ',');
  var parts = fixed.split(',');
  parts[0] = parts[0].replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `${parts.join(',')} Kz`;
};

App.parseCurrencyInput = function (str) {
  if (typeof str === 'number') return isFinite(str) ? str : 0;
  if (!str) return 0;
  var s = String(str)
    .trim()
    .replace(/[^\d,.-]/g, '');
  if (!s) return 0;
  var hasComma = s.indexOf(',') !== -1;
  var hasDot = s.indexOf('.') !== -1;
  var cleaned;
  if (hasComma && hasDot) {
    cleaned = s.replace(/\./g, '').replace(/,/g, '.');
  } else if (hasComma) {
    var cParts = s.split(',');
    var cLast = cParts.pop();
    cleaned = `${cParts.join('')}.${cLast}`;
  } else if (hasDot) {
    var dParts = s.split('.');
    if (dParts.length > 2) {
      cleaned = dParts.join('');
    } else {
      var intPart = dParts[0];
      var fracPart = dParts[1] || '';
      var leadingZero = intPart.charAt(0) === '0';
      var looksThousands = /^\d{1,3}$/.test(intPart) && fracPart.length === 3 && !leadingZero;
      cleaned = looksThousands ? intPart + fracPart : s;
    }
  } else {
    cleaned = s;
  }
  var n = parseFloat(cleaned);
  return isNaN(n) ? 0 : Math.max(0, n);
};

App.formatDateTime = function (isoString) {
  var d = new Date(isoString);
  var dd = String(d.getDate()).padStart(2, '0');
  var mm = String(d.getMonth() + 1).padStart(2, '0');
  var yy = d.getFullYear();
  var hh = String(d.getHours()).padStart(2, '0');
  var min = String(d.getMinutes()).padStart(2, '0');
  return `${dd}/${mm}/${yy} ${hh}:${min}`;
};

App.localDateStamp = function () {
  var now = new Date();
  var y = now.getFullYear();
  var m = String(now.getMonth() + 1).padStart(2, '0');
  var d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
};

App.escapeHtml = function (str) {
  return String(str === null || str === undefined ? '' : str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
    .replace(/`/g, '&#96;');
};

// ================================================================
// PERMISSaO DE CaMERA (Android)
// ================================================================

App.checkCameraPermission = function (callbackSuccess, callbackError) {
  if (!window.cordova || !cordova.plugins || !cordova.plugins.permissions) {
    console.log('?? Sem Cordova/permissões - executando callback diretamente');
    if (typeof callbackSuccess === 'function') callbackSuccess();
    return;
  }

  var permissions = cordova.plugins.permissions;

  permissions.checkPermission(
    permissions.CAMERA,
    function (status) {
      if (status.hasPermission) {
        console.log('? Permissão da câmara já concedida');
        if (typeof callbackSuccess === 'function') callbackSuccess();
      } else {
        console.log('?? Solicitando permissão da câmara...');
        permissions.requestPermission(
          permissions.CAMERA,
          function (status) {
            if (status.hasPermission) {
              console.log('? Permissão da câmara concedida');
              if (typeof callbackSuccess === 'function') callbackSuccess();
            } else {
              console.warn('? Permissão da câmara negada');
              App.toast(App.t('camera.permission_required'), 'error');
              if (typeof callbackError === 'function') callbackError();
            }
          },
          function () {
            console.error('? Erro ao solicitar permissão da câmara');
            App.toast(App.t('camera.permission_error'), 'error');
            if (typeof callbackError === 'function') callbackError();
          }
        );
      }
    },
    function () {
      console.warn('?? Erro ao verificar permissão - executando callback');
      if (typeof callbackSuccess === 'function') callbackSuccess();
    }
  );
};

App.startScannerWithPermission = function (scannerFunction, onError) {
  App.checkCameraPermission(
    function () {
      if (typeof scannerFunction === 'function') {
        scannerFunction();
      }
    },
    function () {
      if (typeof onError === 'function') {
        onError();
      }
    }
  );
};

// ================================================================
// EXPORTAaaO DE FICHEIROS (backup .json, histarico .csv, etc.)
// ================================================================
function isCordovaApp() {
  return !!window.cordova;
}

function waitForDeviceReady() {
  if (!isCordovaApp()) return Promise.resolve();
  if (window.cordova.file) return Promise.resolve();
  return new Promise(function (resolve) {
    document.addEventListener(
      'deviceready',
      function () {
        resolve();
      },
      { once: true }
    );
    setTimeout(resolve, 3000);
  });
}

function getAppStorageDirectoryEntry() {
  var dirUrl = window.cordova.file.externalDataDirectory || window.cordova.file.dataDirectory;
  if (!dirUrl)
    return Promise.reject(new Error('Diretario de armazenamento indisponível neste dispositivo.'));
  return new Promise(function (resolve, reject) {
    window.resolveLocalFileSystemURL(dirUrl, resolve, function () {
      reject(new Error('Não foi possavel aceder ao armazenamento do dispositivo.'));
    });
  });
}

function writeFileToCordova(dirEntry, filename, contents, mimeType) {
  return new Promise(function (resolve, reject) {
    dirEntry.getFile(
      filename,
      { create: true, exclusive: false },
      function (fileEntry) {
        fileEntry.createWriter(
          function (writer) {
            writer.onerror = function () {
              reject(new Error('Falha ao escrever o ficheiro.'));
            };
            writer.onwriteend = function () {
              writer.onwriteend = function () {
                resolve(fileEntry);
              };
              writer.write(new Blob([contents], { type: mimeType }));
            };
            writer.truncate(0);
          },
          function () {
            reject(new Error('Não foi possavel preparar o ficheiro para escrita.'));
          }
        );
      },
      function () {
        reject(new Error('Não foi possavel criar o ficheiro.'));
      }
    );
  });
}

function shareOrOpenFile(fileEntry, mimeType, shareMessage) {
  var fileUrl = fileEntry.nativeURL || fileEntry.toURL();
  return new Promise(function (resolve, reject) {
    if (window.plugins && window.plugins.socialsharing) {
      window.plugins.socialsharing.shareWithOptions(
        { message: shareMessage || 'NexFatura', files: [fileUrl] },
        resolve,
        reject
      );
    } else if (window.cordova && window.cordova.plugins && window.cordova.plugins.fileOpener2) {
      window.cordova.plugins.fileOpener2.open(fileUrl, mimeType, {
        success: resolve,
        error: reject,
      });
    } else {
      reject(new Error('NO_SHARE_PLUGIN'));
    }
  });
}

function downloadViaBrowser(filename, contents, mimeType) {
  var blob = new Blob([contents], { type: mimeType });
  var url = URL.createObjectURL(blob);
  var a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(function () {
    URL.revokeObjectURL(url);
  }, 2000);
}

App.csvCell = function (value) {
  if (value == null || value === '') return '';
  if (typeof value === 'number') {
    if (!isFinite(value)) return '';
    return value.toFixed(2).replace('.', ',');
  }
  if (typeof value === 'string') {
    if (/[",;\n]/.test(value)) return `"${value.replace(/"/g, '""')}"`;
    return value;
  }
  return String(value);
};

App.saveOrShareFile = function (filename, contents, mimeType, shareMessage) {
  if (isCordovaApp()) {
    return waitForDeviceReady()
      .then(getAppStorageDirectoryEntry)
      .then(function (dirEntry) {
        return writeFileToCordova(dirEntry, filename, contents, mimeType);
      })
      .then(function (fileEntry) {
        return shareOrOpenFile(fileEntry, mimeType, shareMessage).catch(function (err) {
          console.warn('Partilha indisponível; ficheiro gravado localmente.', err);
          App.toast(App.t('app.file_saved'), 'info');
        });
      });
  }
  downloadViaBrowser(filename, contents, mimeType);
  return Promise.resolve();
};

App.saveFileSilent = function (subfolder, filename, contents, mimeType) {
  if (!isCordovaApp() || !window.cordova.file) return Promise.resolve(false);
  return waitForDeviceReady().then(function () {
    var baseDirUrl = window.cordova.file.externalDataDirectory || window.cordova.file.dataDirectory;
    if (!baseDirUrl) throw new Error('Armazenamento indisponível.');
    return new Promise(function (resolve, reject) {
      window.resolveLocalFileSystemURL(baseDirUrl, resolve, reject);
    })
      .then(function (baseDir) {
        return new Promise(function (resolve, reject) {
          baseDir.getDirectory(subfolder, { create: true, exclusive: false }, resolve, reject);
        });
      })
      .then(function (targetDir) {
        return writeFileToCordova(targetDir, filename, contents, mimeType);
      })
      .then(function () {
        return true;
      });
  });
};

// ================================================================
// ATUALIZAaaES PRIVADAS (APK hospedado no GitHub Pages)
// ================================================================
// v1.27.7 — pinning de domínio: só HTTPS e hosts conhecidos podem servir updates.
// Mesmo que um atacante assine um manifesto com a chave pública (que está no
// bundle), não pode hospedá-lo noutro domínio.
var OTA_HOSTS_PERMITIDOS = [
  'telsioisidoro786-crypton.github.io',
  'localhost',
  '127.0.0.1',
];
function isSafeHttpsUrl(value) {
  try {
    var u = new URL(value);
    if (u.protocol !== 'https:') return false;
    if (OTA_HOSTS_PERMITIDOS.indexOf(u.hostname) === -1) return false;
    return true;
  } catch (err) {
    return false;
  }
}

function sha256Hex(buffer) {
  if (!window.crypto || !window.crypto.subtle) {
    return Promise.reject(new Error('A validaaao SHA-256 não a suportada neste dispositivo.'));
  }
  return window.crypto.subtle.digest('SHA-256', buffer).then(function (hash) {
    return Array.prototype.map
      .call(new Uint8Array(hash), function (byte) {
        return byte.toString(16).padStart(2, '0');
      })
      .join('');
  });
}

function updateStatus(message, kind) {
  var status = document.getElementById('settings-update-status');
  if (!status) return;
  status.textContent = message;
  status.className = `update-status update-status-${kind || 'neutral'}`;
}

function validUpdate(data) {
  return (
    data &&
    Number.isInteger(data.versionCode) &&
    data.versionCode > 0 &&
    typeof data.version === 'string' &&
    typeof data.downloadUrl === 'string' &&
    typeof data.sha256 === 'string' &&
    /^[a-f0-9]{64}$/i.test(data.sha256) &&
    isSafeHttpsUrl(data.downloadUrl) &&
    typeof data.signature === 'string' &&
    /^[A-Za-z0-9+/]+={0,2}$/.test(data.signature)
  );
}

// Ed25519 Signature Verification
function verifyOTASignature(manifest) {
  if (!manifest.signature) return Promise.reject(new Error('Manifesto sem assinatura.'));
  if (!window.crypto || !window.crypto.subtle) {
    return Promise.reject(
      new Error('WebCrypto indisponível a não a possavel verificar assinatura.')
    );
  }
  var manifestCopy = Object.assign({}, manifest);
  delete manifestCopy.signature;
  var canonical = JSON.stringify(manifestCopy, Object.keys(manifestCopy).sort());
  var encoder = new TextEncoder();
  var data = encoder.encode(canonical);
  var sigBytes = Uint8Array.from(atob(manifest.signature), function (c) {
    return c.charCodeAt(0);
  });
  var publicKeyRaw = Uint8Array.from(atob(App.updateConfig.otaPublicKey), function (c) {
    return c.charCodeAt(0);
  });
  var spkiHeader = new Uint8Array([
    0x30, 0x2a, 0x30, 0x05, 0x06, 0x03, 0x2b, 0x65, 0x70, 0x03, 0x21, 0x00,
  ]);
  var spki = new Uint8Array(spkiHeader.length + publicKeyRaw.length);
  spki.set(spkiHeader);
  spki.set(publicKeyRaw, spkiHeader.length);
  return window.crypto.subtle
    .importKey('spki', spki.buffer, { name: 'Ed25519' }, false, ['verify'])
    .then(function (publicKey) {
      return window.crypto.subtle.verify({ name: 'Ed25519' }, publicKey, sigBytes, data);
    })
    .then(function (valid) {
      if (!valid)
        throw new Error('Assinatura Ed25519 inválida a manifesto pode ter sido alterado.');
      return true;
    });
}

App.getAutoUpdateCheck = function () {
  return localStorage.getItem('nexfatura_auto_update') !== 'false';
};

App.setAutoUpdateCheck = function (enabled) {
  localStorage.setItem('nexfatura_auto_update', enabled ? 'true' : 'false');
};

App.checkForUpdates = function (showFeedback) {
  if (!isSafeHttpsUrl(App.updateConfig.manifestUrl)) {
    return Promise.reject(new Error('O endereço de atualização não a HTTPS.'));
  }
  updateStatus('A verificar atualizações', 'checking');
  return fetch(App.updateConfig.manifestUrl, { cache: 'no-store' })
    .then(function (response) {
      if (!response.ok) throw new Error(`Servidor respondeu ${response.status}.`);
      return response.json();
    })
    .then(function (update) {
      if (!validUpdate(update)) throw new Error('O manifesto de atualização a invalido.');
      return verifyOTASignature(update).then(function () {
        if (update.versionCode <= App.updateConfig.versionCode) {
          updateStatus('A aplicação está atualizada.', 'success');
          if (showFeedback) App.toast(App.t('updates.already_latest'), 'success');
          return null;
        }
        updateStatus(`Nova versao ${update.version} disponível.`, 'available');
        App.showUpdateDialog(update);
        return update;
      });
    })
    .catch(function (err) {
      console.error('Falha ao verificar atualizaaaes:', err);
      updateStatus('Não foi possavel verificar atualizaaaes.', 'error');
      if (showFeedback) App.toast(App.t('updates.check_failed'), 'error');
      throw err;
    });
};

App.showUpdateDialog = function (update) {
  var overlay = document.createElement('div');
  overlay.className = 'modal-overlay';
  overlay.innerHTML =
    '<div class="modal-box update-dialog-box">' +
    '<div class="modal-box-header"><h2>Atualizaaao disponível</h2></div>' +
    '<p class="update-dialog-version"></p><p class="update-dialog-notes"></p>' +
    '<div class="update-progress hidden"><div class="update-progress-bar"><span></span></div><p></p></div>' +
    '<div class="confirm-actions"><button type="button" class="btn btn-ghost" data-action="later">Mais tarde</button>' +
    '<button type="button" class="btn btn-primary" data-action="install">Baixar e instalar</button></div></div>';
  overlay.querySelector('.update-dialog-version').textContent =
    `Versao ${update.version}${update.fileSize ? ` a ${update.fileSize}` : ''}`;
  overlay.querySelector('.update-dialog-notes').textContent = Array.isArray(update.changelog)
    ? update.changelog.join('\n')
    : 'Uma nova versao está pronta para instalar.';
  document.body.appendChild(overlay);
  requestAnimationFrame(function () {
    overlay.classList.add('modal-visible');
  });
  function close() {
    overlay.classList.remove('modal-visible');
    setTimeout(function () {
      overlay.remove();
    }, 200);
  }
  overlay.querySelector('[data-action="later"]').addEventListener('click', close);
  overlay.querySelector('[data-action="install"]').addEventListener('click', function () {
    App.downloadAndInstallUpdate(update, overlay);
  });
};

App.downloadAndInstallUpdate = function (update, overlay) {
  var button = overlay.querySelector('[data-action="install"]');
  var progress = overlay.querySelector('.update-progress');
  var progressText = progress.querySelector('p');
  button.disabled = true;
  progress.classList.remove('hidden');
  progressText.textContent = 'A transferir atualizaçãoa';
  fetch(update.downloadUrl, { cache: 'no-store' })
    .then(function (response) {
      if (!response.ok) throw new Error('Não foi possavel baixar o APK.');
      return response.arrayBuffer();
    })
    .then(function (buffer) {
      progressText.textContent = 'A validar o ficheiroa';
      return sha256Hex(buffer).then(function (actualHash) {
        if (actualHash.toLowerCase() !== update.sha256.toLowerCase())
          throw new Error('A validaaao SHA-256 falhou.');
        return buffer;
      });
    })
    .then(function (buffer) {
      if (
        !isCordovaApp() ||
        !window.cordova.file ||
        !window.cordova.plugins ||
        !window.cordova.plugins.fileOpener2
      ) {
        throw new Error('O instalador nativo não está disponível nesta versao da aplicação.');
      }
      return getAppStorageDirectoryEntry().then(function (dirEntry) {
        return writeFileToCordova(
          dirEntry,
          'nexfatura-update.apk',
          buffer,
          'application/vnd.android.package-archive'
        );
      });
    })
    .then(function (fileEntry) {
      progressText.textContent = 'A abrir o instalador Androida';
      return new Promise(function (resolve, reject) {
        window.cordova.plugins.fileOpener2.open(
          fileEntry.nativeURL || fileEntry.toURL(),
          'application/vnd.android.package-archive',
          { success: resolve, error: reject }
        );
      });
    })
    .then(function () {
      App.toast(App.t('updates.install_confirm'), 'success');
    })
    .catch(function (err) {
      console.error('Falha ao instalar atualização:', err);
      progress.classList.add('hidden');
      button.disabled = false;
      App.toast(err.message || App.t('updates.install_failed'), 'error');
    });
};

// ================================================================
// LOG DE ERROS PERSISTENTE (anel em localStorage, max. 50 entradas)
// ================================================================
var ERROR_LOG_KEY = 'nexfatura_errorlog';
var ERROR_LOG_MAX = 50;

function readErrorLog() {
  try {
    if (window.DbGuard) {
      var sp = window.DbGuard.safeParse(localStorage.getItem(ERROR_LOG_KEY) || '[]');
      return sp.ok && Array.isArray(sp.value) ? sp.value : [];
    }
    return JSON.parse(localStorage.getItem(ERROR_LOG_KEY) || '[]') || [];
  } catch (e) {
    return [];
  }
}

function pushErrorLog(kind, message, detail) {
  try {
    var entry = {
      at: new Date().toISOString(),
      version: App.updateConfig.version,
      view: App.state.currentView,
      user: App.state.currentUser ? App.state.currentUser.username : null,
      kind: kind,
      message: String(message == null ? '' : message).slice(0, 500),
      detail: detail ? String(detail.stack || detail).slice(0, 1500) : '',
    };
    var log = readErrorLog();
    var last = log[log.length - 1];
    if (
      last &&
      last.kind === entry.kind &&
      last.message === entry.message &&
      entry.at &&
      new Date(entry.at) - new Date(last.at) < 60000
    ) {
      last.count = (last.count || 1) + 1;
      last.at = entry.at;
    } else {
      log.push(entry);
    }
    while (log.length > ERROR_LOG_MAX) log.shift();
    localStorage.setItem(ERROR_LOG_KEY, JSON.stringify(log));
  } catch (e) {
    /* ignora a logging jamais pode falhar a app */
  }
}

if (typeof window.addEventListener === 'function') {
  window.addEventListener('error', function (event) {
    pushErrorLog(
      'error',
      event.message,
      event.error || `${event.filename}:${event.lineno}:${event.colno}`
    );
  });
  window.addEventListener('unhandledrejection', function (event) {
    var reason = event.reason;
    pushErrorLog('promise', (reason && reason.message) || String(reason), reason && reason.stack);
  });
}

App.getErrorLog = function () {
  return readErrorLog();
};
App.pushErrorLog = function (message, detail) {
  pushErrorLog('manual', message, detail);
};
App.clearErrorLog = function () {
  try {
    localStorage.removeItem(ERROR_LOG_KEY);
  } catch (e) {}
};

// ================================================================
// TOASTS
// ================================================================
App.toast = function (message, type) {
  var container = document.getElementById('toast-container');
  if (!container) return;
  var el = document.createElement('div');
  el.className = `toast toast-${type || 'info'}`;
  el.textContent = message;
  container.appendChild(el);
  requestAnimationFrame(function () {
    el.classList.add('toast-visible');
  });
  setTimeout(function () {
    el.classList.remove('toast-visible');
    setTimeout(function () {
      el.remove();
    }, 250);
  }, 2600);
};

// ================================================================
// CONFIRM DIALOG
// ================================================================
App.confirm = function (message, opts) {
  opts = opts || {};
  return new Promise(function (resolve) {
    var overlay = document.createElement('div');
    overlay.className = 'modal-overlay';
    overlay.innerHTML =
      `<div class="confirm-box">` +
      `<p class="confirm-message"></p>` +
      `<div class="confirm-actions">` +
      `<button type="button" class="btn btn-ghost" data-action="cancel">${
        opts.cancelText || 'Cancelar'
      }</button>` +
      `<button type="button" class="btn ${
        opts.dangerous ? 'btn-danger' : 'btn-primary'
      }" data-action="confirm">${opts.confirmText || 'Confirmar'}</button>` +
      `</div></div>`;
    overlay.querySelector('.confirm-message').textContent = message;
    document.body.appendChild(overlay);
    requestAnimationFrame(function () {
      overlay.classList.add('modal-visible');
    });

    function close(result) {
      overlay.classList.remove('modal-visible');
      setTimeout(function () {
        overlay.remove();
      }, 200);
      resolve(result);
    }
    overlay.addEventListener('click', function (e) {
      if (e.target === overlay) close(false);
    });
    overlay.querySelector('[data-action="cancel"]').addEventListener('click', function () {
      close(false);
    });
    overlay.querySelector('[data-action="confirm"]').addEventListener('click', function () {
      close(true);
    });
  });
};

// ================================================================
// PROMPT DIALOG
// ================================================================
App.prompt = function (message, opts) {
  opts = opts || {};
  var inputType = opts.inputType || 'text';
  var inputMode = opts.inputMode || 'text';
  var placeholder = opts.placeholder || '';
  return new Promise(function (resolve) {
    var overlay = document.createElement('div');
    overlay.className = 'modal-overlay';
    overlay.innerHTML =
      `<div class="confirm-box">` +
      `<p class="confirm-message"></p>` +
      `<input id="prompt-input" type="${inputType}" inputmode="${
        inputMode
      }" class="input-field" autocomplete="off" placeholder="${placeholder}">` +
      `<div class="confirm-actions">` +
      `<button type="button" class="btn btn-ghost" data-action="cancel">${
        opts.cancelText || 'Cancelar'
      }</button>` +
      `<button type="button" class="btn btn-primary" data-action="confirm">${
        opts.confirmText || 'Confirmar'
      }</button>` +
      `</div></div>`;
    overlay.querySelector('.confirm-message').textContent = message;
    document.body.appendChild(overlay);
    requestAnimationFrame(function () {
      overlay.classList.add('modal-visible');
    });

    var input = overlay.querySelector('#prompt-input');
    input.focus();

    function close(result) {
      overlay.classList.remove('modal-visible');
      setTimeout(function () {
        overlay.remove();
      }, 200);
      resolve(result);
    }
    overlay.addEventListener('click', function (e) {
      if (e.target === overlay) close(null);
    });
    overlay.querySelector('[data-action="cancel"]').addEventListener('click', function () {
      close(null);
    });
    overlay.querySelector('[data-action="confirm"]').addEventListener('click', function () {
      close(input.value.trim());
    });
    input.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') close(input.value.trim());
    });
    overlay.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') close(null);
    });
  });
};

// ================================================================
// MANAGER PIN (Autorizaaao de gerente)
// ================================================================
App.requestManagerPin = function (titleText) {
  return new Promise(function (resolveOuter) {
    var MAX_TRIES = 3;
    var overlay = document.createElement('div');
    overlay.className = 'modal-overlay';
    overlay.innerHTML =
      '<div class="confirm-box">' +
      '<p class="confirm-message"><strong></strong></p>' +
      '<input id="manager-pin-input" type="password" class="input-field" inputmode="numeric" ' +
      'autocomplete="off" maxlength="12" placeholder="PIN do gerente">' +
      '<p id="manager-pin-hint" class="card-subtitle"></p>' +
      '<div class="confirm-actions">' +
      '<button type="button" class="btn btn-ghost" data-action="cancel">Cancelar</button>' +
      '<button type="button" class="btn btn-primary" data-action="confirm">Autorizar</button>' +
      '</div></div>';
    overlay.querySelector('.confirm-message strong').textContent =
      titleText || 'Autorizaaao de Gerente';
    document.body.appendChild(overlay);
    requestAnimationFrame(function () {
      overlay.classList.add('modal-visible');
    });

    var input = overlay.querySelector('#manager-pin-input');
    var hint = overlay.querySelector('#manager-pin-hint');
    var settled = false;
    var tries = 0;

    function close(result) {
      if (settled) return;
      settled = true;
      overlay.classList.remove('modal-visible');
      setTimeout(function () {
        overlay.remove();
      }, 200);
      resolveOuter(result);
    }

    function attempt() {
      var pin = String(input.value || '');
      if (!pin) {
        hint.textContent = 'Introduza o PIN.';
        return;
      }
      window.db.users
        .where('active')
        .equals(1)
        .toArray()
        .then(function (users) {
          var admins = users.filter(function (u) {
            return (
              String(u.role || '')
                .toLowerCase()
                .trim() === 'admin'
            );
          });
          var chain = Promise.resolve(null);
          admins.forEach(function (u) {
            chain = chain.then(function (found) {
              if (found) return found;
              return window.Security.verifyPin(pin, u.pinHash)
                .then(function (res) {
                  if (!res.ok) return null;
                  if (res.needsUpgrade && typeof window.Security.hashPin === 'function') {
                    window.db.users
                      .update(u.id, { pinHash: window.Security.hashPin(pin) })
                      .catch(function () {
                        /* best-effort */
                      });
                  }
                  return { id: u.id, username: u.username };
                })
                .catch(function () {
                  return null;
                });
            });
          });
          return chain.then(function (manager) {
            if (manager) {
              close(manager);
              return;
            }
            tries += 1;
            if (tries >= MAX_TRIES) {
              close(null);
              App.toast('Autorizaaao cancelada', 'error');
              return;
            }
            hint.textContent = `PIN incorreto (${MAX_TRIES - tries} tentativa(s) restante(s)).`;
            input.value = '';
            input.focus();
          });
        })
        .catch(function (err) {
          console.error(err);
          hint.textContent = 'Erro ao verificar utilizadores.';
        });
    }

    overlay.addEventListener('click', function (e) {
      if (e.target === overlay) close(null);
    });
    overlay.querySelector('[data-action="cancel"]').addEventListener('click', function () {
      close(null);
    });
    overlay.querySelector('[data-action="confirm"]').addEventListener('click', attempt);
    input.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') {
        e.preventDefault();
        attempt();
      }
    });
    setTimeout(function () {
      input.focus();
    }, 250);
  });
};

// ================================================================
// LIST PAGER (render incremental)
// ================================================================
App.createListPager = function (opts) {
  opts = opts || {};
  var pageSize = opts.pageSize || 50;
  var shown = pageSize;

  return {
    reset: function () {
      shown = pageSize;
    },
    paginate: function (filtered, renderSlice, container) {
      var slice = filtered.slice(0, shown);
      renderSlice(slice);
      var old = container.querySelector('.list-load-more');
      if (old) old.remove();
      var remaining = filtered.length - slice.length;
      if (remaining <= 0) return;
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'btn btn-outline btn-block list-load-more';
      btn.textContent = `Mostrar mais (${remaining} restantes)`;
      btn.addEventListener('click', function () {
        shown += pageSize;
        if (typeof opts.onMore === 'function') opts.onMore();
      });
      container.appendChild(btn);
    },
  };
};

// ================================================================
// VIRTUAL LIST (render windowed) - Sprint 2
// ================================================================
App.createVirtualList = function (container, items, renderItem, options) {
  options = options || {};
  var itemHeight = options.itemHeight || 72;
  var buffer = options.buffer || 5;
  var renderThrottle = options.renderThrottle || 0;

  var startIdx = 0;
  var visibleCount = 0;
  var containerHeight = 0;
  var isRendering = false;
  var lastItemsLength = items.length;

  function ensureContainerStyles() {
    var style = window.getComputedStyle(container);
    if (style.overflowY === 'visible' || style.overflowY === '') {
      container.style.overflowY = 'auto';
    }
    // Itens filhos sao position:absolute: o container PRECISA ser o ancestral
    // posicionado (senao as linhas ancoram em .view/body e ficam fora do satio)
    if (style.position === 'static') {
      container.style.position = 'relative';
    }
  }

  function measure() {
    ensureContainerStyles();
    containerHeight = container.clientHeight;
    if (containerHeight <= 0) {
      containerHeight = window.innerHeight - container.getBoundingClientRect().top - 20;
    }
    visibleCount = Math.max(1, Math.ceil(containerHeight / itemHeight) + buffer * 2);
  }

  function calculateStartIndex(scrollTop) {
    var idx = Math.floor(scrollTop / itemHeight) - buffer;
    return Math.max(0, Math.min(idx, Math.max(0, items.length - visibleCount)));
  }

  function renderWindow() {
    if (isRendering) return;
    isRendering = true;

    measure();
    startIdx = calculateStartIndex(container.scrollTop);
    var endIdx = Math.min(startIdx + visibleCount, items.length);

    var fragment = document.createDocumentFragment();

    // Os itens sao ABSOLUTOS (top = i * itemHeight), portanto nao dao altura
    // ao container: o conteudo in-flow precisa de ter exatamente
    // items.length * itemHeight para o scroll e o clip do overflow funcionarem.
    // (Antes: spacerTop startIdx*h + spacerBottom (len-endIdx)*h somavam
    // (len - visibleCount)*h -> com janela cheia a lista colapsava p/ ~0px
    // e o overflow:auto escondia TODAS as linhas.)
    var spacer = document.createElement('div');
    spacer.className = 'virtual-spacer';
    spacer.style.height = `${items.length * itemHeight}px`;
    spacer.style.pointerEvents = 'none';
    fragment.appendChild(spacer);

    for (var i = startIdx; i < endIdx; i++) {
      var item = items[i];
      var div = document.createElement('div');
      div.className = 'virtual-item';
      div.style.position = 'absolute';
      div.style.top = `${i * itemHeight}px`;
      div.style.height = `${itemHeight}px`;
      div.style.width = '100%';
      div.style.boxSizing = 'border-box';
      div.innerHTML = renderItem(item);
      div.dataset.virtualIndex = i;
      fragment.appendChild(div);
    }

    container.innerHTML = '';
    container.appendChild(fragment);

    isRendering = false;
  }

  function scheduleRender() {
    if (window.virtualListRafId) cancelAnimationFrame(window.virtualListRafId);
    window.virtualListRafId = requestAnimationFrame(function () {
      renderWindow();
    });
  }

  function onScroll() {
    if (window.virtualListThrottle) return;
    window.virtualListThrottle = true;
    setTimeout(function () {
      window.virtualListThrottle = false;
    }, 16);
    scheduleRender();
  }

  function onResize() {
    renderWindow();
  }

  function destroy() {
    if (window.virtualListRafId) cancelAnimationFrame(window.virtualListRafId);
    container.removeEventListener('scroll', onScroll, { passive: true });
    window.removeEventListener('resize', onResize);
    container.innerHTML = '';
  }

  measure();

  container.addEventListener('scroll', onScroll, { passive: true });
  window.addEventListener('resize', onResize);

  renderWindow();

  return {
    update: function (newItems) {
      items = newItems || [];
      renderWindow();
    },
    destroy: destroy,
    scrollToIndex: function (index) {
      container.scrollTop = index * (options.itemHeight || 72);
    },
  };
};

// ================================================================
// TAB BAR a SUBMENU "MAIS"
// ================================================================
App.MORE_TAB_VIEWS = ['dashboard', 'register', 'reports', 'expenses', 'labels', 'purchases', 'fiscal', 'proforma', 'tour', 'settings'];

function closeTabSubmenu() {
  var menu = document.getElementById('tab-submenu');
  var moreBtn = document.getElementById('tab-more-btn');
  if (menu) menu.classList.remove('open');
  if (moreBtn) {
    moreBtn.classList.remove('open');
    moreBtn.setAttribute('aria-expanded', 'false');
  }
}

function toggleTabSubmenu(force) {
  var menu = document.getElementById('tab-submenu');
  var moreBtn = document.getElementById('tab-more-btn');
  if (!menu || !moreBtn) return;
  var willOpen = typeof force === 'boolean' ? force : !menu.classList.contains('open');
  menu.classList.toggle('open', willOpen);
  moreBtn.classList.toggle('open', willOpen);
  moreBtn.setAttribute('aria-expanded', willOpen ? 'true' : 'false');
}

function initTabSubmenu() {
  var moreBtn = document.getElementById('tab-more-btn');
  var menu = document.getElementById('tab-submenu');
  if (!moreBtn || !menu) return;

  Array.prototype.forEach.call(menu.querySelectorAll('.submenu-item'), function (item, i) {
    item.style.setProperty('--i', String(i));
  });

  moreBtn.addEventListener('click', function (e) {
    e.stopPropagation();
    toggleTabSubmenu();
  });

  document.addEventListener('click', function (e) {
    if (!menu.classList.contains('open')) return;
    if (moreBtn.contains(e.target) || menu.contains(e.target)) return;
    closeTabSubmenu();
  });

  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape') closeTabSubmenu();
  });
}

// ================================================================
// ROUTER
// ================================================================
App.navigate = function (viewName) {
  if (App.views.indexOf(viewName) === -1) viewName = 'pdv';

  // v1.27.7 a verificação SaNCRONA (exp) no router; a assinatura completa
  // já foi verificada no boot por getSessionPayload().
  if (window.Auth && typeof window.Auth.isSessionFresh === 'function') {
    var tokenValido = window.Auth.isSessionFresh();
    if (!tokenValido) {
      console.warn('[App] Sessao JWT invalida ou expirada. Redirecionando para login.');
      if (window.Login && typeof window.Login.showLoginScreen === 'function') {
        window.Login.showLoginScreen();
      }
      return;
    }
  }

  if (window.Auth && typeof window.Auth.canAccess === 'function') {
    if (!window.Auth.canAccess(viewName)) {
      console.warn(
        `[App] Acesso negado a ${viewName} para papel ${
          window.Auth.getCurrentRole
            ? window.Auth.getCurrentRole()
            : (window.Login.getCurrentRole ? window.Login.getCurrentRole() : null) || 'none'
        }`
      );
      var role = window.Auth.getCurrentRole
        ? window.Auth.getCurrentRole()
        : window.Login.getCurrentRole
          ? window.Login.getCurrentRole()
          : null;
      var dashboard = role === 'admin' ? 'settings' : role === 'lojista' ? 'products' : 'pdv';
      if (viewName !== dashboard) {
        viewName = dashboard;
      }
    }
  }

  App.state.currentView = viewName;

  // Registra navegaaao na auditoria
  if (window.Audit && typeof window.Audit.log === 'function') {
    window.Audit.log({
      action: 'view',
      viewName: viewName,
    }).catch(function () {
      /* falha silenciosa na auditoria */
    });
  }

  App.views.forEach(function (v) {
    var section = document.getElementById(`view-${v}`);
    if (section) section.classList.toggle('hidden', v !== viewName);
    var tab = document.querySelector(`.tab-btn[data-view="${v}"]`);
    if (tab) tab.classList.toggle('tab-active', v === viewName);
  });

  closeTabSubmenu();
  var moreTab = document.getElementById('tab-more-btn');
  if (moreTab) moreTab.classList.toggle('tab-active', App.MORE_TAB_VIEWS.indexOf(viewName) !== -1);

  if (viewName === 'pdv' && window.PDV) window.PDV.onShow();
  if (viewName === 'products' && window.Products) window.Products.onShow();
  if (viewName === 'register' && window.Register) window.Register.onShow();
  if (viewName === 'customers' && window.Customers) window.Customers.onShow();
  if (viewName === 'purchases' && window.Purchases) window.Purchases.onShow();
  if (viewName === 'deliveries' && window.Deliveries) window.Deliveries.onShow();
  if (viewName === 'reports' && window.Reports) window.Reports.onShow();
  if (viewName === 'fiscal' && window.FiscalUI) window.FiscalUI.onShow();
  if (viewName === 'expenses' && window.ExpensesUI) window.ExpensesUI.refresh();
  if (viewName === 'labels' && window.Labels) window.Labels.onShow();
  if (viewName === 'tour' && window.Tour) window.Tour.onShow();
  if (viewName === 'dashboard' && window.Dashboard) window.Dashboard.onShow().catch(function () {});
  if (viewName === 'proforma' && window.ProformaUI) window.ProformaUI.onShow();
  if (viewName === 'settings' && window.Settings) window.Settings.onShow();

  App.refreshStockAlert(false);

  window.scrollTo(0, 0);
};

/**
 * v1.14 a Limiar EFETIVO de stock baixo de um produto:
 *  - minStockThreshold > 0 ? override do produto (regra antiga, intacta)
 *  - 0/undefined           ? padrao global (settings.lowStockDefault, 5)
 * Isto resolve os produtos antigos com 0 (backfill v4) que nunca geravam
 * alerta a passam a usar o padrao global.
 */
App.effectiveMinStock = function (product) {
  var t = Number(product && product.minStockThreshold);
  if (t > 0) return t;
  var d = Number(App.state && App.state.lowStockDefault);
  return d > 0 ? d : 0;
};

App.refreshStockAlert = function (withToast) {
  if (!window.db || !window.db.products) return Promise.resolve([]);
  // v1.14 a carrega o padrao global antes de avaliar (idempotente e barato)
  var loadDefault =
    window.getSettings && typeof window.getSettings === 'function'
      ? window
          .getSettings()
          .then(function (s) {
            if (s && s.lowStockDefault !== undefined) {
              App.state.lowStockDefault = Number(s.lowStockDefault) || 0;
            }
          })
          .catch(function () {})
      : Promise.resolve();
  return loadDefault
    .then(function () {
      return window.db.products.toArray();
    })
    .then(function (products) {
      var low = products.filter(function (p) {
        var min = App.effectiveMinStock(p);
        return min > 0 && Number(p.stockQuantity) <= min;
      });
      var badge = document.getElementById('products-stock-badge');
      if (badge) {
        if (low.length > 0) {
          badge.textContent = String(low.length);
          badge.hidden = false;
        } else {
          badge.hidden = true;
        }
      }
      if (withToast && low.length > 0) {
        App.toast(App.tf('stock.low_alert', low.length), 'warning');
      }
      return low;
    })
    .catch(function (err) {
      console.warn('refreshStockAlert falhou (inofensivo).', err);
      return [];
    });
};

// ================================================================
// STOCK MOVEMENT TRAIL (v1.10)
// ================================================================
App.STOCK_MOVEMENT_LABELS = {
  sale: 'Venda',
  purchase: 'Compra',
  return: 'Devoluaao',
  storno: 'Cancelamento de venda',
  adjust: 'Ajuste rapido',
  edit: 'Ediaao de produto',
  initial: 'Entrada inicial',
};

App.buildStockMovement = function (productId, type, delta, resultingStock, opts) {
  delta = Number(delta) || 0;
  if (!productId || !delta || !App.STOCK_MOVEMENT_LABELS[type]) return null;
  opts = opts || {};
  return {
    productId: productId,
    type: type,
    delta: delta,
    resultingStock: Number(resultingStock) || 0,
    refType: opts.refType || null,
    refId: opts.refId != null ? opts.refId : null,
    userName: opts.userName || null,
    note: opts.note || null,
    createdAt: new Date().toISOString(),
  };
};

// ================================================================
// REGISTER SESSION HELPERS
// ================================================================
App.getOpenSession = function () {
  return window.db.registerSessions.where('status').equals('open').first();
};

App.refreshRegisterBadge = function () {
  return App.getOpenSession().then(function (session) {
    App.state.activeRegisterSession = session || null;
    var badge = document.getElementById('register-status-badge');
    if (!badge) return session;
    if (session) {
      badge.textContent = 'Aberto';
      badge.className = 'badge badge-open';
    } else {
      badge.textContent = 'Fechado';
      badge.className = 'badge badge-closed';
    }
    return session;
  });
};

// ================================================================
// BOOT FUNCTION (exported for bundle initialization)
// ================================================================
export function boot() {
  console.log('[App] boot() iniciado');
  if (window.setLoadingStatus) window.setLoadingStatus('A iniciar base de dados...');

  // Safety timeout: foraa esconder loading apas 15s se algo travar
  // E mostra tela de login ou erro se boot falhou
  var safetyTimeout = setTimeout(function () {
    console.warn('[App] Safety timeout - boot demorou demais');
    if (window.hideLoading) window.hideLoading();
    // Se boot falhou, tenta mostrar login screen ou erro
    if (!window.App || !window.App.state || !window.App.state.currentUser) {
      if (window.Login && typeof window.Login.showLoginScreen === 'function') {
        console.log('[App] Safety timeout - mostrando login screen como fallback');
        window.Login.showLoginScreen();
      } else {
        // Fallback extremo: mostra erro na tela
        var loadingEl = document.getElementById('app-loading');
        if (loadingEl) {
          loadingEl.innerHTML =
            '<div style="color:#ff6b6b; text-align:center; padding:20px;">' +
            '<h3>Erro ao iniciar aplicação</h3>' +
            '<p>O carregamento demorou mais que o esperado.</p>' +
            '<button onclick="location.reload()" class="btn btn-primary" style="margin-top:16px;">Recarregar</button>' +
            '</div>';
          loadingEl.style.display = 'flex';
        }
      }
    }
  }, 15000);

  // v1.12 a Crash reporter
  if (window.CrashReporter && typeof window.CrashReporter.init === 'function') {
    window.CrashReporter.init({
      enabled: true,
      endpoint: null,
    });
  }

  document.querySelectorAll('.tab-btn').forEach(function (btn) {
    if (!btn.getAttribute('data-view')) return;
    btn.addEventListener('click', function () {
      App.navigate(btn.getAttribute('data-view'));
    });
  });
  initTabSubmenu();

  // Verificaaao defensiva: Dexie e dbReady devem existir
  if (typeof Dexie === 'undefined') {
    var msg = 'Dexie (IndexedDB wrapper) não carregado. Verifique js/vendor/dexie.min.js';
    console.error(`[App] ${msg}`);
    if (window.setLoadingStatus) window.setLoadingStatus(`Erro: ${msg}`);
    if (window.hideLoading) window.hideLoading();
    return Promise.reject(new Error(msg));
  }
  if (!window.dbReady) {
    var msg2 = 'window.dbReady não definido - falha ao inicializar banco de dados';
    console.error(`[App] ${msg2}`);
    if (window.setLoadingStatus) window.setLoadingStatus(`Erro: ${msg2}`);
    if (window.hideLoading) window.hideLoading();
    return Promise.reject(new Error(msg2));
  }

  return window.dbReady
    .then(function () {
      console.log('[App] dbReady resolvido, a iniciar madulos...');
      if (window.setLoadingStatus) window.setLoadingStatus('A aplicar configuraaaes...');

      var chain = Promise.resolve();

      // v1.21.3 a restaurar sessao apas reload/auto-update SEM voltar ao login.
      // O JWT está no localStorage; a chave AES de criptografia está em
      // sessionStorage (vive sa nesta sessao do app).
      chain = chain.then(function () {
        return Promise.all([
          window.Auth && window.Auth.getSessionPayload
            ? window.Auth.getSessionPayload()
            : Promise.resolve(null),
          window.CryptoNexFatura && window.CryptoNexFatura.restoreFromSession
            ? window.CryptoNexFatura.restoreFromSession()
            : Promise.resolve(false),
        ]).then(function (r) {
          var payload = r[0];
          if (payload && payload.sub != null && !window.App.state.currentUser) {
            window.App.state.currentUser = {
              id: payload.sub,
              username: payload.username,
              role: payload.role,
              branchId: payload.branchId || null,
            };
            console.log('[App] sessao restaurada:', payload.username);
          }
        }).catch(function (e) {
          console.warn('[App] falha ao restaurar sessao:', e && e.message);
        });
      });

      // Aplicar tema salvo
      if (window.Settings && typeof window.Settings.applySavedTheme === 'function') {
        chain = chain.then(function () {
          return window.Settings.applySavedTheme();
        });
      }

      // v1.26 a garantir que a chave de recuperação do PIN existe desde o
      // primeiro arranque, para "Esqueci o PIN" funcionar mesmo antes do login.
      if (window.PinRecovery && typeof window.PinRecovery.ensure === 'function') {
        chain = chain.then(function () {
          return window.PinRecovery.ensure().catch(function () {});
        });
        // v1.27.7 — restaurar contador de lockout da Dexie no boot.
        chain = chain.then(function () {
          if (typeof window.PinRecovery.syncLockoutFromDb === 'function') {
            return window.PinRecovery.syncLockoutFromDb().catch(function () {});
          }
        });
      }

      // Sincronizar estado de lockout
      if (window.Security && typeof window.Security.syncLockoutState === 'function') {
        chain = chain.then(function () {
          return window.Security.syncLockoutState();
        });
      }

      // v1.13 a Motor fiscal AGT/SAF-T (AO): liga hooks de imutabilidade,
      // completa assinaturas pendentes de arranques anteriores e ativa os
      // gatilhos de sync. Blindado: o POS NUNCA deixa de arrancar por causa
      // da conformidade fiscal.
      chain = chain.then(function () {
        try {
          if (window.Fiscal && typeof window.Fiscal.init === 'function') {
            var r = window.Fiscal.init(window.db);
            return r && typeof r.then === 'function' ? r.catch(function () {}) : Promise.resolve();
          }
        } catch (e) {
          console.warn('[Fiscal] init falhou (boot continua):', e && e.message);
        }
        return Promise.resolve();
      });

      // Inicializar i18n
      chain = chain.then(function () {
        return window.getSettings().then(function (s) {
          var lang = s.language || 'pt-AO';
          if (window.i18n) return window.i18n.init(lang);
        });
      });

      // Atualizar badge do caixa
      chain = chain.then(function () {
        return App.refreshRegisterBadge();
      });

      // Inicializar madulos (AGUARDAR cada init)
      chain = chain.then(function () {
        if (window.setLoadingStatus) window.setLoadingStatus('A iniciar madulos...');

        var modules = [
          { name: 'PDV', fn: window.PDV },
          { name: 'Products', fn: window.Products },
          { name: 'Register', fn: window.Register },
          { name: 'Customers', fn: window.Customers },
          { name: 'Purchases', fn: window.Purchases },
          { name: 'Deliveries', fn: window.Deliveries },
          { name: 'Reports', fn: window.Reports },
          { name: 'FiscalUI', fn: window.FiscalUI },
          { name: 'ProformaUI', fn: window.ProformaUI },
          { name: 'Settings', fn: window.Settings },
          { name: 'Login', fn: window.Login },
          { name: 'Auth', fn: window.Auth },
        ];

        // Executar init de cada madulo EM SEQUaNCIA e aguardar
        return modules.reduce(function (promiseChain, mod) {
          return promiseChain
            .then(function () {
              if (!mod.fn || typeof mod.fn.init !== 'function') {
                console.warn(`[App] Madulo ${mod.name} não tem init()`);
                return;
              }
              console.log('[App] Inicializando madulo:', mod.name);
              var result = mod.fn.init();
              // Se init retorna promise, aguardar; senão, continuar
              return result && typeof result.then === 'function' ? result : Promise.resolve();
            })
            .catch(function (err) {
              console.error(`[App] Erro ao inicializar ${mod.name}:`, err);
              if (window.setLoadingStatus)
                window.setLoadingStatus(`Erro no ${mod.name}: ${err.message}`);
              // Não travar o boot - continuar com outros madulos
              return Promise.resolve();
            });
        }, Promise.resolve());
      });

      // v1.15 a Callback de clique na notificaaao: navega para a entrega
      chain = chain.then(function () {
        if (window.Notifications && typeof window.Notifications.onClick === 'function') {
          window.Notifications.onClick(function (data) {
            if (data && data.deliveryId && window.Deliveries) {
              if (typeof window.App.navigate === 'function') {
                window.App.navigate('deliveries');
              }
              setTimeout(function () {
                if (typeof window.Deliveries.openDetailModal === 'function') {
                  window.Deliveries.openDetailModal({ id: data.deliveryId });
                }
              }, 300);
            }
          });
        }
      });

      // Inicializar onboarding
      chain = chain.then(function () {
        try {
          initOnboarding();
        } catch (err) {
          console.error('[App] Erro no Onboarding:', err);
        }
      });

      // Mostrar tela de login
      chain = chain.then(function () {
        try {
          if (window.Login && typeof window.Login.showLoginScreen === 'function') {
            window.Login.showLoginScreen();
          } else {
            console.warn('[App] Login.showLoginScreen não disponível');
          }
        } catch (err) {
          console.error('[App] Erro ao mostrar tela de login:', err);
        }
      });

      // Finalizar boot
      chain = chain.then(function () {
        if (window.setLoadingStatus) window.setLoadingStatus('Pronto!');
        // v1.27.7 — nao esconder aqui: o MotionIntro decide quando terminar
        // a apresentacao, para o utilizador a ver sempre.
        if (window.MotionIntro && typeof window.MotionIntro.bootDone === 'function') {
          window.MotionIntro.bootDone();
        } else if (window.hideLoading) window.hideLoading();
        clearTimeout(safetyTimeout); // Limpar timeout de seguranaa APaS sucesso

        // v1.24 a alertas de stock/validade e contratos recorrentes (não bloqueiam).
        if (window.StockAlerts && typeof window.StockAlerts.verificar === 'function') {
          window.StockAlerts.verificar().then(function (r) {
            if (!r || !r.total) return;
            App.toast(
              'Atenaao: ' + r.total + ' alerta(s) de stock/validade. Ver Productos.',
              'info'
            );
          }).catch(function () {});
        }
        if (window.Recurring && typeof window.Recurring.verificar === 'function') {
          window.Recurring.verificar().catch(function () {});
        }

        // Verificar atualizaaaes em background
        var lastCheck = Number(localStorage.getItem('nexfatura_update_last_check') || 0);
        if (
          App.getAutoUpdateCheck() &&
          Date.now() - lastCheck >= App.updateConfig.checkIntervalMs
        ) {
          setTimeout(function () {
            App.checkForUpdates(false).catch(function () {});
            localStorage.setItem('nexfatura_update_last_check', String(Date.now()));
          }, 3000);
        }

        // Auto-backup em background
        setTimeout(function () {
          if (window.Settings && typeof window.Settings.runAutoBackupIfNeeded === 'function') {
            window.Settings.runAutoBackupIfNeeded().catch(function (err) {
              console.warn('Auto-backup:', err);
            });
          }
        }, 5000);

        console.log('[App] Boot concluado com sucesso');
      });

      return chain;
    })
    .catch(function (err) {
      clearTimeout(safetyTimeout);
      console.error('[App] Erro durante boot:', err);
      if (window.setLoadingStatus) window.setLoadingStatus(`Erro: ${err.message}`);
      App.toast(App.t('app.boot_error'), 'error');
      if (window.hideLoading) window.hideLoading();
      throw err;
    });
}

// Expose App globally for IIFE modules compatibility
if (typeof window !== 'undefined') {
  window.App = App;
}

// Also export for bundle initialization
export { App };
