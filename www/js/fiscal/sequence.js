/**
 * fiscal/sequence.js — Numeração cronológica estrita por série/ano (AGT)
 *
 * Formato legal do docNo: "FT 2026/1", "NC 2026/2", …
 * A alocação em si vive DENTRO da transação do store (issue), de modo que
 * contador e documento abortam JUNTOS: crash ⇒ sem gap, sem duplicado.
 *
 * API (pura + helpers Dexie):
 *   FiscalSequence.counterKey(type, series, year) → "FT|A|2026"
 *   FiscalSequence.docKey(type, series, year, n)  → "FT|A|2026|7" (PK única)
 *   FiscalSequence.docNo(type, year, n)           → "FT 2026/7"
 *   FiscalSequence.nextIn(db, type, series, year) → int — CHAMAR DENTRO da tx
 *   FiscalSequence.peek(db, type, series, year)   → último n (fora de tx, leitura)
 */
(function (root) {
  'use strict';

  function counterKey(type, series, year) {
    return type + '|' + series + '|' + year;
  }

  function docKey(type, series, year, n) {
    return counterKey(type, series, year) + '|' + n;
  }

  function docNo(type, year, n) {
    return type + ' ' + year + '/' + n;
  }

  /**
   * Incrementa o contador da série DEVOLVENDO o próximo número.
   * PRECISA correr dentro de db.transaction('rw', …fiscalCounters…):
   * todas as operações Dexie da função juntam-se à tx do chamador, e um
   * throw a montante reverte o incremento (zero gaps).
   */
  // v1.20 — cache do próximo número global por série (preenchido por
  // FiscalSequence.prefetch()). Dentro da transação Dexie não se pode fazer
  // fetch, por isso o número já vem reservado em memória.
  var _globais = {};

  function nextIn(db, type, series, year) {
    var key = counterKey(type, series, year);
    var escopo = series + '|' + year;
    var globalN = _globais[escopo];
    if (globalN != null) {
      delete _globais[escopo];
      return db.fiscalCounters
        .put({ key: key, last: globalN, type: type, series: series, year: year })
        .then(function () { return globalN; });
    }
    return db.fiscalCounters.get(key).then(function (row) {
      var n = (row && row.last ? row.last : 0) + 1;
      return db.fiscalCounters
        .put({ key: key, last: n, type: type, series: series, year: year })
        .then(function () {
          return n;
        });
    });
  }

  /** Chamado fora da transação (no boot/online) para reservar números fiscais globais. */
  function prefetch(type, series, year) {
    var escopo = series + '|' + year;
    if (_globais[escopo] != null) return Promise.resolve(_globais[escopo]);
    if (typeof root.Sequence === 'undefined' || !root.Sequence.next) return Promise.resolve(null);
    return root.Sequence.next('fiscal', escopo).then(function (n) {
      if (n != null) _globais[escopo] = n;
      return n;
    });
  }

  function peek(db, type, series, year) {
    return db.fiscalCounters.get(counterKey(type, series, year)).then(function (row) {
      return row ? row.last : 0;
    });
  }

  var api = { counterKey: counterKey, docKey: docKey, docNo: docNo, nextIn: nextIn, peek: peek, prefetch: prefetch };
  root.FiscalSequence = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
