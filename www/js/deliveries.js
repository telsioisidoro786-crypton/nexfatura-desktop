/**
 * deliveries.js — NexFatura (Mini-PDV Offline) — v5
 * Módulo de Entregas (domicílio), 100% offline:
 *  - Registo de encomendas para entrega (cliente, contacto, endereço,
 *    descrição dos artigos, taxa de entrega, agendamento e notas);
 *  - Ciclo de estados: Pendente → Em rota → Entregue / Falhada (com motivo);
 *  - Lista do dia + pendentes, pesquisa e filtro por estado;
 *  - Etapa seguinte (GPS/mapa/assinatura) usa os campos lat/lng/proof
 *    já reservados no registo.
 * Padrões seguem os restantes módulos (App.toast / App.confirm /
 * App.formatKz / modais dinâmicos). Nada do código existente é alterado.
 */
(function (window) {
  'use strict';

  var Deliveries = {};
  var els = {};

  var allDeliveries = [];
  var allCustomers = [];
  var currentSearch = '';
  var currentStatus = 'today'; // today | pending | enroute | delivered | failed | all
  var mapInst = null; // v5.3 — mapa embutido da vista

  /** Rótulos e classes CSS por estado. */
  var STATUS_META = {
    pending: { label: 'Pendente', cls: 'delivery-status-pending' },
    enroute: { label: 'Em rota', cls: 'delivery-status-enroute' },
    delivered: { label: 'Entregue', cls: 'delivery-status-delivered' },
    failed: { label: 'Falhada', cls: 'delivery-status-failed' },
  };

  Deliveries.STATUS_META = STATUS_META;

  // -----------------------------------------------------------------------
  // Init
  // -----------------------------------------------------------------------
  Deliveries.init = function () {
    cacheEls();
    bindEvents();
    // Retornar promise do refresh para que boot() possa aguardar
    return refresh().catch(function (err) {
      console.error('[Deliveries] Erro no init/refresh:', err);
      App.toast(App.t('deliveries.load_error'), 'error');
    });
  };

  Deliveries.onShow = function () {
    console.log('[Deliveries] onShow() chamado');
    refresh().catch(function (err) {
      console.error('[Deliveries] ERRO no onShow():', err);
    });
  };

  function cacheEls() {
    els.todayCount = document.getElementById('deliveries-today-count');
    els.pendingCount = document.getElementById('deliveries-pending-count');
    els.searchInput = document.getElementById('deliveries-search-input');
    els.statusFilter = document.getElementById('deliveries-status-filter');
    els.addBtn = document.getElementById('deliveries-add-btn');
    els.list = document.getElementById('deliveries-list');
    els.emptyState = document.getElementById('deliveries-empty-state');
    // v5.3 — mapa embutido
    els.mapEl = document.getElementById('deliveries-map');
    els.mapEmpty = document.getElementById('deliveries-map-empty');
  }

  function bindEvents() {
    if (!els.searchInput) return; // vista não presente no DOM
    els.searchInput.addEventListener('input', function () {
      currentSearch = els.searchInput.value.trim().toLowerCase();
      renderList();
    });
    if (els.statusFilter)
      els.statusFilter.addEventListener('change', function () {
        currentStatus = els.statusFilter.value;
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
    if (!els.list) return Promise.resolve();
    return Promise.all([
      window.db.deliveries.orderBy('createdAt').reverse().limit(500).toArray(),
      window.db.customers.orderBy('name').toArray(),
    ]).then(function (results) {
      allDeliveries = results[0];
      allCustomers = results[1];
      renderMetrics();
      renderList();
      renderMap(); // v5.3
    });
  }

  // -----------------------------------------------------------------------
  // v5.3 — Mapa embutido das entregas (OfflineMap com cache de tiles)
  // -----------------------------------------------------------------------
  /** Coordenadas mais relevantes de uma entrega, ou null se não houver. */
  function coordsFor(d) {
    if (
      (d.status === 'delivered' || d.status === 'failed') &&
      typeof d.lat === 'number' &&
      typeof d.lng === 'number'
    ) {
      return { lat: d.lat, lng: d.lng };
    }
    if (typeof d.refLat === 'number' && typeof d.refLng === 'number') {
      return { lat: d.refLat, lng: d.refLng };
    }
    if (typeof d.lat === 'number' && typeof d.lng === 'number') {
      return { lat: d.lat, lng: d.lng };
    }
    return null;
  }

  function ensureMap() {
    if (!els.mapEl) return null;
    if (!mapInst) {
      return window.OfflineMap.create(els.mapEl).then(function (inst) {
        mapInst = inst;
        return inst;
      });
    }
    return Promise.resolve(mapInst);
  }

  function renderMap() {
    ensureMap().then(function (inst) {
      if (!inst) return;

      inst.clearPins();
      var withCoords = 0;

      allDeliveries.forEach(function (d) {
        var c = coordsFor(d);
        if (!c) return;
        withCoords += 1;
        inst.addPin(
          c.lat,
          c.lng,
          d.status,
          '#' + d.id + ' · ' + (d.customerName || 'Cliente'),
          function () {
            openDetailModal(d);
          }
        );
      });

      els.mapEmpty.classList.toggle('hidden', withCoords !== 0);
      els.mapEl.classList.toggle('hidden', withCoords === 0);

      if (withCoords > 0) {
        inst.fitToPins();
      }
      inst.invalidateSize();
    });
  }

  Deliveries.refresh = refresh;

  function isToday(iso) {
    if (!iso) return false;
    var d = new Date(iso);
    var n = new Date();
    return (
      d.getFullYear() === n.getFullYear() &&
      d.getMonth() === n.getMonth() &&
      d.getDate() === n.getDate()
    );
  }

  function currentUserName() {
    return window.App && window.App.state.currentUser ? window.App.state.currentUser.username : '—';
  }

  // -----------------------------------------------------------------------
  // v5.2 — GPS: obtenção de posição com permissão nativa e salvaguardas.
  // Nunca bloqueia o fluxo comercial: devolve { ok } em qualquer cenário.
  // -----------------------------------------------------------------------
  function getPosition() {
    return new Promise(function (resolve) {
      var done = false;
      function finish(res) {
        if (!done) {
          done = true;
          resolve(res);
        }
      }

      function read() {
        if (!navigator.geolocation) {
          finish({ ok: false, error: 'Geolocalização indisponível neste aparelho.' });
          return;
        }
        // Solicita posição com alta precisão; o navegador/nativo tem timeout próprio.
        // Não adicionamos timeout extra aqui para evitar corrida com o setTimeout abaixo.
        navigator.geolocation.getCurrentPosition(
          function (pos) {
            // Cancela o safeguard timeout caso a posição seja obtida antes.
            finish({
              ok: true,
              lat: pos.coords.latitude,
              lng: pos.coords.longitude,
              acc: Math.round(pos.coords.accuracy || 0),
            });
          },
          function (err) {
            // Erro do geolocation (negado, indisponível, timeout nativo etc.)
            finish({
              ok: false,
              error: err && err.message ? err.message : 'Não foi possível obter a localização.',
            });
          },
          { enableHighAccuracy: true, maximumAge: 0 }
          // Note: sem timeout explicitos aqui — o setTimeout abaixo é o único salvaguarda
        );
      }

      // Salvaguarda máxima: 15 segundos totais desde o início da requisição.
      // Se o geolocation demorar mais que isto, o motorista deve tentar novamente.
      var positionTimeout = setTimeout(function () {
        if (!done) {
          done = true;
          finish({ ok: false, error: 'Tempo esgotado ao obter a localização.' });
        }
      }, 15000);

      // Android 6+: pedir permissão em tempo de execução (plugin já instalado).
      var perms =
        window.cordova && window.cordova.plugins && window.cordova.plugins.permissions
          ? window.cordova.plugins.permissions
          : null;
      if (perms && perms.ACCESS_FINE_LOCATION !== undefined) {
        perms.requestPermission(
          perms.ACCESS_FINE_LOCATION,
          function (granted) {
            // After permission request, attempt to read location
            // O setTimeout acima ainda vigora — se o usuário concedeu permissão,
            // o geolocation pode ainda conseguir a posição dentro do timeout restante.
            read();
          },
          function () {
            // Permissão negada
            if (!done) {
              done = true;
              finish({ ok: false, error: 'Permissão da geolocalização negada.' });
            }
            clearTimeout(positionTimeout);
          }
        );
      } else {
        // Sem plugin de permissões (browser/PC) — tenta ler diretamente
        read();
      }
    });
  }

  /** Distância Haversine em metros entre dois pontos {lat,lng}. */
  function haversineMeters(a, b) {
    if (!a || !b || isNaN(a.lat) || isNaN(b.lat)) return null;
    var R = 6371000;
    var rad = Math.PI / 180;
    var dLat = (b.lat - a.lat) * rad;
    var dLng = (b.lng - a.lng) * rad;
    var s =
      Math.sin(dLat / 2) * Math.sin(dLat / 2) +
      Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
    return Math.round(2 * R * Math.atan2(Math.sqrt(s), Math.sqrt(1 - s)));
  }

  function formatCoords(lat, lng, acc) {
    var out = lat.toFixed(6) + ', ' + lng.toFixed(6);
    if (acc) out += ' (±' + acc + ' m)';
    return out;
  }

  /** Abre a posição na app de mapas do aparelho (Google Maps/Waze/browser). */
  function openExternalMap(lat, lng) {
    var url = 'https://maps.google.com/?q=' + lat + ',' + lng;
    if (window.cordova && navigator.app && navigator.app.loadUrl) {
      navigator.app.loadUrl(url, { openExternal: true });
    } else {
      window.open(url, '_blank');
    }
  }

  // -----------------------------------------------------------------------
  // v5.4 — Notificação do cliente por WhatsApp (API oficial gratuita wa.me,
  // click-to-chat: abre o WhatsApp com a mensagem pronta — sem servidor).
  // -----------------------------------------------------------------------
  /** Normaliza o telefone para formato internacional usado pelo wa.me. */
  function phoneForWhatsApp(rawPhone) {
    var digits = String(rawPhone || '').replace(/\D/g, '');
    if (!digits) return '';
    // Remove zeros à esquerda de números locais mal escritos (ex.: 0923… / 00244…)
    while (digits.length > 9 && digits.charAt(0) === '0') {
      digits = digits.slice(1);
    }
    // Já indicou o código de país (ex.: 244923000000 ou +244…)
    if (digits.length > 9) return digits;
    // Número local angolano de 9 dígitos (ex.: 923000000)
    if (digits.length === 9 && digits.charAt(0) === '9') return '244' + digits;
    return digits; // outro formato/país — usa como estiver
  }

  /** Mensagem por estado da entrega, com nome da empresa das Definições. */
  function buildWaMessage(d) {
    var lines = [];
    var when = d.scheduledFor ? formatSchedule(d.scheduledFor) : '';

    if (d.status === 'delivered') {
      lines.push('Olá ' + (d.customerName || '') + '!');
      lines.push(
        'A sua encomenda #' +
          d.id +
          ' foi ENTREGUE com sucesso' +
          (d.deliveredAt ? ' às ' + App.formatDateTime(d.deliveredAt).split(' ').pop() : '') +
          '.'
      );
      lines.push('Obrigado pela preferência!');
    } else if (d.status === 'failed') {
      lines.push('Olá ' + (d.customerName || '') + '!');
      lines.push('Não foi possível entregar a sua encomenda #' + d.id + '.');
      if (d.failReason) lines.push('Motivo: ' + d.failReason);
      lines.push('Vamos combinar um novo momento para entregar.');
    } else if (d.status === 'enroute') {
      lines.push('Olá ' + (d.customerName || '') + '!');
      lines.push('A sua encomenda #' + d.id + ' saiu para entrega.');
      if (when) lines.push('Previsão: ' + when + '.');
      lines.push('Chegamos dentro de momentos ao endereço: ' + (d.address || '') + '.');
    } else {
      // pendente / registada
      lines.push('Olá ' + (d.customerName || '') + '!');
      lines.push(
        'Registámos a sua encomenda #' +
          d.id +
          ' para entrega' +
          (when ? ' agendada para ' + when : '') +
          '.'
      );
      lines.push('Itens: ' + String(d.itemsText || '').replace(/\n/g, '; '));
      if (Number(d.fee) > 0) lines.push('Taxa de entrega: ' + App.formatKz(d.fee));
      lines.push('Endereço: ' + (d.address || ''));
    }
    return lines.join('\n');
  }

  function openWhatsApp(phoneDigits, message) {
    var url = 'https://wa.me/' + phoneDigits + '?text=' + encodeURIComponent(message);
    // Preferir InAppBrowser (_system abre a app nativa do WhatsApp).
    if (window.cordova && window.cordova.InAppBrowser) {
      window.cordova.InAppBrowser.open(url, '_system');
    } else if (window.cordova && navigator.app && navigator.app.loadUrl) {
      navigator.app.loadUrl(url, { openExternal: true });
    } else {
      window.open(url, '_blank');
    }
  }

  function notifyWhatsApp(d) {
    var digits = phoneForWhatsApp(d.customerPhone);
    if (!digits) {
      App.toast(App.t('deliveries.no_phone'), 'error');
      return;
    }
    window
      .getSettings()
      .then(function (s) {
        var msg = buildWaMessage(d);
        if (s && s.companyName && s.companyName !== 'Mini-PDV') {
          msg += '\n— ' + s.companyName;
        }
        openWhatsApp(digits, msg);
      })
      .catch(function () {
        openWhatsApp(digits, buildWaMessage(d));
      });
  }

  function statusMeta(d) {
    return STATUS_META[d.status] || STATUS_META.pending;
  }

  var escapeHtml = window.App.escapeHtml; // centralizado em app.js

  // -----------------------------------------------------------------------
  // Renderização
  // -----------------------------------------------------------------------
  function renderMetrics() {
    var today = allDeliveries.filter(function (d) {
      return isToday(d.createdAt);
    }).length;
    var pending = allDeliveries.filter(function (d) {
      return d.status === 'pending' || d.status === 'enroute';
    }).length;
    els.todayCount.textContent = String(today);
    els.pendingCount.textContent = String(pending);
  }

  function filteredDeliveries() {
    return allDeliveries.filter(function (d) {
      if (currentStatus === 'today' && !isToday(d.createdAt)) return false;
      if (currentStatus !== 'today' && currentStatus !== 'all' && d.status !== currentStatus)
        return false;
      if (currentStatus === 'pending' && d.status !== 'pending') return false;
      if (!currentSearch) return true;
      var hay = (
        (d.customerName || '') +
        ' ' +
        (d.customerPhone || '') +
        ' ' +
        (d.address || '') +
        ' ' +
        (d.itemsText || '')
      ).toLowerCase();
      return hay.indexOf(currentSearch) !== -1;
    });
  }

  function renderList() {
    var list = filteredDeliveries();

    els.list.innerHTML = '';
    els.emptyState.classList.toggle('hidden', list.length !== 0);

    list.forEach(function (d) {
      var meta = statusMeta(d);
      var row = document.createElement('button');
      row.type = 'button';
      row.className = 'printer-row delivery-row';

      var whenHtml = d.scheduledFor
        ? '<div class="customer-row-meta">Agendada: ' +
          escapeHtml(formatSchedule(d.scheduledFor)) +
          '</div>'
        : '';

      row.innerHTML =
        '<div class="customer-row-main">' +
        '<div class="customer-row-name">' +
        escapeHtml(d.customerName || 'Cliente') +
        ' <span class="tag-default">#' +
        d.id +
        '</span></div>' +
        '<div class="customer-row-meta">' +
        escapeHtml(d.address || 'Sem endereço') +
        '</div>' +
        (d.customerPhone
          ? '<div class="customer-row-meta">' + escapeHtml(d.customerPhone) + '</div>'
          : '') +
        whenHtml +
        '</div>' +
        '<div class="customer-row-side">' +
        '<span class="balance-badge ' +
        meta.cls +
        '">' +
        meta.label +
        '</span>' +
        '<span class="device-pick-arrow">›</span></div>';

      row.addEventListener('click', function () {
        openDetailModal(d);
      });
      els.list.appendChild(row);
    });
  }

  function formatSchedule(value) {
    // value guardado como "YYYY-MM-DD" (+ opcional "THH:MM")
    var parts = String(value).split('T');
    var dateParts = parts[0].split('-');
    var out =
      dateParts.length === 3 ? dateParts[2] + '/' + dateParts[1] + '/' + dateParts[0] : parts[0];
    if (parts[1]) out += ' ' + parts[1];
    return out;
  }

  // -----------------------------------------------------------------------
  // Modal dinâmico base (padrão customers.js)
  // -----------------------------------------------------------------------
  function buildOverlay(innerHtml) {
    var overlay = document.createElement('div');
    overlay.className = 'modal-overlay';
    overlay.innerHTML = innerHtml;
    document.body.appendChild(overlay);
    requestAnimationFrame(function () {
      overlay.classList.add('modal-visible');
    });
    function closeOverlay() {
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
  // Criar / editar entrega
  // -----------------------------------------------------------------------
  function openFormModal(delivery) {
    var isNew = !delivery;

    var customerOptions =
      '<option value="">— Cliente avulso —</option>' +
      allCustomers
        .map(function (c) {
          return '<option value="' + c.id + '">' + escapeHtml(c.name) + '</option>';
        })
        .join('');

    var modal = buildOverlay(
      '<div class="modal-box modal-box-tall">' +
        '<div class="modal-box-header"><h2>' +
        (isNew ? 'Nova Entrega' : 'Editar Entrega') +
        '</h2>' +
        '<button type="button" class="icon-btn" data-action="close" aria-label="Fechar"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg></button></div>' +
        '<form class="modal-form">' +
        (isNew
          ? '<label class="field-label" for="delivery-form-customer">Cliente registado (opcional)</label>' +
            '<select id="delivery-form-customer" class="input-field select-field">' +
            customerOptions +
            '</select>'
          : '<p class="card-subtitle">Encomenda #' +
            delivery.id +
            ' · criada em ' +
            App.formatDateTime(delivery.createdAt) +
            '</p>') +
        '<label class="field-label" for="delivery-form-name">Nome do cliente *</label>' +
        '<input id="delivery-form-name" type="text" class="input-field" maxlength="60" required>' +
        '<label class="field-label" for="delivery-form-phone">Telefone *</label>' +
        '<input id="delivery-form-phone" type="tel" class="input-field" placeholder="Ex.: 923 000 000" required>' +
        '<label class="field-label" for="delivery-form-address">Endereço de entrega *</label>' +
        '<textarea id="delivery-form-address" class="input-field textarea-field" rows="2" maxlength="200" placeholder="Bairro, rua, casa/nº, ponto de referência…" required></textarea>' +
        '<div class="delivery-ref-row">' +
        '<button type="button" id="delivery-form-ref-btn" class="btn btn-outline btn-sm"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:-2px;margin-right:5px"><path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z"/><circle cx="12" cy="10" r="3"/></svg> Usar Localização Atual</button>' +
        '<span id="delivery-form-ref-status" class="card-subtitle"></span>' +
        '</div>' +
        '<label class="field-label" for="delivery-form-items">Artigos a entregar *</label>' +
        '<textarea id="delivery-form-items" class="input-field textarea-field" rows="3" maxlength="500" placeholder="Ex.: 2x Arroz 5kg, 1x Óleo 1L…" required></textarea>' +
        '<div class="delivery-form-grid">' +
        '<div><label class="field-label" for="delivery-form-fee">Taxa de entrega (Kz)</label>' +
        '<input id="delivery-form-fee" type="number" inputmode="decimal" min="0" step="1" class="input-field" placeholder="0"></div>' +
        '<div><label class="field-label" for="delivery-form-schedule">Agendada para</label>' +
        '<input id="delivery-form-schedule" type="datetime-local" class="input-field"></div>' +
        '</div>' +
        // v1.8 — COD só faz sentido em encomenda sem venda (o dinheiro entra
        // na porta); em vendas o pagamento já foi registado no PDV.
        '<div id="delivery-form-cod-row">' +
        '<label class="field-label" for="delivery-form-cod">Pagamento na entrega — COD (Kz)</label>' +
        '<input id="delivery-form-cod" type="number" inputmode="decimal" min="0" step="1" class="input-field" placeholder="0">' +
        '<p class="card-subtitle">O entregador cobra este valor ao cliente na porta. Entra no caixa no momento da entrega.</p>' +
        '</div>' +
        '<label class="field-label" for="delivery-form-notes">Notas (opcional)</label>' +
        '<textarea id="delivery-form-notes" class="input-field textarea-field" rows="2" maxlength="300"></textarea>' +
        '<button type="submit" class="btn btn-primary btn-block btn-lg">' +
        (isNew ? 'Registar Entrega' : 'Guardar Alterações') +
        '</button>' +
        (!isNew
          ? '<button type="button" id="delivery-form-delete-btn" class="btn btn-danger btn-block">Eliminar Encomenda</button>'
          : '') +
        '</form></div>'
    );

    var nameEl = modal.root.querySelector('#delivery-form-name');
    var phoneEl = modal.root.querySelector('#delivery-form-phone');
    var codRow = modal.root.querySelector('#delivery-form-cod-row'); // v1.8
    var codInput = modal.root.querySelector('#delivery-form-cod'); // v1.8
    var refStatusEl = modal.root.querySelector('#delivery-form-ref-status');
    var refLat = isNew ? null : typeof delivery.refLat === 'number' ? delivery.refLat : null;
    var refLng = isNew ? null : typeof delivery.refLng === 'number' ? delivery.refLng : null;

    function updateRefStatus() {
      if (refLat !== null && refLng !== null) {
        refStatusEl.textContent = 'PIN guardado (' + formatCoords(refLat, refLng, 0) + ')';
      } else {
        refStatusEl.textContent = '';
      }
    }
    updateRefStatus();

    modal.root.querySelector('#delivery-form-ref-btn').addEventListener('click', function () {
      refStatusEl.textContent = 'A obter localização…';
      getPosition().then(function (res) {
        if (res.ok) {
          refLat = res.lat;
          refLng = res.lng;
          updateRefStatus();
          App.toast(App.t('deliveries.gps.captured'), 'success');
        } else {
          refStatusEl.textContent = '';
          App.toast('GPS: ' + res.error, 'error');
        }
      });
    });

    if (isNew) {
      modal.root.querySelector('#delivery-form-customer').addEventListener('change', function () {
        var id = Number(this.value);
        var found = null;
        for (var i = 0; i < allCustomers.length; i++) {
          if (allCustomers[i].id === id) {
            found = allCustomers[i];
            break;
          }
        }
        if (found) {
          nameEl.value = found.name || '';
          phoneEl.value = found.phone || '';
        }
      });
      nameEl.value = '';
      phoneEl.value = '';
    } else {
      nameEl.value = delivery.customerName || '';
      phoneEl.value = delivery.customerPhone || '';
    }

    modal.root.querySelector('#delivery-form-address').value = isNew ? '' : delivery.address || '';
    modal.root.querySelector('#delivery-form-items').value = isNew ? '' : delivery.itemsText || '';
    modal.root.querySelector('#delivery-form-fee').value = isNew ? '' : String(delivery.fee || '');
    modal.root.querySelector('#delivery-form-notes').value = isNew ? '' : delivery.notes || '';

    // v1.8 — COD: apenas encomendas sem venda associada. Se já foi cobrado,
    // o campo fica desativado e passa a ser só informativo.
    var codAlreadyCollected = !isNew && delivery.codStatus === 'collected';
    if (isNew || !delivery.saleId) {
      codInput.value = isNew ? '' : String(delivery.codAmount || '');
      if (codAlreadyCollected) {
        codInput.disabled = true;
        codRow.querySelector('.card-subtitle').textContent =
          'COD de ' +
          App.formatKz(delivery.codAmount || 0) +
          ' já cobrado por ' +
          (delivery.codCollectedBy || '—') +
          '.';
      }
    } else {
      codRow.classList.add('hidden');
    }

    if (!isNew && delivery.scheduledFor) {
      modal.root.querySelector('#delivery-form-schedule').value = delivery.scheduledFor;
    }

    modal.root.querySelector('form').addEventListener('submit', function (e) {
      e.preventDefault();
      var payload = {
        customerId: null,
        customerName: nameEl.value.trim(),
        customerPhone: phoneEl.value.trim(),
        address: modal.root.querySelector('#delivery-form-address').value.trim(),
        itemsText: modal.root.querySelector('#delivery-form-items').value.trim(),
        fee: Number(modal.root.querySelector('#delivery-form-fee').value) || 0,
        notes: modal.root.querySelector('#delivery-form-notes').value.trim(),
        scheduledFor: modal.root.querySelector('#delivery-form-schedule').value || '',
        refLat: refLat,
        refLng: refLng,
      };
      if (
        !payload.customerName ||
        !payload.customerPhone ||
        !payload.address ||
        !payload.itemsText
      ) {
        App.toast(App.t('deliveries.fill_required'), 'error');
        return;
      }

      // v1.8 — COD só se aplica a encomendas sem venda; já cobrado não se mexe.
      if (isNew || !delivery.saleId) {
        if (!codAlreadyCollected) {
          payload.codAmount = Math.max(0, Number(codInput.value) || 0);
          if (isNew) payload.codStatus = payload.codAmount > 0 ? 'pending' : 'none';
        }
      }

      var chain;
      if (isNew) {
        payload.saleId = null;
        payload.status = 'pending';
        payload.failReason = '';
        payload.lat = null; // reservado p/ GPS (etapa 2)
        payload.lng = null;
        payload.createdBy = currentUserName();
        payload.createdAt = new Date().toISOString();
        payload.updatedAt = payload.createdAt;
        chain = window.db.deliveries.add(payload);
      } else {
        payload.updatedAt = new Date().toISOString();
        chain = window.db.deliveries.update(delivery.id, payload);
      }
      chain
        .then(function () {
          App.toast(isNew ? App.t('deliveries.saved') : App.t('deliveries.updated'), 'success');
          modal.close();
          refresh();
        })
        .catch(function (err) {
          console.error(err);
          App.toast(App.t('deliveries.save_error'), 'error');
        });
    });

    var deleteBtn = modal.root.querySelector('#delivery-form-delete-btn');
    if (deleteBtn) {
      deleteBtn.addEventListener('click', function () {
        App.confirm(App.tf('deliveries.delete.confirm', delivery.id), {
          dangerous: true,
          confirmText: 'Eliminar',
        }).then(function (ok) {
          if (!ok) return;
          window.db.deliveries
            .delete(delivery.id)
            .then(function () {
              App.toast(App.t('deliveries.deleted'), 'success');
              modal.close();
              refresh();
            })
            .catch(function (err) {
              // v1.7.1 (Sprint 3) — eliminação falhada deixava o modal aberto
              // sem explicação nenhuma.
              console.error(err);
              App.toast(App.t('deliveries.delete_error'), 'error');
            });
        });
      });
    }

    setTimeout(function () {
      nameEl.focus();
    }, 250);
  }

  // -----------------------------------------------------------------------
  // Detalhe + transições de estado
  // -----------------------------------------------------------------------
  function transition(d, nextStatus) {
    var patch = { status: nextStatus, updatedAt: new Date().toISOString() };
    if (nextStatus === 'enroute') patch.enrouteAt = patch.updatedAt;
    if (nextStatus === 'delivered') {
      patch.deliveredAt = patch.updatedAt;
      patch.deliveredBy = currentUserName();
    }
    return window.db.deliveries.update(d.id, patch);
  }

  function askFailReason(d) {
    var modal = buildOverlay(
      '<div class="modal-box">' +
        '<div class="modal-box-header"><h2>Motivo da falha</h2>' +
        '<button type="button" class="icon-btn" data-action="close" aria-label="Fechar"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg></button></div>' +
        '<form class="modal-form">' +
        '<label class="field-label" for="delivery-fail-reason">Descreva o motivo (cliente ausente, endereço errado…)</label>' +
        '<textarea id="delivery-fail-reason" class="input-field textarea-field" rows="3" maxlength="300" required></textarea>' +
        '<button type="submit" class="btn btn-danger btn-block btn-lg">Marcar como Falhada</button>' +
        '</form></div>'
    );
    modal.root.querySelector('form').addEventListener('submit', function (e) {
      e.preventDefault();
      var reason = modal.root.querySelector('#delivery-fail-reason').value.trim();
      if (!reason) {
        App.toast(App.t('deliveries.fail_reason_required'), 'error');
        return;
      }
      window.db.deliveries
        .update(d.id, {
          status: 'failed',
          failReason: reason,
          failedAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        })
        .then(function () {
          App.toast(App.t('deliveries.marked_failed'), 'success');
          modal.close();
          refresh();
          if (detailModal) detailModal.close();
        })
        .catch(function (err) {
          // v1.7.1 (Sprint 3) — sem isto, falha de gravação morria em silêncio
          // com o modal preso; agora avisa e mantém aberto para repetir.
          console.error(err);
          App.toast(App.t('deliveries.mark_failed_error'), 'error');
        });
    });
  }

  var detailModal = null;

  // Blocos de GPS e assinatura do modal de detalhe (v5.2).
  function gpsDetailHtml(d) {
    var hasGps = typeof d.lat === 'number' && typeof d.lng === 'number';
    var hasRef = typeof d.refLat === 'number' && typeof d.refLng === 'number';
    if (!hasGps && !hasRef) return '';

    var html = '<h3 class="section-heading">Localização</h3>';
    if (hasGps) {
      html +=
        '<div class="kv-row"><span>GPS na entrega</span><span>' +
        formatCoords(d.lat, d.lng, d.acc) +
        '</span></div>';
    }
    if (hasRef) {
      html +=
        '<div class="kv-row"><span>Referência</span><span>' +
        formatCoords(d.refLat, d.refLng, 0) +
        '</span></div>';
      if (hasGps) {
        var dist = haversineMeters({ lat: d.refLat, lng: d.refLng }, { lat: d.lat, lng: d.lng });
        if (dist !== null) {
          html +=
            '<div class="kv-row"><span>Desvio ao PIN</span><span>' +
            (dist < 1000 ? dist + ' m' : Math.round(dist / 100) / 10 + ' km') +
            '</span></div>';
        }
      }
    }
    html +=
      '<button type="button" id="delivery-detail-map-btn" class="btn btn-primary btn-block delivery-map-btn">Ver no Mapa</button>' +
      '<button type="button" id="delivery-detail-map-ext-btn" class="btn btn-ghost btn-sm delivery-map-btn">Abrir na App de Mapas (Google/Waze)</button>';
    return html;
  }

  function signatureDetailHtml(d) {
    if (!d.signature) return '';
    return (
      '<h3 class="section-heading">Assinatura do Cliente</h3>' +
      '<img src="' +
      d.signature +
      '" alt="Assinatura do cliente" class="delivery-signature-img">'
    );
  }

  function bindDetailExtras(modalRoot, d) {
    var mapBtn = modalRoot.querySelector('#delivery-detail-map-btn');
    if (mapBtn) {
      mapBtn.addEventListener('click', function () {
        openFullscreenMap(d);
      });
    }
    var mapExtBtn = modalRoot.querySelector('#delivery-detail-map-ext-btn');
    if (mapExtBtn) {
      var c = coordsFor(d);
      if (!c) {
        mapExtBtn.classList.add('hidden');
      } else {
        mapExtBtn.addEventListener('click', function () {
          openExternalMap(c.lat, c.lng);
        });
      }
    }
  }

  /** Mapa em ecrã inteiro centrado na entrega (funciona offline com cache). */
  function openFullscreenMap(d) {
    var c = coordsFor(d);
    if (!c || !window.OfflineMap) return;

    if (detailModal) {
      detailModal.close();
      detailModal = null;
    }

    var ov = document.createElement('div');
    ov.className = 'map-fullscreen-overlay';
    ov.innerHTML =
      '<div class="map-fullscreen-header">' +
      '<h2>Entrega #' +
      d.id +
      ' — ' +
      escapeHtml(d.customerName || '') +
      '</h2>' +
      '<button type="button" class="icon-btn map-fullscreen-close" data-action="close" aria-label="Fechar"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg></button>' +
      '</div>' +
      '<div class="map-fullscreen-canvas"></div>' +
      '<p class="map-fullscreen-address">' +
      escapeHtml(d.address || '') +
      '</p>';
    document.body.appendChild(ov);
    requestAnimationFrame(function () {
      ov.classList.add('visible');
    });

    window.OfflineMap.create(ov.querySelector('.map-fullscreen-canvas')).then(function (inst) {
      inst.addPin(c.lat, c.lng, d.status, '#' + d.id + ' · ' + (d.customerName || 'Cliente'), null);
      inst.focus(c.lat, c.lng, 16);
      setTimeout(function () {
        inst.invalidateSize();
      }, 150);

      function close() {
        ov.classList.remove('visible');
        setTimeout(function () {
          try {
            inst.destroy();
          } catch (e) {
            /* mapa já removido */
          }
          ov.remove();
        }, 200);
      }
      ov.querySelector('[data-action="close"]').addEventListener('click', close);
    });
  }

  // -----------------------------------------------------------------------
  // v5.2 — Provas de entrega: GPS + assinatura do cliente no ecrã.
  // O cliente não precisa de nada instalado — assina no ecrã do motorista.
  // -----------------------------------------------------------------------
  function initSignaturePad(canvas) {
    var ctx = canvas.getContext('2d');
    var W = canvas.width,
      H = canvas.height;
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, W, H);
    ctx.strokeStyle = '#1A1A2E';
    ctx.lineWidth = 2.2;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    var drawing = false;
    var hasInk = false;
    var lastX = 0,
      lastY = 0;

    function pos(e) {
      var rect = canvas.getBoundingClientRect();
      var src = e.touches && e.touches.length ? e.touches[0] : e;
      return {
        x: (src.clientX - rect.left) * (W / rect.width),
        y: (src.clientY - rect.top) * (H / rect.height),
      };
    }
    function start(e) {
      drawing = true;
      var p = pos(e);
      lastX = p.x;
      lastY = p.y;
      if (e.cancelable) e.preventDefault();
    }
    function move(e) {
      if (!drawing) return;
      var p = pos(e);
      ctx.beginPath();
      ctx.moveTo(lastX, lastY);
      ctx.lineTo(p.x, p.y);
      ctx.stroke();
      lastX = p.x;
      lastY = p.y;
      hasInk = true;
      if (e.cancelable) e.preventDefault();
    }
    function end() {
      drawing = false;
    }

    canvas.addEventListener('touchstart', start, { passive: false });
    canvas.addEventListener('touchmove', move, { passive: false });
    canvas.addEventListener('touchend', end);
    canvas.addEventListener('mousedown', start);
    canvas.addEventListener('mousemove', move);
    canvas.addEventListener('mouseup', end);
    canvas.addEventListener('mouseleave', end);

    return {
      clear: function () {
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, W, H);
        ctx.strokeStyle = '#1A1A2E';
        hasInk = false;
      },
      isEmpty: function () {
        return !hasInk;
      },
    };
  }

  /**
   * v1.8.1 (B3) — a assinatura em PNG cheio pesava ~50-200 KB por entrega.
   * Redesenha para largura máx. 320 px sobre fundo BRANCO e grava JPEG
   * qualidade 0,6 (~10-15 KB). JPEG não tem canal alfa: sem o fundo branco
   * o traço ficava sobre preto. Fallback honesto para PNG se algo falhar.
   */
  function compressSignature(sourceCanvas) {
    try {
      var maxW = 320;
      var scale = Math.min(1, maxW / sourceCanvas.width);
      var out = document.createElement('canvas');
      out.width = Math.max(1, Math.round(sourceCanvas.width * scale));
      out.height = Math.max(1, Math.round(sourceCanvas.height * scale));
      var ctx = out.getContext('2d');
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, out.width, out.height);
      ctx.drawImage(sourceCanvas, 0, 0, out.width, out.height);
      return out.toDataURL('image/jpeg', 0.6);
    } catch (err) {
      console.warn('Compressão da assinatura falhou; a gravar PNG.', err);
      return sourceCanvas.toDataURL('image/png');
    }
  }

  function openProofModal(d) {
    var modal = buildOverlay(
      '<div class="modal-box modal-box-tall">' +
        '<div class="modal-box-header"><h2>Provas de Entrega #' +
        d.id +
        '</h2>' +
        '<button type="button" class="icon-btn" data-action="close" aria-label="Fechar"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg></button></div>' +
        '<div class="modal-form">' +
        '<p class="card-subtitle"><strong>' +
        escapeHtml(d.customerName) +
        '</strong> · ' +
        escapeHtml(d.address) +
        '</p>' +
        '<div class="delivery-gps-box">' +
        '<div class="delivery-gps-status" id="proof-gps-status">A obter localização…</div>' +
        '<button type="button" id="proof-gps-refresh-btn" class="btn btn-outline btn-sm">Atualizar Localização</button>' +
        '</div>' +
        '<label class="field-label">Assinatura do cliente</label>' +
        '<canvas id="proof-signature-pad" class="signature-pad" width="480" height="180"></canvas>' +
        '<div class="delivery-sign-actions">' +
        '<span class="card-subtitle">O cliente assina aqui, no ecrã.</span>' +
        '<button type="button" id="proof-sign-clear-btn" class="btn btn-ghost btn-sm">Limpar</button>' +
        '</div>' +
        '<button type="submit" id="proof-confirm-btn" class="btn btn-primary btn-block btn-lg">Confirmar Entrega</button>' +
        '<p id="proof-warning" class="movement-row-reason hidden"></p>' +
        '</div></div>'
    );

    var canvasEl = modal.root.querySelector('#proof-signature-pad');
    var pad = initSignaturePad(canvasEl);
    var gpsResult = null;
    var gpsStatus = modal.root.querySelector('#proof-gps-status');
    var warningEl = modal.root.querySelector('#proof-warning');

    function captureGps() {
      gpsStatus.textContent = 'A obter localização…';
      getPosition().then(function (res) {
        gpsResult = res;
        if (res.ok) {
          gpsStatus.textContent = formatCoords(res.lat, res.lng, res.acc);
        } else {
          gpsStatus.textContent = 'GPS indisponível — a entrega continua válida.';
          warningEl.textContent = 'Sem coordenadas: ' + res.error;
          warningEl.classList.remove('hidden');
        }
      });
    }
    captureGps();
    modal.root.querySelector('#proof-gps-refresh-btn').addEventListener('click', captureGps);

    modal.root.querySelector('#proof-sign-clear-btn').addEventListener('click', function () {
      pad.clear();
    });

    // v1.8.1 (B1) — trava anti-duplo-toque: um clique = um único fluxo
    // de entrega/cobrança (dois toques rápidos chegavam a abrir dois).
    var confirmBtn = modal.root.querySelector('#proof-confirm-btn');
    var submitting = false;
    confirmBtn.addEventListener('click', function () {
      if (submitting) return;
      submitting = true;
      confirmBtn.disabled = true;
      if (!gpsResult || !gpsResult.ok) {
        App.confirm(App.t('deliveries.gps.not_captured_confirm'), {}).then(function (ok) {
          if (ok) {
            finalize(null);
            return;
          }
          submitting = false; // cancelou o aviso de GPS — volta a permitir
          confirmBtn.disabled = false;
        });
        return;
      }
      finalize(gpsResult);
    });

    function finalize(gps) {
      var iso = new Date().toISOString();
      var deliveryPatch = {
        status: 'delivered',
        deliveredAt: iso,
        deliveredBy: currentUserName(),
        lat: gps ? gps.lat : null,
        lng: gps ? gps.lng : null,
        acc: gps ? gps.acc : null,
        signature: pad.isEmpty() ? null : compressSignature(canvasEl),
      };

      function fail(err) {
        console.error(err);
        // v1.8.1 (B1) — devolve o botão ao utilizador para poder repetir.
        if (confirmBtn && confirmBtn.isConnected) {
          confirmBtn.disabled = false;
        }
        submitting = false;
        App.toast(App.t('deliveries.confirm.save_error'), 'error');
      }
      function done(msg, kind) {
        App.toast(msg || App.t('deliveries.confirmed'), kind || 'success');
        modal.close();
        refresh();
        if (detailModal) {
          detailModal.close();
          detailModal = null;
        }
        // v1.15 — Geofencing: notificar quando o entregador está perto do cliente
        // (endereço de referência e GPS da entrega no mesmo lugar, dentro do raio).
        if (gps && gps.ok && d.refLat !== null && d.refLng !== null) {
          var dist = Notifications.haversineMeters(
            { lat: gps.lat, lng: gps.lng },
            { lat: d.refLat, lng: d.refLng }
          );
          if (dist !== null && dist <= 50) {
            Notifications.notify({
              title: App.t('deliveries.notify.near_title', 'Perto do cliente'),
              body: App.tf(
                'deliveries.notify.near_body',
                'Está a {0} m do endereço de {1}.',
                dist,
                d.customerName || 'cliente'
              ),
              tag: 'delivery-near-' + d.id,
              data: { deliveryId: d.id, action: 'view_delivery' },
            });
          }
        }
      }

      // v1.8 — cobrança COD no momento da entrega (só encomendas sem venda).
      var wantsCod = Deliveries.codDecision(d).collectible && d.codStatus !== 'collected';
      if (!wantsCod) {
        window.db.deliveries
          .update(d.id, deliveryPatch)
          .then(function () {
            done();
          })
          .catch(fail);
        return;
      }
      App.confirm(App.tf('deliveries.cod.confirm', App.formatKz(d.codAmount)), {
        confirmText: 'Sim, recebeu',
      }).then(function (paid) {
        if (!paid) {
          // Entrega confirmada mas dinheiro não recolhido — fica pendente e
          // visível no detalhe para regularização posterior (sem silêncio).
          window.db.deliveries
            .update(d.id, Object.assign({ updatedAt: iso }, deliveryPatch))
            .then(function () {
              done(App.t('deliveries.cod.confirmed_no_charge'), 'info');
            })
            .catch(fail);
          return;
        }
        registerCodCollection(d, deliveryPatch)
          .then(function (codStatus) {
            if (codStatus === 'collected') {
              done(App.tf('deliveries.cod.confirmed_added', App.formatKz(d.codAmount)));
            } else {
              done(
                App.tf('deliveries.cod.confirmed_pending', App.formatKz(d.codAmount)),
                'warning'
              );
            }
          })
          .catch(function (err) {
            // v1.8.1 (B1) — a tx recusou porque outra execução já cobriu o COD.
            if (err && err.message === 'COD_ALREADY_SETTLED') {
              done(App.t('deliveries.cod.already_settled'), 'info');
              return;
            }
            fail(err);
          });
      });
    }
  }

  /** v1.8 — etiqueta legível do estado do COD. */
  function codStatusLabel(status) {
    if (status === 'collected') return 'Cobrado';
    if (status === 'unreconciled') return 'Por reconciliar';
    return 'Por cobrar'; // pending | none | valor legacy
  }

  function openDetailModal(d) {
    var meta = statusMeta(d);

    var timelineHtml =
      '<div class="kv-row"><span>Registada</span><span>' +
      App.formatDateTime(d.createdAt) +
      '</span></div>' +
      (d.enrouteAt
        ? '<div class="kv-row"><span>Saiu para entrega</span><span>' +
          App.formatDateTime(d.enrouteAt) +
          '</span></div>'
        : '') +
      (d.deliveredAt
        ? '<div class="kv-row"><span>Entregue por</span><span>' +
          escapeHtml(d.deliveredBy || '—') +
          ' · ' +
          App.formatDateTime(d.deliveredAt) +
          '</span></div>'
        : '') +
      (d.failedAt
        ? '<div class="kv-row"><span>Falhada em</span><span>' +
          App.formatDateTime(d.failedAt) +
          '</span></div>'
        : '');

    var itemsHtml = (d.itemsText || '')
      .split('\n')
      .filter(function (l) {
        return l.trim();
      })
      .map(function (l) {
        return '<div class="sale-detail-item"><span>' + escapeHtml(l) + '</span></div>';
      })
      .join('');

    var actionsHtml = '';
    if (d.status === 'pending') {
      actionsHtml +=
        '<button type="button" id="delivery-detail-enroute-btn" class="btn btn-primary btn-block">Saiu para Entrega</button>';
    }
    if (d.status === 'enroute') {
      actionsHtml +=
        '<button type="button" id="delivery-detail-delivered-btn" class="btn btn-primary btn-block">Confirmar Entrega</button>';
    }
    // v1.8 — COD: cobrança registada depois da entrega (cliente pagou tarde,
    // caixa estava fechado, ou «não recebeu» no momento da confirmação).
    if (Deliveries.codDecision(d).needsCollection) {
      actionsHtml +=
        '<button type="button" id="delivery-detail-cod-btn" class="btn btn-primary btn-block"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:-3px;margin-right:6px"><rect width="20" height="12" x="2" y="6" rx="2"/><circle cx="12" cy="12" r="2"/><path d="M6 12h.01M18 12h.01"/></svg> Registar Cobrança COD (' +
        App.formatKz(d.codAmount) +
        ')</button>';
    }
    if (d.status === 'pending' || d.status === 'enroute') {
      actionsHtml +=
        '<button type="button" id="delivery-detail-fail-btn" class="btn btn-outline btn-block">Marcar Falha</button>';
    }
    // v5.4 — Avisar o cliente por WhatsApp (mensagem pronta conforme o estado)
    if (d.customerPhone) {
      actionsHtml +=
        '<button type="button" id="delivery-detail-wa-btn" class="btn btn-whatsapp btn-block"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:-3px;margin-right:6px"><path d="M21 11.5a8.38 8.38 0 0 1-8.4 8.5c-1.45 0-2.82-.36-4.02-1.01L3 20l1.05-5.45a8.36 8.36 0 0 1-1-4A8.38 8.38 0 0 1 11.4 2a8.38 8.38 0 0 1 9.6 9.5Z"/><path d="M8.5 8.5 10 10m5-1.5L13.5 10M8.5 15.5c2 1.5 5 1.5 7 0"/></svg> Avisar Cliente no WhatsApp</button>';
    }
    actionsHtml +=
      '<button type="button" id="delivery-detail-edit-btn" class="btn btn-ghost btn-block">Editar Dados</button>';

    detailModal = buildOverlay(
      '<div class="modal-box modal-box-tall">' +
        '<div class="modal-box-header"><h2>Entrega #' +
        d.id +
        '</h2>' +
        '<button type="button" class="icon-btn" data-action="close" aria-label="Fechar"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg></button></div>' +
        '<div class="modal-form">' +
        '<div class="kv-row kv-row-strong"><span>Estado</span>' +
        '<span class="balance-badge ' +
        meta.cls +
        '" id="delivery-detail-status">' +
        meta.label +
        '</span></div>' +
        '<div class="kv-row"><span>Cliente</span><span>' +
        escapeHtml(d.customerName) +
        '</span></div>' +
        '<div class="kv-row"><span>Telefone</span><span>' +
        escapeHtml(d.customerPhone || '—') +
        '</span></div>' +
        '<div class="kv-row"><span>Endereço</span><span class="delivery-detail-address">' +
        escapeHtml(d.address) +
        '</span></div>' +
        (d.scheduledFor
          ? '<div class="kv-row"><span>Agendada</span><span>' +
            escapeHtml(formatSchedule(d.scheduledFor)) +
            '</span></div>'
          : '') +
        gpsDetailHtml(d) +
        signatureDetailHtml(d) +
        (d.failReason
          ? '<div class="movement-row-reason">Motivo: ' + escapeHtml(d.failReason) + '</div>'
          : '') +
        (d.notes
          ? '<div class="movement-row-reason">Notas: ' + escapeHtml(d.notes) + '</div>'
          : '') +
        '<h3 class="section-heading">Artigos</h3>' +
        '<div class="sale-detail-items">' +
        itemsHtml +
        '</div>' +
        (d.fee > 0
          ? '<div class="kv-row kv-row-strong"><span>Taxa de entrega</span><span>' +
            App.formatKz(d.fee) +
            '</span></div>'
          : '') +
        // v1.8 — estado do COD (só encomendas sem venda e com valor definido)
        (!d.saleId && Number(d.codAmount) > 0
          ? '<div class="kv-row"><span>Pagamento na entrega (COD)</span>' +
            '<span class="balance-badge ' +
            (d.codStatus === 'collected'
              ? 'delivery-status-delivered'
              : 'delivery-status-pending') +
            '">' +
            codStatusLabel(d.codStatus) +
            ' · ' +
            App.formatKz(d.codAmount) +
            '</span></div>' +
            (d.codCollectedBy
              ? '<div class="kv-row"><span>Cobrado por</span><span>' +
                escapeHtml(d.codCollectedBy) +
                ' · ' +
                App.formatDateTime(d.codCollectedAt) +
                '</span></div>'
              : '')
          : '') +
        '<h3 class="section-heading">Histórico</h3>' +
        timelineHtml +
        '<p class="card-subtitle">Registada por ' +
        escapeHtml(d.createdBy || '—') +
        '</p>' +
        actionsHtml +
        '</div></div>'
    );

    var enrouteBtn = detailModal.root.querySelector('#delivery-detail-enroute-btn');
    if (enrouteBtn) {
      enrouteBtn.addEventListener('click', function () {
        transition(d, 'enroute')
          .then(function () {
            App.toast(App.t('deliveries.on_route'), 'success');
            detailModal.close();
            detailModal = null;
            refresh();
          })
          .catch(function (err) {
            // v1.7.1 (Sprint 3) — falha na transição ficava sem feedback nenhum.
            console.error(err);
            App.toast(App.t('deliveries.route_error'), 'error');
          });
      });
    }
    var deliveredBtn = detailModal.root.querySelector('#delivery-detail-delivered-btn');
    if (deliveredBtn) {
      deliveredBtn.addEventListener('click', function () {
        openProofModal(d);
      });
    }
    var failBtn = detailModal.root.querySelector('#delivery-detail-fail-btn');
    if (failBtn) {
      failBtn.addEventListener('click', function () {
        askFailReason(d);
      });
    }
    var waBtn = detailModal.root.querySelector('#delivery-detail-wa-btn');
    if (waBtn) {
      waBtn.addEventListener('click', function () {
        notifyWhatsApp(d);
      });
    }
    // v1.8 — registar cobrança COD a partir do detalhe (entrega já entregue).
    var codBtn = detailModal.root.querySelector('#delivery-detail-cod-btn');
    if (codBtn) {
      // v1.8.1 (B1) — trava anti-duplo-toque no fluxo que move dinheiro.
      var codWorking = false;
      codBtn.addEventListener('click', function () {
        if (codWorking) return;
        codWorking = true;
        codBtn.disabled = true;
        App.confirm(
          App.tf('deliveries.cod.confirm_charge', App.formatKz(d.codAmount), d.customerName),
          { confirmText: 'Cobrar' }
        ).then(function (ok) {
          if (!ok) {
            codWorking = false; // cancelou — reabre a possibilidade
            codBtn.disabled = false;
            return;
          }
          registerCodCollection(d)
            .then(function (codStatus) {
              if (codStatus === 'collected') {
                App.toast(App.tf('deliveries.cod.added', App.formatKz(d.codAmount)), 'success');
              } else {
                App.toast(App.t('deliveries.cod.pending'), 'warning');
              }
              if (detailModal) {
                detailModal.close();
                detailModal = null;
              }
              refresh();
            })
            .catch(function (err) {
              if (err && err.message === 'COD_ALREADY_SETTLED') {
                // v1.8.1 — outra execução já registou; não é erro, é info.
                App.toast(App.t('deliveries.cod.already_registered'), 'info');
                if (detailModal) {
                  detailModal.close();
                  detailModal = null;
                }
                refresh();
                return;
              }
              console.error(err);
              App.toast(App.t('deliveries.cod.error'), 'error');
              codWorking = false;
              if (codBtn.isConnected) codBtn.disabled = false;
            });
        });
      });
    }
    var editBtn = detailModal.root.querySelector('#delivery-detail-edit-btn');
    if (editBtn) {
      editBtn.addEventListener('click', function () {
        detailModal.close();
        detailModal = null;
        openFormModal(d);
      });
    }

    bindDetailExtras(detailModal.root, d);
  }

  // -----------------------------------------------------------------------
  // v1.8 (Sprint 4) — COD (Cash on Delivery): pagamento em dinheiro na
  // porta, só para encomendas SEM venda associada (as vendas já foram
  // pagas no balcão; cobrar de novo seria dupla contagem).
  // O ciclo do dinheiro: pending → collected (entrou no caixa aberto)
  //                    ou → unreconciled (caixa fechado — fica visível
  //                    no Caixa até alguém o reconciliar).
  // -----------------------------------------------------------------------

  /** Puro/testável — decisão de cobrança para uma entrega. */
  Deliveries.codDecision = function (d) {
    var amount = Number(d && d.codAmount) > 0;
    var status = (d && d.codStatus) || 'none';
    var standalone = !d || !d.saleId;
    if (!standalone || !amount) {
      return { collectible: false, needsCollection: false };
    }
    return {
      collectible: true,
      needsCollection: d.status === 'delivered' && status !== 'collected',
    };
  };

  /** Puro/testável — movimento de caixa do COD (null se não há sessão:
   *  nesse caso o dinheiro fica «unreconciled» e NUNCA entra sem rasto). */
  Deliveries.buildCodMovement = function (d, session, userName, iso) {
    if (!session || !d) return null;
    return {
      sessionId: session.id,
      type: 'cod',
      amount: Number(d.codAmount),
      reason: 'COD entrega #' + d.id + ' — ' + (d.customerName || 'cliente'),
      userName: userName,
      createdAt: iso,
    };
  };

  /** Puro/testável — estado após tentativa de cobrança. */
  Deliveries.codStatusAfterCollect = function (hasOpenSession) {
    return hasOpenSession ? 'collected' : 'unreconciled';
  };

  /**
   * Puro/testável — v1.8.1 (B1): esta entrega ainda aceita ENTRADA de
   * dinheiro COD? Segunda linha de defesa contra dupla cobrança: mesmo
   * que a UI falhe (duplo toque, dois fluxos sobrepostos), a transação
   * recusa com COD_ALREADY_SETTLED.
   * Regras: standalone + valor > 0 + entregue + dinheiro ainda não entrou
   * ('collected' bloqueia; 'pending'/'unreconciled'/legacy sem campo passam).
   * @param {Object} d estado EFETIVO da entrega (no finalize o chamador
   *   aplica o patch de status antes de avaliar).
   */
  Deliveries.canCollectCod = function (d) {
    if (!d || !Deliveries.codDecision(d).collectible) return false;
    if (d.status !== 'delivered') return false;
    return d.codStatus !== 'collected';
  };

  /**
   * Registra a cobrança COD de uma entrega: atualiza a entrega E adiciona
   * o movimento ao caixa DENTRO da mesma transação. Com caixa fechado,
   * marca unreconciled (o dinheiro fica com quem entregou até reconcílio).
   * @param {Object} d entrega (com codAmount > 0, saleId null)
   * @param {Object} [extras] campos extra para o patch da entrega
   *   (usado pelo finalize da prova de entrega: status/gps/assinatura)
   * @returns {Promise<'collected'|'unreconciled'>}
   */
  function registerCodCollection(d, extras) {
    var iso = new Date().toISOString();
    var extraPatch = extras || {};
    return App.getOpenSession().then(function (session) {
      return window.db
        .transaction('rw', window.db.deliveries, window.db.registerMovements, function () {
          // v1.8.1 (B1) — lê o registo FRESCO dentro da tx: o `d` vindo da UI
          // pode estar velho (duplo toque / dois fluxos sobrepostos).
          return window.db.deliveries.get(d.id).then(function (fresh) {
            var merged = Object.assign({}, fresh || {}, extraPatch);
            if (!Deliveries.canCollectCod(merged)) {
              throw new Error('COD_ALREADY_SETTLED');
            }
            var movement = Deliveries.buildCodMovement(merged, session, currentUserName(), iso);
            var patch = {
              codStatus: Deliveries.codStatusAfterCollect(!!session),
              codCollectedAt: iso,
              codCollectedBy: currentUserName(),
              codSessionId: session ? session.id : null,
              updatedAt: iso,
            };
            Object.keys(extraPatch).forEach(function (k) {
              patch[k] = extraPatch[k];
            });
            window.db.deliveries.update(d.id, patch);
            if (movement) window.db.registerMovements.add(movement);
          });
        })
        .then(function () {
          return session ? 'collected' : 'unreconciled';
        });
    });
  }

  /**
   * v1.8 — reconciliação tardia: um COD «unreconciled» entra no caixa
   * aberto atual. Não altera codCollectedAt/By (quem cobrou não muda);
   * o movimento leva o sufixo «(reconciliado)' para rasto.
   * Usado pelo banner do Caixa Físico.
   */
  Deliveries.reconcileCod = function (d) {
    return App.getOpenSession().then(function (session) {
      if (!session) {
        return Promise.reject(new Error('Não há caixa aberto para reconciliar.'));
      }
      var iso = new Date().toISOString();
      return window.db.transaction(
        'rw',
        window.db.deliveries,
        window.db.registerMovements,
        function () {
          // v1.8.1 (B1) — estado fresco: só reconcilia o que está POR
          // reconciliar (recusa com COD_ALREADY_RECONCILED se já somou).
          return window.db.deliveries.get(d.id).then(function (fresh) {
            if (!fresh || fresh.codStatus !== 'unreconciled') {
              throw new Error('COD_ALREADY_RECONCILED');
            }
            window.db.registerMovements.add({
              sessionId: session.id,
              type: 'cod',
              amount: Number(fresh.codAmount),
              reason:
                'COD entrega #' +
                fresh.id +
                ' — ' +
                (fresh.customerName || 'cliente') +
                ' (reconciliado)',
              userName: currentUserName(),
              createdAt: iso,
            });
            return window.db.deliveries.update(d.id, {
              codStatus: 'collected',
              codSessionId: session.id,
              updatedAt: iso,
            });
          });
        }
      );
    });
  };

  window.Deliveries = Deliveries;
  // v1.6 — helpers partilhados com o módulo de clientes (lembrete de cobrança)
  window.Deliveries.normalizePhone = phoneForWhatsApp;
  window.Deliveries.shareViaWhatsApp = openWhatsApp;
})(window);
