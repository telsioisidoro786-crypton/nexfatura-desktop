/**
 * purchases.js — NexFatura v4
 * Compras a fornecedores (entrada de mercadoria) e gestão de fornecedores.
 * Uma compra confirma dentro de uma transação: registo da compra, aumento de
 * stock dos produtos, atualização opcional do preço de custo e, quando paga
 * em dinheiro com o caixa aberto, movimento de caixa tipo "compra" (saída).
 * Vista restrita ao perfil Administrador.
 */
(function (window) {
  'use strict';

  var Purchases = {};
  var els = {};
  var allPurchases = [];
  var allSuppliers = [];
  var allProductsCache = [];
  var allPayables = []; // v1.9 (F1) — contas por pagar (open/partial)

  // Itens em construção no formulário de nova compra
  var draftItems = [];
  var editingSupplierId = null;
  // v1.8 (Sprint 4) — render por páginas (mesmo padrão de products/reports).
  var purchasesPager =
    window.App && window.App.createListPager
      ? window.App.createListPager({
          pageSize: 50,
          onMore: function () {
            renderList();
          },
        })
      : null;

  Purchases.init = function () {
    cacheEls();
    bindEvents();
    // Retornar promise do refresh para que boot() possa aguardar
    return refresh().catch(function (err) {
      console.error('[Purchases] Erro no init/refresh:', err);
      App.toast(App.t('purchases.load_error'), 'error');
    });
  };

  Purchases.onShow = function () {
    console.log('[Purchases] onShow() chamado');
    refresh().catch(function (err) {
      console.error('[Purchases] ERRO no onShow():', err);
    });
  };

  function cacheEls() {
    els.monthTotal = document.getElementById('purchases-month-total');
    els.monthCount = document.getElementById('purchases-month-count');
    els.searchInput = document.getElementById('purchases-search-input');
    els.list = document.getElementById('purchases-list');
    els.emptyState = document.getElementById('purchases-empty-state');
    els.addBtn = document.getElementById('purchases-add-btn');
    els.suppliersBtn = document.getElementById('purchases-suppliers-btn');
  }

  function bindEvents() {
    if (els.searchInput) els.searchInput.addEventListener('input', renderList);
    if (els.addBtn) els.addBtn.addEventListener('click', openPurchaseModal);
    if (els.suppliersBtn) els.suppliersBtn.addEventListener('click', openSuppliersModal);
  }

  function refresh() {
    return Promise.all([
      window.db.purchases.orderBy('createdAt').reverse().toArray(),
      window.db.suppliers.orderBy('name').toArray(),
      // v1.9 (F1) — dívidas reais a fornecedores
      window.db.payables.toArray(),
    ])
      .then(function (results) {
        allPurchases = results[0];
        allSuppliers = results[1];
        allPayables = results[2];
        return backfillPayables();
      })
      .then(function () {
        return window.db.products.orderBy('name').toArray();
      })
      .then(function (products) {
        allProductsCache = products;
        renderMetrics();
        renderList();
      });
  }

  /**
   * v1.9 (F1) — compras «a prazo» criadas ANTES da store payables existir
   * ficavam sem dívida registada. Backfill idempotente: para toda a compra
   * creditícia sem payable, cria um. Corre a cada refresh (barato: só escreve
   * quando falta algo).
   */
  function backfillPayables() {
    var withPayable = {};
    allPayables.forEach(function (p) {
      withPayable[p.purchaseId] = true;
    });
    var missing = allPurchases
      .filter(function (p) {
        return !p.paidCash && !withPayable[p.id];
      })
      .map(function (p) {
        return {
          purchaseId: p.id,
          supplierId: p.supplierId || null,
          supplierName: p.supplierName || null,
          total: Number(p.total) || 0,
          paidAmount: 0,
          status: 'open',
          createdAt: p.createdAt,
          backfilled: true, // v1.9 — distingue dívidas históricas das novas
        };
      });
    if (missing.length === 0) return Promise.resolve();
    return window.db.payables
      .bulkAdd(missing)
      .then(function () {
        return window.db.payables.toArray();
      })
      .then(function (all) {
        allPayables = all;
      });
  }

  var escapeHtml = window.App.escapeHtml; // centralizado em app.js

  function renderMetrics() {
    // Total de compras no mês corrente.
    var now = new Date();
    var monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
    var monthPurchases = allPurchases.filter(function (p) {
      return new Date(p.createdAt) >= monthStart;
    });
    var total = monthPurchases.reduce(function (sum, p) {
      return sum + p.total;
    }, 0);
    if (els.monthTotal) els.monthTotal.textContent = App.formatKz(total);
    if (els.monthCount) els.monthCount.textContent = monthPurchases.length;
  }

  function renderList() {
    var query = els.searchInput.value.trim().toLowerCase();
    if (purchasesPager) purchasesPager.reset(); // v1.8 — filtro mudou, 1ª página
    var filtered = allPurchases.filter(function (p) {
      if (!query) return true;
      var haystack =
        (p.supplierName || 'sem fornecedor') +
        ' ' +
        (p.items || [])
          .map(function (i) {
            return i.name;
          })
          .join(' ');
      return haystack.toLowerCase().indexOf(query) !== -1;
    });

    els.list.innerHTML = '';
    els.emptyState.classList.toggle('hidden', filtered.length !== 0);

    // v1.9 (F1) — dívidas a fornecedores visíveis ANTES da lista de compras.
    renderPayablesSection();

    // v1.8 — render por páginas (botão «Mostrar mais» no fim da lista).
    var renderRows = function (slice) {
      slice.forEach(function (p) {
        var itemsCount = (p.items || []).reduce(function (s, i) {
          return s + i.qty;
        }, 0);
        var row = document.createElement('button');
        row.type = 'button';
        row.className = 'purchase-row';
        row.innerHTML =
          '<div class="product-row-main">' +
          '<div class="product-row-name">' +
          escapeHtml(p.supplierName || 'Sem fornecedor') +
          (p.paidCash ? '' : ' <span class="tag-low">A prazo</span>') +
          '</div>' +
          '<div class="product-row-meta">' +
          App.formatDateTime(p.createdAt) +
          ' · ' +
          (p.items || []).length +
          ' produto(s)</div>' +
          '<div class="product-row-meta">' +
          escapeHtml(
            (p.items || [])
              .map(function (i) {
                return escapeHtml(i.name);
              })
              .join(', ')
              .slice(0, 60)
          ) +
          '</div>' +
          '</div>' +
          '<div class="sale-row-total">' +
          App.formatKz(p.total) +
          '<div class="product-row-meta">' +
          itemsCount +
          ' un.</div></div>';
        row.addEventListener('click', function () {
          openPurchaseDetailModal(p);
        });
        els.list.appendChild(row);
      });
    };
    if (purchasesPager) {
      purchasesPager.paginate(filtered, renderRows, els.list);
    } else {
      renderRows(filtered);
    }
  }

  // -----------------------------------------------------------------------
  // v1.9 (F1) — CONTAS POR PAGAR: a dívida deixa de ser cosmética.
  // «A prazo» cria um payable na MESMA transação da compra; liquidar é uma
  // SAÍDA DE DINHEIRO com movimento no caixa (sessão viva revalidada na tx).
  // -----------------------------------------------------------------------

  /** Puro/testável — quanto falta pagar. */
  Purchases.remainingOf = function (payable) {
    if (!payable) return 0;
    return Math.max(0, Number(payable.total) - Number(payable.paidAmount || 0));
  };

  /** Puro/testável — estado da dívida após cada pagamento. */
  Purchases.payableStatusAfter = function (total, paidAmount) {
    var t = Number(total) || 0;
    var p = Number(paidAmount) || 0;
    if (t > 0 && p >= t) return 'paid';
    if (p > 0) return 'partial';
    return 'open';
  };

  /** Puro/testável — movimento de saída do caixa (null sem sessão:
   *  o pagamento nunca sai «por magia» — exige caixa aberto). */
  Purchases.buildPayablePaymentMovement = function (payable, amount, session, userName, iso) {
    if (!session || !amount || !payable) return null;
    return {
      sessionId: session.id,
      type: 'pagamento_fornecedor',
      amount: Number(amount),
      reason:
        'Fornecedor' +
        (payable.supplierName ? ' — ' + payable.supplierName : '') +
        ' · compra #' +
        payable.purchaseId,
      userName: userName,
      createdAt: iso,
    };
  };

  function openPayables() {
    return allPayables.filter(function (p) {
      return p.status !== 'paid';
    });
  }

  function renderPayablesSection() {
    // Mesmo padrão do banner COD do Caixa: id fixo + remove antes de inserir
    // (renderList corre a cada tecla — sem isto acumularia banners).
    var old = document.getElementById('purchases-payables-banner');
    if (old) old.remove();
    var pending = openPayables();
    if (pending.length === 0) return;
    var debtTotal = pending.reduce(function (s, p) {
      return s + Purchases.remainingOf(p);
    }, 0);

    var box = document.createElement('div');
    box.id = 'purchases-payables-banner';
    box.style.cssText =
      'background:#FFF7E6;border:1px solid #F59E0B;border-radius:8px;padding:10px;margin:0 0 12px;';
    box.innerHTML =
      '<strong>Contas por pagar: ' +
      App.formatKz(debtTotal) +
      '</strong>' +
      '<div class="movement-row-reason">' +
      pending.length +
      ' compra(s) a prazo com dívida ativa. Liquidar regista a SAÍDA de dinheiro no caixa.</div>';

    var listEl = document.createElement('div');
    pending.forEach(function (payable) {
      var row = document.createElement('div');
      row.className = 'movement-row';
      row.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:8px;';
      var label = document.createElement('div');
      label.innerHTML =
        '<div>' +
        escapeHtml(payable.supplierName || 'Sem fornecedor') +
        ' · compra #' +
        payable.purchaseId +
        '</div>' +
        '<div class="product-row-meta">Falta ' +
        App.formatKz(Purchases.remainingOf(payable)) +
        ' de ' +
        App.formatKz(payable.total) +
        (payable.backfilled ? ' · dívida histórica' : '') +
        '</div>';
      var wrap = document.createElement('div');
      wrap.style.display = 'flex';
      wrap.style.gap = '6px';
      wrap.style.alignItems = 'center';
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'btn btn-outline btn-sm';
      btn.textContent = 'Liquidar (' + App.formatKz(Purchases.remainingOf(payable)) + ')';
      btn.addEventListener('click', function () {
        settlePayable(payable, btn);
      });
      wrap.appendChild(btn);
      // v1.10 — pagamento parcial: o utilizador define o valor.
      var partialBtn = document.createElement('button');
      partialBtn.type = 'button';
      partialBtn.className = 'btn btn-outline btn-sm';
      partialBtn.textContent = 'Parcial';
      partialBtn.addEventListener('click', function () {
        settlePayablePartial(payable, partialBtn);
      });
      wrap.appendChild(partialBtn);
      row.appendChild(label);
      row.appendChild(wrap);
      listEl.appendChild(row);
    });

    box.appendChild(listEl);
    els.list.parentNode.insertBefore(box, els.list);
  }

  /**
   * Liquidação TOTAL de uma conta: saída real de dinheiro. Duas camadas
   * (padrão B1): trava no botão + sessão viva revalidada DENTRO da tx.
   * @param {Object} payable conta a liquidar
   * @param {HTMLButtonElement} btn botão que disparou (para a trava)
   */
  function settlePayable(payable, btn) {
    var remaining = Purchases.remainingOf(payable);
    if (remaining <= 0) return;
    App.confirm(
      App.tf(
        'purchases.payable.confirm_settle',
        App.formatKz(remaining),
        payable.supplierName || '(sem nome)'
      ),
      { confirmText: App.t('purchases.payable.settle') }
    ).then(function (ok) {
      if (!ok) return;
      btn.disabled = true;

      function fail(err) {
        console.error(err);
        App.toast(
          App.tf(
            'purchases.payable.settle_error',
            err && err.message ? err.message : App.t('purchases.unknown_error')
          ),
          'error'
        );
        if (btn.isConnected) btn.disabled = false;
      }

      App.getOpenSession()
        .then(function (session) {
          if (!session) {
            App.toast(App.t('purchases.payable.open_register'), 'error');
            if (btn.isConnected) btn.disabled = false;
            return;
          }
          var nowIso = new Date().toISOString();
          var userName = operatorName();
          return window.db
            .transaction(
              'rw',
              window.db.payables,
              window.db.registerMovements,
              window.db.registerSessions,
              function () {
                // Revalidação DENTRO da tx (padrão pdv/purchases): nada nasce
                // ancorado numa sessão morta nem paga duas vezes a mesma conta.
                return window.db.registerSessions
                  .get(session.id)
                  .then(function (s) {
                    if (!s || s.status !== 'open') {
                      throw new Error('O caixa fechou-se entretanto — nada foi gravado.');
                    }
                    return window.db.payables.get(payable.id);
                  })
                  .then(function (fresh) {
                    if (!fresh || fresh.status === 'paid') {
                      throw new Error('Esta conta já foi liquidada entretanto.');
                    }
                    var pay = Purchases.remainingOf(fresh); // sempre o restante exato
                    var movement = Purchases.buildPayablePaymentMovement(
                      fresh,
                      pay,
                      session,
                      userName,
                      nowIso
                    );
                    window.db.registerMovements.add(movement);
                    return window.db.payables
                      .update(fresh.id, {
                        paidAmount: Number(fresh.paidAmount || 0) + pay,
                        status: Purchases.payableStatusAfter(
                          fresh.total,
                          Number(fresh.paidAmount || 0) + pay
                        ),
                        settledAt: nowIso,
                        settledBy: userName,
                      })
                      .then(function () {
                        return pay;
                      });
                  });
              }
            )
            .then(function (paid) {
              App.toast(App.tf('purchases.payable.paid', App.formatKz(paid)), 'success');
              if (App.refreshRegisterBadge) App.refreshRegisterBadge();
              refresh();
            })
            .catch(fail);
        })
        .catch(fail);
    });
  }

  function operatorName() {
    return window.App && window.App.state.currentUser
      ? window.App.state.currentUser.username
      : null;
  }

  /** v1.9 (F1) — dívida restante de uma compra (0 se paga/à vista). */
  function debtOf(purchase) {
    var payable = allPayables.find(function (p) {
      return p.purchaseId === purchase.id;
    });
    if (!payable && purchase.paidCash) return 0;
    // Sem registo (legado ainda não backfilled): assume o total em aberto.
    return payable ? Purchases.remainingOf(payable) : Math.max(0, Number(purchase.total) || 0);
  }

  // v1.10 — lógica pura de divisão: quanto pagámos do restante?
  // Testável fora do browser. Devolve null se o valor pedido for inválido.
  Purchases.settleSplit = function (total, paidAmount, requested) {
    var remaining = Math.max(0, (Number(total) || 0) - (Number(paidAmount) || 0));
    requested = Number(requested) || 0;
    if (remaining <= 0 || requested <= 0) return null;
    var pay = Math.min(requested, remaining);
    return { pay: pay, isFull: pay >= remaining };
  };

  /**
   * v1.10 — Pagamento parcial: o utilizador indica o valor.
   * Mantém as 2 camadas B1: trava + sessão viva revalidada dentro da tx.
   */
  function settlePayablePartial(payable, btn) {
    var remaining = Purchases.remainingOf(payable);
    if (remaining <= 0) return;
    var raw = window.prompt(
      'Quanto quer pagar?\nRestante: ' + App.formatKz(remaining),
      String(Math.round(remaining))
    );
    if (raw === null) return; // cancelou
    var split = Purchases.settleSplit(payable.total, payable.paidAmount, raw);
    if (!split) {
      App.toast(App.tf('purchases.payable.invalid_amount', App.formatKz(remaining)), 'error');
      return;
    }

    btn.disabled = true;

    function fail(err) {
      console.error(err);
      App.toast(
        App.tf(
          'purchases.pay_error',
          err && err.message ? err.message : App.t('purchases.unknown_error')
        ),
        'error'
      );
      if (btn.isConnected) btn.disabled = false;
    }

    App.getOpenSession()
      .then(function (session) {
        if (!session) {
          App.toast(App.t('purchases.open_register'), 'error');
          if (btn.isConnected) btn.disabled = false;
          return;
        }
        var nowIso = new Date().toISOString();
        var userName = operatorName();
        return window.db
          .transaction(
            'rw',
            window.db.payables,
            window.db.registerMovements,
            window.db.registerSessions,
            function () {
              return window.db.registerSessions
                .get(session.id)
                .then(function (s) {
                  if (!s || s.status !== 'open') throw new Error('O caixa fechou entretanto.');
                  return window.db.payables.get(payable.id);
                })
                .then(function (fresh) {
                  if (!fresh || fresh.status === 'paid')
                    throw new Error('Conta já paga entretanto.');
                  var freshSplit = Purchases.settleSplit(fresh.total, fresh.paidAmount, raw);
                  if (!freshSplit) throw new Error('Valor inválido.');
                  var movement = Purchases.buildPayablePaymentMovement(
                    fresh,
                    freshSplit.pay,
                    session,
                    userName,
                    nowIso
                  );
                  window.db.registerMovements.add(movement);
                  var newPaid = Number(fresh.paidAmount || 0) + freshSplit.pay;
                  var patch = {
                    paidAmount: newPaid,
                    status: Purchases.payableStatusAfter(fresh.total, newPaid),
                  };
                  if (patch.status === 'paid') {
                    patch.settledAt = nowIso;
                    patch.settledBy = userName;
                  }
                  return window.db.payables.update(fresh.id, patch).then(function () {
                    return freshSplit;
                  });
                });
            }
          )
          .then(function (split) {
            var msg = split.isFull
              ? App.tf('purchases.payable.partial_full', App.formatKz(split.pay))
              : App.tf(
                  'purchases.payable.partial_partial',
                  App.formatKz(split.pay),
                  App.formatKz(Purchases.remainingOf(payable))
                );
            App.toast(msg, 'success');
            if (App.refreshRegisterBadge) App.refreshRegisterBadge();
            refresh();
          })
          .catch(fail);
      })
      .catch(fail);
  }

  // -----------------------------------------------------------------------
  // Detalhe de uma compra (modal dinâmico)
  // -----------------------------------------------------------------------
  function openPurchaseDetailModal(purchase) {
    var itemsHtml = (purchase.items || [])
      .map(function (i) {
        return (
          '<div class="sale-detail-item"><span>' +
          escapeHtml(i.name) +
          ' x' +
          i.qty +
          ' @ ' +
          App.formatKz(i.costPrice) +
          '</span><span>' +
          App.formatKz(i.costPrice * i.qty) +
          '</span></div>'
        );
      })
      .join('');

    var overlay = document.createElement('div');
    overlay.className = 'modal-overlay';
    overlay.innerHTML =
      '<div class="modal-box">' +
      '<div class="modal-box-header"><h2>Detalhe da Compra</h2></div>' +
      '<p class="card-subtitle">' +
      escapeHtml(purchase.supplierName || 'Sem fornecedor') +
      ' · ' +
      App.formatDateTime(purchase.createdAt) +
      '</p>' +
      '<div class="sale-detail-items">' +
      itemsHtml +
      '</div>' +
      '<div class="sale-detail-totals">' +
      '<div class="sale-detail-item sale-detail-grand"><span>Total</span><span>' +
      App.formatKz(purchase.total) +
      '</span></div>' +
      '<div class="sale-detail-item"><span>Pagamento</span><span>' +
      (purchase.paidCash ? 'Dinheiro' : 'A prazo') +
      '</span></div>' +
      // v1.9 (F1) — a dívida deixa de ser invisível no detalhe.
      (!purchase.paidCash
        ? '<div class="sale-detail-item"><span>Dívida</span><span>' +
          (debtOf(purchase) > 0
            ? '<strong>' + App.formatKz(debtOf(purchase)) + '</strong> em aberto'
            : 'Liquidada') +
          '</span></div>'
        : '') +
      (purchase.userName
        ? '<div class="sale-detail-item"><span>Registada por</span><span>' +
          escapeHtml(purchase.userName) +
          '</span></div>'
        : '') +
      '</div>' +
      '<button type="button" class="btn btn-primary btn-block" data-action="close">Fechar</button>' +
      '</div>';
    document.body.appendChild(overlay);
    requestAnimationFrame(function () {
      overlay.classList.add('modal-visible');
    });

    function close() {
      overlay.classList.remove('modal-visible');
      setTimeout(function () {
        overlay.remove();
      }, 200);
    }
    overlay.addEventListener('click', function (e) {
      if (e.target === overlay) close();
    });
    overlay.querySelector('[data-action="close"]').addEventListener('click', close);
  }

  // -----------------------------------------------------------------------
  // Gestão de Fornecedores (CRUD)
  // -----------------------------------------------------------------------
  function openSuppliersModal() {
    var listHtml = allSuppliers
      .map(function (s) {
        return (
          '<div class="supplier-row" data-id="' +
          s.id +
          '">' +
          '<div class="product-row-main" data-action="edit">' +
          '<div class="product-row-name">' +
          escapeHtml(s.name) +
          '</div>' +
          '<div class="product-row-meta">' +
          escapeHtml(s.phone || '—') +
          (s.notes ? ' · ' + escapeHtml(s.notes) : '') +
          '</div>' +
          '</div>' +
          '<button type="button" class="qty-remove" data-action="delete" aria-label="Eliminar"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg></button>' +
          '</div>'
        );
      })
      .join('');

    var overlay = document.createElement('div');
    overlay.className = 'modal-overlay';
    overlay.innerHTML =
      '<div class="modal-box suppliers-modal-box">' +
      '<div class="modal-box-header"><h2>Fornecedores</h2></div>' +
      '<div class="printers-list">' +
      (listHtml ||
        '<p class="empty-hint">Nenhum fornecedor registado. Adicione o primeiro abaixo.</p>') +
      '</div>' +
      '<label class="field-label">Novo fornecedor</label>' +
      '<input id="supplier-field-name" type="text" class="input-field" placeholder="Nome do fornecedor">' +
      '<input id="supplier-field-phone" type="text" class="input-field" placeholder="Telefone (opcional)" style="margin-top:8px;">' +
      '<input id="supplier-field-notes" type="text" class="input-field" placeholder="Notas (opcional)" style="margin-top:8px;">' +
      '<button type="button" class="btn btn-primary btn-block" data-action="add">Adicionar Fornecedor</button>' +
      '<button type="button" class="btn btn-ghost btn-block" data-action="close">Fechar</button>' +
      '</div>';
    document.body.appendChild(overlay);
    requestAnimationFrame(function () {
      overlay.classList.add('modal-visible');
    });

    function close() {
      overlay.classList.remove('modal-visible');
      setTimeout(function () {
        overlay.remove();
      }, 200);
    }
    overlay.addEventListener('click', function (e) {
      if (e.target === overlay) close();
    });
    overlay.querySelector('[data-action="close"]').addEventListener('click', close);

    overlay.querySelector('[data-action="add"]').addEventListener('click', function () {
      var nameInput = overlay.querySelector('#supplier-field-name');
      var phoneInput = overlay.querySelector('#supplier-field-phone');
      var notesInput = overlay.querySelector('#supplier-field-notes');
      var name = nameInput.value.trim();
      if (!name) {
        App.toast(App.t('purchases.suppliers.name_required'), 'error');
        return;
      }
      window.db.suppliers
        .add({
          name: name,
          phone: phoneInput.value.trim(),
          notes: notesInput.value.trim(),
          createdAt: new Date().toISOString(),
        })
        .then(function () {
          App.toast(App.t('purchases.suppliers.added'), 'success');
          close();
          refresh().then(openSuppliersModal);
        })
        .catch(function (err) {
          console.error(err);
          App.toast(App.t('purchases.suppliers.add_error'), 'error');
        });
    });

    // Editar / eliminar fornecedores existentes
    overlay.querySelectorAll('.supplier-row').forEach(function (rowEl) {
      var id = Number(rowEl.getAttribute('data-id'));
      rowEl.querySelector('[data-action="edit"]').addEventListener('click', function () {
        var supplier = allSuppliers.find(function (s) {
          return s.id === id;
        });
        if (!supplier) return;
        close();
        openSupplierFormModal(supplier);
      });
      rowEl.querySelector('[data-action="delete"]').addEventListener('click', function (e) {
        e.stopPropagation();
        App.confirm(App.t('purchases.suppliers.delete_confirm'), {
          dangerous: true,
          confirmText: App.t('purchases.suppliers.delete'),
        })
          .then(function (ok) {
            if (!ok) return Promise.resolve(null);
            return window.db.purchases
              .where('supplierId')
              .equals(id)
              .count()
              .then(function (count) {
                if (count > 0) {
                  App.toast(App.t('purchases.suppliers.delete_has_purchases'), 'error');
                  return null;
                }
                // v1.9 (F1) — fornecedor com dívida ativa também fica protegido.
                return window.db.payables
                  .where('supplierId')
                  .equals(id)
                  .toArray()
                  .then(function (debts) {
                    if (
                      debts.some(function (d) {
                        return d.status !== 'paid';
                      })
                    ) {
                      App.toast(App.t('purchases.suppliers.delete_has_debts'), 'error');
                      return null;
                    }
                    return window.db.suppliers.delete(id).then(function () {
                      App.toast(App.t('purchases.suppliers.deleted'), 'success');
                      close();
                      refresh();
                    });
                  });
              });
          })
          .catch(function (err) {
            console.error(err);
            App.toast(App.t('purchases.suppliers.delete_error'), 'error');
          });
      });
    });
  }

  function openSupplierFormModal(supplier) {
    editingSupplierId = supplier.id;
    var overlay = document.createElement('div');
    overlay.className = 'modal-overlay';
    overlay.innerHTML =
      '<div class="modal-box">' +
      '<div class="modal-box-header"><h2>Editar Fornecedor</h2></div>' +
      '<label class="field-label">Nome</label>' +
      '<input id="supplier-edit-name" type="text" class="input-field" value="' +
      escapeHtml(supplier.name) +
      '">' +
      '<label class="field-label" style="margin-top:8px;">Telefone</label>' +
      '<input id="supplier-edit-phone" type="text" class="input-field" value="' +
      escapeHtml(supplier.phone || '') +
      '">' +
      '<label class="field-label" style="margin-top:8px;">Notas</label>' +
      '<input id="supplier-edit-notes" type="text" class="input-field" value="' +
      escapeHtml(supplier.notes || '') +
      '">' +
      '<button type="button" class="btn btn-primary btn-block" data-action="save">Guardar</button>' +
      '<button type="button" class="btn btn-ghost btn-block" data-action="cancel">Cancelar</button>' +
      '</div>';
    document.body.appendChild(overlay);
    requestAnimationFrame(function () {
      overlay.classList.add('modal-visible');
    });

    function close() {
      overlay.classList.remove('modal-visible');
      setTimeout(function () {
        overlay.remove();
      }, 200);
      editingSupplierId = null;
    }
    overlay.addEventListener('click', function (e) {
      if (e.target === overlay) close();
    });
    overlay.querySelector('[data-action="cancel"]').addEventListener('click', close);
    overlay.querySelector('[data-action="save"]').addEventListener('click', function () {
      var name = overlay.querySelector('#supplier-edit-name').value.trim();
      if (!name) {
        App.toast(App.t('purchases.suppliers.name_required'), 'error');
        return;
      }
      window.db.suppliers
        .update(supplier.id, {
          name: name,
          phone: overlay.querySelector('#supplier-edit-phone').value.trim(),
          notes: overlay.querySelector('#supplier-edit-notes').value.trim(),
        })
        .then(function () {
          App.toast(App.t('purchases.suppliers.updated'), 'success');
          close();
          refresh().then(openSuppliersModal);
        })
        .catch(function (err) {
          console.error(err);
          App.toast(App.t('purchases.suppliers.save_error'), 'error');
        });
    });
  }

  // -----------------------------------------------------------------------
  // Nova compra (entrada de mercadoria)
  // -----------------------------------------------------------------------
  function openPurchaseModal() {
    draftItems = [];

    var supplierOptions =
      '<option value="">— Sem fornecedor —</option>' +
      allSuppliers
        .map(function (s) {
          return '<option value="' + s.id + '">' + escapeHtml(s.name) + '</option>';
        })
        .join('');
    var productOptions = allProductsCache
      .map(function (p) {
        return (
          '<option value="' +
          p.id +
          '">' +
          escapeHtml(p.name) +
          ' (' +
          p.stockQuantity +
          ' un.)</option>'
        );
      })
      .join('');

    var overlay = document.createElement('div');
    overlay.className = 'modal-overlay';
    overlay.innerHTML =
      '<div class="modal-box purchase-modal-box">' +
      '<div class="modal-box-header"><h2>Nova Compra</h2></div>' +
      '<label class="field-label">Fornecedor</label>' +
      '<select id="purchase-supplier-select" class="select-field">' +
      supplierOptions +
      '</select>' +
      '<label class="field-label" style="margin-top:10px;">Produto</label>' +
      '<select id="purchase-product-select" class="select-field">' +
      productOptions +
      '</select>' +
      '<div class="input-with-button" style="margin-top:8px;">' +
      '<input id="purchase-qty-input" type="number" min="1" value="1" class="input-field" placeholder="Qtd">' +
      '<input id="purchase-cost-input" type="text" inputmode="decimal" class="input-field" placeholder="Custo unit. Kz">' +
      '<button type="button" class="btn btn-outline btn-sm" data-action="add-item">Adicionar</button>' +
      '</div>' +
      '<div class="input-with-button" style="margin-top:6px;">' +
      '<input id="purchase-batch-input" type="text" class="input-field" placeholder="Lote (opcional)">' +
      '<input id="purchase-expiry-input" type="date" class="input-field" placeholder="Validade (opcional)">' +
      '</div>' +
      '<div id="purchase-draft-items" class="return-items-list"></div>' +
      '<label class="update-auto-row" style="margin-top:10px;"><span>Atualizar custo do produto</span>' +
      '<input id="purchase-update-cost" type="checkbox" checked></label>' +
      '<label class="update-auto-row"><span>Pago em dinheiro agora</span>' +
      '<input id="purchase-paid-cash" type="checkbox" checked></label>' +
      '<p class="card-subtitle" id="purchase-total-display">Total: ' +
      App.formatKz(0) +
      '</p>' +
      '<button type="button" class="btn btn-primary btn-block btn-lg" data-action="confirm">Confirmar Compra</button>' +
      '<button type="button" class="btn btn-ghost btn-block" data-action="cancel">Cancelar</button>' +
      '</div>';
    document.body.appendChild(overlay);
    requestAnimationFrame(function () {
      overlay.classList.add('modal-visible');
    });

    function close() {
      overlay.classList.remove('modal-visible');
      setTimeout(function () {
        overlay.remove();
      }, 200);
    }
    overlay.addEventListener('click', function (e) {
      if (e.target === overlay) close();
    });
    overlay.querySelector('[data-action="cancel"]').addEventListener('click', close);

    function renderDraft() {
      var container = overlay.querySelector('#purchase-draft-items');
      var total = draftItems.reduce(function (sum, i) {
        return sum + i.costPrice * i.qty;
      }, 0);
      container.innerHTML = draftItems
        .map(function (i, idx) {
          return (
            '<div class="cart-item-row"><div class="cart-item-info">' +
            '<div class="cart-item-name">' +
            escapeHtml(i.name) +
            '</div>' +
            '<div class="cart-item-price">' +
            i.qty +
            ' × ' +
            App.formatKz(i.costPrice) +
            '</div>' +
            '</div><div class="cart-item-controls">' +
            '<button type="button" class="qty-remove" data-remove="' +
            idx +
            '" aria-label="Remover"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg></button>' +
            '</div></div>'
          );
        })
        .join('');
      container.querySelectorAll('[data-remove]').forEach(function (btn) {
        btn.addEventListener('click', function () {
          draftItems.splice(Number(btn.getAttribute('data-remove')), 1);
          renderDraft();
        });
      });
      overlay.querySelector('#purchase-total-display').textContent =
        'Total: ' + App.formatKz(total);
    }

    overlay.querySelector('[data-action="add-item"]').addEventListener('click', function () {
      var productId = Number(overlay.querySelector('#purchase-product-select').value);
      var qty = parseInt(overlay.querySelector('#purchase-qty-input').value, 10);
      var cost = App.parseCurrencyInput(overlay.querySelector('#purchase-cost-input').value);
      var product = allProductsCache.find(function (p) {
        return p.id === productId;
      });
      if (!product) {
        App.toast(App.t('purchases.select_product'), 'error');
        return;
      }
      if (isNaN(qty) || qty < 1) {
        App.toast(App.t('purchases.invalid_quantity'), 'error');
        return;
      }
      if (cost <= 0) {
        App.toast(App.t('purchases.cost_required'), 'error');
        return;
      }
      var lote = String(overlay.querySelector('#purchase-batch-input').value || '').trim();
      var validade = String(overlay.querySelector('#purchase-expiry-input').value || '').trim();
      var existing = draftItems.find(function (i) {
        return i.productId === productId && i.batch === lote && i.expiry === validade;
      });
      if (existing) {
        existing.qty += qty;
        existing.costPrice = cost; // último custo indicado prevalece
      } else {
        draftItems.push({
          productId: productId, name: product.name, qty: qty, costPrice: cost,
          batch: lote, expiry: validade,
        });
      }
      overlay.querySelector('#purchase-qty-input').value = '1';
      overlay.querySelector('#purchase-cost-input').value = '';
      overlay.querySelector('#purchase-batch-input').value = '';
      overlay.querySelector('#purchase-expiry-input').value = '';
      renderDraft();
    });

    // v1.9 (Sprint 6) — trava anti-duplo-toque + sessão FRESCA revalidada
    // dentro da tx (padrão B1/pdv): dois toques rápidos já não duplicam
    // compra/stock/caixa; e o fecho do caixa entre abrir o modal e confirmar
    // é apanhado ANTES de gravar qualquer coisa.
    var confirmBtn = overlay.querySelector('[data-action="confirm"]');
    var processing = false;

    confirmBtn.addEventListener('click', function () {
      if (processing) return;
      if (draftItems.length === 0) {
        App.toast(App.t('purchases.empty_draft'), 'error');
        return;
      }
      processing = true;
      confirmBtn.disabled = true;

      var total = draftItems.reduce(function (sum, i) {
        return sum + i.costPrice * i.qty;
      }, 0);
      var supplierId = Number(overlay.querySelector('#purchase-supplier-select').value) || null;
      var supplier = allSuppliers.find(function (s) {
        return s.id === supplierId;
      });
      var paidCash = overlay.querySelector('#purchase-paid-cash').checked;
      var updateCost = overlay.querySelector('#purchase-update-cost').checked;

      function fail(err) {
        console.error(err);
        App.toast(
          App.tf(
            'purchases.save_error',
            err && err.message ? err.message : App.t('purchases.unknown_error')
          ),
          'error'
        );
        processing = false;
        confirmBtn.disabled = false;
      }
      function finish(moneyEntered, wasCredit) {
        if (moneyEntered) {
          App.toast(App.t('purchases.registered_cash'), 'success');
        } else if (wasCredit) {
          App.toast(App.t('purchases.registered_credit'), 'success');
        } else {
          // v1.9 — honesto: pagou em dinheiro com o caixa FECHADO (avisou antes).
          App.toast(App.t('purchases.registered_closed'), 'warning');
        }
        if (App.refreshRegisterBadge) App.refreshRegisterBadge();
        close();
        refresh();
      }

      function process(liveSession) {
        var nowIso = new Date().toISOString();
        var userName =
          window.App && window.App.state.currentUser ? window.App.state.currentUser.username : null;

        return window.db.transaction(
          'rw',
          window.db.purchases,
          window.db.products,
          window.db.registerMovements,
          window.db.registerSessions,
          window.db.payables,
          window.db.stockMovements,
          function () {
            // Revalidação DENTRO da tx: se o caixa fechou enquanto o operador
            // revia o modal, o movimento nunca nasce ancorado numa sessão morta.
            var livePromise =
              paidCash && liveSession
                ? window.db.registerSessions.get(liveSession.id).then(function (s) {
                    if (!s || s.status !== 'open') {
                      throw new Error(
                        'O caixa fechou-se entretanto — nada foi gravado. Abra o caixa e confirme novamente.'
                      );
                    }
                    return s;
                  })
                : Promise.resolve(null);

            return livePromise.then(function (live) {
              return window.db.purchases
                .add({
                  supplierId: supplierId,
                  supplierName: supplier ? supplier.name : null,
                  items: draftItems.map(function (i) {
                    return {
                      productId: i.productId,
                      name: i.name,
                      qty: i.qty,
                      costPrice: i.costPrice,
                      batch: i.batch || '',
                      expiry: i.expiry || '',
                    };
                  }),
                  total: total,
                  paidCash: paidCash,
                  userName: userName,
                  createdAt: nowIso,
                })
                .then(function (purchaseId) {
                  // v1.24 — rastreio de lotes/validades das linhas que os informaram.
                  if (window.Batches && window.Batches.registrar) {
                    draftItems.forEach(function (i) {
                      if (i.batch || i.expiry) {
                        window.Batches.registrar({
                          productId: i.productId,
                          batch: i.batch,
                          expiry: i.expiry,
                          qty: i.qty,
                          purchaseId: purchaseId,
                        }).catch(function () {});
                      }
                    });
                  }
                  // v1.9 (F1) — compra a prazo NASCE com a dívida registada
                  // na mesma transação: impossível haver compra sem dívida.
                  var payableAdd = paidCash
                    ? Promise.resolve(null)
                    : window.db.payables.add({
                        purchaseId: purchaseId,
                        supplierId: supplierId,
                        supplierName: supplier ? supplier.name : null,
                        total: total,
                        paidAmount: 0,
                        status: 'open',
                        createdAt: nowIso,
                      });
                  var stockUps = draftItems.map(function (i) {
                    return window.db.products.get(i.productId).then(function (product) {
                      if (!product) return;
                      var newStock = product.stockQuantity + i.qty;
                      // v1.10 (F2) — trilha: entrada de mercadoria pela compra.
                      var trail = App.buildStockMovement(i.productId, 'purchase', i.qty, newStock, {
                        refType: 'purchase',
                        refId: purchaseId,
                        userName: userName,
                      });
                      if (trail) window.db.stockMovements.add(trail);
                      var patch = {
                        stockQuantity: newStock,
                        updatedAt: nowIso,
                      };
                      // v4 — atualiza também o preço de custo do produto, se pedido.
                      if (updateCost) patch.costPrice = i.costPrice;
                      return window.db.products.update(i.productId, patch);
                    });
                  });
                  var movement = live
                    ? window.db.registerMovements.add({
                        sessionId: live.id,
                        type: 'compra',
                        amount: total,
                        reason:
                          'Compra' +
                          (supplier ? ' — ' + supplier.name : '') +
                          ' (' +
                          draftItems.reduce(function (s, i) {
                            return s + i.qty;
                          }, 0) +
                          ' un.)',
                        userName: userName,
                        createdAt: nowIso,
                      })
                    : Promise.resolve(null);
                  return Promise.all([Promise.all(stockUps), payableAdd, movement]).then(
                    function () {
                      // v1.14 — entrada de stock pela compra: atualiza o alerta de stock baixo
                      if (window.App.refreshStockAlert) window.App.refreshStockAlert(false);
                      return !!live;
                    }
                  );
                });
            });
          }
        );
      }

      var ready = paidCash ? App.getOpenSession() : Promise.resolve(null);
      ready
        .then(function (session) {
          if (!paidCash) {
            return process(null).then(function () {
              finish(false, true);
            });
          }
          if (session) {
            return process(session).then(function (entered) {
              finish(entered, false);
            });
          }
          // Dinheiro + caixa fechado: aviso explícito (comportamento antigo preservado).
          return App.confirm(App.t('purchases.register_closed_confirm'), {
            dangerous: true,
            confirmText: App.t('purchases.continue'),
          }).then(function (ok) {
            if (!ok) {
              processing = false;
              confirmBtn.disabled = false;
              return;
            }
            return process(null).then(function () {
              finish(false, false);
            });
          });
        })
        .catch(fail);
    });

    renderDraft();
  }

  window.Purchases = Purchases;
})(window);
