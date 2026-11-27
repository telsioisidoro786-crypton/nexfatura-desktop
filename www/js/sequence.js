/**
 * sequence.js — NexFatura v1.20 — Contadores coordenados por licença
 *
 * Evita duplicados de números de recibo e de documentos fiscais quando o
 * celular e o desktop da MESMA empresa faturam ao mesmo tempo.
 *
 * Estratégia:
 *  - O servidor (nexfatura-control) é a autoridade: reserva blocos de N
 *    números por licença/kind/scope. Cada dispositivo guarda o seu bloco
 *    em localStorage e só pede outro quando o esgota.
 *  - OFFLINE: usa o contador local (o mesmo mecanismo atual) e sinaliza que
 *    o bloco local ficou "sujo". Quando volta online, pede um bloco novo
 *    ao servidor, que já avançou o contador central — sem colisão.
 */
(function (root) {
  'use strict';

  var Sequence = {};
  var CHAVE = 'nexfatura_sequence_blocks_v1';
  var BLoco_PADRAO = 10;

  function activation() { return root.Activation; }

  function endpoint() {
    var a = activation();
    return a ? a.endpoint() : 'http://127.0.0.1:8787';
  }

  function iid() {
    var a = activation();
    return a ? a.installationId() : null;
  }

  function blocos() {
    try {
      return JSON.parse(root.localStorage.getItem(CHAVE) || '{}');
    } catch (_) {
      return {};
    }
  }

  function gravarBlocos(b) {
    try { root.localStorage.setItem(CHAVE, JSON.stringify(b)); } catch (_) {}
  }

  function chaveBloco(kind, scopeKey) {
    return kind + '|' + (scopeKey || '');
  }

  /** Pede um bloco novo ao servidor; devolve null quando offline/indisponível. */
  async function pedirBloco(kind, scopeKey) {
    if (!iid()) return null;
    try {
      var r = await fetch(endpoint() + '/api/counters/reserve', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          installationId: iid(),
          kind: kind,
          scopeKey: scopeKey || '',
          count: BLoco_PADRAO,
        }),
      });
      if (!r.ok) return null;
      var b = await r.json();
      if (!b.ok) return null;
      return b;
    } catch (_) {
      return null;
    }
  }

  /**
   * Devolve o PRÓXIMO número global.
   * Se houver bloco em cache com números por usar, consome um.
   * Senão tenta reservar; se falhar, devolve null (chamador usa fallback local).
   */
  Sequence.next = async function (kind, scopeKey) {
    var k = chaveBloco(kind, scopeKey);
    var todos = blocos();
    var bloco = todos[k];
    if (bloco && bloco.proximo <= bloco.to) {
      var n = bloco.proximo;
      bloco.proximo += 1;
      todos[k] = bloco;
      gravarBlocos(todos);
      return n;
    }

    var reserva = await pedirBloco(kind, scopeKey);
    if (!reserva) return null;

    todos[k] = { from: reserva.from, to: reserva.to, proximo: reserva.from + 1 };
    gravarBlocos(todos);
    return reserva.from;
  };

  /** Devolve o número local já em uso ao bloco (ex.: quando o fallback local foi usado). */
  Sequence.marcarLocal = function (kind, scopeKey, numero) {
    var k = chaveBloco(kind, scopeKey);
    var todos = blocos();
    var bloco = todos[k];
    if (!bloco) return;
    if (numero >= bloco.from && numero <= bloco.to) {
      bloco.proximo = Math.max(bloco.proximo, numero + 1);
      todos[k] = bloco;
      gravarBlocos(todos);
    }
  };

  /** Descarta o bloco atual (útil após restore de backup). */
  Sequence.resetar = function (kind, scopeKey) {
    var todos = blocos();
    delete todos[chaveBloco(kind, scopeKey)];
    gravarBlocos(todos);
  };

  Sequence.estado = function () { return blocos(); };

  root.Sequence = Sequence;
  if (typeof module !== 'undefined' && module.exports) module.exports = Sequence;
})(typeof window !== 'undefined' ? window : globalThis);
