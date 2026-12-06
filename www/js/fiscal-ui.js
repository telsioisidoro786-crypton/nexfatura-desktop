/**
 * fiscal-ui.js — UI «Documentos Fiscais» (v1.14)
 *
 * Vista «fiscal» (admin + lojista): painel em sincronia com o estado real do
 * motor fiscal AGT/SAF-T — documentos emitidos, assinaturas RSA-PSS, cadeia
 * de hashes (DP 312/18), fila de sincronização (outbox) e exportação SAF-T.
 *
 * PRINCÍPIOS:
 *  - A UI é APENATIVA de leitura sobre fiscalDocs (append-only): nada aqui
 *    altera documentos fiscais. As únicas escritas legítimas são as operações
 *    do próprio motor (assinar pendentes, processar fila).
 *  - Standalone-loadable: o módulo apenas define FiscalUI; só toca em
 *    window.db / window.Fiscal no refresh (igual aos outros módulos raiz).
 *  - Re-render ao evento 'fiscal:issued' — a lista acompanha a emissão de FT
 *    pós-venda sem polling.
 */
(function (root) {
  'use strict';

  var state = { year: null, type: '', docs: [], syncMap: {} };
  var els = {};

  // -----------------------------------------------------------------------
  // Helpers
  // -----------------------------------------------------------------------
  function esc(s) {
    if (root.App && typeof root.App.escapeHtml === 'function') return root.App.escapeHtml(s);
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

  /** ISO → «dd/mm/aaaa hh:mm» local. */
  function fmtDateTime(iso) {
    if (!iso) return '—';
    var d = new Date(iso);
    if (isNaN(d.getTime())) return String(iso);
    var p = function (x) {
      return (x < 10 ? '0' : '') + x;
    };
    return (
      p(d.getDate()) +
      '/' +
      p(d.getMonth() + 1) +
      '/' +
      d.getFullYear() +
      ' ' +
      p(d.getHours()) +
      ':' +
      p(d.getMinutes())
    );
  }

  /** Chave de tradução do estado de assinatura (badge). */
  function sigBadgeKey(sigState) {
    if (sigState === 'signed') return 'fiscal.doc.state_signed';
    if (sigState === 'pending-sign') return 'fiscal.doc.state_pending';
    return 'fiscal.doc.state_unsigned';
  }

  function customerLabel(doc) {
    if (doc.customer && doc.customer.name) return doc.customer.name;
    return t('fiscal.doc.final_consumer', 'Consumidor final');
  }

  function shortHash(h) {
    if (!h) return '—';
    return String(h).slice(0, 12) + '…';
  }

  // -----------------------------------------------------------------------
  // v1.16.1 — Reimpressão de documento fiscal
  // -----------------------------------------------------------------------
  /** Constrói o texto ESC/POS/termico de um documento fiscal imutável. */
  function buildFiscalDocText(doc, settings, via) {
    // Terser-safe: não confiar em `settings || {}` (pode ser otimizado).
    var cfg = (settings && typeof settings === 'object') ? settings : {};
    settings = cfg;
    via = via || 'cliente';
    var cols =
      window.Printer && window.Printer.columnsForPaperWidth
        ? window.Printer.columnsForPaperWidth(cfg.paperWidth)
        : 32;
    var rule = new Array(cols + 1).join('=');
    var center = function (s) {
      s = String(s || '');
      if (s.length >= cols) return s;
      var pad = Math.floor((cols - s.length) / 2);
      return new Array(pad + 1).join(' ') + s;
    };
    var linhas = [rule, center(cfg.companyName || 'NexFatura')];
    if (cfg.companyNIF) linhas.push(center('NIF: ' + cfg.companyNIF));
    linhas.push(rule, center(doc.type + ' ' + (doc.docNo || '')), center('DOCUMENTO FISCAL'));
    linhas.push(center(via === 'empresa' ? 'VIA EMPRESA' : 'VIA CLIENTE'));
    if (doc.customer) {
      if (doc.customer.taxId) linhas.push('Contribuinte: ' + doc.customer.taxId);
      if (doc.customer.name) linhas.push('Nome: ' + doc.customer.name);
    }
    linhas.push('Data: ' + (doc.issuedAt || ''));
    linhas.push('Serie: ' + (doc.series || 'A') + '/' + (doc.year || ''));
    linhas.push(new Array(cols + 1).join('-'));
    (doc.lines || []).forEach(function (l) {
      linhas.push(String(l.description || ''));
      linhas.push(
        '  ' +
          (l.qtyMilli / 1000 || 0) +
          ' x ' +
          (l.unitPriceCents / 100 || 0).toFixed(2) +
          ' = ' +
          (l.grossCents / 100 || 0).toFixed(2) +
          (l.rate ? '  [' + l.rate + ']' : '')
      );
    });
    linhas.push(new Array(cols + 1).join('-'));
    linhas.push('Net: ' + ((doc.netCents || 0) / 100).toFixed(2));
    linhas.push('IVA: ' + ((doc.taxCents || 0) / 100).toFixed(2));
    linhas.push('TOTAL: ' + ((doc.grossCents || 0) / 100).toFixed(2));
    linhas.push(rule);
    if (doc.hash) linhas.push('Hash AGT: ' + String(doc.hash).slice(0, 16));
    if (doc.signature) linhas.push('Assinatura: ' + String(doc.signature).slice(0, 20));
    if (doc.keyId) linhas.push('Chave: ' + doc.keyId);
    linhas.push(doc.sigState === 'signed' ? 'Assinado digitalmente' : 'Por assinar');
    if (window.NexQR && window.NexQR.fiscalPayload) {
      linhas.push('QR: ' + window.NexQR.fiscalPayload(doc));
    }
    linhas.push(rule);
    return linhas.join('\n');
  }

  /** Constrói o HTML de impressão do desktop com QR desenhado. */
  function buildFiscalHtml(doc, settings, via) {
    var texto = buildFiscalDocText(doc, settings, via);
    var qr = window.NexQR && window.NexQR.fiscalPayload
      ? window.NexQR.dataUrl(window.NexQR.fiscalPayload(doc), 'M', 4)
      : null;
    var esc = function (s) {
      return String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    };
    return '<!DOCTYPE html><html><head><meta charset="utf-8"><style>' +
      'body{font:12px ui-monospace,Consolas,monospace;white-space:pre-wrap;padding:10px;text-align:center}' +
      '.qr{display:block;margin:8px auto;width:190px;height:190px}' +
      '</style></head><body>' +
      (qr ? '<img class="qr" src="' + qr + '" alt="QR fiscal">' : '') +
      '<pre style="font:inherit;white-space:pre-wrap;text-align:left">' + esc(texto) + '</pre>' +
      '</body></html>';
  }

  /** Imprime UMA via: desktop (HTML com QR) ou APK (ESC/POS + QR nativo). */
  function imprimirVia(doc, settings, printer, via) {
    var texto = buildFiscalDocText(doc, settings, via);
    // Desktop: driver Windows com QR em imagem.
    if (window.Desktop && typeof window.Desktop.imprimir === 'function') {
      return window.Desktop.imprimir(buildFiscalHtml(doc, settings, via));
    }
    // APK: texto ESC/POS e depois QR nativo se disponível.
    return window.Printer.print(printer, texto, {
      logoDataUrl: settings.companyLogo,
      paperWidth: settings.paperWidth,
    }).then(function () {
      if (window.EscposPrinter && window.EscposPrinter.isAvailable() && printer &&
          (printer.transport === 'bluetoothSerial' || printer.transport === 'escpos-bluetooth') &&
          window.NexQR && window.NexQR.fiscalPayload) {
        return window.EscposPrinter.printQr(printer, window.NexQR.fiscalPayload(doc))
          .catch(function () { /* QR opcional: impressora pode não suportar */ });
      }
    });
  }

  /** Imprime o documento fiscal em 2 vias: cliente e empresa. */
  function printFiscalDoc(doc) {
    Promise.all([
      window.getSettings ? window.getSettings() : Promise.resolve({}),
      window.db && window.db.printers && window.db.settings
        ? window.db.settings
            .get(1)
            .then(function (s) {
              if (!s || !s.defaultPrinterId) return null;
              return window.db.printers.get(s.defaultPrinterId);
            })
            .catch(function () {
              return null;
            })
        : Promise.resolve(null),
    ])
      .then(function (r) {
        var settings = r[0];
        var printer = r[1];
        return imprimirVia(doc, settings, printer, 'cliente')
          .then(function () { return imprimirVia(doc, settings, printer, 'empresa'); });
      })
      .then(function () {
        toast(t('fiscal.print.ok', 'Fatura impressa (cliente + empresa).'), 'success');
      })
      .catch(function (err) {
        var detalhe =
          window.Printer && window.Printer.describeError
            ? window.Printer.describeError(err)
            : String((err && err.message) || err);
        toast(detalhe, 'error');
      });
  }

  // -----------------------------------------------------------------------
  // Init (cache + binds) — só corre uma vez, no boot
  // -----------------------------------------------------------------------
  function init() {
    els = {
      view: document.getElementById('view-fiscal'),
      metricDocs: document.getElementById('fiscal-metric-docs'),
      metricTotal: document.getElementById('fiscal-metric-total'),
      metricPending: document.getElementById('fiscal-metric-pending'),
      yearSelect: document.getElementById('fiscal-year-select'),
      typeSelect: document.getElementById('fiscal-type-select'),
      list: document.getElementById('fiscal-list'),
      empty: document.getElementById('fiscal-empty'),
      syncPending: document.getElementById('fiscal-sync-pending'),
      syncDone: document.getElementById('fiscal-sync-done'),
      syncFailed: document.getElementById('fiscal-sync-failed'),
      verifyBtn: document.getElementById('fiscal-verify-btn'),
      syncBtn: document.getElementById('fiscal-sync-btn'),
      signBtn: document.getElementById('fiscal-sign-btn'),
      saftBtn: document.getElementById('fiscal-saft-btn'),
      verifyResult: document.getElementById('fiscal-verify-result'),
      modal: document.getElementById('fiscal-doc-modal'),
      modalBody: document.getElementById('fiscal-doc-body'),
      modalClose: document.getElementById('fiscal-doc-close-btn'),
    };
    if (!els.view) return; // HTML sem a vista (bundle antigo) — no-op

    if (els.yearSelect)
      els.yearSelect.addEventListener('change', function () {
        state.year = parseInt(els.yearSelect.value, 10) || new Date().getFullYear();
        refresh();
      });
    if (els.typeSelect)
      els.typeSelect.addEventListener('change', function () {
        state.type = els.typeSelect.value;
        refresh();
      });
    if (els.list) {
      els.list.addEventListener('click', function (e) {
        var row = e.target.closest('.fiscal-doc-row');
        if (!row) return;
        var seq = parseInt(row.getAttribute('data-seq'), 10);
        var doc = null;
        for (var i = 0; i < state.docs.length; i++) {
          if (state.docs[i].seq === seq) doc = state.docs[i];
        }
        if (doc) openDetail(doc);
      });
    }
    if (els.verifyBtn) els.verifyBtn.addEventListener('click', verifyChain);
    if (els.syncBtn) els.syncBtn.addEventListener('click', processQueueNow);
    if (els.signBtn) els.signBtn.addEventListener('click', signPendingNow);
    if (els.saftBtn) els.saftBtn.addEventListener('click', exportSaftNow);
    if (els.modalClose) els.modalClose.addEventListener('click', closeDetail);
    if (els.modal) {
      els.modal.addEventListener('click', function (e) {
        if (e.target === els.modal) closeDetail();
      });
    }

    // v1.14 — a lista acompanha a emissão pós-venda (sem polling)
    if (typeof root.addEventListener === 'function') {
      root.addEventListener('fiscal:issued', function () {
        if (!els.view || els.view.classList.contains('hidden')) return;
        if (root.App && root.App.state && root.App.state.currentView !== 'fiscal') return;
        refresh();
      });
    }
  }

  function onShow() {
    // Anos disponíveis: preenche o select a partir dos dados (mantém seleção)
    refresh();
  }

  // -----------------------------------------------------------------------
  // Dados — a fonte de verdade é o motor fiscal, nunca estado local
  // -----------------------------------------------------------------------
  function engine() {
    if (!root.db || !root.Fiscal || !root.Fiscal.store) return null;
    return { db: root.db, Fiscal: root.Fiscal, cfg: root.FiscalConfig || {} };
  }

  function refresh() {
    var ctx = engine();
    if (!ctx) {
      if (els.empty) {
        els.empty.textContent = t('fiscal.list.no_engine', 'Motor fiscal indisponível.');
        els.empty.classList.remove('hidden');
      }
      if (els.list) els.list.innerHTML = '';
      return;
    }

    var year = state.year || new Date().getFullYear();
    state.year = year;
    if (els.yearSelect && els.yearSelect.value !== String(year))
      els.yearSelect.value = String(year);

    return Promise.all([
      ctx.Fiscal.store.listByYear(ctx.db, year, state.type ? { type: state.type } : {}),
      ctx.db.fiscalDocs.orderBy(':id').toArray(),
      ctx.Fiscal.sync.queueStats(ctx.db).catch(function () {
        return { pending: 0, done: 0, failed: 0 };
      }),
    ]).then(function (res) {
      var yearDocs = res[0];
      var allDocs = res[1];
      var stats = res[2];

      state.docs = yearDocs;
      state.syncMap = {};
      allDocs.forEach(function (d) {
        state.syncMap[d.docKey] = null;
      });

      // Select de exercícios: anos existentes + corrente, mais recente primeiro
      if (els.yearSelect) {
        var years = [];
        allDocs.forEach(function (d) {
          if (years.indexOf(d.year) === -1) years.push(d.year);
        });
        if (years.indexOf(year) === -1) years.push(year);
        years.sort(function (a, b) {
          return b - a;
        });
        var html = years
          .map(function (y) {
            return (
              '<option value="' +
              y +
              '"' +
              (String(y) === String(year) ? ' selected' : '') +
              '>' +
              y +
              '</option>'
            );
          })
          .join('');
        if (els.yearSelect.dataset.built !== html) {
          els.yearSelect.innerHTML = html;
          els.yearSelect.dataset.built = html;
        }
      }

      return ctx.db.fiscalSyncQueue.toArray().then(function (rows) {
        rows.forEach(function (r) {
          if (r.docKey in state.syncMap) state.syncMap[r.docKey] = r.status;
        });

        // Métricas do ano (independentes do filtro de tipo)
        var yearAll = allDocs.filter(function (d) {
          return d.year === year;
        });
        var total = 0;
        var pendingSign = 0;
        yearAll.forEach(function (d) {
          total += d.grossCents || 0;
          if (d.sigState === 'pending-sign' || d.sigState === 'unsigned') pendingSign++;
        });

        if (els.metricDocs) els.metricDocs.textContent = String(yearAll.length);
        if (els.metricTotal) els.metricTotal.textContent = money(total);
        if (els.metricPending) els.metricPending.textContent = String(pendingSign);
        if (els.syncPending) els.syncPending.textContent = String(stats.pending || 0);
        if (els.syncDone) els.syncDone.textContent = String(stats.done || 0);
        if (els.syncFailed) els.syncFailed.textContent = String(stats.failed || 0);

        renderList();
      });
    });
  }

  function renderList() {
    if (!els.list) return;
    if (!state.docs.length) {
      els.list.innerHTML = '';
      if (els.empty) els.empty.classList.remove('hidden');
      return;
    }
    if (els.empty) els.empty.classList.add('hidden');

    // mais recentes primeiro
    var rows = state.docs
      .slice()
      .sort(function (a, b) {
        return b.seq - a.seq;
      })
      .map(function (d) {
        var sync = state.syncMap[d.docKey];
        return (
          '<li class="fiscal-doc-row" data-seq="' +
          d.seq +
          '" role="button" tabindex="0">' +
          '<div class="fiscal-doc-main">' +
          '<span class="fiscal-doc-no">' +
          esc(d.docNo) +
          '</span>' +
          '<span class="fiscal-doc-customer">' +
          esc(customerLabel(d)) +
          '</span>' +
          '<span class="fiscal-doc-date">' +
          esc(fmtDateTime(d.issuedAt)) +
          '</span>' +
          '</div>' +
          '<div class="fiscal-doc-side">' +
          '<span class="fiscal-amount">' +
          esc(money(d.grossCents)) +
          '</span>' +
          '<span class="fiscal-badge fiscal-badge-' +
          esc(d.sigState || 'unsigned') +
          '">' +
          esc(t(sigBadgeKey(d.sigState), d.sigState || 'unsigned')) +
          '</span>' +
          (sync
            ? '<span class="fiscal-sync-badge fiscal-sync-' +
              esc(sync) +
              '">' +
              esc(t('fiscal.sync.' + sync, sync)) +
              '</span>'
            : '') +
          '</div>' +
          '</li>'
        );
      });
    els.list.innerHTML = rows.join('');
  }

  // -----------------------------------------------------------------------
  // Detalhe do documento (modal)
  // -----------------------------------------------------------------------
  function openDetail(doc) {
    if (!els.modal || !els.modalBody) return;
    var sig = doc.signature ? String(doc.signature).slice(0, 24) + '…' : '—';
    var lines = (doc.lines || [])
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
          '<td class="num">' +
          esc(t('fiscal.rate.' + (l.rateKey || 'IVA_NOR'), l.rateKey || 'IVA_NOR')) +
          '</td>' +
          '</tr>'
        );
      })
      .join('');

    els.modalBody.innerHTML =
      '<div class="fiscal-doc-head">' +
      '<span class="fiscal-doc-no fiscal-doc-no-lg">' +
      esc(doc.docNo) +
      '</span>' +
      '<span class="fiscal-badge fiscal-badge-' +
      esc(doc.sigState || 'unsigned') +
      '">' +
      esc(t(sigBadgeKey(doc.sigState), doc.sigState || 'unsigned')) +
      '</span>' +
      '</div>' +
      '<dl class="fiscal-doc-fields">' +
      '<div><dt>' +
      esc(t('fiscal.doc.customer', 'Cliente')) +
      '</dt><dd>' +
      esc(customerLabel(doc)) +
      '</dd></div>' +
      (doc.customer && doc.customer.taxId
        ? '<div><dt>NIF</dt><dd>' + esc(doc.customer.taxId) + '</dd></div>'
        : '') +
      '<div><dt>' +
      esc(t('fiscal.doc.issued_at', 'Data de emissão')) +
      '</dt><dd>' +
      esc(fmtDateTime(doc.issuedAt)) +
      '</dd></div>' +
      '<div><dt>' +
      esc(t('fiscal.doc.entry', 'Entrada no sistema')) +
      '</dt><dd>' +
      esc(fmtDateTime(doc.systemEntryAt)) +
      '</dd></div>' +
      '<div><dt>' +
      esc(t('fiscal.doc.net', 'Total líquido')) +
      '</dt><dd>' +
      esc(money(doc.netCents)) +
      '</dd></div>' +
      '<div><dt>' +
      esc(t('fiscal.doc.tax', 'Imposto (IVA)')) +
      '</dt><dd>' +
      esc(money(doc.taxCents)) +
      '</dd></div>' +
      '<div><dt>' +
      esc(t('fiscal.doc.gross', 'Total bruto')) +
      '</dt><dd><strong>' +
      esc(money(doc.grossCents)) +
      '</strong></dd></div>' +
      (doc.withholdingCents
        ? '<div><dt>' +
          esc(t('fiscal.doc.withholding', 'Retenção')) +
          '</dt><dd>' +
          esc(money(doc.withholdingCents)) +
          '</dd></div>'
        : '') +
      '<div><dt>' +
      esc(t('fiscal.doc.source', 'Origem')) +
      '</dt><dd>' +
      esc(
        doc.sourceRef && doc.sourceRef.saleId
          ? 'PDV · ' + t('fiscal.doc.sale', 'venda') + ' #' + doc.sourceRef.saleId
          : (doc.sourceRef && doc.sourceRef.saleReceipt) || '—'
      ) +
      '</dd></div>' +
      '<div><dt>' +
      esc(t('fiscal.doc.prev_hash', 'Hash anterior')) +
      '</dt><dd class="mono" title="' +
      esc(String(doc.prevHash || '')) +
      '">' +
      esc(shortHash(doc.prevHash)) +
      '</dd></div>' +
      '<div><dt>' +
      esc(t('fiscal.doc.hash', 'Hash (cadeia)')) +
      '</dt><dd class="mono" title="' +
      esc(String(doc.hash || '')) +
      '">' +
      esc(shortHash(doc.hash)) +
      '</dd></div>' +
      '<div><dt>' +
      esc(t('fiscal.doc.signature', 'Assinatura RSA-PSS')) +
      '</dt><dd class="mono">' +
      esc(sig) +
      (doc.keyId ? ' <span class="fiscal-keyid">[' + esc(doc.keyId) + ']</span>' : '') +
      '</dd></div>' +
      '</dl>' +
      '<div class="fiscal-doc-actions">' +
      '<button type="button" class="btn btn-ghost" id="fiscal-copy-hash-btn">' +
      esc(t('fiscal.copy.hash', 'Copiar hash')) +
      '</button>' +
      '<button type="button" class="btn btn-outline" id="fiscal-print-doc-btn">' +
      esc(t('fiscal.print.doc', 'Imprimir documento')) +
      '</button>' +
      '</div>' +
      '<h3 class="fiscal-lines-title">' +
      esc(t('fiscal.doc.lines', 'Linhas')) +
      '</h3>' +
      '<table class="fiscal-lines-table"><thead><tr>' +
      '<th>' +
      esc(t('fiscal.doc.desc', 'Descrição')) +
      '</th>' +
      '<th>' +
      esc(t('fiscal.doc.qty', 'Qtd')) +
      '</th>' +
      '<th>' +
      esc(t('fiscal.doc.unit_price', 'Preço un.')) +
      '</th>' +
      '<th>' +
      esc(t('fiscal.doc.discount', 'Desc.')) +
      '</th>' +
      '<th>' +
      esc(t('fiscal.doc.rate', 'Taxa')) +
      '</th>' +
      '</tr></thead><tbody>' +
      (lines || '<tr><td colspan="5">—</td></tr>') +
      '</tbody></table>';

    // v1.16.1 — reimpressão do documento fiscal diretamente do detalhe.
    var printBtn = els.modalBody.querySelector('#fiscal-print-doc-btn');
    if (printBtn) {
      printBtn.addEventListener('click', function () {
        printFiscalDoc(doc);
      });
    }

    var copyBtn = els.modalBody.querySelector('#fiscal-copy-hash-btn');
    if (copyBtn) {
      copyBtn.addEventListener('click', function () {
        try {
          if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(String(doc.hash || '')).then(
              function () {
                toast(t('fiscal.copy.ok', 'Hash copiado.'), 'success');
              },
              function () {
                toast(t('fiscal.copy.fail', 'Não foi possível copiar.'), 'error');
              }
            );
          } else {
            toast(t('fiscal.copy.fail', 'Não foi possível copiar.'), 'error');
          }
        } catch (e) {
          toast(t('fiscal.copy.fail', 'Não foi possível copiar.'), 'error');
        }
      });
    }

    els.modal.classList.remove('hidden');
    els.modal.classList.add('modal-visible');
  }

  function closeDetail() {
    if (els.modal) {
      els.modal.classList.add('hidden');
      els.modal.classList.remove('modal-visible');
    }
  }

  // -----------------------------------------------------------------------
  // Ações (operações legítimas do motor)
  // -----------------------------------------------------------------------
  function verifyChain() {
    var ctx = engine();
    if (!ctx) return;
    els.verifyBtn.disabled = true;
    if (els.verifyResult) els.verifyResult.textContent = '…';
    return ctx.Fiscal.store
      .verifyAll(ctx.db)
      .then(function (r) {
        if (els.verifyBtn) els.verifyBtn.disabled = false;
        if (!els.verifyResult) return r;
        if (r.ok) {
          els.verifyResult.textContent =
            t('fiscal.verify.ok', 'Cadeia íntegra') + ' (' + r.checked + ')';
          els.verifyResult.className = 'fiscal-verify-result ok';
          toast(t('fiscal.verify.ok', 'Cadeia íntegra') + ' — ' + r.checked, 'success');
        } else {
          var first =
            r.problems && r.problems.length
              ? r.problems[0].docNo + ': ' + r.problems[0].reason
              : '';
          els.verifyResult.textContent =
            t('fiscal.verify.fail', 'Cadeia com problemas') +
            ' (' +
            r.problems.length +
            ') ' +
            first;
          els.verifyResult.className = 'fiscal-verify-result fail';
          toast(t('fiscal.verify.fail', 'Cadeia com problemas'), 'error');
        }
        return r;
      })
      .catch(function (e) {
        if (els.verifyBtn) els.verifyBtn.disabled = false;
        toast(t('fiscal.verify.fail', 'Cadeia com problemas') + ': ' + (e && e.message), 'error');
      });
  }

  function processQueueNow() {
    var ctx = engine();
    if (!ctx) return;
    if (els.syncBtn) els.syncBtn.disabled = true;
    return ctx.Fiscal.sync
      .processQueue(ctx.db, ctx.cfg.sync || {})
      .then(function (r) {
        if (els.syncBtn) els.syncBtn.disabled = false;
        if (r && r.skipped) {
          toast(
            t(
              'fiscal.sync.noendpoint',
              'Sem endpoint de sincronização configurado (modo offline puro).'
            ),
            'info'
          );
        } else if (r && r.stoppedAt) {
          toast(t('fiscal.sync.stopped', 'Sincronização parada em') + ' ' + r.stoppedAt, 'error');
        } else {
          toast(
            t('fiscal.sync.done', 'Sincronização concluída') +
              ' (' +
              ((r && r.processed) || 0) +
              ')',
            'success'
          );
        }
        return refresh();
      })
      .catch(function (e) {
        if (els.syncBtn) els.syncBtn.disabled = false;
        toast(t('fiscal.sync.stopped', 'Sincronização parada') + ': ' + (e && e.message), 'error');
      });
  }

  function signPendingNow() {
    var ctx = engine();
    if (!ctx) return;
    if (els.signBtn) els.signBtn.disabled = true;
    return ctx.Fiscal.store
      .signPendingDocs(ctx.db)
      .then(function (n) {
        if (els.signBtn) els.signBtn.disabled = false;
        toast(t('fiscal.sign.done', 'Assinaturas completas') + ' (' + n + ')', 'success');
        return refresh();
      })
      .catch(function (e) {
        if (els.signBtn) els.signBtn.disabled = false;
        toast(t('fiscal.sign.none', 'Nada a assinar') + (e ? ': ' + e.message : ''), 'info');
      });
  }

  function exportSaftNow() {
    var ctx = engine();
    if (!ctx) return;
    var Saft = ctx.Fiscal.saft;
    if (!Saft || !Saft.exportPeriod) {
      toast(t('fiscal.saft.nonif', 'NIF da empresa não configurado'), 'error');
      return;
    }
    if (els.saftBtn) els.saftBtn.disabled = true;
    return Saft.exportPeriod(ctx.db, { fiscalYear: state.year })
      .then(function (out) {
        if (els.saftBtn) els.saftBtn.disabled = false;
        return Saft.downloadXml(out.xml, out.filename).then(function () {
          toast(t('fiscal.saft.ok', 'SAF-T exportado') + ' (' + out.docCount + ')', 'success');
        });
      })
      .catch(function (e) {
        if (els.saftBtn) els.saftBtn.disabled = false;
        var msg = (e && e.message) || '';
        if (/NIF/i.test(msg)) {
          toast(t('fiscal.saft.nonif', 'NIF da empresa não configurado'), 'error');
        } else {
          toast(t('fiscal.saft.ok', 'SAF-T exportado') + ' — falhou: ' + msg, 'error');
        }
      });
  }

  var api = {
    init: init,
    onShow: onShow,
    refresh: refresh,
    // helpers expostos p/ testes de cobertura
    _fmtDateTime: fmtDateTime,
    _sigBadgeKey: sigBadgeKey,
    _buildFiscalDocText: buildFiscalDocText,
    _state: state,
  };
  root.FiscalUI = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
