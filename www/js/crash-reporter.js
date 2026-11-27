/**
 * crash-reporter.js — NexFatura
 *
 * Sistema leve de crash reporting offline-first.
 * - Captura erros não tratados e promise rejections
 * - Adiciona contexto: dispositivo, versão, view, utilizador
 * - Armazena em IndexedDB (mais fiável que localStorage para muitos dados)
 * - Envia para endpoint remoto quando online (batch)
 * - Respeita natureza offline-first: erros ficam guardados até envio
 *
 * Uso:
 *   CrashReporter.init({ endpoint: 'https://...' })
 *   CrashReporter.capture(message, context)
 *   CrashReporter.flush()  // envia pendentes manualmente
 *   CrashReporter.getPending()  // lista de erros pendentes
 *   CrashReporter.clearPending()  // limpa pendentes
 */
(function (window) {
  'use strict';

  var DB_NAME = 'NexFaturaCrashLog';
  var DB_VERSION = 1;
  var STORE_NAME = 'errors';
  var MAX_STORED = 200;
  var BATCH_SIZE = 10;
  var FLUSH_INTERVAL_MS = 5 * 60 * 1000; // 5 minutos
  var FLUSH_ONLINE_DELAY = 3000; // 3s após ficar online

  var _config = {
    endpoint: null,
    enabled: true,
    appName: 'NexFatura',
    appVersion: '1.11.0',
  };

  var _db = null;
  var _flushTimer = null;
  var _initialized = false;

  // -----------------------------------------------------------------------
  // IndexedDB helpers
  // -----------------------------------------------------------------------

  function openDB() {
    return new Promise(function (resolve, reject) {
      if (_db && _db.objectStoreNames && _db.objectStoreNames.length > 0) {
        resolve(_db);
        return;
      }
      try {
        var request = indexedDB.open(DB_NAME, DB_VERSION);

        request.onupgradeneeded = function (event) {
          var db = event.target.result;
          if (!db.objectStoreNames.contains(STORE_NAME)) {
            var store = db.createObjectStore(STORE_NAME, { keyPath: 'id', autoIncrement: true });
            store.createIndex('sent', 'sent', { unique: false });
            store.createIndex('createdAt', 'createdAt', { unique: false });
          }
        };

        request.onsuccess = function (event) {
          _db = event.target.result;
          resolve(_db);
        };

        request.onerror = function (event) {
          reject(event.target.error);
        };
      } catch (e) {
        reject(e);
      }
    });
  }

  function dbAdd(entry) {
    return openDB().then(function (db) {
      return new Promise(function (resolve, reject) {
        var tx = db.transaction(STORE_NAME, 'readwrite');
        var store = tx.objectStore(STORE_NAME);
        var request = store.add(entry);
        request.onsuccess = function () {
          resolve(request.result);
        };
        request.onerror = function () {
          reject(request.error);
        };
      });
    });
  }

  function dbGetAll() {
    return openDB().then(function (db) {
      return new Promise(function (resolve, reject) {
        var tx = db.transaction(STORE_NAME, 'readonly');
        var store = tx.objectStore(STORE_NAME);
        var request = store.getAll();
        request.onsuccess = function () {
          resolve(request.result || []);
        };
        request.onerror = function () {
          reject(request.error);
        };
      });
    });
  }

  function dbDelete(id) {
    return openDB().then(function (db) {
      return new Promise(function (resolve, reject) {
        var tx = db.transaction(STORE_NAME, 'readwrite');
        var store = tx.objectStore(STORE_NAME);
        var request = store.delete(id);
        request.onsuccess = function () {
          resolve();
        };
        request.onerror = function () {
          reject(request.error);
        };
      });
    });
  }

  function dbClear() {
    return openDB().then(function (db) {
      return new Promise(function (resolve, reject) {
        var tx = db.transaction(STORE_NAME, 'readwrite');
        var store = tx.objectStore(STORE_NAME);
        var request = store.clear();
        request.onsuccess = function () {
          resolve();
        };
        request.onerror = function () {
          reject(request.error);
        };
      });
    });
  }

  function dbCount() {
    return openDB().then(function (db) {
      return new Promise(function (resolve, reject) {
        var tx = db.transaction(STORE_NAME, 'readonly');
        var store = tx.objectStore(STORE_NAME);
        var request = store.count();
        request.onsuccess = function () {
          resolve(request.result);
        };
        request.onerror = function () {
          reject(request.error);
        };
      });
    });
  }

  // -----------------------------------------------------------------------
  // Device context
  // -----------------------------------------------------------------------

  function getDeviceContext() {
    var ctx = {
      platform: 'unknown',
      osVersion: 'unknown',
      screen: 'unknown',
      userAgent: 'unknown',
      language: 'unknown',
      timezone: 'unknown',
      memoryMB: 'unknown',
      connectionType: 'unknown',
    };

    try {
      ctx.language = navigator.language || navigator.userLanguage || 'unknown';
      ctx.timezone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'unknown';
      ctx.screen = `${screen.width}x${screen.height}@${screen.pixelRatio || 1}x`;
      ctx.userAgent = (navigator.userAgent || '').slice(0, 200);

      // Cordova device info
      if (window.device) {
        ctx.platform = window.device.platform || 'unknown';
        ctx.osVersion = window.device.version || 'unknown';
        ctx.model = window.device.model || 'unknown';
        ctx.cordova = window.device.cordova || 'unknown';
      }

      // Memory (se disponivel)
      if (navigator.deviceMemory) {
        ctx.memoryMB = navigator.deviceMemory * 1024;
      }

      // Connection type
      if (navigator.connection) {
        ctx.connectionType =
          navigator.connection.type || navigator.connection.effectiveType || 'unknown';
      }
    } catch (e) {
      /* ignora */
    }

    return ctx;
  }

  // -----------------------------------------------------------------------
  // Capture
  // -----------------------------------------------------------------------

  function captureError(kind, message, detail, extra) {
    if (!_config.enabled) return Promise.resolve();

    var entry = {
      createdAt: new Date().toISOString(),
      appVersion: _config.appVersion,
      appName: _config.appName,
      kind: kind, // 'error', 'promise', 'manual', 'crash'
      message: String(message == null ? '' : message).slice(0, 500),
      detail: detail ? String(detail).slice(0, 2000) : '',
      view: window.App && window.App.state ? window.App.state.currentView : 'unknown',
      user:
        window.App && window.App.state && window.App.state.currentUser
          ? window.App.state.currentUser.username
          : null,
      sent: false,
      retries: 0,
      device: getDeviceContext(),
    };

    // Merge extra context
    if (extra && typeof extra === 'object') {
      entry.extra = extra;
    }

    return dbAdd(entry)
      .then(function () {
        // Tentar enviar imediatamente se online
        if (navigator.onLine && _config.endpoint) {
          scheduleFlush(1000);
        }
        // Manter limite de armazenamento
        trimOldEntries();
      })
      .catch(function () {
        // IndexedDB pode falhar em contextos de teste
      });
  }

  function trimOldEntries() {
    dbCount()
      .then(function (count) {
        if (count <= MAX_STORED) return;
        var toRemove = count - MAX_STORED;
        return openDB().then(function (db) {
          return new Promise(function (resolve) {
            var tx = db.transaction(STORE_NAME, 'readwrite');
            var store = tx.objectStore(STORE_NAME);
            var index = store.index('createdAt');
            var cursor = index.openCursor();
            var deleted = 0;
            cursor.onsuccess = function (event) {
              var c = event.target.result;
              if (!c || deleted >= toRemove) {
                resolve();
                return;
              }
              c.delete();
              deleted++;
              c.continue();
            };
            cursor.onerror = function () {
              resolve();
            };
          });
        });
      })
      .catch(function () {
        /* ignora */
      });
  }

  // -----------------------------------------------------------------------
  // Flush (enviar pendentes)
  // -----------------------------------------------------------------------

  function flushErrors() {
    if (!_config.endpoint || !navigator.onLine) return Promise.resolve();

    return dbGetAll().then(function (entries) {
      var unsent = entries.filter(function (e) {
        return !e.sent && e.retries < 5;
      });
      if (unsent.length === 0) return;

      var batch = unsent.slice(0, BATCH_SIZE);

      return fetch(_config.endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ errors: batch }),
        keepalive: true,
      })
        .then(function (response) {
          if (response.ok) {
            // Marcar como enviados
            return Promise.all(
              batch.map(function (e) {
                return openDB().then(function (db) {
                  return new Promise(function (resolve) {
                    var tx = db.transaction(STORE_NAME, 'readwrite');
                    var store = tx.objectStore(STORE_NAME);
                    var getReq = store.get(e.id);
                    getReq.onsuccess = function () {
                      var record = getReq.result;
                      if (record) {
                        record.sent = true;
                        store.put(record);
                      }
                      resolve();
                    };
                    getReq.onerror = function () {
                      resolve();
                    };
                  });
                });
              })
            );
          } else {
            // Incrementar retries
            return Promise.all(
              batch.map(function (e) {
                return openDB().then(function (db) {
                  return new Promise(function (resolve) {
                    var tx = db.transaction(STORE_NAME, 'readwrite');
                    var store = tx.objectStore(STORE_NAME);
                    var getReq = store.get(e.id);
                    getReq.onsuccess = function () {
                      var record = getReq.result;
                      if (record) {
                        record.retries = (record.retries || 0) + 1;
                        store.put(record);
                      }
                      resolve();
                    };
                    getReq.onerror = function () {
                      resolve();
                    };
                  });
                });
              })
            );
          }
        })
        .catch(function (e) {
          // Network error — não fazer nada, tentar no próximo flush
        });
    });
  }

  function scheduleFlush(delay) {
    if (_flushTimer) return;
    _flushTimer = setTimeout(function () {
      _flushTimer = null;
      flushErrors();
    }, delay || FLUSH_INTERVAL_MS);
  }

  // -----------------------------------------------------------------------
  // Global error handlers
  // -----------------------------------------------------------------------

  function setupGlobalHandlers() {
    if (typeof window.addEventListener !== 'function') return;

    window.addEventListener('error', function (event) {
      var msg = event.message || 'Unknown error';
      var detail = '';
      if (event.error) {
        detail = (event.error.stack || String(event.error)).slice(0, 2000);
      } else if (event.filename) {
        detail = `${event.filename}:${event.lineno}:${event.colno}`;
      }
      captureError('error', msg, detail);
    });

    window.addEventListener('unhandledrejection', function (event) {
      var reason = event.reason;
      var msg = (reason && reason.message) || String(reason || 'Unhandled promise rejection');
      var detail = reason && reason.stack ? String(reason.stack).slice(0, 2000) : '';
      captureError('promise', msg, detail);
    });

    // Online/offline flush
    window.addEventListener('online', function () {
      if (_config.endpoint) {
        scheduleFlush(FLUSH_ONLINE_DELAY);
      }
    });
  }

  // -----------------------------------------------------------------------
  // Init
  // -----------------------------------------------------------------------

  function init(options) {
    options = options || {};
    if (_initialized) return Promise.resolve();
    _initialized = true;

    if (options.endpoint !== undefined) _config.endpoint = options.endpoint;
    if (options.enabled !== undefined) _config.enabled = options.enabled;
    if (options.appVersion !== undefined) _config.appVersion = options.appVersion;

    // Ler versão do App se disponível (só se não foi passada nas options)
    if (options.appVersion === undefined) {
      if (window.App && window.App.updateConfig && window.App.updateConfig.version) {
        _config.appVersion = window.App.updateConfig.version;
      }
    }

    setupGlobalHandlers();

    // Flush periódico
    scheduleFlush(FLUSH_INTERVAL_MS);

    // Flush quando ficar online
    if (navigator.onLine && _config.endpoint) {
      scheduleFlush(FLUSH_ONLINE_DELAY);
    }

    return Promise.resolve();
  }

  // -----------------------------------------------------------------------
  // Public API
  // -----------------------------------------------------------------------

  var CrashReporter = {
    init: init,
    capture: function (message, context) {
      return captureError('manual', message, null, context);
    },
    captureError: function (kind, message, detail, extra) {
      return captureError(kind, message, detail, extra);
    },
    flush: flushErrors,
    getPending: function () {
      return dbGetAll().then(function (entries) {
        return entries.filter(function (e) {
          return !e.sent;
        });
      });
    },
    getAll: dbGetAll,
    clearPending: dbClear,
    setEnabled: function (enabled) {
      _config.enabled = enabled;
    },
    setEndpoint: function (endpoint) {
      _config.endpoint = endpoint;
    },
    get config() {
      return Object.assign({}, _config);
    },
  };

  // Compatibilidade: manter global window.CrashReporter
  if (typeof window !== 'undefined') {
    window.CrashReporter = CrashReporter;
  }
})(window);
