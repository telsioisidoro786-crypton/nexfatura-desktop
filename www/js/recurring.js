/**
 * recurring.js — NexFatura v1.24 — Faturação recorrente (contratos simples)
 *
 * Permite criar um "contrato" com cliente, itens habituais e periodicidade
 * mensal. Quando chega a data, o sistema avisa (notificação local) e pode
 * pré-preencher o carrinho com os últimos itens.
 */
(function (root) {
  'use strict';

  var Recurring = {};

  function tabela() {
    if (!root.db || !root.db.recurring) throw new Error('Base de dados indisponível.');
    return root.db.recurring;
  }

  function proximoMes(de) {
    var d = new Date(de || Date.now());
    d.setMonth(d.getMonth() + 1);
    return d.toISOString();
  }

  /** Cria um contrato recorrente. */
  Recurring.criar = function (dados) {
    var cliente = Number(dados && dados.customerId);
    if (!cliente) return Promise.reject(new Error('Cliente obrigatório.'));
    var itens = Array.isArray(dados.items) ? dados.items : [];
    if (!itens.length) return Promise.reject(new Error('Pelo menos um item é obrigatório.'));
    return tabela().add({
      customerId: cliente,
      customerName: String(dados.customerName || ''),
      items: itens.map(function (i) {
        return { productId: Number(i.productId), name: String(i.name || ''), qty: Number(i.qty) || 1 };
      }),
      nextIssueAt: dados.nextIssueAt || proximoMes(),
      active: true,
      createdAt: new Date().toISOString(),
      // v1.26 — para o merge de sync resolver conflitos por alteração.
      updatedAt: new Date().toISOString(),
    });
  };

  Recurring.listar = function () {
    return tabela().orderBy('nextIssueAt').toArray();
  };

  /** Contratos cuja data já passou. */
  Recurring.pendentes = function () {
    var agora = new Date().toISOString();
    return tabela().toArray().then(function (rows) {
      return rows.filter(function (r) {
        return r.active && r.nextIssueAt && r.nextIssueAt <= agora;
      });
    });
  };

  /** Marca como faturado e avança para o próximo mês. */
  Recurring.concluir = function (id) {
    return tabela().update(Number(id), {
      nextIssueAt: proximoMes(),
      lastIssuedAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });
  };

  /** Chamado no boot: avisa se há contratos pendentes. */
  Recurring.verificar = function () {
    return Recurring.pendentes().then(function (pendentes) {
      if (!pendentes.length) return 0;
      if (root.Notifications && typeof root.Notifications.notify === 'function') {
        root.Notifications.notify({
          title: 'Faturação recorrente',
          body: pendentes.length + ' contrato(s) por faturar.',
          tag: 'nexfatura-recurring',
        });
      }
      return pendentes.length;
    }).catch(function () { return 0; });
  };

  root.Recurring = Recurring;
  if (typeof module !== 'undefined' && module.exports) module.exports = Recurring;
})(typeof window !== 'undefined' ? window : globalThis);
