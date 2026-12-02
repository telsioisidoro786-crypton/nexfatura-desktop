/**
 * stock-alerts.js — NexFatura v1.24 — Alertas de stock mínimo ativos
 *
 * Ao abrir o app, verifica produtos abaixo do limiar e lotes a expirar,
 * mostra um cartão de alerta e permite gerar uma lista de compras.
 */
(function (root) {
  'use strict';

  var StockAlerts = {};

  StockAlerts.label = 'Stock baixo';

  /** Produtos abaixo do limiar configurado. */
  StockAlerts.baixos = function () {
    if (!root.db || !root.db.products) return Promise.resolve([]);
    return root.getSettings().then(function (s) {
      var limiarPadrao = Number(s && s.lowStockDefault != null ? s.lowStockDefault : 5);
      return root.db.products.toArray().then(function (produtos) {
        return produtos.filter(function (p) {
          if (p.active === false) return false;
          var limite = p.lowStockThreshold != null ? Number(p.lowStockThreshold) : limiarPadrao;
          return Number(p.stockQuantity || 0) < limite;
        }).sort(function (a, b) {
          return (Number(a.stockQuantity) - Number(b.stockQuantity));
        });
      });
    }).catch(function () { return []; });
  };

  /** Alerta combinado (stock mínimo + validades) ao abrir a app. */
  StockAlerts.verificar = function () {
    return Promise.all([
      StockAlerts.baixos(),
      root.Batches && root.Batches.alertas ? root.Batches.alertas() : Promise.resolve([]),
    ]).then(function (r) {
      var baixos = r[0], lotes = r[1];
      var total = baixos.length + lotes.length;
      if (!total) return { total: 0 };

      var linhas = [];
      if (baixos.length) {
        linhas.push(baixos.length + ' produto(s) abaixo do stock mínimo:');
        baixos.slice(0, 5).forEach(function (p) {
          linhas.push('  • ' + p.name + ' (' + p.stockQuantity + ' un.)');
        });
        if (baixos.length > 5) linhas.push('  … e mais ' + (baixos.length - 5));
      }
      if (lotes.length) {
        linhas.push(lotes.length + ' lote(s) a expirar em breve.');
      }
      return {
        total: total,
        baixos: baixos,
        lotes: lotes,
        mensagem: linhas.join('\n'),
      };
    });
  };

  /** Gera texto da lista de compras (para WhatsApp/copiar). */
  StockAlerts.listaCompras = function (baixos) {
    var linhas = ['LISTA DE COMPRAS — NexFatura', ''];
    (baixos || []).forEach(function (p) {
      linhas.push('• ' + p.name + ' — falta(m) ' + Math.max(1, Number(p.lowStockThreshold || 5) - Number(p.stockQuantity || 0)) + ' un.');
    });
    return linhas.join('\n');
  };

  root.StockAlerts = StockAlerts;
  if (typeof module !== 'undefined' && module.exports) module.exports = StockAlerts;
})(typeof window !== 'undefined' ? window : globalThis);
