/**
 * db-guard.js — Blindagem da camada de dados (IndexedDB/Dexie + localStorage)
 *
 * CONTEXTO DE AMEAÇA: esta app NÃO usa SQL — Dexie/IndexedDB é parametrizado
 * (chaves são comparadas como VALORES, nunca interpretados como código), por
 * isso "SQL Injection" clássico não existe aqui. Os vetores REAIS equivalentes
 * são:
 *
 *  1. POLUIÇÃO DE PROTÓTIPO: JSON.parse cria propriedade própria "__proto__";
 *     ela POLUI Object.prototype quando o objeto é espalhado (Object.assign,
 *     spread, merge) ou gravado/lido da IDB. Um backup/carrinho/definição
 *     malicioso pode então hijackar qualquer objeto da app.
 *  2. IMPORT DE BACKUP: um ficheiro externo é despejado nas tabelas com
 *     bulkAdd — linhas hostis (proto-chaves, strings-monstro de dezenas de MB
 *     → estouro de quota/freeze, NaN/Infinity → matemática quebrada) têm de
 *     ser REJEITADAS antes da transação.
 *  3. ESCRITA HOSTIL QUALQUER: qualquer fluxo pode tentar gravar dados
 *     malformados; hooks de escrita (creating/updating) fazem a BD recusar
 *     no-questions-asked — a BD é a última linha de defesa.
 *
 * REGRA: fail-closed. Em caso de dúvida, recusa a escrita — nunca corrige
 * silenciosamente dados (correção silenciosa esconde ataques).
 *
 * API:
 *   DbGuard.safeParse(text)             → {ok, value, error} — sem proto-chaves
 *   DbGuard.sanitizeText(v, maxLen)     → string (tira controlos C0, limita)
 *   DbGuard.assertSafeRecord(rec, opts) → true | THROW
 *   DbGuard.sanitizeRows(rows, opts)    → rows | THROW (p/ bulkAdd/backup)
 *   DbGuard.bindDbGuards(db)            → hooks creating/updating em todas as
 *                                          tabelas (exceto fiscal*, regime próprio)
 */
