/**
 * customers.js — NexFatura (Mini-PDV Offline)
 * Gestão de clientes e conta-corrente ("fiado"):
 *  - Lista de clientes com saldo devedor calculado a partir da tabela creditTx;
 *  - Extrato por cliente (débitos de vendas fiado e pagamentos recebidos);
 *  - Recebimento de pagamentos — quando em Dinheiro e com caixa aberto,
 *    registra também um movimento "recebimento" no Caixa Físico;
 *  - Seletor de cliente (Customers.pickCustomer) usado pelo checkout do PDV
 *    para vendas a crédito.
 */
(function (window) {
  'use strict';

  var Customers = {};
  var els = {};

  var allCustomers = [];
  var allBalances = {}; // v7 — mapa customerId → saldo, agregado sobre TODAS as creditTx
  var currentSearch = '';
  var selectedCustomer = null;
  // Virtual list instance (replaces simple render)
  var customersVirtualList = null;

  // -----------------------------------------------------------------------
  // Init
  // -----------------------------------------------------------------------
  Customers.init = function () {
    cacheEls();
    bindEvents();
    // Retornar promise do refresh para que boot() possa aguardar
    return refresh().catch(function (err) {
      console.error('[Customers] Erro no init/refresh:', err);
      App.toast(App.t('customers.load_error'), 'error');
    });
  };

  Customers.onShow = function () {
    console.log('[Customers] onShow() chamado');
    refresh().catch(function (err) {
      console.error('[Customers] ERRO no onShow():', err);
    });
  };

  function cacheEls() {
    els.totalCount = document.getElementById('customers-total-count');
    els.debtTotal = document.getElementById('customers-debt-total');
    els.searchInput = document.getElementById('customers-search-input');
    els.addBtn = document.getElementById('customers-add-btn');
    els.list = document.getElementById('customers-list');
    els.emptyState = document.getElementById('customers-empty-state');
  }

  function bindEvents() {
    if (els.searchInput)
      els.searchInput.addEventListener('input', function () {
        currentSearch = els.searchInput.value.trim().toLowerCase();
        renderList();
      });
    if (els.addBtn)
      els.addBtn.addEventListener('click', function () {
        openFormModal(null);
      });
  }

  // -----------------------------------------------------------------------
  // Dados
  // -----------------------------------------------------------------------
  function refresh() {
    console.log('[Customers] refresh() iniciado');
    return Promise.all([window.db.customers.orderBy('name').toArray(), loadAllBalances()])
      .then(function (results) {
        console.log('[Customers] Dados carregados:', results[0].length, 'clientes');
        allCustomers = results[0];
        allBalances = results[1];
        renderMetrics();
        renderList();
      })
      .catch(function (err) {
        console.error('[Customers] ERRO no refresh():', err);
        App.toast(App.t('customers.load_error') || 'Erro ao carregar clientes', 'error');
        allCustomers = [];
        allBalances = {};
        renderMetrics();
        renderList();
      });
  }

  /**
   * v7 — agrega TODAS as transações da base de dados (sem limite) num mapa
   * customerId → saldo. Antes carregava apenas as primeiras 2000 por id
   * (as mais antigas): a partir desse limiar, os pagamentos recentes ficavam
   * fora do cálculo e a lista mostrava saldos errados.
   */
  function loadAllBalances() {
    var map = {};
    return window.db.creditTx
      .each(function (tx) {
        if (tx.type !== 'debit' && tx.type !== 'payment') return;
        var bal = map[tx.customerId] || 0;
        map[tx.customerId] = tx.type === 'debit' ? bal + tx.amount : bal - tx.amount;
      })
      .then(function () {
        return map;
      });
  }

  /** Saldo de um cliente = soma(débitos) − soma(pagamentos). Positivo = deve. */
  function balanceFor(customerId) {
    return allBalances[customerId] || 0;
  }

  /** Helper público: saldo recalculado diretamente da base de dados. */
  Customers.getBalance = function (customerId) {
    return window.db.creditTx
      .where('customerId')
      .equals(customerId)
      .toArray()
      .then(function (txs) {
        return txs.reduce(function (bal, tx) {
          if (tx.type === 'debit') return bal + tx.amount;
          if (tx.type === 'payment') return bal - tx.amount;
          return bal;
        }, 0);
      });
  };

  function currentUserName() {
    return window.App && window.App.state.currentUser ? window.App.state.currentUser.username : '—';
  }

  // -----------------------------------------------------------------------
  // Renderização
  // -----------------------------------------------------------------------
  var escapeHtml = window.App.escapeHtml; // centralizado em app.js

  function renderMetrics() {
    if (!els.totalCount || !els.debtTotal) {
      console.warn('[Customers] Elementos de métricas não encontrados no DOM');
      return;
    }
    els.totalCount.textContent = allCustomers.length;
    var debt = allCustomers.reduce(function (sum, c) {
      var bal = balanceFor(c.id);
      return sum + (bal > 0 ? bal : 0);
    }, 0);
    els.debtTotal.textContent = App.formatKz(debt);
  }

  function renderList() {
    if (!els.list) {
      console.warn('[Customers] Elemento lista (customers-list) não encontrado no DOM');
      return;
    }
    if (!els.emptyState) {
      console.warn('[Customers] Elemento emptyState não encontrado no DOM');
    }
    if (!els.searchInput) {
      console.warn('[Customers] Elemento searchInput não encontrado no DOM');
    }

    var query = els.searchInput ? els.searchInput.value.trim().toLowerCase() : '';
    var filtered = allCustomers.filter(function (c) {
      if (!query) return true;
      var hay = ((c.name || '') + ' ' + (c.phone || '')).toLowerCase();
      return hay.indexOf(query) !== -1;
    });

    console.log(
      '[Customers] renderList:',
      filtered.length,
      'clientes filtrados de',
      allCustomers.length,
      'total'
    );
    els.list.innerHTML = '';
    if (els.emptyState) els.emptyState.classList.toggle('hidden', filtered.length !== 0);

    // Ensure list container has proper styles for virtual scrolling
    if (!els.list.style.overflowY) {
      els.list.style.overflowY = 'auto';
      els.list.style.maxHeight = 'calc(100vh - 200px)'; // Adjust based on header/footer
    }

    // Initialize or update virtual list
    if (!customersVirtualList) {
      customersVirtualList = window.App.createVirtualList(els.list, filtered, renderCustomerRow, {
        itemHeight: 72,
      });
    } else {
      customersVirtualList.update(filtered);
    }
  }

  // Render function for virtual list items
  function renderCustomerRow(customer) {
    var bal = balanceFor(customer.id);
    var row = document.createElement('button');
    row.type = 'button';
    row.className = 'printer-row customer-row';

    var balanceHtml;
    if (bal > 0) {
      balanceHtml =
        '<span class="balance-badge balance-negative">Deve ' + App.formatKz(bal) + '</span>';
    } else if (bal < 0) {
      balanceHtml =
        '<span class="balance-badge balance-positive">Crédito ' + App.formatKz(-bal) + '</span>';
    } else {
      balanceHtml = '<span class="balance-badge balance-zero">Sem dívida</span>';
    }

    row.innerHTML =
      '<div class="customer-row-main">' +
      '<div class="customer-row-name">' +
      escapeHtml(customer.name) +
      '</div>' +
      '<div class="customer-row-meta">' +
      (customer.phone ? escapeHtml(customer.phone) : 'Sem telefone') +
      '</div>' +
      '</div>' +
      '<div class="customer-row-side">' +
      balanceHtml +
      '<span class="device-pick-arrow">›</span></div>';

    row.addEventListener('click', function () {
      openStatementModal(customer);
    });
    return row.outerHTML;
  }

  // -----------------------------------------------------------------------
  // Modal dinâmico base (padrão usado também em app.confirm / auth.js)
  // -----------------------------------------------------------------------
  /** Cria um overlay modal. onClose é chamado ANTES do fecho (para resolver
   *  promises pendentes, por exemplo). Devolve { root, close }. */
  function buildOverlay(innerHtml, onClose) {
    var overlay = document.createElement('div');
    overlay.className = 'modal-overlay';
    overlay.innerHTML = innerHtml;
    document.body.appendChild(overlay);
    requestAnimationFrame(function () {
      overlay.classList.add('modal-visible');
    });
    function closeOverlay() {
      if (typeof onClose === 'function') {
        var cb = onClose;
        onClose = null;
        cb();
      }
      overlay.classList.remove('modal-visible');
      setTimeout(function () {
        overlay.remove();
      }, 200);
    }
    overlay.querySelector('[data-action="close"]').addEventListener('click', closeOverlay);
    overlay.addEventListener('click', function (e) {
      if (e.target === overlay) closeOverlay();
    });
    return { root: overlay, close: closeOverlay };
  }

  // -----------------------------------------------------------------------
  // Criar / editar cliente
  // -----------------------------------------------------------------------
  function openFormModal(customer) {
    var isNew = !customer;
    var modal = buildOverlay(
      '<div class="modal-box">' +
        '<div class="modal-box-header"><h2>' +
        (isNew ? 'Novo Cliente' : 'Editar Cliente') +
        '</h2>' +
        '<button type="button" class="icon-btn" data-action="close" aria-label="Fechar"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg></button></div>' +
        '<form class="modal-form">' +
        '<label class="field-label" for="customer-form-name">Nome</label>' +
        '<input id="customer-form-name" type="text" class="input-field" maxlength="60" required>' +
        '<label class="field-label" for="customer-form-phone">Telefone (opcional)</label>' +
        '<input id="customer-form-phone" type="tel" class="input-field" placeholder="Ex.: 923 000 000">' +
        '<button type="submit" class="btn btn-primary btn-block btn-lg">Guardar Cliente</button>' +
        (!isNew
          ? '<button type="button" id="customer-form-delete-btn" class="btn btn-danger btn-block">Eliminar Cliente</button>'
          : '') +
        '</form></div>'
    );

    modal.root.querySelector('#customer-form-name').value = customer ? customer.name : '';
    modal.root.querySelector('#customer-form-phone').value =
      customer && customer.phone ? customer.phone : '';

    modal.root.querySelector('form').addEventListener('submit', function (e) {
      e.preventDefault();
      var name = modal.root.querySelector('#customer-form-name').value.trim();
      var phone = modal.root.querySelector('#customer-form-phone').value.trim();
      if (!name) {
        App.toast(App.t('customers.name_required'), 'error');
        return;
      }
      var payload = { name: name, phone: phone };
      var chain = isNew
        ? window.db.customers.add(Object.assign({ createdAt: new Date().toISOString() }, payload))
        : window.db.customers.update(customer.id, payload);
      chain
        .then(function () {
          App.toast(isNew ? App.t('customers.created') : App.t('customers.updated'), 'success');
          modal.close();
          refresh();
        })
        .catch(function (err) {
          console.error(err);
          App.toast(App.t('customers.save_error'), 'error');
        });
    });

    var deleteBtn = modal.root.querySelector('#customer-form-delete-btn');
    if (deleteBtn) {
      deleteBtn.addEventListener('click', function () {
        // v7 — verifica na base de dados (sem limite): a lista truncada podia
        // omitir movimentos antigos e deixar creditTx órfãos após eliminar.
        window.db.creditTx
          .where('customerId')
          .equals(customer.id)
          .count()
          .then(function (txCount) {
            if (txCount > 0) {
              App.toast(App.t('customers.has_transactions'), 'error');
              return;
            }
            App.confirm(App.tf('customers.delete.confirm', customer.name), {
              dangerous: true,
              confirmText: 'Eliminar',
            }).then(function (ok) {
              if (!ok) return;
              window.db.customers.delete(customer.id).then(function () {
                App.toast(App.t('customers.deleted'), 'success');
                modal.close();
                refresh();
              });
            });
          })
          .catch(function (err) {
            console.error(err);
            App.toast(App.t('customers.transactions_error'), 'error');
          });
      });
    }

    setTimeout(function () {
      modal.root.querySelector('#customer-form-name').focus();
    }, 250);
  }

  // -----------------------------------------------------------------------
  // Extrato do cliente + recebimento de pagamentos
  // -----------------------------------------------------------------------
  function openStatementModal(customer) {
    selectedCustomer = customer;

    window.Customers.getBalance(customer.id)
      .then(function (balance) {
        return window.db.creditTx
          .where('customerId')
          .equals(customer.id)
          .sortBy('createdAt')
          .then(function (txs) {
            txs.reverse(); // v7 — mais recente no topo, como nas movimentações do caixa
            var rowsHtml = txs
              .map(function (tx) {
                var label =
                  tx.type === 'debit'
                    ? 'Venda fiado' + (tx.receiptNumber ? ' · ' + escapeHtml(tx.receiptNumber) : '')
                    : 'Pagamento' + (tx.method ? ' (' + escapeHtml(tx.method) + ')' : '');
                var sign = tx.type === 'debit' ? '+' : '−';
                var cls = tx.type === 'debit' ? 'amount-negative' : 'amount-positive';
                return (
                  '<div class="movement-row">' +
                  '<div>' +
                  '<div class="movement-row-label">' +
                  label +
                  '</div>' +
                  (tx.note
                    ? '<div class="movement-row-reason">' + escapeHtml(tx.note) + '</div>'
                    : '') +
                  '<div class="movement-row-date">' +
                  App.formatDateTime(tx.createdAt) +
                  ' · ' +
                  escapeHtml(tx.userName || '—') +
                  '</div>' +
                  '</div>' +
                  '<div class="movement-row-amount ' +
                  cls +
                  '">' +
                  sign +
                  ' ' +
                  App.formatKz(tx.amount) +
                  '</div>' +
                  '</div>'
                );
              })
              .join('');

            var emptyHtml =
              txs.length === 0
                ? '<p class="empty-hint">Sem movimentos na conta deste cliente.</p>'
                : '';

            var modal = buildOverlay(
              '<div class="modal-box">' +
                '<div class="modal-box-header"><h2>' +
                escapeHtml(customer.name) +
                '</h2>' +
                '<button type="button" class="icon-btn" data-action="close" aria-label="Fechar"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg></button></div>' +
                '<div class="modal-form">' +
                '<div class="kv-row kv-row-strong"><span>Saldo Devedor</span><span id="customer-statement-balance">' +
                App.formatKz(Math.max(0, balance)) +
                '</span></div>' +
                '<h3 class="section-heading">Extrato da Conta</h3>' +
                '<div class="movements-list">' +
                rowsHtml +
                '</div>' +
                emptyHtml +
                '<button type="button" id="customer-statement-receive-btn" class="btn btn-primary btn-block">Receber Pagamento</button>' +
                (balance > 0
                  ? '<button type="button" id="customer-statement-remind-btn" class="btn btn-outline btn-block">Lembrar via WhatsApp</button>'
                  : '') +
                '<button type="button" id="customer-statement-edit-btn" class="btn btn-outline btn-block">Editar Dados</button>' +
                '</div></div>'
            );

            modal.root
              .querySelector('#customer-statement-receive-btn')
              .addEventListener('click', function () {
                openReceiveModal(customer, modal.close);
              });
            // v1.6 — lembrete de cobrança fiado por WhatsApp (wa.me)
            var remindBtn = modal.root.querySelector('#customer-statement-remind-btn');
            if (remindBtn) {
              remindBtn.addEventListener('click', function () {
                sendPaymentReminder(customer, balance);
              });
            }
            modal.root
              .querySelector('#customer-statement-edit-btn')
              .addEventListener('click', function () {
                modal.close();
                openFormModal(customer);
              });
          });
      })
      .catch(function (err) {
        console.error(err);
        App.toast(App.t('customers.statement_error'), 'error');
      });
  }

  /**
   * v1.6 — lembrete de cobrança fiado via WhatsApp.
   * Reutiliza a normalização de telefone e a abertura do wa.me do módulo
   * de Entregas; o texto vem de pdv-core.js (testado fora do browser).
   */
  function sendPaymentReminder(customer, balance) {
    var digits =
      window.Deliveries && window.Deliveries.normalizePhone
        ? window.Deliveries.normalizePhone(customer.phone)
        : String(customer.phone || '').replace(/\D/g, '');
    if (!digits) {
      App.toast(App.t('customers.no_valid_phone'), 'error');
      return;
    }
    var msg = window.PdvCore.buildReminderMessage(customer.name, balance, '');
    var finish = function () {
      if (window.Deliveries && window.Deliveries.shareViaWhatsApp) {
        window.Deliveries.shareViaWhatsApp(digits, msg);
      } else {
        window.open('https://wa.me/' + digits + '?text=' + encodeURIComponent(msg), '_blank');
      }
    };
    window
      .getSettings()
      .then(function (s) {
        if (s && s.companyName && s.companyName !== 'Mini-PDV') {
          msg += '\n— ' + s.companyName;
        }
        finish();
      })
      .catch(finish);
  }

  function openReceiveModal(customer, onDone) {
    Customers.getBalance(customer.id)
      .then(function (balance) {
        var due = Math.max(0, balance);
        var modal = buildOverlay(
          '<div class="modal-box">' +
            '<div class="modal-box-header"><h2>Receber Pagamento</h2>' +
            '<button type="button" class="icon-btn" data-action="close" aria-label="Fechar"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg></button></div>' +
            '<form class="modal-form">' +
            '<p class="card-subtitle">' +
            escapeHtml(customer.name) +
            ' — deve ' +
            App.formatKz(due) +
            '.</p>' +
            '<label class="field-label" for="receive-amount-input">Valor Recebido (Kz)</label>' +
            '<input id="receive-amount-input" type="number" min="0" step="1" inputmode="decimal" class="input-field">' +
            '<label class="field-label" for="receive-method-select">Forma do Pagamento</label>' +
            '<select id="receive-method-select" class="input-field select-field">' +
            '<option value="Dinheiro">Dinheiro</option>' +
            '<option value="Multicaixa (TPA)">Multicaixa (TPA)</option>' +
            '<option value="Express / Transferência">Express / Transferência</option>' +
            '</select>' +
            '<label class="field-label" for="receive-note-input">Nota (opcional)</label>' +
            '<input id="receive-note-input" type="text" class="input-field" placeholder="Ex.: pagamento parcial">' +
            '<button type="submit" class="btn btn-primary btn-block btn-lg">Registar Pagamento</button>' +
            '</form></div>'
        );

        modal.root.querySelector('#receive-amount-input').value = due > 0 ? String(due) : '';

        // v1.7 — trava anti-duplo-submit: este fluxo move dinheiro (creditTx +
        // movimento de caixa) e era o único sem proteção. Dois toques rápidos
        // registavam DOIS pagamentos e inflavam o caixa 2×.
        var submitBtn = modal.root.querySelector('form button[type="submit"]');
        var submitting = false;

        modal.root.querySelector('form').addEventListener('submit', function (e) {
          e.preventDefault();
          if (submitting) return;
          var amount = App.parseCurrencyInput(
            modal.root.querySelector('#receive-amount-input').value
          );
          var method = modal.root.querySelector('#receive-method-select').value;
          var note = modal.root.querySelector('#receive-note-input').value.trim();

          if (!(amount > 0)) {
            App.toast(App.t('customers.amount_required'), 'error');
            return;
          }
          var start = function () {
            submitting = true;
            if (submitBtn) submitBtn.disabled = true;
            doRegisterPayment(customer, amount, method, note, modal, onDone, function () {
              // falha — reabilita para nova tentativa sem recarregar
              submitting = false;
              if (submitBtn) submitBtn.disabled = false;
            });
          };
          if (due > 0 && amount > due + 0.001) {
            App.confirm(App.tf('customers.payment.exceeds_debt', App.formatKz(due)), {}).then(
              function (ok) {
                if (ok) start();
              }
            );
            return;
          }
          start();
        });

        setTimeout(function () {
          modal.root.querySelector('#receive-amount-input').focus();
        }, 250);
      })
      .catch(function (err) {
        console.error(err);
        App.toast(App.t('customers.balance_error'), 'error');
      });
  }

  function doRegisterPayment(customer, amount, method, note, modal, onDone, onError) {
    var userName = currentUserName();

    // O caixa físico só é afetado quando o recebimento é em dinheiro.
    var sessionPromise = method === 'Dinheiro' ? App.getOpenSession() : Promise.resolve(null);

    // v1.7 — memória de onde o dinheiro foi realmente gravado, para o toast
    // nunca afirmar mais do que a base de dados contém.
    var cashRecorded = false;

    sessionPromise
      .then(function (session) {
        return window.db.transaction(
          'rw',
          window.db.creditTx,
          window.db.registerMovements,
          function () {
            var addTx = window.db.creditTx.add({
              customerId: customer.id,
              saleId: null,
              type: 'payment',
              amount: amount,
              method: method,
              note: note || '',
              userName: userName,
              createdAt: new Date().toISOString(),
            });
            var addMovement = session
              ? window.db.registerMovements.add({
                  sessionId: session.id,
                  type: 'recebimento',
                  amount: amount,
                  reason: 'Recebimento fiado — ' + customer.name,
                  userName: userName,
                  createdAt: new Date().toISOString(),
                })
              : null;
            if (session) cashRecorded = true;
            return Promise.all([addTx, addMovement]);
          }
        );
      })
      .then(function () {
        // v1.7 — toast honesto: com caixa fechado o movimento de caixa NÃO é
        // gravado; dizer «dinheiro somado ao caixa» garantia divergência no
        // fecho cego. Agora o operador sabe exatamente o que aconteceu.
        if (method === 'Dinheiro' && cashRecorded) {
          App.toast(App.t('customers.payment.success_with_cash'), 'success');
        } else if (method === 'Dinheiro') {
          App.toast(App.t('customers.payment.success_no_cash'), 'info');
        } else {
          App.toast(App.t('customers.payment.registered'), 'success');
        }
        modal.close();
        if (typeof onDone === 'function') onDone();
        refresh();
      })
      .catch(function (err) {
        console.error(err);
        App.toast(App.t('customers.payment.error'), 'error');
        if (typeof onError === 'function') onError();
      });
  }

  // -----------------------------------------------------------------------
  // Seletor de cliente (usado pelo PDV na venda fiado)
  // Devolve Promise<{id,name} | null> — null se cancelar.
  // -----------------------------------------------------------------------
  Customers.pickCustomer = function () {
    return new Promise(function (resolve) {
      var resolved = false;
      function finish(value) {
        if (resolved) return;
        resolved = true;
        resolve(value);
      }

      window.db.customers
        .orderBy('name')
        .toArray()
        .then(function (customers) {
          var search = '';
          // Botão fechar (X, fundo) resolve null para o PDV seguir sem cliente.
          var modal = buildOverlay(
            '<div class="modal-box pick-customer-box">' +
              '<div class="modal-box-header"><h2>Venda Fiado — Escolher Cliente</h2>' +
              '<button type="button" class="icon-btn" data-action="close" aria-label="Cancelar"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg></button></div>' +
              '<div class="modal-form">' +
              '<input id="pick-customer-search" type="text" class="input-field" placeholder="Pesquisar por nome ou telefone…" autocomplete="off">' +
              '<div id="pick-customer-list" class="devices-list"></div>' +
              '<p id="pick-customer-empty" class="empty-hint hidden">Nenhum cliente encontrado.</p>' +
              '<div class="quick-add-box">' +
              '<p class="card-subtitle">Cliente novo? Indique o nome para criar rapidamente:</p>' +
              '<div class="input-with-button">' +
              '<input id="pick-customer-new-name" type="text" class="input-field" placeholder="Nome do cliente" autocomplete="off">' +
              '<button type="button" id="pick-customer-create-btn" class="btn btn-primary btn-sm">Criar</button>' +
              '</div></div>' +
              '</div></div>',
            function () {
              finish(null);
            }
          );

          function renderPick() {
            var listEl = modal.root.querySelector('#pick-customer-list');
            var emptyEl = modal.root.querySelector('#pick-customer-empty');
            var q = search.toLowerCase();
            var filtered = customers.filter(function (c) {
              if (!q) return true;
              return ((c.name || '') + ' ' + (c.phone || '')).toLowerCase().indexOf(q) !== -1;
            });
            listEl.innerHTML = '';
            emptyEl.classList.toggle('hidden', filtered.length !== 0);
            filtered.slice(0, 30).forEach(function (c) {
              var bal = balanceFor(c.id);
              var btn = document.createElement('button');
              btn.type = 'button';
              btn.className = 'device-pick-row';
              btn.innerHTML =
                '<span>' +
                escapeHtml(c.name) +
                (bal > 0 ? ' <em class="pick-balance">· deve ' + App.formatKz(bal) + '</em>' : '') +
                '</span>' +
                '<span class="device-pick-arrow">›</span>';
              btn.addEventListener('click', function () {
                finish({ id: c.id, name: c.name });
                modal.close();
              });
              listEl.appendChild(btn);
            });
          }

          modal.root.querySelector('#pick-customer-search').addEventListener('input', function (e) {
            search = e.target.value.trim();
            renderPick();
          });

          modal.root
            .querySelector('#pick-customer-create-btn')
            .addEventListener('click', function () {
              var nameInput = modal.root.querySelector('#pick-customer-new-name');
              var name = nameInput.value.trim();
              if (!name) {
                App.toast(App.t('customers.pick.name_required'), 'error');
                return;
              }
              window.db.customers
                .add({ name: name, phone: '', createdAt: new Date().toISOString() })
                .then(function (id) {
                  finish({ id: id, name: name });
                  modal.close();
                  refresh();
                })
                .catch(function (err) {
                  console.error(err);
                  App.toast(App.t('customers.pick.create_error'), 'error');
                });
            });

          renderPick();
          setTimeout(function () {
            modal.root.querySelector('#pick-customer-search').focus();
          }, 250);
        });
    });
  };

  window.Customers = Customers;
})(window);
