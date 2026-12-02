/**
 * batches.js — NexFatura v1.24 — Lotes e validades
 *
 * Rastreia entradas de stock por lote/validade. Funciona em conjunto com
 * `purchases.js`: quando a compra informa lote e/ou validade, cria-se um
 * registo por produto. No PDV, um aviso alerta lotes próximos de expirar
 * e bloqueia a venda de stock expirado.
 */
(function (root) {
  'use strict';

  var Batches = {};
  var DIAS_AVISO = 30;

  function tabela() {
    if (!root.db || !root.db.stockBatches) throw new Error('Base de dados indisponível.');
    return root.db.stockBatches;
  }

  function chave(productId, batch, expiry, purchaseId) {
    return [productId, batch || '-', expiry || '-', purchaseId || '-'].join('|');
  }

  /** Regista um lote de entrada (sem duplicar a mesma compra/produto/lote). */
  Batches.registrar = function (dados) {
    var produto = Number(dados && dados.productId);
    if (!produto) return Promise.resolve(null);
    var batch = String((dados && dados.batch) || '').trim();
    var expiry = String((dados && dados.expiry) || '').trim();
    if (!batch && !expiry) return Promise.resolve(null);

    var key = chave(produto, batch, expiry, dados.purchaseId);
    return tabela().where('key').equals(key).first().then(function (existente) {
      if (existente) {
        return tabela().update(existente.id, {
          qty: Number(existente.qty || 0) + Number(dados.qty || 0),
        }).then(function () { return existente.id; });
      }
      return tabela().add({
        key: key,
        productId: produto,
        batch: batch,
        expiry: expiry,
        qty: Number(dados.qty || 0),
        purchaseId: dados.purchaseId || null,
        createdAt: new Date().toISOString(),
      });
    });
  };

  /** Lotes de um produto, ordenados por validade. */
  Batches.doProduto = function (productId) {
    return tabela().where('productId').equals(Number(productId)).toArray().then(function (rows) {
      return rows.sort(function (a, b) {
        return String(a.expiry || '9999').localeCompare(String(b.expiry || '9999'));
      });
    });
  };

  /** Estado do stock de um produto: ok | proximo | expirado. */
  Batches.estado = function (productId) {
    return Batches.doProduto(productId).then(function (rows) {
      var hoje = new Date().toISOString().slice(0, 10);
      var limite = new Date(Date.now() + DIAS_AVISO * 24 * 3600 * 1000).toISOString().slice(0, 10);
      var expirado = rows.filter(function (r) { return r.expiry && r.expiry < hoje; });
      if (expirado.length) {
        return { status: 'expirado', lotes: expirado, mensagem: 'Stock_expirado' };
      }
      var proximo = rows.filter(function (r) { return r.expiry && r.expiry <= limite; });
      if (proximo.length) {
        return { status: 'proximo', lotes: proximo, mensagem: 'A expirar em ' + DIAS_AVISO + ' dias' };
      }
      return { status: 'ok', lotes: rows, mensagem: '' };
    });
  };

  /** Todos os lotes a expirar (para o alerta global). */
  Batches.alertas = function () {
    var hoje = new Date().toISOString().slice(0, 10);
    var limite = new Date(Date.now() + DIAS_AVISO * 24 * 3600 * 1000).toISOString().slice(0, 10);
    return tabela().toArray().then(function (rows) {
      return rows.filter(function (r) {
        return r.expiry && r.expiry <= limite && Number(r.qty) > 0;
      }).sort(function (a, b) {
        return String(a.expiry).localeCompare(String(b.expiry));
      });
    });
  };

  Batches.diasAviso = DIAS_AVISO;
  root.Batches = Batches;
  if (typeof module !== 'undefined' && module.exports) module.exports = Batches;
})(typeof window !== 'undefined' ? window : globalThis);
