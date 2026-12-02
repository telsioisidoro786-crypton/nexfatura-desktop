/**
 * labels.js — NexFatura v1.25 — Ecrã dedicado de impressão de etiquetas
 *
 * Reaproveita Products.printLabels (que já serializa pela PrintQueue e conta
 * sucessos/falhas). Funciona no APK (Bluetooth) e no Desktop (Windows).
 */
(function (root) {
  'use strict';

  var Labels = {};
  var els = {};
  var produtos = [];
  var selecionados = {};

  function money(v) {
    return root.App && root.App.formatKz ? root.App.formatKz(Number(v || 0)) : String(v || 0);
  }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function init() {
    if (els.ready) return;
    els.search = document.getElementById('labels-search');
    els.list = document.getElementById('labels-products');
    els.selection = document.getElementById('labels-selection');
    els.printBtn = document.getElementById('labels-print-btn');
    if (!els.list) return;
    if (els.search) els.search.addEventListener('input', render);
    if (els.printBtn) els.printBtn.addEventListener('click', imprimir);
    els.ready = true;
  }

  function onShow() {
    if (!root.db || !root.db.products) return;
    root.db.products.toArray().then(function (rows) {
      produtos = rows.filter(function (p) { return p.active !== false; })
        .sort(function (a, b) { return String(a.name).localeCompare(String(b.name)); });
      render();
    }).catch(function () { produtos = []; render(); });
  }

  function render() {
    if (!els.list) return;
    var q = String(els.search && els.search.value || '').trim().toLowerCase();
    var visiveis = produtos.filter(function (p) {
      return !q || (String(p.name) + ' ' + String(p.barcode || '')).toLowerCase().indexOf(q) !== -1;
    });
    if (!visiveis.length) {
      els.list.innerHTML = '<p class="empty-hint">Nenhum produto encontrado.</p>';
      atualizarSelection();
      return;
    }
    els.list.innerHTML = visiveis.map(function (p) {
      var qtd = selecionados[p.id] || 0;
      return '<div class="sale-row" style="align-items:center">' +
        '<label style="flex:1;cursor:pointer">' +
        '<input type="checkbox" data-id="' + p.id + '"' + (qtd > 0 ? ' checked' : '') + '> ' +
        esc(p.name) + '<br><small>' + esc(p.barcode || '') + ' · ' + money(p.price) + '</small>' +
        '</label>' +
        '<input type="number" min="1" max="100" value="' + (qtd || 1) + '" data-qty="' + p.id + '" class="input-field" style="width:70px"' + (qtd > 0 ? '' : ' disabled') + '>' +
        '</div>';
    }).join('');

    els.list.querySelectorAll('[data-id]').forEach(function (cb) {
      cb.addEventListener('change', function () {
        var id = Number(cb.getAttribute('data-id'));
        var input = els.list.querySelector('[data-qty="' + id + '"]');
        if (cb.checked) {
          selecionados[id] = Math.max(1, parseInt(input.value, 10) || 1);
          input.disabled = false;
        } else {
          delete selecionados[id];
          input.disabled = true;
        }
        atualizarSelection();
      });
    });
    els.list.querySelectorAll('[data-qty]').forEach(function (input) {
      input.addEventListener('input', function () {
        var id = Number(input.getAttribute('data-qty'));
        if (selecionados[id] != null) {
          selecionados[id] = Math.max(1, Math.min(100, parseInt(input.value, 10) || 1));
          atualizarSelection();
        }
      });
    });
    atualizarSelection();
  }

  function atualizarSelection() {
    if (!els.selection) return;
    var ids = Object.keys(selecionados);
    var total = ids.reduce(function (s, id) { return s + selecionados[id]; }, 0);
    els.selection.textContent = ids.length
      ? ids.length + ' produto(s) · ' + total + ' etiqueta(s) no total.'
      : 'Nenhum produto selecionado.';
    if (els.printBtn) els.printBtn.disabled = total === 0;
  }

  function imprimir() {
    if (!root.Products || typeof root.Products.printLabels !== 'function') {
      root.App.toast('Função de impressão indisponível.', 'error');
      return;
    }
    var ids = Object.keys(selecionados);
    if (!ids.length) return;
    els.printBtn.disabled = true;
    var cadeia = Promise.resolve();
    ids.forEach(function (id) {
      cadeia = cadeia.then(function () {
        var p = produtos.find(function (x) { return Number(x.id) === Number(id); });
        if (!p) return;
        return new Promise(function (resolve) {
          try {
            root.Products.printLabels(p, selecionados[id]);
          } catch (_) {}
          // A fila da impressora serializa; damos um respiro entre produtos.
          setTimeout(resolve, 700);
        });
      });
    });
    cadeia.then(function () {
      root.App.toast('Etiquetas enviadas para impressão.', 'success');
      els.printBtn.disabled = false;
    });
  }

  Labels.init = init;
  Labels.onShow = onShow;
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
  root.Labels = Labels;
  if (typeof module !== 'undefined' && module.exports) module.exports = Labels;
})(typeof window !== 'undefined' ? window : globalThis);
