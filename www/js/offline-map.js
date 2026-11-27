/**
 * offline-map.js — NexFatura (Mini-PDV Offline) — v5.3
 * Mapa embutido baseado em Leaflet (biblioteca local, sem CDN) com cache de
 * tiles em IndexedDB para funcionamento offline:
 *  - Cada tile visto com internet fica guardado na base NexFaturaTilesDB;
 *  - Sem internet, os tiles já visitados são servidos da cache;
 *  - Tiles nunca vistos mostram um padrão neutro (sem quebrar o mapa).
 *
 * v1.13 — Lazy-loading do Leaflet: biblioteca carregada sob demanda
 * API pública:
 *   await OfflineMap.load() // Carrega Leaflet sob demanda
 *   var m = await OfflineMap.create(elementoHtml)
 *   m.addPin(lat, lng, estado, rótulo, aoTocar)
 *   m.fitToPins() / m.focus(lat, lng, zoom) / m.invalidateSize()
 *   m.pinCount / m.destroy()
 * Pins são desenhados com CSS (divIcon) — não precisa de imagens.
 */
(function (window) {
  'use strict';

  var OfflineMap = {};

  var HAS_L = false; // Será true após load()
  var leafletPromise = null;
  var DB_NAME = 'NexFaturaTilesDB';
  var STORE = 'tiles';
  var DB_VERSION = 2; // v1.7.1 (Sprint 3): registos {key, at, blob} + índice «at» p/ eviction
  var TILE_URL = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
  var FALLBACK_VIEW = [-8.8368, 13.2344]; // Luanda — vista por omissão
  var FALLBACK_ZOOM = 11;

  // v1.7.1 — teto de tiles: ~600 × 10-40 KB ≈ 6-24 MB no pior caso.
  // Sem teto, a cache crescia sem fim e o Android podia EVICTAR a
  // MiniPDVDB (vendas!) num aparelho cheio — cache não pode competir
  // com dados de negócio por espaço.
  var MAX_TILES = 600;

  // -----------------------------------------------------------------------
  // Cache de tiles em IndexedDB
  // -----------------------------------------------------------------------
  var cacheDb = null;
  var persistRequested = false;

  /** v1.7.1 — pede armazenamento persistente (best-effort): sem isto,
   *  o navegador trata tudo como «evictável» sob pressão de espaço. */
  function requestPersistentStorage() {
    if (persistRequested) return;
    persistRequested = true;
    try {
      if (navigator.storage && typeof navigator.storage.persist === 'function') {
        navigator.storage.persist().catch(function () {
          /* best-effort */
        });
      }
    } catch (e) {
      /* ambientes sem storage API */
    }
  }

  function openCache() {
    if (cacheDb) return Promise.resolve(cacheDb);
    return new Promise(function (resolve) {
      if (!window.indexedDB) {
        resolve(null);
        return;
      }
      try {
        var req = window.indexedDB.open(DB_NAME, DB_VERSION);
        req.onupgradeneeded = function (e) {
          var db = e.target.result;
          // v1 → v2: a forma dos registos mudou (blob solto → {key, at, blob}).
          // É CACHE — descartar é seguro e mais simples que migrar.
          if (e.oldVersion < 2 && db.objectStoreNames.contains(STORE)) {
            db.deleteObjectStore(STORE);
          }
          var store = db.createObjectStore(STORE, { keyPath: 'key' });
          store.createIndex('at', 'at');
        };
        req.onsuccess = function (e) {
          cacheDb = e.target.result;
          requestPersistentStorage();
          resolve(cacheDb);
        };
        req.onerror = function () {
          resolve(null);
        };
      } catch (e) {
        resolve(null);
      }
    });
  }

  function tileGet(key) {
    return openCache().then(function (db) {
      if (!db) return null;
      return new Promise(function (resolve) {
        try {
          var tx = db.transaction(STORE, 'readonly');
          var req = tx.objectStore(STORE).get(key);
          req.onsuccess = function () {
            var rec = req.result;
            resolve(rec ? rec.blob : null);
          };
          req.onerror = function () {
            resolve(null);
          };
        } catch (e) {
          resolve(null);
        }
      });
    });
  }

  function tilePut(key, blob) {
    return openCache().then(function (db) {
      if (!db || !blob) return;
      try {
        var tx = db.transaction(STORE, 'readwrite');
        tx.objectStore(STORE).put({ key: key, at: Date.now(), blob: blob });
      } catch (e) {
        /* cache é best-effort */
      }
      // Eviction fire-and-forget: nunca bloqueia nem rebenta a renderização.
      evictIfNeeded(db);
    });
  }

  /** v1.7.1 — Remove tiles mais antigos se exceder MAX_TILES.
   *  Executa de forma assíncrona sem bloquear a thread principal. */
  function evictIfNeeded(db) {
    if (!db) return;
    try {
      var tx = db.transaction(STORE, 'readwrite');
      var store = tx.objectStore(STORE);
      var countReq = store.count();
      countReq.onsuccess = function () {
        var total = countReq.result;
        if (total <= MAX_TILES) return;
        var excess = total - MAX_TILES;
        // Usa índice 'at' para apagar os mais antigos primeiro
        var idx = store.index('at');
        var cursorReq = idx.openCursor();
        var deleted = 0;
        cursorReq.onsuccess = function (e) {
          var cursor = e.target.result;
          if (cursor && deleted < excess) {
            cursor.delete();
            deleted++;
            cursor.continue();
          }
        };
      };
    } catch (e) {
      // Cache é best-effort — falhar silenciosamente
    }
  }

  // -----------------------------------------------------------------------
  // Lazy-load Leaflet
  // -----------------------------------------------------------------------
  /** Carrega Leaflet sob demanda. Retorna Promise que resolve quando L estiver disponível. */
  OfflineMap.load = function () {
    if (HAS_L) return Promise.resolve(window.L);
    if (leafletPromise) return leafletPromise;

    leafletPromise = new Promise(function (resolve, reject) {
      // Verificar se já foi carregado via script tag
      if (window.L) {
        HAS_L = true;
        resolve(window.L);
        return;
      }

      // Carregar CSS primeiro
      if (!document.querySelector('link[href="lib/leaflet/leaflet.css"]')) {
        var link = document.createElement('link');
        link.rel = 'stylesheet';
        link.href = 'lib/leaflet/leaflet.css';
        document.head.appendChild(link);
      }

      // Carregar script via tag script (mais robusto que dynamic import em Cordova)
      var script = document.createElement('script');
      script.src = 'lib/leaflet/leaflet.js';
      script.async = true;

      script.onload = function () {
        HAS_L = true;
        leafletPromise = null;
        resolve(window.L);
      };

      script.onerror = function (err) {
        console.error('Falha ao carregar Leaflet:', err);
        HAS_L = false;
        leafletPromise = null;
        reject(new Error('Não foi possível carregar Leaflet'));
      };

      document.head.appendChild(script);
    });

    return leafletPromise;
  };

  /** v1.7.1 — atribui o blob ao <img> e REVOGA o objectURL depois:
   *  antes cada tile visto criava um URL que vivia para sempre na
   *  memória da WebView (leak acumulado em dias de uso intenso). */
  function setTileImage(img, blob, done) {
    var url = URL.createObjectURL(blob);
    img.onload = function () {
      URL.revokeObjectURL(url);
      done(null, img);
    };
    img.onerror = function () {
      URL.revokeObjectURL(url);
      done(new Error('tile inválido'), img);
    };
    img.src = url;
  }

  /** TileLayer com cache: 1º tenta a cache, depois a rede (e guarda). */
  function registerOfflineTileLayer() {
    if (!HAS_L || window.L.TileLayer.Offline) return;

    window.L.TileLayer.Offline = window.L.TileLayer.extend({
      createTile: function (coords, done) {
        var layer = this;
        var tile = document.createElement('img');
        tile.alt = '';

        var key = this._tileCoordsToKey(coords);

        tileGet(key).then(function (blob) {
          if (blob) {
            // Cache hit — funciona 100% offline (objectURL revogado no load).
            setTileImage(tile, blob, function (err) {
              setTimeout(function () {
                done(err, tile);
              }, 0);
            });
            return;
          }
          // Cache miss — tenta rede; se conseguir, guarda para a próxima.
          fetch(layer.getTileUrl(coords))
            .then(function (resp) {
              if (!resp.ok) throw new Error(`tile http ${resp.status}`);
              return resp.blob();
            })
            .then(function (b) {
              tilePut(key, b);
              setTileImage(tile, b, done);
            })
            .catch(function () {
              // Offline e sem cache — tile transparente; o CSS mostra padrão de grelha.
              tile.src =
                'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
              done(new Error('tile indisponível'), tile);
            });
        });

        return tile;
      },
    });

    window.L.tileLayer.offline = function (url, opts) {
      opts = opts || {};
      opts.url = url; // guardado para clareza; getTileUrl usa template própria
      return new window.L.TileLayer.Offline(url, opts);
    };
  }

  // -----------------------------------------------------------------------
  // Pins por estado (CSS puro, sem imagens)
  // -----------------------------------------------------------------------
  var PIN_CLASS_BY_STATUS = {
    pending: 'delivery-pin-pending',
    enroute: 'delivery-pin-enroute',
    delivered: 'delivery-pin-delivered',
    failed: 'delivery-pin-failed',
  };

  function makePinIcon(status) {
    var cls = PIN_CLASS_BY_STATUS[status] || PIN_CLASS_BY_STATUS.pending;
    return window.L.divIcon({
      className: '',
      html: `<span class="delivery-pin ${cls}"></span>`,
      iconSize: [22, 22],
      iconAnchor: [11, 11],
    });
  }

  // -----------------------------------------------------------------------
  // Criação do mapa
  // -----------------------------------------------------------------------
  /** Cria instância do mapa. Carrega Leaflet automaticamente se necessário. */
  OfflineMap.create = function (el) {
    if (!el) {
      console.warn('OfflineMap: elemento inválido.');
      return Promise.resolve(null);
    }

    // Carregar Leaflet sob demanda
    return OfflineMap.load()
      .then(function () {
        registerOfflineTileLayer();

        var map = window.L.map(el, {
          zoomControl: true,
          attributionControl: true,
          tap: true,
        }).setView(FALLBACK_VIEW, FALLBACK_ZOOM);

        window.L.tileLayer
          .offline(TILE_URL, {
            maxZoom: 18,
            attribution: '&copy; OpenStreetMap',
          })
          .addTo(map);

        var pins = [];
        var inst = {
          map: map,

          addPin: function (lat, lng, status, label, onTap) {
            if (typeof lat !== 'number' || typeof lng !== 'number') return;
            var marker = window.L.marker([lat, lng], { icon: makePinIcon(status) }).addTo(map);
            if (label) marker.bindTooltip(label, { direction: 'top', offset: [0, -10] });
            if (onTap)
              marker.on('click', function () {
                onTap();
              });
            pins.push(marker);
          },

          clearPins: function () {
            pins.forEach(function (m) {
              map.removeLayer(m);
            });
            pins = [];
          },

          fitToPins: function () {
            if (pins.length === 0) {
              map.setView(FALLBACK_VIEW, FALLBACK_ZOOM);
              return;
            }
            if (pins.length === 1) {
              map.setView(pins[0].getLatLng(), 15);
              return;
            }
            map.fitBounds(
              window.L.latLngBounds(
                pins.map(function (m) {
                  return m.getLatLng();
                })
              ).pad(0.3)
            );
          },

          focus: function (lat, lng, zoom) {
            map.setView([lat, lng], zoom || 16);
          },

          invalidateSize: function () {
            setTimeout(function () {
              map.invalidateSize();
            }, 60);
          },

          get pinCount() {
            return pins.length;
          },
          countPins: function () {
            return pins.length;
          },

          destroy: function () {
            pins = [];
            map.remove();
          },
        };

        return inst;
      })
      .catch(function (err) {
        console.error('Falha ao criar mapa:', err);
        return null;
      });
  };

  window.OfflineMap = OfflineMap;
})(window);