(function (root) {
  'use strict';

  var DANGEROUS_KEYS = ['__proto__', 'constructor', 'prototype'];
  var MAX_DEPTH = 6; // profundidade máxima verificada (dados reais: ≤ 3)
  var DEFAULT_MAX_STRING = 65536; // 64 KB por campo
  var MAX_ROWS = 50000; // teto de linhas por import

  // settings/printers guardam o logótipo como dataURL base64 (1–2 MB legítimo)
  var TABLE_MAX_STRING = { settings: 3 * 1024 * 1024, printers: 3 * 1024 * 1024 };

  function typeOf(v) {
    if (v === null) return 'null';
    if (Array.isArray(v)) return 'array';
    return typeof v;
  }

  /**
   * Verifica recursivamente (até MAX_DEPTH) se há chaves de poluição de
   * protótipo em objetos/arrays. Propriedades próprias apenas.
   */
  function hasDangerousKeys(obj, depth, path) {
    depth = depth || 0;
    path = path || 'root';
    if (obj === null || (typeof obj !== 'object' && typeof obj !== 'function')) return null;
    if (depth > MAX_DEPTH) return path + ' (profundidade > ' + MAX_DEPTH + ')';
    var keys = Object.keys(obj);
    for (var i = 0; i < keys.length; i++) {
      var k = keys[i];
      if (DANGEROUS_KEYS.indexOf(k) !== -1) return path + '.' + k;
      var v = obj[k];
      if (v && (typeof v === 'object' || typeof v === 'function')) {
        var hit = hasDangerousKeys(v, depth + 1, path + '.' + k);
        if (hit) return hit;
      }
    }
    return null;
  }

  /**
   * JSON.parse blindado: o reviver DESCARTA qualquer proto-chave (return
   * undefined elimina a propriedade), matando o vetor na origem — qualquer
   * merge/spread a jusante fica inofensivo.
   * @returns {{ok:boolean, value?:*, error?:string}}
   */
  function safeParse(text, reviver) {
    try {
      var value = JSON.parse(text, function (key, val) {
        if (DANGEROUS_KEYS.indexOf(key) !== -1) return undefined; // descarta
        return typeof reviver === 'function' ? reviver(key, val) : val;
      });
      return { ok: true, value: value };
    } catch (e) {
      return { ok: false, error: e && e.message ? e.message : String(e) };
    }
  }

  /**
   * Texto para a BD: coerção String, remove caracteres de controlo C0
   * (exceto \n \r \t — quebras de linha legítimas em notas) e limita tamanho.
   */
  function sanitizeText(value, maxLen) {
    var s = value === null || value === undefined ? '' : String(value);
    s = s.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, '');
    maxLen = maxLen || 512;
    if (s.length > maxLen) s = s.slice(0, maxLen);
    return s;
  }

  function assertFiniteNumbers(obj, path) {
    path = path || 'root';
    if (typeof obj === 'number') {
      if (!isFinite(obj))
        throw new Error('[DbGuard] número não-finito em ' + path + ' (NaN/Infinity)');
      return;
    }
    if (obj === null || typeof obj !== 'object') return;
    if (typeOf(obj) === 'array') {
      for (var i = 0; i < obj.length; i++) assertFiniteNumbers(obj[i], path + '[' + i + ']');
      return;
    }
    var keys = Object.keys(obj);
    for (var j = 0; j < keys.length; j++) assertFiniteNumbers(obj[keys[j]], path + '.' + keys[j]);
  }

  /**
   * Validação fail-closed de UMA linha antes de entrar na BD:
   *  - tem de ser objeto simples (não array, não primitivo)
   *  - SEM proto-chaves em qualquer profundidade
   *  - SEM NaN/Infinity
   *  - SEM strings acima de opts.maxString (DoS de quota/freeze)
   * @returns {true} | THROW com o caminho exato do problema
   */
  function assertSafeRecord(record, opts) {
    opts = opts || {};
    var maxString = opts.maxString || DEFAULT_MAX_STRING;
    var name = opts.label || 'record';
    if (record === null || typeOf(record) !== 'object') {
      throw new Error('[DbGuard] ' + name + ': esperado objeto, recebeu ' + typeOf(record));
    }
    var hit = hasDangerousKeys(record);
    if (hit) throw new Error('[DbGuard] ' + name + ': chave de poluição de protótipo em ' + hit);
    var keys = Object.keys(record);
    for (var i = 0; i < keys.length; i++) {
      var v = record[keys[i]];
      if (typeof v === 'string' && v.length > maxString) {
        throw new Error(
          '[DbGuard] ' +
            name +
            '.' +
            keys[i] +
            ': string de ' +
            v.length +
            ' chars excede o teto ' +
            maxString
        );
      }
    }
    assertFiniteNumbers(record, name);
    return true;
  }

  /**
   * Valida um lote de linhas (backup/bulkAdd) ANTES da transação.
   * @returns {Array} as MESMAS rows (por referência) se todas seguras | THROW
   */
  function sanitizeRows(rows, opts) {
    opts = opts || {};
    var table = opts.table || 'rows';
    if (!Array.isArray(rows)) throw new Error('[DbGuard] ' + table + ': esperado array de linhas');
    if (rows.length > (opts.maxRows || MAX_ROWS)) {
      throw new Error(
        '[DbGuard] ' +
          table +
          ': ' +
          rows.length +
          ' linhas excedem o teto ' +
          (opts.maxRows || MAX_ROWS)
      );
    }
    var maxString = opts.maxString || TABLE_MAX_STRING[table] || DEFAULT_MAX_STRING;
    for (var i = 0; i < rows.length; i++) {
      assertSafeRecord(rows[i], { maxString: maxString, label: table + '[' + i + ']' });
    }
    return rows;
  }

  /** Teto de string aplicável a uma tabela (uso nos hooks). */
  function maxStringFor(table) {
    return TABLE_MAX_STRING[table] || DEFAULT_MAX_STRING;
  }

  /**
   * LIGA os hooks de escrita (creating + updating) a TODAS as tabelas do db —
   * exceto fiscal* (regime próprio de store.js: imutabilidade + validação
   * fiscal já fail-closed; hooks genéricos não são necessários lá).
   * Um throw num hook Dexie ABORTA a escrita (e a transação) — a BD recusa.
   */
  function bindDbGuards(db, opts) {
    opts = opts || {};
    if (db.__dbGuardsBound) return db;
    db.__dbGuardsBound = true;
    db.tables.forEach(function (table) {
      var ms = maxStringFor(table.name);
      table.hook('creating', function (primKey, obj) {
        assertSafeRecord(obj, { maxString: ms, label: table.name + ' (create)' });
      });
      table.hook('updating', function (mods, primKey, oldObj) {
        // mods é parcial (só campos alterados) — mesma validação
        assertSafeRecord(mods, { maxString: ms, label: table.name + ' (update)' });
      });
    });
    return db;
  }

  var api = {
    DANGEROUS_KEYS: DANGEROUS_KEYS,
    hasDangerousKeys: hasDangerousKeys,
    safeParse: safeParse,
    sanitizeText: sanitizeText,
    assertSafeRecord: assertSafeRecord,
    sanitizeRows: sanitizeRows,
    maxStringFor: maxStringFor,
    bindDbGuards: bindDbGuards,
    limits: {
      DEFAULT_MAX_STRING: DEFAULT_MAX_STRING,
      MAX_ROWS: MAX_ROWS,
      TABLE_MAX_STRING: TABLE_MAX_STRING,
    },
  };
  root.DbGuard = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
