/**
 * proforma-ui.js — UI «Proformas / Orçamentos» (v1.14)
 *
 * Vista «proforma» (admin + lojista): criar, listar, editar e converter
 * faturas pro-forma em vendas reais (que disparam a FT via motor fiscal).
 *
 * A pro-forma é um documento COMERCIAL, não fiscal:
 *  - Sem hash chain, sem assinatura, sem numeração AGT
 *  - Número próprio: PF YYYY/N (contador proformaCounters)
 *  - Estados: draft | sent | accepted | rejected | expired | converted
 */
(function (root) {
  'use strict';

  var state = { docs: [], customers: [], editingId: null };
  var els = {};

  function esc(s) {
    if (root.App && typeof root.App.escapeHtml === 'function') {
      return root.App.escapeHtml(s);
    }
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function t(key, fallback) {
    if (root.App && typeof root.App.t === 'function') {
      var v = root.App.t(key);
      if (v && v !== key) return v;
    }
    return fallback || key;
  }

  function toast(msg, type) {
    if (root.App && typeof root.App.toast === 'function') root.App.toast(msg, type);
  }

  function money(cents) {
    var m = root.FiscalMoney;
    var s = m && typeof m.format === 'function' ? m.format(cents) : String((cents || 0) / 100);
    return s + ' Kz';
  }

  function qty(milli) {
    var m = root.FiscalMoney;
    if (m && typeof m.formatQty === 'function') return m.formatQty(milli);
    return String((milli || 0) / 1000);
  }

  function fmtDate(iso) {
    if (!iso) return '—';
    var d = new Date(iso);
    if (isNaN(d.getTime())) return String(iso);
    var p = function (x) {
      return (x < 10 ? '0' : '') + x;
    };
    return p(d.getDate()) + '/' + p(d.getMonth() + 1) + '/' + d.getFullYear();
  }

  function statusBadge(status) {
    var map = {
      draft: { key: 'proforma.status.draft', cls: 'proforma-badge-draft' },
      sent: { key: 'proforma.status.sent', cls: 'proforma-badge-sent' },
      accepted: { key: 'proforma.status.accepted', cls: 'proforma-badge-accepted' },
      rejected: { key: 'proforma.status.rejected', cls: 'proforma-badge-rejected' },
      expired: { key: 'proforma.status.expired', cls: 'proforma-badge-expired' },
      converted: { key: 'proforma.status.converted', cls: 'proforma-badge-converted' },
    };
    var entry = map[status] || { key: status, cls: 'proforma-badge-draft' };
    return (
      '<span class="proforma-badge ' + esc(entry.cls) + '">' + esc(t(entry.key, status)) + '</span>'
    );
  }

  // -----------------------------------------------------------------------
  // Init
  // -----------------------------------------------------------------------
  function init() {
    els = {
      view: document.getElementById('view-proforma'),
      metricTotal: document.getElementById('proforma-metric-total'),
      metricDraft: document.getElementById('proforma-metric-draft'),
      metricSent: document.getElementById('proforma-metric-sent'),
      list: document.getElementById('proforma-list'),
      empty: document.getElementById('proforma-empty'),
      newBtn: document.getElementById('proforma-new-btn'),
      formWrap: document.getElementById('proforma-form-wrap'),
      form: document.getElementById('proforma-form'),
      cancelBtn: document.getElementById('proforma-cancel-btn'),
      customerSelect: document.getElementById('proforma-customer-select'),
      linesWrap: document.getElementById('proforma-lines-wrap'),
      addLineBtn: document.getElementById('proforma-add-line-btn'),
      saveBtn: document.getElementById('proforma-save-btn'),
      deleteBtn: document.getElementById('proforma-delete-btn'),
      convertBtn: document.getElementById('proforma-convert-btn'),
      totalDisplay: document.getElementById('proforma-total-display'),
      numberDisplay: document.getElementById('proforma-number-display'),
    };
    if (!els.view) return;

    if (els.newBtn) els.newBtn.addEventListener('click', openNewForm);
    if (els.cancelBtn) els.cancelBtn.addEventListener('click', closeForm);
    if (els.form) els.form.addEventListener('submit', saveForm);
    if (els.addLineBtn) els.addLineBtn.addEventListener('click', addLineRow);
    if (els.customerSelect) els.customerSelect.addEventListener('change', recalcTotal);

    // Delegação para cliques nas linhas da lista (ver/editar/converter/excluir)
    if (els.list) {
      els.list.addEventListener('click', function (e) {
        var btn = e.target.closest('[data-action]');
        if (!btn) return;
        var action = btn.getAttribute('data-action');
        var id = Number(btn.getAttribute('data-id'));
        if (action === 'view') openDetail(id);
        else if (action === 'edit') openEditForm(id);
        else if (action === 'convert') convertNow(id);
        else if (action === 'delete') removeNow(id);
        else if (action === 'sent') setStatusNow(id, 'sent');
        else if (action === 'accepted') setStatusNow(id, 'accepted');
        else if (action === 'rejected') setStatusNow(id, 'rejected');
      });
    }

    root.addEventListener('fiscal:issued', function () {
      if (!els.view || els.view.classList.contains('hidden')) return;
      refresh();
    });
  }

  function onShow() {
    refresh();
  }

  // -----------------------------------------------------------------------
  // Dados
  // -----------------------------------------------------------------------
  function engine() {
    if (!root.db || !root.Proforma) return null;
    return { db: root.db, Proforma: root.Proforma };
  }

  function refresh() {
    var ctx = engine();
    if (!ctx) {
      if (els.empty) {
        els.empty.textContent = t('proforma.list.no_engine', 'Módulo pro-forma indisponível.');
        els.empty.classList.remove('hidden');
      }
      if (els.list) els.list.innerHTML = '';
      return;
    }
    return Promise.all([ctx.Proforma.list(), ctx.db.customers.toArray()]).then(function (res) {
      state.docs = res[0];
      state.customers = res[1];
      renderCustomers();
      renderList();
      renderMetrics();
    });
  }

  function renderCustomers() {
    if (!els.customerSelect) return;
    var html =
      '<option value="">' + esc(t('proforma.customer.guest', 'Consumidor final')) + '</option>';
    state.customers.forEach(function (c) {
      html +=
        '<option value="' +
        esc(c.id) +
        '">' +
        esc(c.name || '') +
        (c.taxId ? ' (' + esc(c.taxId) + ')' : '') +
        '</option>';
    });
    els.customerSelect.innerHTML = html;
  }

  function renderMetrics() {
    var total = 0;
    var draft = 0;
    var sent = 0;
    state.docs.forEach(function (d) {
      total += d.grossCents || 0;
      if (d.status === 'draft') draft++;
      if (d.status === 'sent') sent++;
    });
    if (els.metricTotal) els.metricTotal.textContent = money(total);
    if (els.metricDraft) els.metricDraft.textContent = String(draft);
    if (els.metricSent) els.metricSent.textContent = String(sent);
  }

  function renderList() {
    if (!els.list) return;
    if (!state.docs.length) {
      els.list.innerHTML = '';
      if (els.empty) els.empty.classList.remove('hidden');
      return;
    }
    if (els.empty) els.empty.classList.add('hidden');

    var rows = state.docs
      .slice()
      .sort(function (a, b) {
        return (b.createdAt || '') > (a.createdAt || '') ? 1 : -1;
      })
      .map(function (d) {
        var customerName = '-';
        if (d.customer && d.customer.name) customerName = d.customer.name;
        else if (!d.customer) customerName = t('proforma.customer.guest', 'Consumidor final');

        var actions = '';
        if (d.status !== 'converted') {
          actions +=
            '<button type="button" class="proforma-btn-sm" data-action="view" data-id="' +
            d.id +
            '">' +
            esc(t('proforma.action.view', 'Ver')) +
            '</button> ';
          actions +=
            '<button type="button" class="proforma-btn-sm" data-action="edit" data-id="' +
            d.id +
            '">' +
            esc(t('proforma.action.edit', 'Editar')) +
            '</button> ';
        }
        if (d.status === 'draft' || d.status === 'sent') {
          actions +=
            '<button type="button" class="proforma-btn-sm proforma-btn-sent" data-action="sent" data-id="' +
            d.id +
            '">' +
            esc(t('proforma.action.sent', 'Enviar')) +
            '</button> ';
          actions +=
            '<button type="button" class="proforma-btn-sm proforma-btn-convert" data-action="convert" data-id="' +
            d.id +
            '">' +
            esc(t('proforma.action.convert', 'Converter em venda')) +
            '</button> ';
        }
        if (d.status !== 'converted' && d.status !== 'accepted') {
          actions +=
            '<button type="button" class="proforma-btn-sm proforma-btn-delete" data-action="delete" data-id="' +
            d.id +
            '">' +
            esc(t('proforma.action.delete', 'Excluir')) +
            '</button> ';
        }

        return (
          '<tr class="proforma-row" data-id="' +
          d.id +
          '">' +
          '<td class="proforma-number"><strong>' +
          esc(d.number) +
          '</strong></td>' +
          '<td>' +
          esc(customerName) +
          '</td>' +
          '<td>' +
          esc(fmtDate(d.createdAt)) +
          '</td>' +
          '<td class="proforma-amount">' +
          esc(money(d.grossCents)) +
          '</td>' +
          '<td>' +
          esc(fmtDate(d.validUntil)) +
          '</td>' +
          '<td>' +
          statusBadge(d.status) +
          '</td>' +
          '<td class="proforma-actions">' +
          actions +
          '</td>' +
          '</tr>'
        );
      });
    els.list.innerHTML = rows.join('');
  }

  // -----------------------------------------------------------------------
  // Formulário (nova / editar)
  // -----------------------------------------------------------------------
  function openNewForm() {
    state.editingId = null;
    if (els.formWrap) els.formWrap.classList.remove('hidden');
    if (els.form) els.form.reset();
    if (els.customerSelect) els.customerSelect.value = '';
    state.lines = [];
    renderForm();
  }

  function openEditForm(id) {
    var doc = null;
    for (var i = 0; i < state.docs.length; i++) {
      if (state.docs[i].id === id) {
        doc = state.docs[i];
        break;
      }
    }
    if (!doc) return;
    state.editingId = id;
    state.lines = (doc.lines || []).map(function (l) {
      return Object.assign({}, l);
    });
    if (els.formWrap) els.formWrap.classList.remove('hidden');
    if (els.form) {
      els.form.reset();
      if (els.customerSelect)
        els.customerSelect.value = doc.customer ? String(doc.customer.id) : '';
    }
    if (els.numberDisplay) els.numberDisplay.textContent = doc.number;
    renderForm();
  }

  function closeForm() {
    if (els.formWrap) els.formWrap.classList.add('hidden');
    state.editingId = null;
    state.lines = [];
  }

  function addLineRow() {
    state.lines = state.lines || [];
    state.lines.push({
      description: '',
      productCode: '',
      unitPriceCents: 0,
      qtyMilli: 1000,
      discountPct: 0,
      rateKey: 'IVA_NOR',
    });
    renderForm();
  }

  function removeLineRow(index) {
    state.lines.splice(index, 1);
    renderForm();
  }

  function renderForm() {
    if (!els.linesWrap || !els.totalDisplay || !els.saveBtn || !els.deleteBtn || !els.convertBtn)
      return;

    var html = '';
    var total = 0;
    state.lines.forEach(function (l, idx) {
      var lineGross = Number(l.unitPriceCents) * (Number(l.qtyMilli) / 1000);
      if (l.discountPct) lineGross -= lineGross * (Number(l.discountPct) / 100);
      total += lineGross;
      html +=
        '<div class="proforma-line-row">' +
        '<input type="text" class="proforma-input proforma-line-desc" data-idx="' +
        idx +
        '" placeholder="' +
        esc(t('proforma.line.desc', 'Descrição')) +
        '" value="' +
        esc(l.description || '') +
        '">' +
        '<input type="text" class="proforma-input proforma-line-code" data-idx="' +
        idx +
        '" placeholder="Código" value="' +
        esc(l.productCode || '') +
        '">' +
        '<input type="number" class="proforma-input proforma-line-price" data-idx="' +
        idx +
        '" placeholder="Preço" value="' +
        (l.unitPriceCents || 0) +
        '">' +
        '<input type="number" class="proforma-input proforma-line-qty" data-idx="' +
        idx +
        '" placeholder="Qtd" value="' +
        l.qtyMilli / 1000 +
        '" step="0.001">' +
        '<input type="number" class="proforma-input proforma-line-disc" data-idx="' +
        idx +
        '" placeholder="Desc %" value="' +
        (l.discountPct || 0) +
        '" step="0.1">' +
        '<button type="button" class="proforma-btn-sm proforma-btn-delete-line" data-idx="' +
        idx +
        '">×</button>' +
        '</div>';
    });
    els.linesWrap.innerHTML = html;
    els.totalDisplay.textContent = money(Math.round(total));

    // Delegação para inputs e botões de linha
    els.linesWrap.addEventListener('input', function (e) {
      var target = e.target;
      var idx = Number(target.getAttribute('data-idx'));
      if (isNaN(idx) || !state.lines[idx]) return;
      var l = state.lines[idx];
      if (target.classList.contains('proforma-line-desc')) l.description = target.value;
      else if (target.classList.contains('proforma-line-code')) l.productCode = target.value;
      else if (target.classList.contains('proforma-line-price'))
        l.unitPriceCents = Number(target.value) || 0;
      else if (target.classList.contains('proforma-line-qty'))
        l.qtyMilli = Math.round((Number(target.value) || 0) * 1000);
      else if (target.classList.contains('proforma-line-disc'))
        l.discountPct = Number(target.value) || 0;
      recalcTotal();
    });
    els.linesWrap.addEventListener('click', function (e) {
      var btn = e.target.closest('.proforma-btn-delete-line');
      if (!btn) return;
      var idx = Number(btn.getAttribute('data-idx'));
      removeLineRow(idx);
    });

    var hasLines = state.lines.length > 0;
    els.saveBtn.disabled = !hasLines;
    els.deleteBtn.disabled = !!state.editingId;
    els.convertBtn.disabled = !hasLines || !!state.editingId;
  }

  function recalcTotal() {
    renderForm();
  }

  function saveForm(e) {
    if (e) e.preventDefault();
    if (!state.lines || state.lines.length === 0) {
      toast(t('proforma.error.no_lines', 'Adicione pelo menos uma linha.'), 'error');
      return;
    }
    // Validar linhas: nenhuma descrição vazia
    for (var i = 0; i < state.lines.length; i++) {
      if (!state.lines[i].description || String(state.lines[i].description).trim().length === 0) {
        toast(t('proforma.error.line_desc', 'Preencha a descrição de todas as linhas.'), 'error');
        return;
      }
    }

    var customerId = els.customerSelect ? els.customerSelect.value : '';
    var input = {
      customerId: customerId ? Number(customerId) : null,
      customerName: els.customerSelect
        ? els.customerSelect.options[els.customerSelect.selectedIndex]
          ? els.customerSelect.options[els.customerSelect.selectedIndex].text
          : ''
        : '',
      lines: state.lines,
      note: null,
      validUntil: null,
      status: state.editingId ? null : 'draft',
    };

    var ctx = engine();
    if (!ctx) return;
    var promise = state.editingId
      ? ctx.Proforma.update(state.editingId, {
          lines: input.lines,
          customer: input.customerId ? { id: input.customerId, name: input.customerName } : null,
        })
      : ctx.Proforma.create(input);

    promise
      .then(function () {
        closeForm();
        return refresh();
      })
      .catch(function (err) {
        toast(t('proforma.error.save', 'Erro ao salvar:') + ' ' + (err && err.message), 'error');
      });
  }

  // -----------------------------------------------------------------------
  // Detalhe
  // -----------------------------------------------------------------------
  function openDetail(id) {
    var doc = null;
    for (var i = 0; i < state.docs.length; i++) {
      if (state.docs[i].id === id) {
        doc = state.docs[i];
        break;
      }
    }
    if (!doc) return;

    var linesHtml = (doc.lines || [])
      .map(function (l) {
        return (
          '<tr>' +
          '<td>' +
          esc(l.description || '—') +
          '</td>' +
          '<td class="num">' +
          esc(qty(l.qtyMilli)) +
          '</td>' +
          '<td class="num">' +
          esc(money(l.unitPriceCents)) +
          '</td>' +
          '<td class="num">' +
          esc(l.discountPct ? l.discountPct + '%' : '—') +
          '</td>' +
          '</tr>'
        );
      })
      .join('');

    // Injetar modal simples se ainda não existir
    var modalId = 'proforma-detail-modal';
    var modal = document.getElementById(modalId);
    if (!modal) {
      modal = document.createElement('div');
      modal.id = modalId;
      modal.className = 'modal-overlay hidden';
      modal.innerHTML =
        '<div class="modal-box proforma-detail-modal-box">' +
        '<div class="modal-box-header">' +
        '<h2>' +
        esc(t('proforma.doc.detail_title', 'Detalhe da pro-forma')) +
        '</h2>' +
        '<button id="proforma-detail-close-btn" type="button" class="icon-btn" aria-label="Fechar">' +
        '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">' +
        '<line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>' +
        '</svg>' +
        '</button>' +
        '</div>' +
        '<div id="proforma-detail-body"></div>' +
        '</div>';
      document.body.appendChild(modal);
      document.getElementById('proforma-detail-close-btn').addEventListener('click', closeDetail);
      modal.addEventListener('click', function (e) {
        if (e.target === modal) closeDetail();
      });
    }
    document.getElementById('proforma-detail-body').innerHTML =
      '<dl class="proforma-doc-fields">' +
      '<div><dt>' +
      esc(t('proforma.doc.number', 'Número')) +
      '</dt><dd><strong>' +
      esc(doc.number) +
      '</strong></dd></div>' +
      '<div><dt>' +
      esc(t('proforma.doc.customer', 'Cliente')) +
      '</dt><dd>' +
      (doc.customer && doc.customer.name
        ? esc(doc.customer.name)
        : t('proforma.customer.guest', 'Consumidor final')) +
      '</dd></div>' +
      '<div><dt>' +
      esc(t('proforma.doc.status', 'Estado')) +
      '</dt><dd>' +
      statusBadge(doc.status) +
      '</dd></div>' +
      '<div><dt>' +
      esc(t('proforma.doc.created', 'Criada em')) +
      '</dt><dd>' +
      esc(fmtDate(doc.createdAt)) +
      '</dd></div>' +
      '<div><dt>' +
      esc(t('proforma.doc.valid_until', 'Validade')) +
      '</dt><dd>' +
      esc(fmtDate(doc.validUntil)) +
      '</dd></div>' +
      '<div><dt>' +
      esc(t('proforma.doc.total', 'Total')) +
      '</dt><dd><strong>' +
      esc(money(doc.grossCents)) +
      '</strong></dd></div>' +
      (doc.convertedSaleId
        ? '<div><dt>' +
          esc(t('proforma.doc.converted_sale', 'Convertida na venda')) +
          '</dt><dd>#' +
          esc(doc.convertedSaleId) +
          '</dd></div>'
        : '') +
      '</dl>' +
      '<h3 class="proforma-lines-title">' +
      esc(t('proforma.doc.lines', 'Linhas')) +
      '</h3>' +
      '<table class="proforma-lines-table"><thead><tr>' +
      '<th>' +
      esc(t('proforma.doc.desc', 'Descrição')) +
      '</th>' +
      '<th>' +
      esc(t('proforma.doc.qty', 'Qtd')) +
      '</th>' +
      '<th>' +
      esc(t('proforma.doc.unit_price', 'Preço un.')) +
      '</th>' +
      '<th>' +
      esc(t('proforma.doc.discount', 'Desc.')) +
      '</th>' +
      '</tr></thead><tbody>' +
      (linesHtml || '<tr><td colspan="4">—</td></tr>') +
      '</tbody></table>';
    modal.classList.remove('hidden');
    modal.classList.add('modal-visible');
  }

  function closeDetail() {
    var modal = document.getElementById('proforma-detail-modal');
    if (modal) {
      modal.classList.add('hidden');
      modal.classList.remove('modal-visible');
    }
  }

  // -----------------------------------------------------------------------
  // Ações da lista
  // -----------------------------------------------------------------------
  function setStatusNow(id, status) {
    var ctx = engine();
    if (!ctx) return;
    ctx.Proforma.setStatus(id, status)
      .then(refresh)
      .catch(function (err) {
        toast(
          t('proforma.error.status', 'Erro ao alterar estado:') + ' ' + (err && err.message),
          'error'
        );
      });
  }

  function convertNow(id) {
    var ctx = engine();
    if (!ctx) return;
    // Ver se há sessão de caixa aberta
    if (!root.db || !root.db.registerSessions) {
      toast(
        t('proforma.error.no_session', 'Não foi possível verificar a sessão de caixa.'),
        'error'
      );
      return;
    }
    root.db.registerSessions
      .where('status')
      .equals('open')
      .toArray()
      .then(function (sessions) {
        if (!sessions.length) {
          toast(
            t('proforma.error.open_session', 'Abra uma sessão de caixa antes de converter.'),
            'error'
          );
          return;
        }
        return ctx.Proforma.convertToSale(id, {
          registerSessionId: sessions[0].id,
          userName:
            (root.App &&
              root.App.state &&
              root.App.state.currentUser &&
              root.App.state.currentUser.username) ||
            null,
        });
      })
      .then(function (res) {
        if (!res) return;
        toast(
          t('proforma.msg.converted', 'Convertida em venda #') +
            res.saleId +
            (res.fiscalDoc ? ' · FT ' + res.fiscalDoc.docNo : ''),
          'success'
        );
        return refresh();
      })
      .catch(function (err) {
        toast(
          t('proforma.error.convert', 'Erro ao converter:') + ' ' + (err && err.message),
          'error'
        );
      });
  }

  function removeNow(id) {
    if (
      !confirm(t('proforma.confirm.delete', 'Tem a certeza que pretende excluir esta pro-forma?'))
    )
      return;
    var ctx = engine();
    if (!ctx) return;
    ctx.Proforma.remove(id)
      .then(refresh)
      .catch(function (err) {
        toast(t('proforma.error.delete', 'Erro ao excluir:') + ' ' + (err && err.message), 'error');
      });
  }

  var api = {
    init: init,
    onShow: onShow,
    refresh: refresh,
  };
  root.ProformaUI = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
