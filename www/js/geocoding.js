/**
 * geocoding.js — NexFatura — Geocoding híbrido (offline + online Nominatim)
 *
 * Estratégia:
 *  - OFFLINE: usa cache em IndexedDB (tabela geocodeCache) — resultados
 *    previamente obtidos quando havia internet.
 *  - ONLINE: consulta Nominatim (OpenStreetMap) quando há conexão.
 *  - Nenhuma chave de API é necessária (Nominatim é público, requer User-Agent).
 *
 * Uso:
 *   Geocoding.configure({ enabled: true, userAgent: 'NexFaturaPDV/1.16.0' })
 *   await Geocoding.reverse(-8.8387, 13.2344)   // coordenadas → endereço
 *   await Geocoding.forward('Luanda, Angola')   // endereço → coordenadas
 *   var online = Geocoding.isOnline()
 *
 * Resultados são cacheados para uso posterior offline.
 */

(function (root) {
  'use strict';

  var Geocoding = {};
  var _config = {
    enabled: false,
    userAgent: 'NexFaturaPDV/1.16.0',
    apiBase: 'https://nominatim.openstreetmap.org',
    ttlMs: 30 * 24 * 60 * 60 * 1000, // cache válido por 30 dias
  };

  // -----------------------------------------------------------------------
  // Helpers
  // -----------------------------------------------------------------------
  function nowIso() {
    return new Date().toISOString();
  }

  function toast(msg, type) {
    if (root.App && typeof root.App.toast === 'function') root.App.toast(msg, type);
  }

  function t(key, fallback) {
    if (root.App && typeof root.App.t === 'function') {
      var v = root.App.t(key);
      if (v && v !== key) return v;
    }
    return fallback || key;
  }

  function isOnline() {
    return typeof navigator !== 'undefined' && navigator.onLine !== false;
  }

  // -----------------------------------------------------------------------
  // Configuração
  // -----------------------------------------------------------------------
  Geocoding.configure = function (opts) {
    opts = opts || {};
    if (opts.enabled != null) _config.enabled = Boolean(opts.enabled);
    if (opts.userAgent) _config.userAgent = String(opts.userAgent);

    if (root.db && root.db.settings) {
      root.db.settings
        .update(1, {
          geoEnabled: _config.enabled,
          geoUserAgent: _config.userAgent,
        })
        .catch(function () {});
    }

    return _config;
  };

  Geocoding.loadConfig = function () {
    if (!root.db || !root.db.settings) return Promise.resolve(_config);
    return root.db.settings
      .get(1)
      .then(function (s) {
        if (!s) return _config;
        _config.enabled = s.geoEnabled || false;
        _config.userAgent = s.geoUserAgent || 'NexFaturaPDV/1.16.0';
        return _config;
      })
      .catch(function () {
        return _config;
      });
  };

  // -----------------------------------------------------------------------
  // Online/offline status
  // -----------------------------------------------------------------------
  Geocoding.isOnline = function () {
    return isOnline();
  };

  // -----------------------------------------------------------------------
  // Reverse geocoding: coordenadas → endereço
  // -----------------------------------------------------------------------
  /**
   * Converte coordenadas (lat, lon) em endereço legível.
   * Tenta online (Nominatim) se houver conexão; senão, usa cache.
   * @param {number} lat
   * @param {number} lon
   * @returns {Promise<{lat, lon, displayName, address, source: 'online'|'cache'|null}>}
   */
  Geocoding.reverse = function (lat, lon) {
    lat = Number(lat);
    lon = Number(lon);
    if (!root.db || !root.db.geocodeCache) {
      return Promise.reject(new Error('Base de dados não disponível.'));
    }

    var key = 'rev:' + lat.toFixed(6) + ',' + lon.toFixed(6);

    // 1. Tenta online primeiro se habilitado e houver conexão
    if (_config.enabled && isOnline()) {
      return fetch(
        _config.apiBase +
          '/reverse?format=jsonv2&lat=' +
          encodeURIComponent(lat) +
          '&lon=' +
          encodeURIComponent(lon) +
          '&zoom=18&accept-language=pt-AO,pt,en',
        {
          headers: { 'User-Agent': _config.userAgent },
          cache: 'no-cache',
        }
      )
        .then(function (resp) {
          if (!resp.ok) throw new Error('Nominatim retornou ' + resp.status);
          return resp.json();
        })
        .then(function (data) {
          var result = {
            lat: lat,
            lon: lon,
            displayName: data.display_name || null,
            address: data.address || null,
            source: 'online',
          };
          // Salva no cache para uso offline futuro
          root.db.geocodeCache
            .put({
              key: key,
              lat: lat,
              lon: lon,
              displayName: result.displayName,
              fetchedAt: nowIso(),
            })
            .catch(function () {});
          toast(t('geo.address_found', 'Endereço encontrado (online).'), 'success');
          return result;
        })
        .catch(function (err) {
          console.warn('[Geocoding] Falha online, tentando cache:', err && err.message);
          // Fallback para cache
          return root.db.geocodeCache
            .get(key)
            .then(function (row) {
              if (!row) return null;
              return {
                lat: row.lat,
                lon: row.lon,
                displayName: row.displayName,
                address: null,
                source: 'cache',
                stale: true,
              };
            });
        });
    }

    // 2. Sem conexão ou desabilitado: usa cache
    return root.db.geocodeCache
      .get(key)
      .then(function (row) {
        if (!row) return null;
        return {
          lat: row.lat,
          lon: row.lon,
          displayName: row.displayName,
          address: null,
          source: 'cache',
        };
      });
  };

  // -----------------------------------------------------------------------
  // Forward geocoding: endereço → coordenadas
  // -----------------------------------------------------------------------
  /**
   * Converte um endereço/texto livre em coordenadas.
   * Tenta online (Nominatim) se houver conexão; senão, usa cache.
   * @param {string} query
   * @returns {Promise<{lat, lon, displayName, address, source}[]>}
   */
  Geocoding.forward = function (query) {
    query = String(query).trim();
    if (!query) return Promise.resolve([]);
    if (!root.db || !root.db.geocodeCache) {
      return Promise.reject(new Error('Base de dados não disponível.'));
    }

    var key = 'fwd:' + query.toLowerCase();

    if (_config.enabled && isOnline()) {
      return fetch(
        _config.apiBase +
          '/search?format=jsonv2&q=' +
          encodeURIComponent(query) +
          '&limit=5&accept-language=pt-AO,pt,en',
        {
          headers: { 'User-Agent': _config.userAgent },
          cache: 'no-cache',
        }
      )
        .then(function (resp) {
          if (!resp.ok) throw new Error('Nominatim retornou ' + resp.status);
          return resp.json();
        })
        .then(function (data) {
          var results = (data || []).map(function (item) {
            var r = {
              lat: Number(item.lat),
              lon: Number(item.lon),
              displayName: item.display_name || null,
              address: item.address || null,
              source: 'online',
            };
            // Salva cada resultado no cache
            var k = key + ':' + item.lat + ',' + item.lon;
            root.db.geocodeCache
              .put({
                key: k,
                lat: r.lat,
                lon: r.lon,
                displayName: r.displayName,
                fetchedAt: nowIso(),
              })
              .catch(function () {});
            return r;
          });
          toast(t('geo.addresses_found', 'Endereços encontrados (online).'), 'success');
          return results;
        })
        .catch(function (err) {
          console.warn('[Geocoding] Falha online, tentando cache:', err && err.message);
          return root.db.geocodeCache
            .where('key')
            .aboveOrEqual(key)
            .belowOrEqual(key + '\uffff')
            .toArray()
            .then(function (rows) {
              return rows.map(function (row) {
                return {
                  lat: row.lat,
                  lon: row.lon,
                  displayName: row.displayName,
                  address: null,
                  source: 'cache',
                  stale: true,
                };
              });
            });
        });
    }

    // Sem conexão: busca no cache por prefixo
    return root.db.geocodeCache
      .where('key')
      .aboveOrEqual(key)
      .belowOrEqual(key + '\uffff')
      .toArray()
      .then(function (rows) {
        return rows.map(function (row) {
          return {
            lat: row.lat,
            lon: row.lon,
            displayName: row.displayName,
            address: null,
            source: 'cache',
          };
        });
      });
  };

  // -----------------------------------------------------------------------
  // Limpeza de cache expirado
  // -----------------------------------------------------------------------
  Geocoding.cleanupExpired = function () {
    if (!root.db || !root.db.geocodeCache) return Promise.resolve(0);
    var cutoff = new Date(Date.now() - _config.ttlMs).toISOString();
    return root.db.geocodeCache
      .where('fetchedAt')
      .below(cutoff)
      .delete();
  };

  // Export
  root.Geocoding = Geocoding;
})(window);
