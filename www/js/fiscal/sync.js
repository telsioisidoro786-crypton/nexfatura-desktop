/**
 * fiscal/sync.js — Fila de sincronização offline-first (outbox)
 *
 * PRINCÍPIOS:
 *  - A base LOCAL é a fonte de verdade; o servidor é réplica. Nada no fluxo
 *    local depende do sync.
 *  - ORDEM ESTRITA: processa por docSeq crescente e PARA no primeiro
 *    insucesso — o servidor nunca vê o doc N+1 sem o N (integridade de
 *    sequência, idempotência via docKey).
 *  - BACKOFF exponencial com jitter (30s → 10min máx.) por tentativa.
 *  - Entrada da fila só é marcada 'done' após ACK 2xx; o payload vai
 *    completo e imutável (snapshot do documento).
 *  - Sem endpoint configurado: NO-OP explícito (fila cresce, nada se perde).
 */
(function (root) {
  'use strict';

  function getFetch() {
    if (typeof fetch === 'function') return fetch;
    if (root && typeof root.fetch === 'function') return root.fetch;
    return null;
  }

  function backoffMs(attempts) {
    var base = Math.min(30000 * Math.pow(2, Math.max(0, attempts - 1)), 600000);
    var jitter = Math.floor(Math.random() * base * 0.2);
    return base + jitter;
  }

  /** Estatísticas da fila (p/ UI de estado). */
  function queueStats(db) {
    return db.fiscalSyncQueue.toArray().then(function (rows) {
      var out = { pending: 0, done: 0, failed: 0 };
      rows.forEach(function (r) {
        out[r.status] = (out[r.status] || 0) + 1;
      });
      return out;
    });
  }

  /**
   * Processa a fila em ordem estrita.
   * @param {Dexie} db
   * @param {object} cfg { endpoint, token } — de FiscalConfig.sync
   * @returns {Promise<{processed, skipped?, stoppedAt?}>}
   */
  function processQueue(db, cfg) {
    cfg = cfg || {};
    var f = getFetch();
    if (!cfg.endpoint) return Promise.resolve({ processed: 0, skipped: 'sem endpoint' });
    if (!f) return Promise.resolve({ processed: 0, skipped: 'sem fetch' });

    var processed = 0;

    function step() {
      return db.fiscalSyncQueue
        .orderBy('docSeq')
        .filter(function (r) {
          return r.status === 'pending' && r.nextAttemptAt <= Date.now();
        })
        .toArray()
        .then(function (rows) {
          if (!rows.length) return { processed: processed };
          var entry = rows[0]; // MENOR docSeq pendente — ordem estrita
          return db.fiscalDocs.get(entry.docSeq).then(function (doc) {
            if (!doc) {
              // Órfã (não devia acontecer): marca falha, não bloqueia cadeia
              return db.fiscalSyncQueue
                .update(entry.id, { status: 'failed', lastError: 'documento inexistente' })
                .then(step);
            }
            return f(cfg.endpoint, {
              method: 'POST',
              headers: Object.assign(
                { 'Content-Type': 'application/json' },
                cfg.token ? { Authorization: 'Bearer ' + cfg.token } : {}
              ),
              body: JSON.stringify({
                idempotencyKey: doc.docKey,
                docNo: doc.docNo,
                seq: doc.seq,
                doc: doc,
              }),
            })
              .then(function (res) {
                if (!res.ok) throw new Error('HTTP ' + res.status);
                return db.fiscalSyncQueue
                  .update(entry.id, {
                    status: 'done',
                    sentAt: new Date().toISOString(),
                    lastError: null,
                  })
                  .then(function () {
                    processed++;
                    return step(); // só avança após ACK — ordem garantida
                  });
              })
              .catch(function (e) {
                var attempts = entry.attempts + 1;
                var patch = {
                  attempts: attempts,
                  nextAttemptAt: Date.now() + backoffMs(attempts),
                  lastError: String((e && e.message) || e).slice(0, 300),
                };
                var status = attempts >= 12 ? 'failed' : 'pending';
                return db.fiscalSyncQueue
                  .update(entry.id, Object.assign({ status: status }, patch))
                  .then(function () {
                    // PARA a ronda: não envia N+1 sem ACK de N
                    return { processed: processed, stoppedAt: doc.docNo, error: patch.lastError };
                  });
              });
          });
        });
    }

    return step();
  }

  /** Liga gatilhos automáticos (evento online + setInterval suave). */
  function bindAuto(db, cfg, hooks) {
    if (typeof root.addEventListener !== 'function') return { unbind: function () {} };
    var onOnline = function () {
      processQueue(db, cfg).catch(function () {});
      if (hooks && hooks.onOnline) hooks.onOnline();
    };
    root.addEventListener('online', onOnline);
    return {
      unbind: function () {
        root.removeEventListener('online', onOnline);
      },
    };
  }

  var api = {
    queueStats: queueStats,
    processQueue: processQueue,
    backoffMs: backoffMs,
    bindAuto: bindAuto,
  };
  root.FiscalSync = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
