/**
 * fx.js — NexFatura — Módulo de câmbio (Frankfurter API)
 *
 * O app é 100% offline por padrão. Este módulo só consulta a API Frankfurter
 * quando há conexão com a internet. As taxas são cacheadas em IndexedDB
 * (tabela fxRates) para uso offline.
 *
 * Frankfurter: https://frankfurter.dev — sem chave de API, sem cadastro,
 * 219 moedas (inclui AOA — Kwanza Angolano), atualização diária, dados desde 1948.
 *
 * Uso:
 *   Fx.configure({ base: 'AOA', targets: ['USD', 'EUR'], enabled: true })
 *   await Fx.refreshRates()           // busca taxas da API (só se online)
 *   var usd = Fx.convert(5000, 'AOA', 'USD')  // usa cache se offline
 *   var rate = Fx.getRate('AOA', 'USD')
 *
 * Todos os valores monetários internos continuam em cêntimos inteiros (AOA).
 * Este módulo serve apenas para conversão de exibição/relatório.
 */

(function (root) {
  'use strict';

  var Fx = {};
  var _config = {
    enabled: false,        // desligado por padrão; ativar nas Definições
    base: 'AOA',           // moeda base do app (Kwanza Angolano)
    targets: ['USD', 'EUR'], // moedas para conversão
    ttlMs: 24 * 60 * 60 * 1000, // cache válido por 24h
    apiBase: 'https://api.frankfurter.dev', // endpoint público, sem chave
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
  /**
   * Configura o módulo de câmbio.
   * @param {object} opts { enabled, base, targets, ttlMs }
   */
  Fx.configure = function (opts) {
    opts = opts || {};
    if (opts.enabled != null) _config.enabled = Boolean(opts.enabled);
    if (opts.base) _config.base = String(opts.base).toUpperCase();
    if (opts.targets) _config.targets = opts.targets.map(function (t) { return String(t).toUpperCase(); });
    if (opts.ttlMs) _config.ttlMs = Number(opts.ttlMs);

    if (root.db && root.db.settings) {
      root.db.settings
        .update(1, {
          fxEnabled: _config.enabled,
          fxBase: _config.base,
          fxTargets: JSON.stringify(_config.targets),
        })
        .catch(function () {});
    }

    return _config;
  };

  /**
   * Carrega configurações salvas no IndexedDB.
   */
  Fx.loadConfig = function () {
    if (!root.db || !root.db.settings) return Promise.resolve(_config);
    return root.db.settings
      .get(1)
      .then(function (s) {
        if (!s) return _config;
        _config.enabled = s.fxEnabled || false;
        _config.base = s.fxBase || 'AOA';
        _config.targets = s.fxTargets ? JSON.parse(s.fxTargets) : ['USD', 'EUR'];
        return _config;
      })
      .catch(function () {
        return _config;
      });
  };

  // -----------------------------------------------------------------------
  // Taxas de câmbio
  // -----------------------------------------------------------------------
  /**
   * Busca taxas de câmbio da API Frankfurter para todas as targets.
   * Só funciona se houver conexão. Se falhar, mantém o cache existente.
   * @returns {Promise<{updated: number, skipped: number}>}
   */
  Fx.refreshRates = function () {
    if (!_config.enabled) {
      return Promise.resolve({ updated: 0, skipped: 1, reason: 'disabled' });
    }
    if (!isOnline()) {
      return Promise.resolve({ updated: 0, skipped: 1, reason: 'offline' });
    }
    if (!root.db || !root.db.fxRates) {
      return Promise.reject(new Error('Base de dados não disponível.'));
    }

    var symbols = _config.targets.join(',');
    var url = _config.apiBase + '/latest?from=' + _config.base + '&to=' + symbols;

    return fetch(url, { cache: 'no-cache' })
      .then(function (resp) {
        if (!resp.ok) throw new Error('Frankfurter retornou ' + resp.status);
        return resp.json();
      })
      .then(function (data) {
        var fetchedAt = data.date || nowIso();
        var rates = data.rates || {};
        var updated = 0;

        var puts = _config.targets.map(function (target) {
          var rate = rates[target];
          if (rate == null) return Promise.resolve();
          var pair = _config.base + '→' + target;
          return root.db.fxRates
            .put({ pair: pair, base: _config.base, target: target, rate: rate, fetchedAt: fetchedAt })
            .then(function () { updated++; });
        });

        return Promise.all(puts).then(function () {
          return { updated: updated, skipped: _config.targets.length - updated };
        });
      })
      .catch(function (err) {
        console.warn('[Fx] Falha ao buscar taxas (usando cache):', err && err.message);
        toast(t('fx.refresh_failed', 'Não foi possível atualizar taxas de câmbio. Usando cache.'), 'warning');
        return { updated: 0, skipped: _config.targets.length, reason: 'error:' + (err && err.message) };
      });
  };

  /**
   * Obtém a taxa de câmbio cacheada para um par (base → target).
   * Retorna null se não houver cache.
   * @param {string} from
   * @param {string} to
   * @returns {Promise<{rate: number|null, fetchedAt: string|null}>}
   */
  Fx.getRate = function (from, to) {
    from = String(from).toUpperCase();
    to = String(to).toUpperCase();
    if (!root.db || !root.db.fxRates) return Promise.resolve({ rate: null, fetchedAt: null });

    var pair = from + '→' + to;
    return root.db.fxRates
      .get(pair)
      .then(function (row) {
        if (!row) return { rate: null, fetchedAt: null };
        var stale = false;
        if (row.fetchedAt) {
          var age = Date.now() - new Date(row.fetchedAt).getTime();
          stale = age > _config.ttlMs;
        }
        return {
          rate: stale ? null : row.rate,
          fetchedAt: row.fetchedAt,
          stale: stale,
        };
      })
      .catch(function () {
        return { rate: null, fetchedAt: null };
      });
  };

  /**
   * Converte um valor de uma moeda para outra usando taxa cacheada.
   * Se não houver taxa, retorna null.
   * @param {number} amount
   * @param {string} from
   * @param {string} to
   * @returns {Promise<{result: number|null, rate: number|null}>}
   */
  Fx.convert = function (amount, from, to) {
    from = String(from).toUpperCase();
    to = String(to).toUpperCase();
    if (from === to) return Promise.resolve({ result: amount, rate: 1 });

    return Fx.getRate(from, to).then(function (info) {
      if (info.rate == null) return { result: null, rate: null };
      return { result: amount * info.rate, rate: info.rate };
    });
  };

  /**
   * Verifica se as taxas cacheadas estão desatualizadas (expiradas).
   */
  Fx.isStale = function () {
    if (!root.db || !root.db.fxRates) return true;
    var now = Date.now();
    return root.db.fxRates
      .toArray()
      .then(function (rows) {
        if (rows.length === 0) return true;
        var oldest = Math.min.apply(null, rows.map(function (r) { return new Date(r.fetchedAt).getTime(); }));
        return now - oldest > _config.ttlMs;
      })
      .catch(function () { return true; });
  };

  // -----------------------------------------------------------------------
  // Auto-refresh ao ficar online
  // -----------------------------------------------------------------------
  Fx._onlineHandler = null;

  /**
   * Liga o refresh automático de taxas quando o dispositivo fica online.
   */
  Fx.enableOnlineRefresh = function () {
    if (Fx._onlineHandler) return;
    Fx._onlineHandler = function () {
      // Pequeno atraso para garantir que a conexão está estável
      setTimeout(function () { Fx.refreshRates().catch(function () {}); }, 3000);
    };
    if (typeof window !== 'undefined') {
      window.addEventListener('online', Fx._onlineHandler);
    }
  };

  Fx.disableOnlineRefresh = function () {
    if (Fx._onlineHandler && typeof window !== 'undefined') {
      window.removeEventListener('online', Fx._onlineHandler);
      Fx._onlineHandler = null;
    }
  };

  // Export
  root.Fx = Fx;
})(window);
