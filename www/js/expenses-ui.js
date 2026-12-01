/**
 * expenses-ui.js — NexFatura v1.22 — UI da área de Despesas.
 */
(function (root) {
  'use strict';

  var ExpensesUI = {};
  var els = {};

  function money(v) {
    return root.App && root.App.formatKz ? root.App.formatKz(Number(v || 0)) : String(v || '0');
  }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function init() {
    if (els.ready) return;
    els.category = document.getElementById('expense-category');
    els.amount = document.getElementById('expense-amount');
    els.description = document.getElementById('expense-description');
    els.payment = document.getElementById('expense-payment');
    els.addBtn = document.getElementById('expense-add-btn');
    els.list = document.getElementById('expense-list');
    els.monthTotal = document.getElementById('expense-month-total');
    els.byCategory = document.getElementById('expense-by-category');
    if (!els.addBtn) return;

    if (els.category && root.Expenses) {
      root.Expenses.categorias().forEach(function (c) {
        var o = document.createElement('option');
        o.value = c; o.textContent = c;
        els.category.appendChild(o);
      });
    }
    els.addBtn.addEventListener('click', adicionar);
    els.ready = true;
  }

  function periodoMes() {
    var agora = new Date();
    var de = new Date(agora.getFullYear(), agora.getMonth(), 1).toISOString();
    return de;
  }

  function adicionar() {
    if (!root.Expenses) return;
    var valor = root.App && root.App.parseCurrencyInput
      ? root.App.parseCurrencyInput(els.amount.value)
      : parseFloat(String(els.amount.value).replace(',', '.'));
    root.Expenses.add({
      category: els.category.value,
      amount: valor,
      description: els.description.value,
      paymentMethod: els.payment.value,
    }).then(function () {
      els.amount.value = '';
      els.description.value = '';
      root.App.toast('Despesa registada.', 'success');
      refresh();
    }).catch(function (e) {
      root.App.toast((e && e.message) || 'Falha ao registar despesa.', 'error');
    });
  }

  function refresh() {
    if (!els.ready || !root.Expenses) return Promise.resolve();
    var de = periodoMes();
    return Promise.all([
      root.Expenses.list(),
      root.Expenses.total(de),
      root.Expenses.porCategoria(de),
    ]).then(function (r) {
      var todas = r[0], totalMes = r[1], cats = r[2];
      if (els.monthTotal) els.monthTotal.textContent = 'Total deste mês: ' + money(totalMes);

      if (els.byCategory) {
        els.byCategory.innerHTML = cats.length
          ? cats.map(function (c) {
              return '<div class="sale-row"><span>' + esc(c.category) + '</span><strong>' + money(c.total) + '</strong></div>';
            }).join('')
          : '<p class="empty-hint">Sem despesas neste mês.</p>';
      }

      if (els.list) {
        els.list.innerHTML = todas.length
          ? todas.slice().reverse().map(function (d) {
              var data = new Date(d.createdAt);
              return '<div class="sale-row">' +
                '<span>' + esc(d.category) + (d.description ? ' — ' + esc(d.description) : '') +
                '<br><small>' + (isNaN(data) ? '' : data.toLocaleDateString('pt-AO')) + '</small></span>' +
                '<strong>' + money(d.amount) + '</strong>' +
                '<button type="button" class="btn btn-ghost btn-sm" data-del="' + d.id + '">×</button>' +
                '</div>';
            }).join('')
          : '<p class="empty-hint">Nenhuma despesa registada.</p>';
        els.list.querySelectorAll('[data-del]').forEach(function (btn) {
          btn.addEventListener('click', function () {
            root.Expenses.remove(btn.getAttribute('data-del')).then(refresh);
          });
        });
      }
    });
  }

  ExpensesUI.init = init;
  ExpensesUI.refresh = refresh;
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
  root.ExpensesUI = ExpensesUI;
  if (typeof module !== 'undefined' && module.exports) module.exports = ExpensesUI;
})(typeof window !== 'undefined' ? window : globalThis);
