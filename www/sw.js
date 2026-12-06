/**
 * sw.js — Service Worker do NexFatura
 *
 * Estratégia de cache:
 *   • STATIC (HTML, CSS, JS, imagens, fontes, JSON, vendors) → Cache First
 *   • NAVEGAÇÃO → Network First com fallback para cache
 *   • DADOS (IndexedDB) → Sempre local (não afeta SW)
 *
 * Versão do cache: incrementar a cada deploy para forçar atualização.
 * O SW limpa caches antigos automaticamente.
 * NOTA: CACHE_VERSION é injetada no build via rollup (ver scripts/bundle.mjs).
 */
(function () {
  'use strict';

  var CACHE_VERSION = 'nexfatura-v1.25.1';
  var CACHE_STATIC = CACHE_VERSION + ':static';
  var CACHE_NAV = CACHE_VERSION + ':navigation';

  // Assets a pré-cachear no install
  // IMPORTANTE: paths relativos à raiz do scope do SW (www/)
  var PRECACHE_ASSETS = [
    '/',
    '/index.html',
    '/manifest.json',
    '/css/app.css',
    '/js/app.js',
    '/js/db.js',
    '/js/security.js',
    '/js/i18n.js',
    '/js/pdv.js',
    '/js/pdv-core.js',
    '/js/products.js',
    '/js/customers.js',
    '/js/deliveries.js',
    '/js/reports.js',
    '/js/settings.js',
    '/js/printer.js',
    '/js/print-queue.js',
    '/js/pdf.js',
    '/js/crash-reporter.js',
    '/js/offline-map.js',
    '/i18n/pt-AO.json',
    '/i18n/en.json',
    '/i18n/fr.json',
    '/i18n/es.json',
    '/img/icon.png',
    '/img/logo.png',
    '/img/logo.svg',
    // Vendors (grandes — críticos para funcionamento offline)
    '/js/vendor/dexie.min.js',
    '/js/vendor/zxing.min.js',
    '/js/JsBarcode.all.min.js',
    '/lib/leaflet/leaflet.js',
    '/lib/leaflet/leaflet.css',
  ];

  // -----------------------------------------------------------------------
  // INSTALL — Pré-cache de assets estáticos
  // -----------------------------------------------------------------------
  self.addEventListener('install', function (event) {
    event.waitUntil(
      caches
        .open(CACHE_STATIC)
        .then(function (cache) {
          return cache.addAll(PRECACHE_ASSETS).catch(function (err) {
            // Não bloqueia o SW por erro em asset individual
            console.warn('[SW] Erro ao pré-cachear:', err);
            return Promise.resolve();
          });
        })
        .then(function () {
          // Força o SW a tornar-se ativo imediatamente
          return self.skipWaiting();
        })
    );
  });

  // -----------------------------------------------------------------------
  // ACTIVATE — Limpa caches antigos
  // -----------------------------------------------------------------------
  self.addEventListener('activate', function (event) {
    event.waitUntil(
      caches
        .keys()
        .then(function (keys) {
          return Promise.all(
            keys
              .filter(function (key) {
                // Remove caches que não começam com a versão atual
                return key.indexOf(CACHE_VERSION) !== 0;
              })
              .map(function (key) {
                return caches.delete(key);
              })
          );
        })
        .then(function () {
          // Assume controle de todas as abas abertas
          return self.clients.claim();
        })
    );
  });

  // -----------------------------------------------------------------------
  // FETCH — Intercepta requests
  // -----------------------------------------------------------------------
  self.addEventListener('fetch', function (event) {
    var url = new URL(event.request.url);

    // Apenas intercepta requests GET
    if (event.request.method !== 'GET') return;

    // Navegação: Network First com fallback para cache
    if (event.request.mode === 'navigate') {
      event.respondWith(
        fetch(event.request)
          .then(function (response) {
            // Atualiza cache de navegação em background
            var responseClone = response.clone();
            caches.open(CACHE_NAV).then(function (cache) {
              cache.put(event.request, responseClone);
            });
            return response;
          })
          .catch(function () {
            return caches.match('/index.html');
          })
      );
      return;
    }

    // Assets estáticos: Stale-While-Revalidate
    // Serve do cache imediatamente, atualiza em background
    event.respondWith(
      caches.match(event.request).then(function (cached) {
        var fetchPromise = fetch(event.request)
          .then(function (response) {
            // Não cacheia respostas de erro
            if (!response || response.status !== 200) return response;

            // Só cacheia assets do mesmo domínio
            if (url.origin !== self.location.origin) return response;

            // Clona e cacheia (atualização em background)
            var responseClone = response.clone();
            caches.open(CACHE_STATIC).then(function (cache) {
              cache.put(event.request, responseClone);
            });

            return response;
          })
          .catch(function () {
            // Offline: se não temos cache, retorna 503
            return cached || new Response('', { status: 503, statusText: 'Offline' });
          });

        // Retorna cache imediatamente se existe, senão espera fetch
        return cached || fetchPromise;
      })
    );
  });

  // -----------------------------------------------------------------------
  // MENSAGENS — Comunicação com a app
  // -----------------------------------------------------------------------
  self.addEventListener('message', function (event) {
    if (event.data === 'skipWaiting') {
      self.skipWaiting();
    }
  });
})();
