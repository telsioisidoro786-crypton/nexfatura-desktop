/**
 * audit.js — NexFatura — Auditoria de Acesso (v1.15)
 *
 * Registra quem acessou qual tela ou documento, quando e que ação realizou.
 * Armazena em IndexedDB (tabela audit_log) para consulta posterior.
 *
 * Uso:
 *   Audit.log({ action: 'view', viewName: 'pdv', details: {...} })
 *   Audit.log({ action: 'create', table: 'customers', recordId: 123, details: {...} })
 *   Audit.log({ action: 'update', table: 'deliveries', recordId: 456, details: { status: 'delivered' } })
 *   Audit.log({ action: 'delete', table: 'products', recordId: 789 })
 *   Audit.list({ limit: 100, userId: 5, action: 'view' }) -> Promise<Array>
 *
 * A chave mestre de criptografia NÃO é usada aqui: os logs de auditoria
 * precisam ser legíveis para fins de compliance, mesmo que os dados de negócio
 * estejam criptografados.
 */
(function (root) {
  'use strict';

  var Audit = {};
  var MAX_LOGS = 5000; // limite de registros para não lotar o IndexedDB

  // -----------------------------------------------------------------------
  // Helpers
  // -----------------------------------------------------------------------
  function nowIso() {
    return new Date().toISOString();
  }

  function currentUser() {
    if (root.App && root.App.state && root.App.state.currentUser) {
      var u = root.App.state.currentUser;
      return {
        id: u.id || null,
        username: u.username || 'desconhecido',
        role: u.role || 'desconhecido',
      };
    }
    return { id: null, username: 'sistema', role: 'sistema' };
  }

  // -----------------------------------------------------------------------
  // Registro de evento de auditoria
  // -----------------------------------------------------------------------
  /**
   * Registra um evento de auditoria.
   * @param {object} opts
   * @param {string} opts.action       - 'view' | 'create' | 'update' | 'delete' | 'convert' | 'login' | 'logout' | 'export' | 'import' | 'settings_change'
   * @param {string} [opts.viewName]   - nome da view acessada (ex.: 'pdv', 'deliveries')
   * @param {string} [opts.table]      - tabela do BD afetada (ex.: 'customers', 'sales')
   * @param {number|string} [opts.recordId] - id do registro afetado
   * @param {object} [opts.details]    - dados adicionais (serão serializados em JSON)
   */
  Audit.log = function (opts) {
    opts = opts || {};
    var action = opts.action || 'view';
    var user = currentUser();

    var entry = {
      id: null, // será preenchido pelo Dexie (++id)
      userId: user.id,
      username: user.username,
      userRole: user.role,
      action: action,
      viewName: opts.viewName || null,
      table: opts.table || null,
      recordId: opts.recordId || null,
      // v1.27.1 — cifrar detalhes sensíveis (IPs, ações) em repouso.
      details: opts.details
        ? (root.SyncCrypto && root.SyncCrypto.encrypt
            ? root.SyncCrypto.encrypt(JSON.stringify(opts.details))
            : JSON.stringify(opts.details))
        : null,
      createdAt: nowIso(),
    };

    if (!root.db || !root.db.auditLog) {
      // Sem BD disponível: grava no console como fallback
      console.warn('[Audit] BD não disponível, log não persistido:', entry);
      return Promise.resolve(null);
    }

    return root.db.auditLog.add(entry).then(function (id) {
      entry.id = id;
      // Limpeza automática: manter apenas os MAX_LOGS mais recentes
      return root.db.auditLog
        .orderBy('id')
        .toArray()
        .then(function (all) {
          if (all.length > MAX_LOGS) {
            var toDelete = all.slice(0, all.length - MAX_LOGS);
            var ids = toDelete.map(function (e) {
              return e.id;
            });
            return root.db.auditLog.bulkDelete(ids);
          }
        })
        .then(function () {
          return entry;
        });
    });
  };

  // -----------------------------------------------------------------------
  // Consultas
  // -----------------------------------------------------------------------
  /**
   * Lista logs de auditoria com filtros opcionais.
   * @param {object} opts
   * @param {number} [opts.limit=100]
   * @param {number} [opts.userId]
   * @param {string} [opts.action]
   * @param {string} [opts.table]
   * @param {string} [opts.from]  - ISO date
   * @param {string} [opts.to]    - ISO date
   * @returns {Promise<Array>}
   */
  Audit.list = function (opts) {
    opts = opts || {};
    if (!root.db || !root.db.auditLog) {
      return Promise.resolve([]);
    }

    return root.db.auditLog
      .orderBy('createdAt')
      .reverse()
      .toArray()
      .then(function (all) {
        var filtered = all.filter(function (e) {
          if (opts.userId && e.userId !== opts.userId) return false;
          if (opts.action && e.action !== opts.action) return false;
          if (opts.table && e.table !== opts.table) return false;
          if (opts.from && new Date(e.createdAt) < new Date(opts.from)) return false;
          if (opts.to && new Date(e.createdAt) > new Date(opts.to)) return false;
          return true;
        });

        if (opts.limit && opts.limit > 0) {
          filtered = filtered.slice(0, opts.limit);
        }
        // v1.27.1 — descifrar detalhes para leitura legítima.
        return filtered.map(function (e) {
          var copia = Object.assign({}, e);
          if (copia.details && root.SyncCrypto && root.SyncCrypto.isEncrypted &&
              root.SyncCrypto.isEncrypted(copia.details)) {
            var claro = root.SyncCrypto.decrypt(copia.details);
            try { copia.details = JSON.parse(claro); } catch (_) { copia.details = claro; }
          }
          return copia;
        });
      });
  };

  // -----------------------------------------------------------------------
  // Limpeza
  // -----------------------------------------------------------------------
  Audit.clear = function () {
    if (!root.db || !root.db.auditLog) return Promise.resolve();
    return root.db.auditLog.clear();
  };

  root.Audit = Audit;
  if (typeof module !== 'undefined' && module.exports) module.exports = Audit;
})(typeof window !== 'undefined' ? window : globalThis);
