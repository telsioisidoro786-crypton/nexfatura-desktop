/**
 * expenses.js — NexFatura v1.22 — Despesas operacionais
 *
 * Regista despesas que não são entradas de stock (renda, salários, água,
 * luz, internet, transporte, taxas). Complementa `purchases` para que o
 * relatório possa cruzar: Vendas - Compras - Despesas = Lucro real.
 */
(function (root) {
  'use strict';

  var Expenses = {};

  var CATEGORIAS = [
    'Renda', 'Salários', 'Água', 'Luz', 'Internet', 'Transporte',
    'Taxas e impostos', 'Manutenção', 'Marketing', 'Outros',
  ];

  function tabela() {
    if (!root.db || !root.db.expenses) throw new Error('Base de dados indisponível.');
    return root.db.expenses;
  }

  Expenses.categorias = function () { return CATEGORIAS.slice(); };

  /** Cria uma despesa. Validação fail-closed. */
  Expenses.add = function (dados) {
    var categoria = String((dados && dados.category) || 'Outros').trim() || 'Outros';
    var valor = Number((dados && dados.amount) || 0);
    if (!isFinite(valor) || valor <= 0) return Promise.reject(new Error('Valor da despesa inválido.'));
    var user = root.App && root.App.state && root.App.state.currentUser;
    return tabela().add({
      category: categoria,
      amount: Math.round(valor * 100) / 100,
      description: String((dados && dados.description) || '').slice(0, 200),
      paymentMethod: String((dados && dados.paymentMethod) || 'Dinheiro'),
      userId: user ? user.id : null,
      userName: user ? user.username : '',
      createdAt: (dados && dados.createdAt) || new Date().toISOString(),
      // v1.26 — necessário para o merge de sync ("última alteração ganha").
      updatedAt: (dados && dados.updatedAt) || new Date().toISOString(),
    });
  };

  Expenses.remove = function (id) {
    return tabela().delete(Number(id));
  };

  /** Lista despesas entre duas datas ISO (opcional). */
  Expenses.list = function (de, ate) {
    var q = tabela();
    if (!de) return q.orderBy('createdAt').reverse().toArray();
    var fim = ate || new Date().toISOString();
    return q.where('createdAt').between(de, fim, true, true).toArray();
  };

  /** Total de despesas no período. */
  Expenses.total = function (de, ate) {
    return Expenses.list(de, ate).then(function (rows) {
      return rows.reduce(function (s, r) {
        return s + (Number(r.amount) || 0);
      }, 0);
    });
  };

  /** Por categoria (para o relatório). */
  Expenses.porCategoria = function (de, ate) {
    return Expenses.list(de, ate).then(function (rows) {
      var mapa = {};
      rows.forEach(function (r) {
        var c = r.category || 'Outros';
        mapa[c] = (mapa[c] || 0) + (Number(r.amount) || 0);
      });
      return Object.keys(mapa).map(function (c) {
        return { category: c, total: Math.round(mapa[c] * 100) / 100 };
      }).sort(function (a, b) { return b.total - a.total; });
    });
  };

  root.Expenses = Expenses;
  if (typeof module !== 'undefined' && module.exports) module.exports = Expenses;
})(typeof window !== 'undefined' ? window : globalThis);
