/**
 * reports.js — Mini-PDV Offline
 * Relatórios: resumo de vendas, histórico recente e cancelamento/estorno
 * de vendas (repõe o stock automaticamente).
 */
(function (window) {
  'use strict';

  var Reports = {};
  var els = {};
  var allSales = [];
  var allDeliveries = []; // v5 — desempenho das entregas
  var selectedSale = null;
  var currentPeriod = 'today';
  var customStartDate = null; // v1.11 (Q1) — período personalizado
  var customEndDate = null;
  // Virtual list instance (replaces salesPager)
  var salesVirtualList = null;

  Reports.init = function () {
    cacheEls();
    bindEvents();
    // Retornar promise do refresh para que boot() possa aguardar
    return refresh().catch(function (err) {
      console.error('[Reports] Erro no init/refresh:', err);
      App.toast(App.t('reports.load_error'), 'error');
    });
  };

  Reports.onShow = function () {
    console.log('[Reports] onShow() chamado');
    refresh().catch(function (err) {
      console.error('[Reports] ERRO no onShow():', err);
    });
  };

  function cacheEls() {
    els.totalAmount = document.getElementById('reports-total-amount');
    els.totalOrders = document.getElementById('reports-total-orders');
    els.periodSelect = document.getElementById('reports-period-select');
    // v1.11 (Q1) — campos de período personalizado
    els.customDatesWrap = document.getElementById('reports-custom-dates');
    els.startDate = document.getElementById('reports-start-date');
    els.endDate = document.getElementById('reports-end-date');
    els.list = document.getElementById('reports-sales-list');
    els.emptyState = document.getElementById('reports-empty-state');

    els.saleModal = document.getElementById('reports-sale-modal');
    els.saleModalContent = document.getElementById('reports-sale-modal-content');
    els.saleModalCloseBtn = document.getElementById('reports-sale-modal-close-btn');
    els.saleModalCancelBtn = document.getElementById('reports-sale-modal-cancel-btn');
    // v4 — botão de devolução parcial/total de uma venda
    els.saleModalReturnBtn = document.getElementById('reports-sale-modal-return-btn');
    // v4 — total de descontos concedidos no período
    els.discountTotal = document.getElementById('reports-discount-total');

    els.cashCount = document.getElementById('reports-payment-cash-count');
    els.cashAmount = document.getElementById('reports-payment-cash-amount');
    els.tpaCount = document.getElementById('reports-payment-tpa-count');
    els.tpaAmount = document.getElementById('reports-payment-tpa-amount');
    els.expressCount = document.getElementById('reports-payment-express-count');
    els.expressAmount = document.getElementById('reports-payment-express-amount');
    // v3 — vendas fiado (conta-corrente de clientes)
    els.fiadoCount = document.getElementById('reports-payment-fiado-count');
    els.fiadoAmount = document.getElementById('reports-payment-fiado-amount');

    els.abcTabQty = document.getElementById('reports-abc-tab-qty');
    els.abcTabRevenue = document.getElementById('reports-abc-tab-revenue');
    els.abcList = document.getElementById('reports-abc-list');
    els.abcEmpty = document.getElementById('reports-abc-empty');

    els.exportCsvBtn = document.getElementById('reports-export-csv-btn');
    // v6 — exportação em PDF
    els.exportPdfBtn = document.getElementById('reports-export-pdf-btn');

    // v5 — gráfico de vendas
    els.chartTabDaily = document.getElementById('reports-chart-tab-daily');
    els.chartTabWeekly = document.getElementById('reports-chart-tab-weekly');
    els.chartSvg = document.getElementById('reports-chart-svg');
    els.chartInfo = document.getElementById('reports-chart-info');

    // v5 — desempenho das entregas
    els.delTotal = document.getElementById('reports-del-total');
    els.delDelivered = document.getElementById('reports-del-delivered');
    els.delFailed = document.getElementById('reports-del-failed');
    els.delSuccess = document.getElementById('reports-del-success');
    els.delAvgTime = document.getElementById('reports-del-avgtime');
    els.delFees = document.getElementById('reports-del-fees');
    els.delFlow = document.getElementById('reports-del-flow');
    els.delTop = document.getElementById('reports-del-top');
    els.delEmpty = document.getElementById('reports-del-empty');
  }

  function bindEvents() {
    if (els.periodSelect)
      els.periodSelect.addEventListener('change', function () {
        currentPeriod = els.periodSelect.value;
        // v1.11 (Q1) — mostrar/esconder campos de data personalizada
        if (els.customDatesWrap) {
          els.customDatesWrap.classList.toggle('hidden', currentPeriod !== 'custom');
        }
        renderList();
        renderSummary();
        renderPaymentBreakdown();
        renderAbc();
        renderDeliveryPerformance();
      });
    // v1.11 (Q1) — quando as datas mudam, re-renderiza tudo
    if (els.startDate)
      els.startDate.addEventListener('change', function () {
        customStartDate = els.startDate.value ? new Date(`${els.startDate.value}T00:00:00`) : null;
        renderList();
        renderSummary();
        renderPaymentBreakdown();
        renderAbc();
        renderDeliveryPerformance();
      });
    if (els.endDate)
      els.endDate.addEventListener('change', function () {
        customEndDate = els.endDate.value ? new Date(`${els.endDate.value}T23:59:59`) : null;
        renderList();
        renderSummary();
        renderPaymentBreakdown();
        renderAbc();
        renderDeliveryPerformance();
      });
    if (els.saleModalCloseBtn) els.saleModalCloseBtn.addEventListener('click', closeSaleModal);
    if (els.saleModal)
      els.saleModal.addEventListener('click', function (e) {
        if (e.target === els.saleModal) closeSaleModal();
      });
    if (els.saleModalCancelBtn) els.saleModalCancelBtn.addEventListener('click', onCancelSale);
    // v4 — botão de devolução parcial/total de uma venda
    if (els.saleModalReturnBtn) {
      els.saleModalReturnBtn.addEventListener('click', onReturnSale);
    }

    if (els.abcTabQty)
      els.abcTabQty.addEventListener('click', function () {
        setAbcSort('qty');
      });
    if (els.abcTabRevenue)
      els.abcTabRevenue.addEventListener('click', function () {
        setAbcSort('revenue');
      });

    if (els.exportCsvBtn) els.exportCsvBtn.addEventListener('click', onExportCsv);

    // v6 — exportação do relatório em PDF
    if (els.exportPdfBtn) {
      els.exportPdfBtn.addEventListener('click', onExportPdf);
    }

    // v5 — alternância dia/semana do gráfico
    if (els.chartTabDaily && els.chartTabWeekly) {
      els.chartTabDaily.addEventListener('click', function () {
        setChartMode('daily');
      });
      els.chartTabWeekly.addEventListener('click', function () {
        setChartMode('weekly');
      });
    }
  }

  function refresh() {
    return Promise.all([
      window.db.sales.orderBy('createdAt').reverse().toArray(),
      // v5 — entregas para o painel de desempenho
      window.db.deliveries ? window.db.deliveries.toArray() : Promise.resolve([]),
    ]).then(function (results) {
      allSales = results[0];
      allDeliveries = results[1];
      renderSummary();
      renderList();
      renderPaymentBreakdown();
      renderAbc();
      renderDeliveryPerformance(); // v5
      // v5 — gráfico de vendas
      if (els.chartSvg) renderChart();
    });
  }

  // v1.11 (Q1) — data de corte unificada para vendas, entregas, gráfico e ABC
  function getCutoff() {
    if (currentPeriod === 'all') return null; // null = sem filtro
    var now = new Date();
    // v1.10 (F2) — usar horário local de Angola (UTC+1) ajustado.
    // new Date().toISOString().slice(0,10) dava errado entre meia-noite e 01:00
    // porque o ISO considera UTC. Usar setHours(0,0,0,0) no tempo total para
    // garantir que o "início do dia" é consistente com os timestamps ISO da BD.
    now = new Date(now.getTime() - now.getTimezoneOffset() * 60000);
    now = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    if (currentPeriod === 'custom') {
      // Para personalizado usamos start/end em vez de cutoff
      return 'custom';
    }
    if (currentPeriod === 'today') {
      return now;
    }
    if (currentPeriod === '7d') {
      return new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
    }
    return new Date(0);
  }

  /** v1.11 — teste se uma data está dentro do período ativo. */
  function inPeriod(dateStr) {
    var d = new Date(dateStr);
    if (currentPeriod === 'all') return true;
    if (currentPeriod === 'custom') {
      if (customStartDate && d < customStartDate) return false;
      if (customEndDate && d > customEndDate) return false;
      return true;
    }
    var cutoff = getCutoff();
    return d >= cutoff;
  }

  function filteredSales() {
    return allSales.filter(function (s) {
      return inPeriod(s.createdAt);
    });
  }

  function renderSummary() {
    var sales = filteredSales().filter(function (s) {
      return s.status === 'completed';
    });
    var total = sales.reduce(function (sum, s) {
      return sum + s.total;
    }, 0);
    els.totalAmount.textContent = App.formatKz(total);
    els.totalOrders.textContent = sales.length;
    // v4 — total de descontos concedidos no período
    if (els.discountTotal) {
      var discounts = sales.reduce(function (sum, s) {
        return sum + (s.discount || 0);
      }, 0);
      els.discountTotal.textContent = App.formatKz(discounts);
    }
  }

  function renderList() {
    var sales = filteredSales();
    els.list.innerHTML = '';
    els.emptyState.classList.toggle('hidden', sales.length !== 0);

    // Ensure list container has proper styles for virtual scrolling
    if (!els.list.style.overflowY) {
      els.list.style.overflowY = 'auto';
      els.list.style.maxHeight = 'calc(100vh - 200px)'; // Adjust based on header/footer
    }

    // Initialize or update virtual list
    if (!salesVirtualList) {
      salesVirtualList = window.App.createVirtualList(els.list, sales, renderSaleRow, {
        itemHeight: 72,
      });
    } else {
      salesVirtualList.update(sales);
    }
  }

  var escapeHtml = window.App.escapeHtml; // centralizado em app.js

  function renderSaleRow(sale) {
    var row = document.createElement('button');
    row.type = 'button';
    row.className = `sale-row${sale.status === 'cancelled' ? ' sale-row-cancelled' : ''}`;
    row.innerHTML =
      `<div>` +
      `<div class="sale-row-receipt">${escapeHtml(sale.receiptNumber)}${sale.status === 'cancelled' ? ' <span class="tag-cancelled">Cancelada</span>' : ''}</div>` +
      `<div class="sale-row-date">${App.formatDateTime(sale.createdAt)} · ${escapeHtml(sale.paymentMethod)}</div>` +
      `</div>` +
      `<div class="sale-row-total">${App.formatKz(sale.total)}</div>`;
    row.addEventListener('click', function () {
      openSaleModal(sale);
    });
    return row.outerHTML;
  }

  function openSaleModal(sale) {
    selectedSale = sale;
    // v4 — carrega as devoluções já registadas para esta venda.
    window.db.returns
      .where('saleId')
      .equals(sale.id)
      .toArray()
      .then(function (returns) {
        var itemsHtml = sale.items
          .map(function (i) {
            var returned = returns.reduce(function (sum, r) {
              var it = (r.items || []).find(function (ri) {
                return ri.productId === i.productId;
              });
              return sum + (it ? it.qty : 0);
            }, 0);
            var retTag =
              returned > 0 ? ` <span class="tag-returned">devolvido x${returned}</span>` : '';
            return `<div class="sale-detail-item"><span>${escapeHtml(i.name)} x${i.qty}${
              retTag
            }</span><span>${App.formatKz(i.price * i.qty)}</span></div>`;
          })
          .join('');

        var returnsTotal = returns.reduce(function (sum, r) {
          return sum + r.total;
        }, 0);
        var returnsNotice = '';
        if (returns.length > 0) {
          // v1.8 — mostrar quem (gerente) autorizou cada devolução, quando rasto existe.
          var authorizedBy = returns
            .map(function (r) {
              return r.authorizedBy;
            })
            .filter(Boolean);
          returnsNotice =
            `<div class="sale-detail-totals">` +
            `<div class="sale-detail-item"><span>Devoluções registadas</span><span>${returns.length}</span></div>` +
            `<div class="sale-detail-item"><span>Total devolvido</span><span>-${App.formatKz(returnsTotal)}</span></div>${
              authorizedBy.length
                ? `<div class="sale-detail-item"><span>Autorizada por</span><span>${escapeHtml(
                    authorizedBy.join(', ')
                  )}</span></div>`
                : ''
            }</div>`;
        }

        els.saleModalContent.innerHTML =
          `<div class="sale-detail-header">` +
          `<div><strong>${escapeHtml(sale.receiptNumber)}</strong></div>` +
          `<div class="sale-detail-date">${App.formatDateTime(sale.createdAt)}</div>` +
          `</div>` +
          `<div class="sale-detail-items">${itemsHtml}</div>` +
          `<div class="sale-detail-totals">` +
          `<div class="sale-detail-item"><span>Subtotal</span><span>${App.formatKz(sale.subtotal)}</span></div>${
            sale.discount > 0
              ? `<div class="sale-detail-item"><span>Desconto</span><span>-${App.formatKz(
                  sale.discount
                )}</span></div>`
              : ''
          }<div class="sale-detail-item sale-detail-grand"><span>Total</span><span>${App.formatKz(sale.total)}</span></div>` +
          `<div class="sale-detail-item"><span>Pagamento</span><span>${escapeHtml(sale.paymentMethod)}</span></div>${
            sale.customerName
              ? `<div class="sale-detail-item"><span>Cliente (fiado)</span><span>${escapeHtml(
                  sale.customerName
                )}</span></div>`
              : ''
          }${
            sale.userName
              ? `<div class="sale-detail-item"><span>Operador</span><span>${escapeHtml(
                  sale.userName
                )}</span></div>`
              : ''
          }</div>${
            returnsNotice
          }${sale.status === 'cancelled' ? '<div class="sale-cancelled-notice">Esta venda foi cancelada e o stock foi reposto.</div>' : ''}`;

        els.saleModalCancelBtn.classList.toggle('hidden', sale.status === 'cancelled');
        if (els.saleModalReturnBtn) {
          els.saleModalReturnBtn.classList.toggle('hidden', sale.status !== 'completed');
        }

        els.saleModal.classList.remove('hidden');
        requestAnimationFrame(function () {
          els.saleModal.classList.add('modal-visible');
        });
      })
      .catch(function (err) {
        // v1.7.1 (Sprint 3) — falha ao carregar devoluções deixava o toque no
        // recibo morto, sem modal e sem mensagem nenhuma.
        console.error(err);
        App.toast(App.t('reports.sale_details_error'), 'error');
      });
  }

  function closeSaleModal() {
    els.saleModal.classList.remove('modal-visible');
    setTimeout(function () {
      els.saleModal.classList.add('hidden');
    }, 200);
    selectedSale = null;
  }

  function onCancelSale() {
    if (!selectedSale || selectedSale.status === 'cancelled') return;
    var sale = selectedSale;
    // v4 — vendas com devoluções registadas não podem ser canceladas em bloco:
    // o stock já foi reposto parcialmente; use "Devolver Itens" para o restante.
    window.db.returns
      .where('saleId')
      .equals(sale.id)
      .count()
      .then(function (returnsCount) {
        if (returnsCount > 0) {
          App.toast(App.t('reports.sale_has_returns'), 'error');
          return null;
        }
        return App.confirm(App.t('reports.cancel_sale_confirm'), {
          dangerous: true,
          confirmText: App.t('reports.cancel_sale_btn'),
        }).then(function (ok) {
          if (!ok) return null;
          var cancelledBy =
            window.App && window.App.state.currentUser
              ? window.App.state.currentUser.username
              : null; // v3 — auditoria

          // v7 — trava o botão durante o processamento.
          els.saleModalCancelBtn.disabled = true;

          return window.db
            .transaction(
              'rw',
              window.db.sales,
              window.db.products,
              window.db.creditTx,
              window.db.registerMovements,
              window.db.registerSessions,
              window.db.stockMovements,
              function () {
                // v7 — revalida dentro da transação que a venda ainda está
                // concluída (proteção contra duplos cliques em «Cancelar Venda»).
                return window.db.sales.get(sale.id).then(function (fresh) {
                  if (!fresh || fresh.status !== 'completed') {
                    throw new Error('Esta venda já foi cancelada.');
                  }
                  var nowIso = new Date().toISOString();
                  var restocks = sale.items.map(function (i) {
                    return window.db.products.get(i.productId).then(function (product) {
                      if (!product) return;
                      // v1.10 (F2) — trilha: devolve tudo ao stock no cancelamento.
                      var newStock = product.stockQuantity + i.qty;
                      var trail = App.buildStockMovement(i.productId, 'storno', i.qty, newStock, {
                        refType: 'sale',
                        refId: sale.id,
                        userName: cancelledBy,
                      });
                      if (trail) window.db.stockMovements.add(trail);
                      return window.db.products.update(i.productId, {
                        stockQuantity: newStock,
                        updatedAt: nowIso,
                      });
                    });
                  });
                  // v3/v7 — cancelar uma venda fiado anula o débito através de um
                  // CONTRA-LANÇAMENTO (type 'payment'). Antes as linhas de débito
                  // eram APAGADAS, destruindo a trilha de auditoria da conta.
                  var creditReversal =
                    sale.paymentMethod === 'Fiado (Cliente)' && sale.customerId
                      ? window.db.creditTx.add({
                          customerId: sale.customerId,
                          saleId: sale.id,
                          type: 'payment',
                          amount: sale.total,
                          method: 'Cancelamento',
                          note: `Cancelamento da venda ${sale.receiptNumber}`,
                          userName: cancelledBy,
                          createdAt: nowIso,
                        })
                      : Promise.resolve(null);
                  return Promise.all(restocks).then(function () {
                    return creditReversal.then(function () {
                      // v7 — ajuste do CAIXA FÍSICO: se a venda foi em DINHEIRO e a
                      // sessão onde ocorreu continua ABERTA, retira o valor do caixa
                      // (movimento devolucao). Antes o cancelamento ignorava o
                      // caixa por completo e o esperado nunca batia certo.
                      var cashAdjusted = Promise.resolve(false);
                      if (sale.paymentMethod === 'Dinheiro' && sale.registerSessionId) {
                        cashAdjusted = window.db.registerSessions
                          .get(sale.registerSessionId)
                          .then(function (session) {
                            if (!session || session.status !== 'open') return false;
                            return window.db.registerMovements
                              .add({
                                sessionId: session.id,
                                type: 'devolucao',
                                amount: sale.total,
                                reason: `Cancelamento da venda ${sale.receiptNumber}`,
                                userName: cancelledBy,
                                createdAt: nowIso,
                              })
                              .then(function () {
                                return true;
                              });
                          });
                      }
                      return cashAdjusted.then(function (adjusted) {
                        return window.db.sales
                          .update(sale.id, {
                            status: 'cancelled',
                            cancelledAt: nowIso,
                            cancelledBy: cancelledBy,
                          })
                          .then(function () {
                            return adjusted;
                          });
                      });
                    });
                  });
                });
              }
            )
            .then(function (adjusted) {
              // v1.14 — stock reposto no cancelamento: atualiza o alerta de stock baixo
              if (window.App.refreshStockAlert) window.App.refreshStockAlert(false);
              if (adjusted) {
                App.toast(App.t('reports.sale_cancelled_cash_adjusted'), 'success');
              } else if (sale.paymentMethod === 'Dinheiro') {
                App.toast(App.t('reports.sale_cancelled_session_closed'), 'info');
              } else {
                App.toast(App.t('reports.sale_cancelled'), 'success');
              }
              closeSaleModal();
              refresh();
            })
            .finally(function () {
              els.saleModalCancelBtn.disabled = false;
            });
        });
      })
      .catch(function (err) {
        console.error(err);
        App.toast(err && err.message ? err.message : App.t('reports.cancel_sale_error'), 'error');
      });
  }

  // -----------------------------------------------------------------------
  // v4 — Devoluções totais ou parciais de uma venda concluída.
  // Repõe stock, pode retirar dinheiro do caixa (movimento "devolucao") e,
  // em vendas fiado, credita o valor na conta-corrente do cliente.
  // -----------------------------------------------------------------------
  function onReturnSale() {
    if (!selectedSale || selectedSale.status !== 'completed') return;
    var sale = selectedSale;
    window.db.returns
      .where('saleId')
      .equals(sale.id)
      .toArray()
      .then(function (previous) {
        openReturnModal(sale, previous);
      })
      .catch(function (err) {
        console.error(err);
        App.toast(App.t('reports.load_returns_error'), 'error');
      });
  }

  function openReturnModal(sale, previousReturns) {
    function alreadyReturned(productId) {
      return previousReturns.reduce(function (sum, r) {
        var it = (r.items || []).find(function (ri) {
          return ri.productId === productId;
        });
        return sum + (it ? it.qty : 0);
      }, 0);
    }

    var availableRows = sale.items
      .map(function (i) {
        return { item: i, maxQty: i.qty - alreadyReturned(i.productId) };
      })
      .filter(function (r) {
        return r.maxQty > 0;
      });

    if (availableRows.length === 0) {
      App.toast(App.t('reports.all_items_returned'), 'info');
      return;
    }

    var selected = {}; // productId -> qty a devolver
    availableRows.forEach(function (r) {
      selected[r.item.productId] = 0;
    });

    var rowsHtml = availableRows
      .map(function (r) {
        var pid = r.item.productId;
        return (
          `<div class="return-item-row" data-pid="${pid}">` +
          `<div class="cart-item-info">` +
          `<div class="cart-item-name">${escapeHtml(r.item.name)}</div>` +
          `<div class="cart-item-price">${App.formatKz(r.item.price)} · disponível: ${
            r.maxQty
          }</div>` +
          `</div>` +
          `<div class="cart-item-controls">` +
          `<button type="button" class="qty-btn" data-step="-1">−</button>` +
          `<span class="qty-value" data-qty>0</span>` +
          `<button type="button" class="qty-btn" data-step="1">+</button>` +
          `</div></div>`
        );
      })
      .join('');

    var hasCustomer = !!sale.customerId;
    var methodOptions =
      `<option value="Dinheiro">Dinheiro</option>` +
      `<option value="Multicaixa (TPA)">Multicaixa (TPA)</option>` +
      `<option value="Express / Transferência">Express / Transferência</option>${
        hasCustomer ? '<option value="Crédito na conta">Crédito na conta do cliente</option>' : ''
      }`;

    var overlay = document.createElement('div');
    overlay.className = 'modal-overlay';
    overlay.innerHTML =
      `<div class="modal-box return-modal-box">` +
      `<div class="modal-box-header"><h2>Devolver Itens</h2></div>` +
      `<p class="card-subtitle">Venda <strong>${escapeHtml(sale.receiptNumber)}</strong> · ${App.formatDateTime(sale.createdAt)}</p>` +
      `<div class="return-items-list">${rowsHtml}</div>` +
      `<label class="field-label">Reembolso por</label>` +
      `<select id="pdv-return-method" class="select-field">${methodOptions}</select>` +
      `<label class="field-label">Motivo (opcional)</label>` +
      `<input id="pdv-return-reason" type="text" class="input-field" placeholder="Ex.: produto danificado">` +
      `<p class="card-subtitle" id="pdv-return-total">Total a devolver: ${App.formatKz(0)}</p>` +
      `<button type="button" class="btn btn-danger btn-block btn-lg" data-action="confirm">Confirmar Devolução</button>` +
      `<button type="button" class="btn btn-ghost btn-block" data-action="cancel">Cancelar</button>` +
      `</div>`;
    document.body.appendChild(overlay);
    requestAnimationFrame(function () {
      overlay.classList.add('modal-visible');
    });

    var totalDisplay = overlay.querySelector('#pdv-return-total');
    var methodSelect = overlay.querySelector('#pdv-return-method');
    var reasonInput = overlay.querySelector('#pdv-return-reason');

    function renderTotal() {
      var total = availableRows.reduce(function (sum, r) {
        return sum + selected[r.item.productId] * r.item.price;
      }, 0);
      totalDisplay.textContent = `Total a devolver: ${App.formatKz(total)}`;
      return total;
    }

    overlay.querySelectorAll('.return-item-row').forEach(function (rowEl) {
      var pid = Number(rowEl.getAttribute('data-pid'));
      var rowDef = availableRows.find(function (r) {
        return r.item.productId === pid;
      });
      var qtyEl = rowEl.querySelector('[data-qty]');
      rowEl.querySelector('[data-step="1"]').addEventListener('click', function () {
        if (selected[pid] < rowDef.maxQty) {
          selected[pid] += 1;
          qtyEl.textContent = selected[pid];
          renderTotal();
        }
      });
      rowEl.querySelector('[data-step="-1"]').addEventListener('click', function () {
        if (selected[pid] > 0) {
          selected[pid] -= 1;
          qtyEl.textContent = selected[pid];
          renderTotal();
        }
      });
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

    // v1.7 — trava anti-duplo-toque: a devolução repõe stock e pode retirar
    // dinheiro do caixa; dois toques lentos registavam DUAS devoluções.
    var returnProcessing = false;
    var confirmBtn = overlay.querySelector('[data-action="confirm"]');

    overlay.querySelector('[data-action="confirm"]').addEventListener('click', function () {
      if (returnProcessing) return;
      var method = methodSelect.value;
      var reason = reasonInput.value.trim();
      var returnItems = availableRows
        .filter(function (r) {
          return selected[r.item.productId] > 0;
        })
        .map(function (r) {
          return {
            productId: r.item.productId,
            name: r.item.name,
            price: r.item.price,
            qty: selected[r.item.productId],
          };
        });
      if (returnItems.length === 0) {
        App.toast(App.t('reports.select_return_item'), 'error');
        return;
      }
      var total = returnItems.reduce(function (sum, i) {
        return sum + i.price * i.qty;
      }, 0);
      var userName =
        window.App && window.App.state.currentUser ? window.App.state.currentUser.username : null;

      returnProcessing = true;
      confirmBtn.disabled = true;
      // v1.8 (Sprint 4) — NENHUMA devolução sem PIN de gerente: mesmo com o
      // telefone desbloqueado na mão do caixista/admin, a ação exige uma
      // confirmação explícita de quem manda, e fica o rasto no registo.
      // v1.9 (Sprint 6/Q3) — sessão FRESCA via getOpenSession(): o estado
      // global pode estar velho; a decisão de avisar sobre caixa fechado e a
      // âncora do movimento passam a vir da base, não da memória.
      var proceed = function (session) {
        App.requestManagerPin('Autorização de Gerente — Devolução').then(function (manager) {
          if (!manager) {
            abort();
            App.toast(App.t('reports.return_cancelled_pin'), 'info');
            return;
          }
          processReturn(returnItems, total, method, reason, userName, manager.username, session);
        });
      };
      var abort = function () {
        returnProcessing = false;
        confirmBtn.disabled = false;
      };

      if (method === 'Dinheiro') {
        App.getOpenSession()
          .then(function (session) {
            if (!session) {
              App.confirm(App.t('reports.register_closed_return_confirm'), {
                dangerous: true,
                confirmText: App.t('reports.continue_btn'),
              }).then(function (ok) {
                if (ok) proceed(null);
                else abort();
              });
              return;
            }
            proceed(session);
          })
          .catch(function (err) {
            console.error(err);
            abort();
            App.toast(App.t('reports.register_check_error'), 'error');
          });
        return;
      }
      proceed(null);
    });

    function processReturn(
      returnItems,
      total,
      method,
      reason,
      userName,
      authorizedBy,
      liveSessionArg
    ) {
      var nowIso = new Date().toISOString();
      window.db
        .transaction(
          'rw',
          window.db.sales,
          window.db.returns,
          window.db.products,
          window.db.registerMovements,
          window.db.creditTx,
          window.db.registerSessions,
          window.db.stockMovements,
          function () {
            // v1.9 (Q3) — a sessão é revalidada DENTRO da tx (igual à venda):
            // caixa fechado entretanto ⇒ movimento nunca nasce em sessão morta.
            var sessionCheck =
              method === 'Dinheiro' && liveSessionArg
                ? window.db.registerSessions.get(liveSessionArg.id).then(function (s) {
                    if (!s || s.status !== 'open') {
                      throw new Error(
                        'O caixa fechou-se entretanto — nada foi gravado. Abra o caixa e repita a devolução.'
                      );
                    }
                    return s;
                  })
                : Promise.resolve(null);
            return sessionCheck.then(function (liveSession) {
              // v1.7 — revalidação DENTRO da tx (o modal pode estar aberto há
              // minutos: a venda pode ter sido cancelada ou parcialmente devolvida
              // por outro caminho entretanto). Iguala o padrão do cancelamento.
              return window.db.sales
                .get(sale.id)
                .then(function (fresh) {
                  if (!fresh || fresh.status !== 'completed') {
                    throw new Error('Esta venda já não está disponível para devolução.');
                  }
                  return window.db.returns.where('saleId').equals(sale.id).toArray();
                })
                .then(function (previousReturns) {
                  var overItem = returnItems.find(function (i) {
                    var alreadyOut = previousReturns.reduce(function (sum, r) {
                      var it = (r.items || []).find(function (ri) {
                        return ri.productId === i.productId;
                      });
                      return sum + (it ? it.qty : 0);
                    }, 0);
                    var soldQty =
                      (
                        (sale.items || []).find(function (si) {
                          return si.productId === i.productId;
                        }) || {}
                      ).qty || 0;
                    return alreadyOut + i.qty > soldQty;
                  });
                  if (overItem) {
                    throw new Error(
                      `Quantidade a devolver de "${
                        overItem.name
                      }" excede a quantidade vendida. Reabra o detalhe da venda.`
                    );
                  }
                })
                .then(function () {
                  return window.db.returns
                    .add({
                      saleId: sale.id,
                      receiptNumber: sale.receiptNumber,
                      customerId: sale.customerId || null,
                      customerName: sale.customerName || null,
                      items: returnItems,
                      total: total,
                      method: method,
                      reason: reason,
                      userName: userName,
                      authorizedBy: authorizedBy || null, // v1.8 — gerente que autorizou
                      createdAt: nowIso,
                    })
                    .then(function () {
                      var restocks = returnItems.map(function (i) {
                        return window.db.products.get(i.productId).then(function (product) {
                          if (!product) return;
                          var newStock = product.stockQuantity + i.qty;
                          // v1.10 (F2) — trilha: devolução parcial (mercadoria volta).
                          var trail = App.buildStockMovement(
                            i.productId,
                            'return',
                            i.qty,
                            newStock,
                            {
                              refType: 'sale',
                              refId: sale.id,
                              userName: userName,
                              note: sale.receiptNumber,
                            }
                          );
                          if (trail) window.db.stockMovements.add(trail);
                          return window.db.products.update(i.productId, {
                            stockQuantity: newStock,
                            updatedAt: nowIso,
                          });
                        });
                      });
                      // v1.9 (Q3) — sessão VIVA decide a âncora do movimento, não o estado.
                      var cashMovement =
                        method === 'Dinheiro' && liveSession
                          ? window.db.registerMovements.add({
                              sessionId: liveSession.id,
                              type: 'devolucao',
                              amount: total,
                              reason: `Devolução ${sale.receiptNumber}${reason ? ` — ${reason}` : ''}`,
                              userName: userName,
                              createdAt: nowIso,
                            })
                          : Promise.resolve(null);
                      // Reembolso creditado na conta do cliente reduz o saldo devedor.
                      var creditEntry =
                        method === 'Crédito na conta' && sale.customerId
                          ? window.db.creditTx.add({
                              customerId: sale.customerId,
                              saleId: sale.id,
                              type: 'payment',
                              amount: total,
                              note: `Devolução ${sale.receiptNumber}`,
                              userName: userName,
                              createdAt: nowIso,
                            })
                          : Promise.resolve(null);
                      return Promise.all(restocks).then(function () {
                        // v1.14 — devolução repõe stock: atualiza o alerta de stock baixo
                        if (window.App.refreshStockAlert) window.App.refreshStockAlert(false);
                        return Promise.all([cashMovement, creditEntry]);
                      });
                    });
                });
            });
          }
        )
        .then(function () {
          App.toast(App.t('reports.return_registered'), 'success');
          if (App.refreshRegisterBadge) App.refreshRegisterBadge();
          close();
          closeSaleModal();
          refresh();
        })
        .catch(function (err) {
          console.error(err);
          App.toast(err && err.message ? err.message : App.t('reports.return_error'), 'error');
          // v1.7 — falha não deixa o modal morto: reativa o botão para retry.
          returnProcessing = false;
          confirmBtn.disabled = false;
        });
    }
    renderTotal();
  }

  // -----------------------------------------------------------------------
  // Vendas por Método de Pagamento (reconciliação de TPA / Express)
  // -----------------------------------------------------------------------
  function renderPaymentBreakdown() {
    var sales = filteredSales().filter(function (s) {
      return s.status === 'completed';
    });
    var groups = {
      Dinheiro: { count: 0, total: 0 },
      'Multicaixa (TPA)': { count: 0, total: 0 },
      'Express / Transferência': { count: 0, total: 0 },
      'Fiado (Cliente)': { count: 0, total: 0 },
    };
    sales.forEach(function (s) {
      var g = groups[s.paymentMethod];
      if (!g) return; // método desconhecido/legado — ignorado na repartição
      g.count += 1;
      g.total += s.total;
    });
    els.cashCount.textContent =
      groups['Dinheiro'].count + (groups['Dinheiro'].count === 1 ? ' venda' : ' vendas');
    els.cashAmount.textContent = App.formatKz(groups['Dinheiro'].total);
    els.tpaCount.textContent =
      groups['Multicaixa (TPA)'].count +
      (groups['Multicaixa (TPA)'].count === 1 ? ' venda' : ' vendas');
    els.tpaAmount.textContent = App.formatKz(groups['Multicaixa (TPA)'].total);
    els.expressCount.textContent =
      groups['Express / Transferência'].count +
      (groups['Express / Transferência'].count === 1 ? ' venda' : ' vendas');
    els.expressAmount.textContent = App.formatKz(groups['Express / Transferência'].total);
    if (els.fiadoCount) {
      els.fiadoCount.textContent =
        groups['Fiado (Cliente)'].count +
        (groups['Fiado (Cliente)'].count === 1 ? ' venda' : ' vendas');
      els.fiadoAmount.textContent = App.formatKz(groups['Fiado (Cliente)'].total);
    }

    // v1.26 — gráfico de rosca (SVG) reaproveitando os mesmos grupos.
    if (window.Charts) {
      var cores = ['#10b981', '#3b82f6', '#f59e0b', '#ef4444'];
      window.Charts.donut(document.getElementById('reports-payment-chart'),
        Object.keys(groups).map(function (k, i) {
          return { label: k, value: Math.round(groups[k].total * 100) / 100, color: cores[i] };
        }), {
          formatar: App.formatKz, size: 150,
          central: App.formatKz(sales.reduce(function (s, x) { return s + (Number(x.total) || 0); }, 0)),
          centralLabel: 'Total'
        });
    }
  }

  // -----------------------------------------------------------------------
  // Curva ABC — produtos mais vendidos por quantidade / receita
  // -----------------------------------------------------------------------
  var abcSort = 'qty';

  function setAbcSort(sort) {
    abcSort = sort;
    els.abcTabQty.classList.toggle('tab-pill-active', sort === 'qty');
    els.abcTabRevenue.classList.toggle('tab-pill-active', sort === 'revenue');
    renderAbc();
  }

  function renderAbc() {
    var sales = filteredSales().filter(function (s) {
      return s.status === 'completed';
    });
    var byProduct = {}; // productId -> { name, qty, revenue }
    sales.forEach(function (s) {
      s.items.forEach(function (i) {
        var entry = byProduct[i.productId];
        if (!entry) {
          entry = { name: i.name, qty: 0, revenue: 0 };
          byProduct[i.productId] = entry;
        }
        entry.qty += i.qty;
        entry.revenue += i.price * i.qty;
      });
    });

    var list = Object.keys(byProduct).map(function (id) {
      return byProduct[id];
    });
    list.sort(function (a, b) {
      return b[abcSort] - a[abcSort];
    });
    list = list.slice(0, 10);

    els.abcList.innerHTML = '';
    els.abcEmpty.classList.toggle('hidden', list.length !== 0);

    // v1.26 — gráfico de barras completo (SVG) da Curva ABC.
    if (window.Charts) {
      var coresAbc = ['#10b981', '#3b82f6', '#8b5cf6', '#f59e0b', '#06b6d4', '#ec4899'];
      window.Charts.bars(document.getElementById('reports-abc-chart'),
        list.map(function (e, i) {
          return {
            label: (i + 1) + '. ' + e.name,
            value: Math.round(e[abcSort] * 100) / 100,
            color: coresAbc[i % coresAbc.length]
          };
        }), {
          formatar: abcSort === 'qty'
            ? function (v) { return v + ' un.'; }
            : App.formatKz,
          limite: 10
        });
    }

    var maxValue = list.length ? list[0][abcSort] : 0;

    list.forEach(function (entry, idx) {
      var pct = maxValue > 0 ? Math.round((entry[abcSort] / maxValue) * 100) : 0;
      var row = document.createElement('div');
      row.className = 'abc-row';
      row.innerHTML =
        `<div class="abc-row-rank">${idx + 1}º</div>` +
        `<div class="abc-row-main">` +
        `<div class="abc-row-name">${escapeHtml(entry.name)}</div>` +
        `<div class="abc-row-bar-wrap"><div class="abc-row-bar" style="width:${pct}%"></div></div>` +
        `</div>` +
        `<div class="abc-row-value">${abcSort === 'qty' ? `${entry.qty} un.` : App.formatKz(entry.revenue)}</div>`;
      els.abcList.appendChild(row);
    });
  }

  // -----------------------------------------------------------------------
  // v5 — Desempenho das Entregas (fluxo por estado, tempos e top clientes)
  // -----------------------------------------------------------------------
  function filteredDeliveries() {
    return allDeliveries.filter(function (d) {
      return inPeriod(d.createdAt);
    });
  }

  function formatDuration(ms) {
    if (!ms || ms < 0) return '—';
    var minutes = Math.round(ms / 60000);
    if (minutes < 60) return `${minutes} min`;
    var hours = minutes / 60;
    if (hours < 24) return `${(Math.round(hours * 10) / 10).toString().replace('.', ',')} h`;
    var days = Math.floor(hours / 24);
    return `${days} d ${Math.round(hours - days * 24)} h`;
  }

  function renderDeliveryPerformance() {
    if (!els.delTotal || !els.delFlow) return; // secção não presente

    var list = filteredDeliveries();
    var delivered = list.filter(function (d) {
      return d.status === 'delivered';
    });
    var failed = list.filter(function (d) {
      return d.status === 'failed';
    });
    var closed = delivered.length + failed.length;

    els.delTotal.textContent = String(list.length);
    els.delDelivered.textContent = String(delivered.length);
    els.delFailed.textContent = String(failed.length);
    els.delSuccess.textContent =
      closed > 0 ? `${Math.round((delivered.length / closed) * 100)}%` : '—';

    // Tempo médio entre o registo e a confirmação de entrega.
    var durations = delivered
      .filter(function (d) {
        return d.deliveredAt && d.createdAt;
      })
      .map(function (d) {
        return new Date(d.deliveredAt) - new Date(d.createdAt);
      })
      .filter(function (ms) {
        return ms >= 0;
      });
    var avgMs =
      durations.length > 0
        ? durations.reduce(function (a, b) {
            return a + b;
          }, 0) / durations.length
        : 0;
    els.delAvgTime.textContent = durations.length > 0 ? formatDuration(avgMs) : '—';

    var fees = delivered.reduce(function (sum, d) {
      return sum + (Number(d.fee) || 0);
    }, 0);
    els.delFees.textContent = App.formatKz(fees);

    // Fluxo por estado com barras proporcionais.
    var flowOrder = [
      { key: 'pending', label: 'Pendente' },
      { key: 'enroute', label: 'Em rota' },
      { key: 'delivered', label: 'Entregue' },
      { key: 'failed', label: 'Falhada' },
    ];
    var maxCount = 0;
    flowOrder.forEach(function (f) {
      f.count = list.filter(function (d) {
        return d.status === f.key;
      }).length;
      if (f.count > maxCount) maxCount = f.count;
    });

    els.delFlow.innerHTML = '';
    els.delTop.innerHTML = '';
    els.delEmpty.classList.toggle('hidden', list.length !== 0);

    flowOrder.forEach(function (f) {
      var pct = maxCount > 0 ? Math.round((f.count / maxCount) * 100) : 0;
      var row = document.createElement('div');
      row.className = 'delivery-flow-row';
      row.innerHTML =
        `<span class="delivery-flow-label">${f.label}</span>` +
        `<span class="delivery-flow-bar-wrap"><span class="delivery-flow-bar delivery-flow-${
          f.key
        }" style="width:${pct}%"></span></span>` +
        `<span class="delivery-flow-count">${f.count}</span>`;
      els.delFlow.appendChild(row);
    });

    // Top clientes por número de entregas no período.
    var byCustomer = {};
    list.forEach(function (d) {
      var name = (d.customerName || 'Avulso').trim();
      if (!byCustomer[name]) byCustomer[name] = { name: name, count: 0, fees: 0 };
      byCustomer[name].count += 1;
      byCustomer[name].fees += Number(d.fee) || 0;
    });
    var top = Object.keys(byCustomer)
      .map(function (k) {
        return byCustomer[k];
      })
      .sort(function (a, b) {
        return b.count - a.count;
      })
      .slice(0, 5);

    if (top.length > 0) {
      var maxValue = top[0].count;
      top.forEach(function (entry, idx) {
        var pct = maxValue > 0 ? Math.round((entry.count / maxValue) * 100) : 0;
        var row = document.createElement('div');
        row.className = 'abc-row';
        row.innerHTML =
          `<div class="abc-row-rank">${idx + 1}º</div>` +
          `<div class="abc-row-main">` +
          `<div class="abc-row-name">${escapeHtml(entry.name)}</div>` +
          `<div class="abc-row-bar-wrap"><div class="abc-row-bar" style="width:${pct}%"></div></div>` +
          `</div>` +
          `<div class="abc-row-value">${entry.count}${entry.count === 1 ? ' entrega' : ' entregas'}</div>`;
        els.delTop.appendChild(row);
      });
    } else {
      els.delTop.innerHTML = '<p class="empty-hint">Sem dados de clientes neste período.</p>';
    }
  }

  // -----------------------------------------------------------------------
  // Exportação CSV do histórico de vendas do período selecionado
  // v1.8.1 (B2) — células via App.csvCell: números em vírgula decimal pt,
  // null/undefined viram célula vazia (antes imprimia «undefined» literal
  // e o Excel lia «1500.5» como texto).
  // -----------------------------------------------------------------------
  function onExportCsv() {
    var sales = filteredSales();
    if (sales.length === 0) {
      App.toast(App.t('reports.no_sales_to_export'), 'error');
      return;
    }
    var header = [
      'Recibo',
      'Data',
      'Estado',
      'Método de Pagamento',
      'Cliente',
      'Operador',
      'Subtotal',
      'Desconto',
      'Total',
      'Itens',
    ];
    var rows = [header.map(App.csvCell).join(';')];

    sales.forEach(function (s) {
      var itemsSummary = s.items
        .map(function (i) {
          return `${i.name} x${i.qty}`;
        })
        .join(' | ');
      rows.push(
        [
          s.receiptNumber,
          App.formatDateTime(s.createdAt),
          s.status === 'cancelled' ? 'Cancelada' : 'Concluída',
          s.paymentMethod,
          s.customerName || '',
          s.userName || '',
          s.subtotal,
          s.discount,
          s.total,
          itemsSummary,
        ]
          .map(App.csvCell)
          .join(';')
      );
    });

    // BOM UTF-8 para o Excel reconhecer acentos corretamente.
    var csvContent = `\uFEFF${rows.join('\n')}`;
    var filename = `minipdv-vendas-${currentPeriod}-${App.localDateStamp()}.csv`;

    els.exportCsvBtn.disabled = true;
    App.saveOrShareFile(
      filename,
      csvContent,
      'text/csv;charset=utf-8;',
      'Histórico de vendas — Mini-PDV Offline'
    )
      .then(function () {
        App.toast(App.t('reports.csv_export_success'), 'success');
      })
      .catch(function (err) {
        console.error(err);
        App.toast(
          App.t('reports.csv_export_error') +
            (err && err.message ? err.message : App.t('reports.unknown_error')),
          'error'
        );
      })
      .finally(function () {
        els.exportCsvBtn.disabled = false;
      });
  }

  // -----------------------------------------------------------------------
  // v6 — Exportação do relatório em PDF (gerador próprio: js/pdf.js).
  // Inclui resumo, repartição por método, top 10 de produtos e o histórico.
  // -----------------------------------------------------------------------
  function periodLabelText() {
    if (currentPeriod === 'today') return 'Hoje';
    if (currentPeriod === '7d') return 'Últimos 7 dias';
    if (currentPeriod === 'custom') {
      var s = customStartDate ? customStartDate.toLocaleDateString('pt-AO') : '…';
      var e = customEndDate ? customEndDate.toLocaleDateString('pt-AO') : '…';
      return `${s} – ${e}`;
    }
    return 'Todo o histórico';
  }

  function onExportPdf() {
    var sales = filteredSales();
    if (sales.length === 0) {
      App.toast(App.t('reports.no_sales_to_export'), 'error');
      return;
    }
    els.exportPdfBtn.disabled = true;

    // Lazy-load PDF.js
    import('js/pdf.js')
      .catch(function (err) {
        console.error(err);
        App.toast(App.t('reports.pdf_unavailable'), 'error');
        els.exportPdfBtn.disabled = false;
      })
      .then(function (module) {
        var Pdf = module.default || module;
        if (!Pdf) {
          App.toast(App.t('reports.pdf_unavailable'), 'error');
          els.exportPdfBtn.disabled = false;
          return;
        }
        doExportPdf(Pdf);
      });
  }

  function doExportPdf(Pdf) {
    var sales = filteredSales();
    var completed = sales.filter(function (s) {
      return s.status === 'completed';
    });
    var cancelled = sales.filter(function (s) {
      return s.status === 'cancelled';
    });
    var totalRevenue = completed.reduce(function (sum, s) {
      return sum + s.total;
    }, 0);
    var totalDiscount = completed.reduce(function (sum, s) {
      return sum + s.discount;
    }, 0);
    var ticket = completed.length ? totalRevenue / completed.length : 0;

    // Repartição por método de pagamento.
    var byMethod = {};
    completed.forEach(function (s) {
      var key = s.paymentMethod || '—';
      if (!byMethod[key]) byMethod[key] = { count: 0, total: 0 };
      byMethod[key].count += 1;
      byMethod[key].total += s.total;
    });
    var methodRows = Object.keys(byMethod)
      .sort(function (a, b) {
        return byMethod[b].total - byMethod[a].total;
      })
      .map(function (name) {
        return [name, String(byMethod[name].count), App.formatKz(byMethod[name].total)];
      });

    // Produtos mais vendidos (receita líquida dos descontos de linha).
    var prodMap = {};
    completed.forEach(function (s) {
      (s.items || []).forEach(function (i) {
        var p = prodMap[i.name] || (prodMap[i.name] = { qty: 0, revenue: 0 });
        p.qty += i.qty;
        p.revenue += i.price * i.qty - (i.discount || 0);
      });
    });
    var topRows = Object.keys(prodMap)
      .map(function (name) {
        return { name: name, qty: prodMap[name].qty, revenue: prodMap[name].revenue };
      })
      .sort(function (a, b) {
        return b.revenue - a.revenue;
      })
      .slice(0, 10)
      .map(function (p, idx) {
        return [String(idx + 1), p.name, String(p.qty), App.formatKz(p.revenue)];
      });

    window
      .getSettings()
      .then(function (settings) {
        settings = settings || {};
        var doc = Pdf.create({
          company: settings.companyName || 'NexFatura',
          meta: [
            settings.companyAddress,
            settings.companyNIF ? `NIF: ${settings.companyNIF}` : '',
            settings.companyPhone ? `Tel: ${settings.companyPhone}` : '',
          ]
            .filter(Boolean)
            .join('\n'),
          title: 'Relatório de Vendas',
          subtitle: `Período: ${periodLabelText()}`,
          generatedLine: `Gerado em ${App.formatDateTime(new Date())}`,
          footer: 'NexFatura — Mini-PDV Offline',
        });

        doc.heading('Resumo do Período');
        doc.keyValueGrid([
          ['Vendas concluídas', String(completed.length)],
          ['Faturação total', App.formatKz(totalRevenue)],
          ['Ticket médio', App.formatKz(ticket)],
          ['Descontos concedidos', App.formatKz(totalDiscount)],
          ['Vendas canceladas', String(cancelled.length)],
        ]);

        if (methodRows.length) {
          doc.heading('Repartição por Método de Pagamento');
          doc.table({
            cols: [
              { label: 'Método', w: 3 },
              { label: 'Vendas', w: 1, align: 'right' },
              { label: 'Total', w: 2, align: 'right' },
            ],
            rows: methodRows,
          });
        }

        if (topRows.length) {
          doc.heading('Produtos Mais Vendidos (Top 10)');
          doc.table({
            cols: [
              { label: '#', w: 0.4 },
              { label: 'Produto', w: 3 },
              { label: 'Qtd', w: 0.8, align: 'right' },
              { label: 'Receita', w: 1.6, align: 'right' },
            ],
            rows: topRows,
          });
        }

        doc.heading('Histórico de Vendas');
        var listRows = sales
          .slice()
          .reverse()
          .map(function (s) {
            return [
              s.receiptNumber || '',
              App.formatDateTime(s.createdAt),
              s.status === 'cancelled' ? 'Cancelada' : 'Concluída',
              s.paymentMethod || '',
              s.customerName || '',
              App.formatKz(s.total),
            ];
          });
        doc.table({
          cols: [
            { label: 'Recibo', w: 1.6 },
            { label: 'Data', w: 1.6 },
            { label: 'Estado', w: 1 },
            { label: 'Método', w: 1.4 },
            { label: 'Cliente', w: 1.6 },
            { label: 'Total', w: 1.2, align: 'right' },
          ],
          rows: listRows,
        });
        doc.note(
          `Total do período: ${App.formatKz(totalRevenue)} · ${sales.length} vendas listadas.`
        );

        var blob = doc.build();
        var filename = `nexfatura-relatorio-${currentPeriod}-${App.localDateStamp()}.pdf`;

        return App.saveOrShareFile(
          filename,
          blob,
          'application/pdf',
          'Relatório de vendas — NexFatura'
        ).then(function () {
          App.toast(App.t('reports.pdf_export_success'), 'success');
        });
      })
      .catch(function (err) {
        console.error(err);
        App.toast(
          App.t('reports.pdf_export_error') +
            (err && err.message ? err.message : App.t('reports.unknown_error')),
          'error'
        );
      })
      .finally(function () {
        els.exportPdfBtn.disabled = false;
      });
  }

  // -----------------------------------------------------------------------
  // v5 — Gráfico de vendas por dia / por semana (SVG puro, sem bibliotecas).
  // Barras tocáveis: toque mostra data, nº de vendas e total faturado.
  // -----------------------------------------------------------------------
  var chartMode = 'daily'; // 'daily' → últimos 14 dias | 'weekly' → últimas 8 semanas
  var chartSelectedIdx = null; // barra selecionada (para a linha de detalhe)

  function setChartMode(mode) {
    chartMode = mode;
    chartSelectedIdx = null;
    if (els.chartTabDaily) els.chartTabDaily.classList.toggle('tab-pill-active', mode === 'daily');
    if (els.chartTabWeekly)
      els.chartTabWeekly.classList.toggle('tab-pill-active', mode === 'weekly');
    renderChart();
  }

  function pad2Chart(n) {
    return String(n).padStart(2, '0');
  }

  function dayKeyOf(d) {
    return `${d.getFullYear()}-${pad2Chart(d.getMonth() + 1)}-${pad2Chart(d.getDate())}`;
  }

  /** Devolve a segunda-feira (00:00 local) da semana da data indicada. */
  function startOfWeek(d) {
    var dow = (d.getDay() + 6) % 7; // 0 = segunda-feira
    return new Date(d.getFullYear(), d.getMonth(), d.getDate() - dow);
  }

  /** Formato compacto para as linhas de grelha: 1250 → "1,3k" · 1250000 → "1,3M". */
  function kzShort(value) {
    var n = Number(value) || 0;
    if (n >= 1000000) return `${(Math.round(n / 100000) / 10).toString().replace('.', ',')}M`;
    if (n >= 1000) return `${(Math.round(n / 100) / 10).toString().replace('.', ',')}k`;
    return String(Math.round(n));
  }

  /** Agrupa as vendas concluídas nos baldes do modo atual (dias ou semanas). */
  function buildChartBuckets() {
    var completed = allSales.filter(function (s) {
      return s.status === 'completed';
    });
    var now = new Date();
    var buckets = [];

    function pushBucket(map, dateObj, prefixLabel) {
      var k = dayKeyOf(dateObj);
      var entry = map[k] || { total: 0, count: 0 };
      buckets.push({
        key: k,
        label: `${pad2Chart(dateObj.getDate())}/${pad2Chart(dateObj.getMonth() + 1)}`,
        fullLabel: `${prefixLabel + pad2Chart(dateObj.getDate())}/${pad2Chart(
          dateObj.getMonth() + 1
        )}/${dateObj.getFullYear()}`,
        total: entry.total,
        count: entry.count,
      });
    }

    if (chartMode === 'daily') {
      var byDay = {};
      completed.forEach(function (s) {
        var k = dayKeyOf(new Date(s.createdAt));
        if (!byDay[k]) byDay[k] = { total: 0, count: 0 };
        byDay[k].total += s.total;
        byDay[k].count += 1;
      });
      for (var i = 13; i >= 0; i--) {
        var d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i);
        pushBucket(byDay, d, 'Dia ');
      }
    } else {
      var byWeek = {};
      completed.forEach(function (s) {
        var k = dayKeyOf(startOfWeek(new Date(s.createdAt)));
        if (!byWeek[k]) byWeek[k] = { total: 0, count: 0 };
        byWeek[k].total += s.total;
        byWeek[k].count += 1;
      });
      var monday = startOfWeek(now);
      for (var w = 7; w >= 0; w--) {
        var ws = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() - 7 * w);
        pushBucket(byWeek, ws, 'Semana de ');
      }
    }
    return buckets;
  }

  function renderChart() {
    if (!els.chartSvg) return;
    var buckets = buildChartBuckets();
    var rangeCount = buckets.reduce(function (s, b) {
      return s + b.count;
    }, 0);
    var rangeTotal = buckets.reduce(function (s, b) {
      return s + b.total;
    }, 0);
    var rangeName = chartMode === 'daily' ? 'Últimos 14 dias' : 'Últimas 8 semanas';

    function setInfo(text) {
      if (els.chartInfo) els.chartInfo.textContent = text;
    }

    if (rangeCount === 0) {
      els.chartSvg.innerHTML = '';
      setInfo(`Sem vendas nos ${rangeName.toLowerCase()}.`);
      return;
    }

    // Escala vertical com teto "redondo" (1, 2, 5 × potência de 10).
    var maxTotal = Math.max.apply(
      null,
      buckets.map(function (b) {
        return b.total;
      })
    );
    // v7 — vendas concluídas com total 0 Kz davam Math.log(0) = −Infinity e
    // a escala virava NaN (grelha e barras desapareciam). Teto mínimo = 1.
    if (!(maxTotal > 0)) maxTotal = 1;
    var mag = Math.pow(10, Math.floor(Math.log(maxTotal) / Math.log(10)));
    var niceMax = Math.max(1, Math.ceil(maxTotal / mag) * mag);

    var slotW = chartMode === 'daily' ? 46 : 58;
    var W = slotW * buckets.length;
    var H = 200;
    var padTop = 16;
    var padBottom = 28;
    var plotH = H - padTop - padBottom;
    var barW = Math.round(slotW * 0.55);

    var parts = [];
    // Grelha horizontal: topo, meio e base com valores compactos.
    [niceMax, niceMax / 2].forEach(function (v) {
      var gy = padTop + plotH * (1 - v / niceMax);
      parts.push(
        `<line class="chart-grid" x1="0" y1="${gy.toFixed(1)}" x2="${W}" y2="${gy.toFixed(1)}"/>`
      );
      parts.push(
        `<text class="chart-grid-label" x="${W}" y="${(gy - 3).toFixed(
          1
        )}" text-anchor="end">${kzShort(v)}</text>`
      );
    });

    buckets.forEach(function (b, idx) {
      var cx = idx * slotW + slotW / 2;
      var ratio = b.total / niceMax;
      var barH = Math.max(2, Math.round(plotH * ratio));
      var y = padTop + plotH - barH;
      var x = Math.round(cx - barW / 2);
      var selCls = idx === chartSelectedIdx ? ' chart-bar-selected' : '';
      parts.push(
        `<g class="chart-bar-group${selCls}" data-idx="${idx}">` +
          `<rect class="chart-bar-hit" x="${idx * slotW}" y="0" width="${slotW}" height="${H}"/>` +
          `<rect class="chart-bar" x="${x}" y="${y}" width="${barW}" height="${barH}" rx="3"/>` +
          `<text class="chart-bar-value" x="${cx}" y="${y - 4}" text-anchor="middle">${
            b.count > 0 ? kzShort(b.total) : ''
          }</text>` +
          `<text class="chart-bar-label" x="${cx}" y="${H - 8}" text-anchor="end" ` +
          `transform="rotate(-40 ${cx} ${H - 8})">${b.label}</text>` +
          `</g>`
      );
    });

    els.chartSvg.setAttribute('viewBox', `0 0 ${W} ${H}`);
    els.chartSvg.innerHTML = parts.join('');

    // Interação: toque numa coluna mostra o detalhe daquele dia/semana.
    els.chartSvg.querySelectorAll('.chart-bar-group').forEach(function (g) {
      g.addEventListener('click', function () {
        var idx = Number(g.getAttribute('data-idx'));
        chartSelectedIdx = idx;
        els.chartSvg.querySelectorAll('.chart-bar-group').forEach(function (el) {
          el.classList.toggle('chart-bar-selected', Number(el.getAttribute('data-idx')) === idx);
        });
        var b = buckets[idx];
        setInfo(
          b.fullLabel +
            ': ' +
            b.count +
            (b.count === 1 ? ' venda · ' : ' vendas · ') +
            App.formatKz(b.total)
        );
      });
    });

    if (chartSelectedIdx !== null && chartSelectedIdx < buckets.length) {
      var sb = buckets[chartSelectedIdx];
      setInfo(
        sb.fullLabel +
          ': ' +
          sb.count +
          (sb.count === 1 ? ' venda · ' : ' vendas · ') +
          App.formatKz(sb.total)
      );
    } else {
      setInfo(rangeName + ': ' + rangeCount + ' vendas · ' + App.formatKz(rangeTotal));
    }
  }

  window.Reports = Reports;
})(window);
