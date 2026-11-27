/**
 * register.js — Mini-PDV Offline
 * Caixa e Movimentações: abertura de caixa, sangria, suprimento e
 * fecho cego de caixa (blind close with expected vs actual reconciliation).
 */
(function (window) {
  'use strict';

  var Register = {};
  var els = {};
  var currentSession = null;

  Register.init = function () {
    cacheEls();
    bindEvents();
    // Retornar promise do refresh para que boot() possa aguardar
    return refresh().catch(function (err) {
      console.error('[Register] Erro no init/refresh:', err);
      App.toast(App.t('register.load_error'), 'error');
    });
  };

  Register.onShow = function () {
    console.log('[Register] onShow() chamado');
    refresh().catch(function (err) {
      console.error('[Register] ERRO no onShow():', err);
    });
  };

  function cacheEls() {
    els.closedView = document.getElementById('register-closed-view');
    els.openView = document.getElementById('register-open-view');

    els.openingFloatInput = document.getElementById('register-opening-float-input');
    els.openBtn = document.getElementById('register-open-btn');

    els.sessionOpenedAt = document.getElementById('register-session-opened-at');
    els.sessionOpenedBy = document.getElementById('register-session-opened-by'); // v6
    els.sessionDuration = document.getElementById('register-session-duration'); // v6
    els.sessionFloat = document.getElementById('register-session-float');
    els.sessionCashSales = document.getElementById('register-session-cash-sales');
    els.sessionExpected = document.getElementById('register-session-expected');
    // v6 — estatísticas da sessão
    els.statSalesCount = document.getElementById('stat-sales-count');
    els.statSalesTotal = document.getElementById('stat-sales-total');
    els.statAvgTicket = document.getElementById('stat-avg-ticket');
    els.statDiscounts = document.getElementById('stat-discounts');
    els.methodList = document.getElementById('register-method-list');
    els.historyList = document.getElementById('register-history-list');
    els.movementsList = document.getElementById('register-movements-list');
    els.sangriaBtn = document.getElementById('register-sangria-btn');
    els.suprimentoBtn = document.getElementById('register-suprimento-btn');
    els.closeBtn = document.getElementById('register-close-btn');

    els.movementModal = document.getElementById('register-movement-modal');
    els.movementTitle = document.getElementById('register-movement-title');
    els.movementForm = document.getElementById('register-movement-form');
    els.movementAmount = document.getElementById('register-movement-amount');
    els.movementReason = document.getElementById('register-movement-reason');
    els.movementCloseBtn = document.getElementById('register-movement-close-btn');

    els.closeModal = document.getElementById('register-close-modal');
    els.closeExpectedDisplay = document.getElementById('register-close-expected-display');
    els.closeActualInput = document.getElementById('register-close-actual-input');
    els.closeDiffRow = document.getElementById('register-close-diff-row');
    els.closeDiffDisplay = document.getElementById('register-close-diff-display');
    els.closeConfirmBtn = document.getElementById('register-close-confirm-btn');
    els.closeCancelBtn = document.getElementById('register-close-cancel-btn');

    // v3 — Relatório Z do fecho de caixa
    els.zModal = document.getElementById('z-report-modal');
    els.zContent = document.getElementById('z-report-content');
    els.zPrintBtn = document.getElementById('z-report-print-btn');
    els.zCloseBtn = document.getElementById('z-report-close-btn');
  }

  function bindEvents() {
    if (els.openBtn) els.openBtn.addEventListener('click', onOpenRegister);
    if (els.sangriaBtn)
      els.sangriaBtn.addEventListener('click', function () {
        openMovementModal('sangria');
      });
    if (els.suprimentoBtn)
      els.suprimentoBtn.addEventListener('click', function () {
        openMovementModal('suprimento');
      });
    if (els.movementCloseBtn) els.movementCloseBtn.addEventListener('click', closeMovementModal);
    if (els.movementModal)
      els.movementModal.addEventListener('click', function (e) {
        if (e.target === els.movementModal) closeMovementModal();
      });
    if (els.movementForm) els.movementForm.addEventListener('submit', onSubmitMovement);

    if (els.closeBtn) els.closeBtn.addEventListener('click', openCloseModal);
    if (els.closeCancelBtn) els.closeCancelBtn.addEventListener('click', closeCloseModal);
    if (els.closeModal)
      els.closeModal.addEventListener('click', function (e) {
        if (e.target === els.closeModal) closeCloseModal();
      });
    if (els.closeActualInput) els.closeActualInput.addEventListener('input', renderCloseDiff);
    if (els.closeConfirmBtn) els.closeConfirmBtn.addEventListener('click', onConfirmClose);

    // v3 — Relatório Z
    if (els.zCloseBtn) els.zCloseBtn.addEventListener('click', closeZReport);
    if (els.zModal)
      els.zModal.addEventListener('click', function (e) {
        if (e.target === els.zModal) closeZReport();
      });
    if (els.zPrintBtn) els.zPrintBtn.addEventListener('click', printZReport);
  }

  // -----------------------------------------------------------------------
  // Refresh
  // -----------------------------------------------------------------------
  function refresh() {
    return App.getOpenSession()
      .then(function (session) {
        currentSession = session || null;
        App.state.activeRegisterSession = currentSession;
        els.closedView.classList.toggle('hidden', !!currentSession);
        els.openView.classList.toggle('hidden', !currentSession);
        if (!currentSession) stopDurationTicker(); // v6
        if (currentSession) return renderOpenView();
      })
      .then(function () {
        return renderHistory(); // v6 — visível com caixa aberto ou fechado
      })
      .then(function () {
        App.refreshRegisterBadge();
      });
  }

  function getSessionMovements(session) {
    var target = session || currentSession;
    return window.db.registerMovements.where('sessionId').equals(target.id).toArray();
  }

  function getSessionCashSalesTotal(session) {
    var target = session || currentSession;
    return window.db.sales
      .where('registerSessionId')
      .equals(target.id)
      .and(function (s) {
        return s.status === 'completed' && s.paymentMethod === 'Dinheiro';
      })
      .toArray()
      .then(function (sales) {
        return sales.reduce(function (sum, s) {
          return sum + s.total;
        }, 0);
      });
  }

  function computeExpectedCash(session) {
    var target = session || currentSession;
    return getSessionMovements(target).then(function (movements) {
      var sangriaTotal = movements
        .filter(function (m) {
          return m.type === 'sangria';
        })
        .reduce(function (s, m) {
          return s + m.amount;
        }, 0);
      var suprimentoTotal = movements
        .filter(function (m) {
          return m.type === 'suprimento';
        })
        .reduce(function (s, m) {
          return s + m.amount;
        }, 0);
      // v3 — recebimentos de fiado em dinheiro também entram no caixa físico.
      var recebimentoTotal = movements
        .filter(function (m) {
          return m.type === 'recebimento';
        })
        .reduce(function (s, m) {
          return s + m.amount;
        }, 0);
      // v4 — devoluções a clientes e compras pagas em dinheiro saem do caixa físico.
      var devolucaoTotal = movements
        .filter(function (m) {
          return m.type === 'devolucao';
        })
        .reduce(function (s, m) {
          return s + m.amount;
        }, 0);
      var compraTotal = movements
        .filter(function (m) {
          return m.type === 'compra';
        })
        .reduce(function (s, m) {
          return s + m.amount;
        }, 0);
      // v1.8 — COD cobrado na porta entra no caixa como qualquer dinheiro.
      var codTotal = movements
        .filter(function (m) {
          return m.type === 'cod';
        })
        .reduce(function (s, m) {
          return s + m.amount;
        }, 0);
      // v1.9 (F1) — pagamentos a fornecedores saem do caixa como qualquer dinheiro.
      var pagamentoFornecedorTotal = movements
        .filter(function (m) {
          return m.type === 'pagamento_fornecedor';
        })
        .reduce(function (s, m) {
          return s + m.amount;
        }, 0);
      return getSessionCashSalesTotal(target).then(function (cashSales) {
        var expected =
          target.openingFloat +
          cashSales +
          suprimentoTotal +
          recebimentoTotal +
          codTotal -
          sangriaTotal -
          devolucaoTotal -
          compraTotal -
          pagamentoFornecedorTotal;
        return {
          expected: expected,
          cashSales: cashSales,
          sangriaTotal: sangriaTotal,
          suprimentoTotal: suprimentoTotal,
          recebimentoTotal: recebimentoTotal,
          devolucaoTotal: devolucaoTotal,
          compraTotal: compraTotal,
          codTotal: codTotal,
          pagamentoFornecedorTotal: pagamentoFornecedorTotal,
          movements: movements,
        };
      });
    });
  }

  /** v3 — nome do operador autenticado (para auditoria). */
  function operatorName() {
    return window.App && window.App.state.currentUser
      ? window.App.state.currentUser.username
      : null;
  }

  // -----------------------------------------------------------------------
  // v1.8 (Sprint 4) — COD recolhido com o caixa fechado fica «unreconciled»
  // (dinheiro com quem entregou). O Caixa aberto mostra-o num aviso até ser
  // reconciliado — assim nenhum Kz fica invisível para o fecho.
  // -----------------------------------------------------------------------
  function getUnreconciledCod() {
    return window.db.deliveries
      .filter(function (d) {
        return d.codStatus === 'unreconciled';
      })
      .toArray()
      .catch(function () {
        return [];
      });
  }

  function renderCodBanner(deliveries) {
    var old = document.getElementById('register-cod-banner');
    if (old) old.remove();
    if (!deliveries.length || !currentSession) return;
    var total = deliveries.reduce(function (s, d) {
      return s + (Number(d.codAmount) || 0);
    }, 0);
    var box = document.createElement('div');
    box.id = 'register-cod-banner';
    box.style.cssText =
      'background:#FFF7E6;border:1px solid #F59E0B;border-radius:8px;padding:10px;margin:0 0 12px;';
    box.innerHTML =
      '<strong>COD por reconciliar: ' +
      App.formatKz(total) +
      '</strong>' +
      '<div class="movement-row-reason">' +
      deliveries.length +
      ' entrega(s) com dinheiro recolhido fora do caixa. Some ao caixa para o fecho bater certo.</div>';
    var btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'btn btn-outline btn-sm';
    btn.textContent = 'Reconciliar tudo (' + deliveries.length + ')';
    btn.addEventListener('click', function () {
      onReconcileAll(deliveries, btn);
    });
    box.appendChild(btn);
    els.movementsList.parentNode.insertBefore(box, els.movementsList);
  }

  function onReconcileAll(deliveries, btn) {
    var total = deliveries.reduce(function (s, d) {
      return s + (Number(d.codAmount) || 0);
    }, 0);
    App.confirm(
      App.tf('register.cod.reconcile_confirm', App.formatKz(total), String(deliveries.length)),
      { confirmText: App.t('register.cod.reconcile_btn') }
    ).then(function (ok) {
      if (!ok) return;
      btn.disabled = true;
      var chain = Promise.resolve();
      var failed = 0;
      deliveries.forEach(function (d) {
        chain = chain.then(function () {
          return window.Deliveries.reconcileCod(d).catch(function (err) {
            // v1.8.1 (B1) — «já reconciliado» é condição benigna (duplo
            // toque/estado velho): ignora sem contar como falha.
            if (err && err.message === 'COD_ALREADY_RECONCILED') return;
            console.error(err);
            failed += 1;
          });
        });
      });
      chain.then(function () {
        if (failed > 0) {
          App.toast(App.tf('register.cod.reconcile_partial_warning', String(failed)), 'warning');
        } else {
          App.toast(App.tf('register.cod.reconcile_success', App.formatKz(total)), 'success');
        }
        renderOpenView();
      });
    });
  }

  function renderOpenView() {
    els.sessionOpenedAt.textContent = App.formatDateTime(currentSession.openedAt);
    els.sessionFloat.textContent = App.formatKz(currentSession.openingFloat);
    // v6 — operador e duração da sessão (atualiza a cada 30 s).
    els.sessionOpenedBy.textContent = currentSession.openedBy || '—';
    startDurationTicker();

    return Promise.all([
      computeExpectedCash(),
      getSessionSales(currentSession.id),
      getUnreconciledCod(),
    ]).then(function (results) {
      var cashData = results[0];
      var stats = summarizeSales(results[1]);
      renderCodBanner(results[2]); // v1.8

      els.sessionCashSales.textContent = App.formatKz(cashData.cashSales);
      els.sessionExpected.textContent = App.formatKz(cashData.expected);

      // v6 — cartão «Análise da Sessão»
      if (els.statSalesCount) {
        els.statSalesCount.textContent = String(stats.count);
        els.statSalesTotal.textContent = App.formatKz(stats.total);
        els.statAvgTicket.textContent = App.formatKz(stats.count ? stats.total / stats.count : 0);
        els.statDiscounts.textContent = '− ' + App.formatKz(stats.discounts);
      }
      renderMethodRows(stats);

      els.movementsList.innerHTML = '';
      if (cashData.movements.length === 0) {
        els.movementsList.innerHTML =
          '<div class="empty-hint">Nenhuma movimentação registada.</div>';
      } else {
        cashData.movements
          .slice()
          .reverse()
          .forEach(function (m) {
            var row = document.createElement('div');
            row.className = 'movement-row';
            // v3/v4 — inclui recebimento (fiado), devolução e compra a fornecedor.
            var labelMap = {
              sangria: 'Sangria',
              suprimento: 'Suprimento',
              recebimento: 'Recebimento fiado',
              devolucao: 'Devolução',
              compra: 'Compra fornecedor',
              cod: 'COD na entrega', // v1.8
              pagamento_fornecedor: 'Pagamento fornecedor', // v1.9 (F1)
            };
            var label = labelMap[m.type] || m.type;
            // v4 — sangria, devolução e compra subtraem dinheiro ao caixa físico.
            var isNegative = m.type === 'sangria' || m.type === 'devolucao' || m.type === 'compra';
            var sign = isNegative ? '−' : '+';
            var amountCls = isNegative ? 'amount-negative' : 'amount-positive';
            row.innerHTML =
              '<div>' +
              '<div class="movement-row-label">' +
              label +
              '</div>' +
              '<div class="movement-row-reason">' +
              escapeHtml(m.reason || '—') +
              '</div>' +
              '<div class="movement-row-date">' +
              App.formatDateTime(m.createdAt) +
              (m.userName ? ' · ' + escapeHtml(m.userName) : '') +
              '</div>' +
              '</div>' +
              '<div class="movement-row-amount ' +
              amountCls +
              '">' +
              sign +
              ' ' +
              App.formatKz(m.amount) +
              '</div>';
            els.movementsList.appendChild(row);
          });
      }
    });
  }

  // -----------------------------------------------------------------------
  // v6 — Estatísticas da sessão e histórico (análise do administrador)
  // -----------------------------------------------------------------------
  var METHOD_ORDER = ['Dinheiro', 'Multicaixa (TPA)', 'Express / Transferência', 'Fiado (Cliente)'];

  /** Vendas concluídas de uma sessão (usa o índice registerSessionId). */
  function getSessionSales(sessionId) {
    return window.db.sales
      .where('registerSessionId')
      .equals(sessionId)
      .and(function (s) {
        return s.status === 'completed';
      })
      .toArray();
  }

  /** Agrega vendas: nº, total, descontos, dinheiro e totais por método. */
  function summarizeSales(sales) {
    var stats = { count: sales.length, total: 0, discounts: 0, cashTotal: 0, byMethod: {} };
    sales.forEach(function (s) {
      stats.total += s.total;
      stats.discounts += s.discount || 0;
      if (!stats.byMethod[s.paymentMethod])
        stats.byMethod[s.paymentMethod] = { count: 0, total: 0 };
      stats.byMethod[s.paymentMethod].count += 1;
      stats.byMethod[s.paymentMethod].total += s.total;
      if (s.paymentMethod === 'Dinheiro') stats.cashTotal += s.total;
    });
    return stats;
  }

  function formatDuration(fromIso, toIso) {
    var ms = Math.max(0, new Date(toIso).getTime() - new Date(fromIso).getTime());
    var min = Math.floor(ms / 60000);
    var h = Math.floor(min / 60);
    var m = min % 60;
    return h > 0 ? h + 'h ' + (m < 10 ? '0' : '') + m + 'm' : min + 'm';
  }

  var durationTimer = null;

  function stopDurationTicker() {
    if (durationTimer) {
      clearInterval(durationTimer);
      durationTimer = null;
    }
  }

  function startDurationTicker() {
    stopDurationTicker();
    if (!els.sessionDuration) return;
    var tick = function () {
      if (!currentSession) return;
      els.sessionDuration.textContent = formatDuration(
        currentSession.openedAt,
        new Date().toISOString()
      );
    };
    tick();
    durationTimer = setInterval(tick, 30000);
  }

  function appendMethodRow(name, entry) {
    var row = document.createElement('div');
    row.className = 'method-row';
    row.innerHTML =
      '<div class="method-row-name">' +
      escapeHtml(name) +
      ' <span class="method-row-count">' +
      entry.count +
      '</span></div>' +
      '<div class="movement-row-amount amount-positive">' +
      App.formatKz(entry.total) +
      '</div>';
    els.methodList.appendChild(row);
  }

  function renderMethodRows(stats) {
    els.methodList.innerHTML = '';
    METHOD_ORDER.forEach(function (name) {
      if (stats.byMethod[name]) appendMethodRow(name, stats.byMethod[name]);
    });
    // Métodos fora da lista conhecida (à prova de futuro).
    Object.keys(stats.byMethod).forEach(function (name) {
      if (METHOD_ORDER.indexOf(name) !== -1) return;
      appendMethodRow(name, stats.byMethod[name]);
    });
    if (!Object.keys(stats.byMethod).length) {
      els.methodList.innerHTML = '<div class="empty-hint">Ainda sem vendas nesta sessão.</div>';
    }
  }

  /** Últimas sessões fechadas com total vendido e diferença do fecho. */
  function renderHistory() {
    if (!els.historyList) return Promise.resolve();
    return Promise.all([
      window.db.registerSessions.where('status').equals('closed').toArray(),
      window.db.sales.where('status').equals('completed').toArray(),
    ])
      .then(function (results) {
        var closed = results[0]
          .filter(function (s) {
            return !!s.closedAt;
          })
          .sort(function (a, b) {
            return new Date(b.closedAt) - new Date(a.closedAt);
          })
          .slice(0, 15);

        var totalsBySession = {};
        results[1].forEach(function (sale) {
          var sid = sale.registerSessionId;
          if (!sid) return;
          if (!totalsBySession[sid]) totalsBySession[sid] = { count: 0, total: 0 };
          totalsBySession[sid].count += 1;
          totalsBySession[sid].total += sale.total;
        });

        els.historyList.innerHTML = '';
        if (!closed.length) {
          els.historyList.innerHTML = '<div class="empty-hint">Sem sessões fechadas ainda.</div>';
          return;
        }
        closed.forEach(function (s) {
          var agg = totalsBySession[s.id] || { count: 0, total: 0 };
          var diff = s.difference || 0;
          var diffLabel = diff === 0 ? 'Exato' : diff > 0 ? 'Sobra' : 'Quebra';
          var diffCls = diff === 0 ? 'diff-zero' : diff > 0 ? 'diff-positive' : 'diff-negative';
          var row = document.createElement('div');
          row.className = 'history-row';
          row.innerHTML =
            '<div class="history-row-main">' +
            '<div class="history-row-title">Sessão #' +
            s.id +
            ' · ' +
            App.formatDateTime(s.closedAt) +
            '</div>' +
            '<div class="history-row-meta">' +
            formatDuration(s.openedAt, s.closedAt) +
            (agg.count ? ' · ' + agg.count + ' vendas' : '') +
            (s.openedBy ? ' · ' + escapeHtml(s.openedBy) : '') +
            '</div></div>' +
            '<div class="history-row-side">' +
            '<div class="history-row-total">' +
            App.formatKz(agg.total) +
            '</div>' +
            '<div class="history-row-diff ' +
            diffCls +
            '">' +
            diffLabel +
            ': ' +
            App.formatKz(Math.abs(diff)) +
            '</div>' +
            '</div>';
          els.historyList.appendChild(row);
        });
      })
      .catch(function (err) {
        console.error(err);
      });
  }

  var escapeHtml = window.App.escapeHtml; // centralizado em app.js

  // -----------------------------------------------------------------------
  // Abertura de Caixa
  // -----------------------------------------------------------------------
  function onOpenRegister() {
    var floatValue = App.parseCurrencyInput(els.openingFloatInput.value);
    if (isNaN(floatValue) || floatValue < 0) {
      App.toast(App.t('register.float_required'), 'error');
      return;
    }
    // v7 — trava o botão durante o processo (evita duplo toque a criar
    // duas sessões) e verifica dentro de uma transação que não existe
    // nenhum caixa aberto: antes, duas aberturas concorrentes criavam
    // sessões «open» duplicadas/órfãs que corrompiam o fecho.
    els.openBtn.disabled = true;
    var openedAt = new Date().toISOString();
    window.db
      .transaction('rw', window.db.registerSessions, function () {
        return window.db.registerSessions
          .where('status')
          .equals('open')
          .first()
          .then(function (existing) {
            if (existing) {
              throw new Error(
                'Já existe um caixa aberto (sessão #' +
                  existing.id +
                  '). Feche-o antes de abrir outro.'
              );
            }
            return window.db.registerSessions.add({
              status: 'open',
              openedAt: openedAt,
              openedBy: operatorName(), // v3 — auditoria
              closedAt: null,
              closedBy: null,
              openingFloat: floatValue,
              expectedCash: null,
              actualCash: null,
              difference: null,
              closingNotes: '',
            });
          });
      })
      .then(function () {
        els.openingFloatInput.value = '';
        App.toast(App.t('register.open.success'), 'success');
        refresh();
      })
      .catch(function (err) {
        console.error(err);
        App.toast(err && err.message ? err.message : App.t('register.open.error'), 'error');
      })
      .finally(function () {
        els.openBtn.disabled = false;
      });
  }

  // -----------------------------------------------------------------------
  // Sangria / Suprimento
  // -----------------------------------------------------------------------
  var pendingMovementType = null;

  function openMovementModal(type) {
    pendingMovementType = type;
    els.movementTitle.textContent =
      type === 'sangria'
        ? App.t('register.movement.withdrawal') + ' (Retirada de Dinheiro)'
        : App.t('register.movement.supply') + ' (Reforço de Troco)';
    els.movementAmount.value = '';
    els.movementReason.value = '';
    els.movementModal.classList.remove('hidden');
    requestAnimationFrame(function () {
      els.movementModal.classList.add('modal-visible');
    });
  }

  function closeMovementModal() {
    els.movementModal.classList.remove('modal-visible');
    setTimeout(function () {
      els.movementModal.classList.add('hidden');
    }, 200);
  }

  function onSubmitMovement(e) {
    e.preventDefault();
    var amount = App.parseCurrencyInput(els.movementAmount.value);
    var reason = els.movementReason.value.trim();
    if (isNaN(amount) || amount <= 0) {
      App.toast(App.t('register.movement.value_required'), 'error');
      return;
    }
    if (!reason) {
      App.toast(App.t('register.movement.reason_required'), 'error');
      return;
    }
    // v7 — trava o botão durante a gravação: duplos toques criavam dois
    // movimentos idênticos no caixa.
    var submitBtn = els.movementForm.querySelector('button[type="submit"]');
    if (submitBtn) submitBtn.disabled = true;
    window.db.registerMovements
      .add({
        sessionId: currentSession.id,
        type: pendingMovementType,
        amount: amount,
        reason: reason,
        userName: operatorName(), // v3 — auditoria
        createdAt: new Date().toISOString(),
      })
      .then(function () {
        App.toast(App.t('register.movement.success'), 'success');
        closeMovementModal();
        refresh();
      })
      .catch(function (err) {
        console.error(err);
        App.toast(App.t('register.movement.error'), 'error');
      })
      .finally(function () {
        if (submitBtn) submitBtn.disabled = false;
      });
  }

  // -----------------------------------------------------------------------
  // Fecho Cego de Caixa
  // -----------------------------------------------------------------------
  var expectedCashCache = 0;

  function openCloseModal() {
    els.closeActualInput.value = '';
    els.closeDiffRow.classList.add('hidden');
    computeExpectedCash()
      .then(function (data) {
        expectedCashCache = data.expected;
        els.closeExpectedDisplay.textContent = App.formatKz(data.expected);
        els.closeModal.classList.remove('hidden');
        requestAnimationFrame(function () {
          els.closeModal.classList.add('modal-visible');
        });
      })
      .catch(function (err) {
        // v1.7.1 (Sprint 3) — sem isto, uma falha ao calcular o esperado
        // deixava o toque em «Fechar Caixa» morto: modal nunca abria e não
        // aparecia erro nenhum.
        console.error(err);
        App.toast(App.t('register.close.expected_error'), 'error');
      });
  }

  function closeCloseModal() {
    els.closeModal.classList.remove('modal-visible');
    setTimeout(function () {
      els.closeModal.classList.add('hidden');
    }, 200);
  }

  function renderCloseDiff() {
    var actual = App.parseCurrencyInput(els.closeActualInput.value);
    var diff = actual - expectedCashCache;
    els.closeDiffRow.classList.remove('hidden');
    var label = diff === 0 ? 'Exato' : diff > 0 ? 'Sobra' : 'Quebra';
    els.closeDiffDisplay.textContent = label + ': ' + App.formatKz(Math.abs(diff));
    els.closeDiffDisplay.className =
      'close-diff-display ' +
      (diff === 0 ? 'diff-zero' : diff > 0 ? 'diff-positive' : 'diff-negative');
  }

  function onConfirmClose() {
    var actual = App.parseCurrencyInput(els.closeActualInput.value);
    if (els.closeActualInput.value.trim() === '' || isNaN(actual)) {
      App.toast(App.t('register.close.count_required'), 'error');
      return;
    }

    // v7 — trava o botão: sem isto, dois toques rápidos fechavam a sessão
    // duas vezes (o segundo update corrompia os valores guardados).
    els.closeConfirmBtn.disabled = true;

    App.confirm(App.t('register.close.confirm'), {
      confirmText: App.t('register.close.confirm_btn'),
    })
      .then(function (ok) {
        if (!ok) return;
        var closedSession = currentSession;
        var closedAt = new Date().toISOString();
        var closedBy = operatorName(); // v3 — auditoria
        if (!closedSession) throw new Error('Nenhuma sessão de caixa aberta.');

        // v7 — tudo dentro de UMA transação: revalida que a sessão continua
        // aberta e RECALCULA o esperado no momento exato do fecho. Antes
        // usava-se um valor calculado quando o modal foi aberto, que ficava
        // obsoleto se uma venda/movimento acontecesse entretanto.
        return window.db
          .transaction(
            'rw',
            window.db.registerSessions,
            window.db.sales,
            window.db.registerMovements,
            function () {
              return window.db.registerSessions.get(closedSession.id).then(function (session) {
                if (!session || session.status !== 'open') {
                  throw new Error('Esta sessão de caixa já não está aberta.');
                }
                return computeExpectedCash(session).then(function (cashData) {
                  return getSessionMethodTotals(session).then(function (methodTotals) {
                    var diff = actual - cashData.expected;
                    return window.db.registerSessions
                      .update(session.id, {
                        status: 'closed',
                        closedAt: closedAt,
                        closedBy: closedBy,
                        expectedCash: cashData.expected,
                        actualCash: actual,
                        difference: diff,
                      })
                      .then(function () {
                        return { cashData: cashData, methodTotals: methodTotals, diff: diff };
                      });
                  });
                });
              });
            }
          )
          .then(function (result) {
            App.toast(
              App.tf(
                'register.close.success',
                result.diff === 0
                  ? App.t('register.close.exact')
                  : (result.diff > 0
                      ? App.t('register.close.surplus') + ' '
                      : App.t('register.close.shortage') + ' ') +
                      App.formatKz(Math.abs(result.diff))
              ),
              result.diff < 0 ? 'error' : 'success'
            );
            closeCloseModal();
            refresh();
            // v3 — apresenta o Relatório Z com o resumo completo da sessão.
            openZReport(closedSession, result.cashData, result.methodTotals, result.diff, actual);
          });
      })
      .catch(function (err) {
        console.error(err);
        App.toast(err && err.message ? err.message : App.t('register.close.error'), 'error');
      })
      .finally(function () {
        els.closeConfirmBtn.disabled = false;
      });
  }

  // -----------------------------------------------------------------------
  // v3 — Relatório Z (resumo impresso do fecho de caixa)
  // -----------------------------------------------------------------------
  var lastZText = null;
  var lastZSettings = null;

  /** Totais de vendas da sessão agrupados por método de pagamento.
   *  v4 — devolve também o total de descontos concedidos. */
  function getSessionMethodTotals(session) {
    var target = session || currentSession;
    return window.db.sales
      .where('registerSessionId')
      .equals(target.id)
      .and(function (s) {
        return s.status === 'completed';
      })
      .toArray()
      .then(function (sales) {
        var totals = {};
        var discountTotal = 0;
        sales.forEach(function (s) {
          if (!totals[s.paymentMethod]) totals[s.paymentMethod] = { count: 0, total: 0 };
          totals[s.paymentMethod].count += 1;
          totals[s.paymentMethod].total += s.total;
          discountTotal += s.discount || 0;
        });
        return { totals: totals, discountTotal: discountTotal };
      });
  }

  function buildZReportText(session, cashData, methodTotals, diff, actual) {
    var cols =
      window.Printer && window.Printer.columnsForPaperWidth
        ? window.Printer.columnsForPaperWidth(lastZSettings ? lastZSettings.paperWidth : '58')
        : 32;
    function rule(ch) {
      return new Array(cols + 1).join(ch || '=');
    }
    function line(label, value) {
      var pad = Math.max(1, cols - label.length - value.length);
      return label + new Array(pad + 1).join(' ') + value;
    }
    function centered(text) {
      text = String(text || '');
      if (text.length >= cols) return text;
      var p = Math.floor((cols - text.length) / 2);
      return new Array(p + 1).join(' ') + text;
    }

    var m = methodTotals && methodTotals.totals ? methodTotals.totals : methodTotals || {};
    var discountTotal = (methodTotals && methodTotals.discountTotal) || 0;
    function mt(name) {
      return m[name] ? m[name].total : 0;
    }
    var grand = Object.keys(m).reduce(function (s, k) {
      return s + m[k].total;
    }, 0);

    var lines = [];
    lines.push(rule());
    lines.push(centered(App.t('register.receipt.z_title')));
    if (lastZSettings && lastZSettings.companyName) lines.push(centered(lastZSettings.companyName));
    lines.push(rule());
    lines.push(App.t('register.receipt.session') + ' #' + session.id);
    lines.push(App.t('register.receipt.opened') + ': ' + App.formatDateTime(session.openedAt));
    lines.push(
      App.t('register.receipt.closed') + ':    ' + App.formatDateTime(new Date().toISOString())
    );
    if (session.openedBy) lines.push(App.t('register.receipt.opened_by') + ': ' + session.openedBy);
    if (operatorName()) lines.push(App.t('register.receipt.closed_by') + ': ' + operatorName());
    lines.push(rule('-'));
    lines.push(
      line(App.t('register.receipt.opening_float') + ':', App.formatKz(session.openingFloat))
    );
    lines.push(line(App.t('register.receipt.cash_sales') + ':', App.formatKz(mt('Dinheiro'))));
    lines.push(line(App.t('pdv.pay_method.card') + ':', App.formatKz(mt('Multicaixa (TPA)'))));
    lines.push(
      line(App.t('register.receipt.express') + ':', App.formatKz(mt('Express / Transferência')))
    );
    lines.push(line(App.t('pdv.pay_method.credit') + ':', App.formatKz(mt('Fiado (Cliente)'))));
    lines.push(line(App.t('register.receipt.total_sold') + ':', App.formatKz(grand)));
    if (discountTotal > 0)
      lines.push(
        line(App.t('register.receipt.discounts') + ':', '-' + App.formatKz(discountTotal))
      );
    lines.push(rule('-'));
    lines.push(
      line(
        App.t('register.receipt.credit_received') + ':',
        '+' + App.formatKz(cashData.recebimentoTotal)
      )
    );
    if (cashData.codTotal > 0)
      lines.push(line(App.t('register.receipt.cod') + ':', '+' + App.formatKz(cashData.codTotal)));
    lines.push(
      line(App.t('register.receipt.supplies') + ':', '+' + App.formatKz(cashData.suprimentoTotal))
    );
    lines.push(
      line(App.t('register.receipt.withdrawals') + ':', '-' + App.formatKz(cashData.sangriaTotal))
    );
    if (cashData.devolucaoTotal > 0)
      lines.push(
        line(App.t('register.receipt.returns') + ':', '-' + App.formatKz(cashData.devolucaoTotal))
      );
    if (cashData.compraTotal > 0)
      lines.push(
        line(App.t('register.receipt.purchases') + ':', '-' + App.formatKz(cashData.compraTotal))
      );
    if (cashData.pagamentoFornecedorTotal > 0)
      lines.push(
        line(
          App.t('register.receipt.supplier_payments') + ':',
          '-' + App.formatKz(cashData.pagamentoFornecedorTotal)
        )
      );
    lines.push(rule('-'));
    lines.push(line(App.t('register.receipt.expected') + ':', App.formatKz(cashData.expected)));
    lines.push(line(App.t('register.receipt.counted') + ':', App.formatKz(actual)));
    lines.push(
      line(
        diff === 0
          ? App.t('register.receipt.diff') + ':'
          : diff > 0
            ? App.t('register.receipt.surplus') + ':'
            : App.t('register.receipt.shortage') + ':',
        App.formatKz(Math.abs(diff))
      )
    );
    lines.push(rule());
    lines.push(centered(App.t('register.receipt.no_fiscal')));
    return lines.join('\n');
  }

  function openZReport(session, cashData, methodTotals, diff, actual) {
    window
      .getSettings()
      .then(function (settings) {
        lastZSettings = settings;
        lastZText = buildZReportText(session, cashData, methodTotals, diff, actual);
        els.zContent.textContent = lastZText;
        els.zModal.classList.remove('hidden');
        requestAnimationFrame(function () {
          els.zModal.classList.add('modal-visible');
        });
      })
      .catch(function (err) {
        console.error(err);
        App.toast(App.t('register.z_report.error'), 'error');
      });
  }

  function closeZReport() {
    els.zModal.classList.remove('modal-visible');
    setTimeout(function () {
      els.zModal.classList.add('hidden');
    }, 200);
  }

  function printZReport() {
    if (!lastZText) return;
    var settings = lastZSettings || {};
    var printerPromise = settings.defaultPrinterId
      ? window.db.printers.get(settings.defaultPrinterId)
      : Promise.resolve(null);
    printerPromise
      .then(function (printer) {
        App.toast(
          printer
            ? App.tf('register.z_report.sending', printer.name)
            : App.t('register.z_report.no_printer'),
          'info'
        );
        return window.Printer.print(printer, lastZText, {
          logoDataUrl: settings.companyLogo,
          paperWidth: settings.paperWidth,
        });
      })
      .then(function () {
        App.toast(App.t('register.z_report.printed'), 'success');
      })
      .catch(function (err) {
        console.error(err);
        App.toast(App.t('register.z_report.print_error'), 'error');
      });
  }

  window.Register = Register;
})(window);
