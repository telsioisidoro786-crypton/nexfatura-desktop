/**
 * products.js — Mini-PDV Offline
 * Gestão de Produtos: metric cards, product list with inline express stock
 * adjustment, and an add/edit modal.
 */
(function (window) {
  'use strict';

  var Products = {};
  var els = {};
  var allProducts = [];
  var allCategories = [];
  var editingProductId = null; // null = creating new
  var html5QrCode = null; // Para o scanner no formulário
  var scannerFlashOn = false; // Estado da lanterna
  var restockOnly = false; // v4 — filtro "só produtos para reposição"
  // Virtual list instance (replaces productsPager)
  var productsVirtualList = null;

  Products.init = function () {
    cacheEls();
    bindEvents();
    // v1.10 (F2) — fechar modal de histórico
    var historyCloseBtn = document.getElementById('product-history-close-btn');
    if (historyCloseBtn) {
      historyCloseBtn.addEventListener('click', function () {
        var modal = document.getElementById('product-history-modal');
        if (modal) modal.classList.add('hidden');
      });
    }
    // v1.11 (Q2) — renomear categoria selecionada
    var renameCategoryBtn = document.getElementById('product-rename-category-btn');
    if (renameCategoryBtn) {
      renameCategoryBtn.addEventListener('click', function () {
        var oldName = els.fieldCategory ? els.fieldCategory.value : '';
        if (!oldName) {
          App.toast(App.t('products.category.select_to_rename'), 'error');
          return;
        }
        renameCategory(oldName);
      });
    }
    // Retornar promise do refresh para que boot() possa aguardar
    return refresh().catch(function (err) {
      console.error('[Products] Erro no init/refresh:', err);
      App.toast(App.t('products.load_error'), 'error');
    });
  };

  Products.onShow = function () {
    console.log('[Products] onShow() chamado');
    refresh().catch(function (err) {
      console.error('[Products] ERRO no onShow():', err);
    });
  };

  function cacheEls() {
    els.totalCount = document.getElementById('products-total-count');
    els.alertCount = document.getElementById('products-alert-count');
    els.searchInput = document.getElementById('products-search-input');
    els.list = document.getElementById('products-list');
    els.emptyState = document.getElementById('products-empty-state');
    els.addBtn = document.getElementById('products-add-btn');
    // v4 — botão de filtro "só reposição" (stock <= mínimo)
    els.restockBtn = document.getElementById('products-restock-btn');

    els.modal = document.getElementById('product-modal');
    els.modalTitle = document.getElementById('product-modal-title');
    els.form = document.getElementById('product-form');
    els.fieldName = document.getElementById('product-field-name');
    els.fieldBarcode = document.getElementById('product-field-barcode');
    els.fieldGenerateBarcode = document.getElementById('product-generate-barcode-btn');
    els.fieldScanBarcode = document.getElementById('product-scan-barcode-btn');
    els.fieldCategory = document.getElementById('product-field-category');
    els.fieldNewCategory = document.getElementById('product-field-new-category');
    els.fieldPrice = document.getElementById('product-field-price');
    els.fieldStock = document.getElementById('product-field-stock');
    els.fieldMinStock = document.getElementById('product-field-minstock');
    els.modalCloseBtn = document.getElementById('product-modal-close-btn');
    els.modalDeleteBtn = document.getElementById('product-modal-delete-btn');
    els.barcodePreview = document.getElementById('product-barcode-preview');
    els.printLabelBtn = document.getElementById('product-print-label-btn');

    // Scanner UI específico para produtos
    els.scannerModal = document.getElementById('product-scanner-modal');
    els.scannerRegion = document.getElementById('product-scanner-region');
    els.scannerCloseBtn = document.getElementById('product-scanner-close-btn');
    els.scannerPhotoBtn = document.getElementById('product-scanner-photo-btn');
    els.scannerFlashBtn = document.getElementById('product-scanner-flash-btn');
    els.scannerFile = document.getElementById('product-scanner-file');
  }

  function bindEvents() {
    // v1.26 — event delegation para a lista VIRTUAL: createVirtualList usa
    // innerHTML, por isso os listeners ligados em renderProductRow são
    // descartados. Delegamos no container pela ação + data-product-id.
    if (els.list) {
      els.list.addEventListener('click', function (e) {
        var btn = e.target.closest('[data-action]');
        if (!btn || !els.list.contains(btn)) return;
        var acao = btn.getAttribute('data-action');
        var id = Number(btn.getAttribute('data-product-id'));
        if (!id) return;
        e.stopPropagation();
        if (acao === 'inc') adjustStock(id, 1);
        else if (acao === 'dec') adjustStock(id, -1);
        else if (acao === 'history') showProductHistory(id);
        else if (acao === 'label') {
          var p = allProductsCache.find(function (x) { return x.id === id; });
          if (p) openLabelQtyModal(p);
        }
      });
    }

    if (els.searchInput) els.searchInput.addEventListener('input', renderList);
    if (els.addBtn)
      els.addBtn.addEventListener('click', function () {
        openModal(null);
      });
    // v4 — alternar o filtro de reposição
    if (els.restockBtn) {
      els.restockBtn.addEventListener('click', function () {
        restockOnly = !restockOnly;
        els.restockBtn.classList.toggle('btn-active', restockOnly);
        renderList();
      });
    }
    if (els.modalCloseBtn) els.modalCloseBtn.addEventListener('click', closeModal);
    if (els.modal)
      els.modal.addEventListener('click', function (e) {
        if (e.target === els.modal) closeModal();
      });
    if (els.form) els.form.addEventListener('submit', onSubmitForm);
    if (els.fieldGenerateBarcode)
      els.fieldGenerateBarcode.addEventListener('click', function () {
        // v1.5 — geração à prova de colisão (consulta a base antes de preencher)
        window.generateUniqueBarcode().then(function (code) {
          if (els.fieldBarcode) els.fieldBarcode.value = code;
          renderBarcodePreview();
        });
      });
    if (els.fieldScanBarcode)
      els.fieldScanBarcode.addEventListener('click', function () {
        openProductScanner(function (scannedCode) {
          if (els.fieldBarcode) els.fieldBarcode.value = scannedCode;
          renderBarcodePreview();
          App.toast(App.t('products.barcode.scanned_success'), 'success');
        });
      });
    if (els.fieldBarcode) els.fieldBarcode.addEventListener('input', renderBarcodePreview);
    if (els.printLabelBtn) els.printLabelBtn.addEventListener('click', onPrintLabel);
    if (els.modalDeleteBtn) els.modalDeleteBtn.addEventListener('click', onDeleteProduct);

    // Eventos do scanner de produtos
    if (els.scannerCloseBtn) {
      els.scannerCloseBtn.addEventListener('click', closeProductScanner);
    }
    if (els.scannerModal) {
      els.scannerModal.addEventListener('click', function (e) {
        if (e.target === els.scannerModal) closeProductScanner();
      });
    }
    if (els.scannerPhotoBtn) {
      els.scannerPhotoBtn.addEventListener('click', function () {
        if (els.scannerFile) els.scannerFile.click();
      });
    }
    if (els.scannerFlashBtn) {
      els.scannerFlashBtn.addEventListener('click', toggleFlash);
    }
    if (els.scannerFile) {
      els.scannerFile.addEventListener('change', function (e) {
        var file = e.target.files && e.target.files[0];
        if (!file) return;
        closeProductScanner().then(function () {
          readBarcodeWithZxing(file, function (scannedCode) {
            els.fieldBarcode.value = scannedCode;
            renderBarcodePreview();
            App.toast(App.t('products.barcode.read_success'), 'success');
          });
        });
        els.scannerFile.value = '';
      });
    }
  }

  function refresh() {
    console.log('[Products] refresh() iniciado');
    return Promise.all([
      window.db.products.orderBy('name').toArray(),
      window.db.categories.orderBy('name').toArray(),
    ])
      .then(function (results) {
        console.log(
          '[Products] Dados carregados:',
          results[0].length,
          'produtos,',
          results[1].length,
          'categorias'
        );
        allProducts = results[0];
        allCategories = results[1];
        renderMetrics();
        renderCategorySelect();
        renderList();
      })
      .catch(function (err) {
        console.error('[Products] ERRO no refresh():', err);
        App.toast(App.t('products.load_error') || 'Erro ao carregar produtos', 'error');
        // Renderizar estado vazio para não quebrar a UI
        allProducts = [];
        allCategories = [];
        renderMetrics();
        renderCategorySelect();
        renderList();
      });
  }

  function renderMetrics() {
    if (!els.totalCount || !els.alertCount) {
      console.warn('[Products] Elementos de métricas não encontrados no DOM');
      return;
    }
    els.totalCount.textContent = allProducts.length;
    var alerts = allProducts.filter(function (p) {
      // v1.14 — limiar efetivo: 0/undefined usa o padrão global de Definições
      return (
        p.stockQuantity <=
        (App.effectiveMinStock ? App.effectiveMinStock(p) : p.minStockThreshold || 0)
      );
    }).length;
    els.alertCount.textContent = alerts;
  }

  function renderCategorySelect() {
    var current = els.fieldCategory.value;
    els.fieldCategory.innerHTML = '<option value="">— Nova categoria abaixo —</option>';
    allCategories.forEach(function (c) {
      var opt = document.createElement('option');
      opt.value = c.name;
      opt.textContent = c.name;
      els.fieldCategory.appendChild(opt);
    });
    if (current) els.fieldCategory.value = current;
  }

  function renderList() {
    if (!els.list) {
      console.warn('[Products] Elemento lista (products-list) não encontrado no DOM');
      return;
    }
    if (!els.emptyState) {
      console.warn('[Products] Elemento emptyState não encontrado no DOM');
    }
    if (!els.searchInput) {
      console.warn('[Products] Elemento searchInput não encontrado no DOM');
    }

    var query = els.searchInput ? els.searchInput.value.trim().toLowerCase() : '';
    var filtered = allProducts.filter(function (p) {
      // v4 — filtro "só reposição": apenas produtos no limiar de stock mínimo.
      if (
        restockOnly &&
        p.stockQuantity >
          (App.effectiveMinStock ? App.effectiveMinStock(p) : p.minStockThreshold || 0)
      )
        return false;
      if (!query) return true;
      return (
        (p.name + ' ' + (p.barcode || '') + ' ' + p.category).toLowerCase().indexOf(query) !== -1
      );
    });

    console.log(
      '[Products] renderList:',
      filtered.length,
      'produtos filtrados de',
      allProducts.length,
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
    if (!productsVirtualList) {
      productsVirtualList = window.App.createVirtualList(els.list, filtered, renderProductRow, {
        itemHeight: 88, // linha: stepper 32 + ferramentas 26 + gap 5 + padding 20 + borda
      });
    } else {
      productsVirtualList.update(filtered);
    }
  }

  // v1.7 — ajuste ±1 atómico: get→cálculo→update dentro de transação rw.
  // Antes corria fora de tx: dois toques rápidos liam o mesmo stock e um dos
  // ajustes perdia-se silenciosamente (lost update). O IndexedDB serializa as
  // duas transações — cada delta é aplicado sobre o valor fresco da BD.
  function adjustStock(productId, delta) {
    window.db
      .transaction('rw', window.db.products, window.db.stockMovements, function () {
        return window.db.products.get(productId).then(function (product) {
          if (!product) return;
          var newStock = product.stockQuantity + delta;
          if (newStock < 0) newStock = 0;
          // v1.10 (F2) — trilha: o delta REAL aplicado pode diferir do pedido
          // (clamp a zero); registra o que aconteceu, não a intenção.
          var applied = newStock - product.stockQuantity;
          var trail = App.buildStockMovement(productId, 'adjust', applied, newStock, {
            userName: operatorName(),
          });
          var trailPromise = trail
            ? window.db.stockMovements.add(trail)
            : Promise.resolve(null);
          return trailPromise.then(function () {
            return window.db.products.update(productId, {
              stockQuantity: newStock,
              updatedAt: new Date().toISOString(),
            });
          });
        });
      })
      .then(refresh)
      .then(function () {
        if (window.App.refreshStockAlert) window.App.refreshStockAlert(false);
      })
      .catch(function (err) {
        console.error(err);
        App.toast(App.t('products.stock.adjust_error'), 'error');
      });
  }

  var escapeHtml = window.App.escapeHtml; // centralizado em app.js

  /** v1.10 (F2) — quem fez a mutação, para a trilha de inventário. */
  function operatorName() {
    return window.App && window.App.state.currentUser
      ? window.App.state.currentUser.username
      : null;
  }

  // ================================================================
  // SCANNER PARA O FORMULÁRIO DE PRODUTOS
  // ================================================================

  function openProductScanner(onSuccessCallback) {
    // Usa a função de permissão do App
    App.startScannerWithPermission(
      function () {
        // Permissão concedida - executar o scanner
        executeProductScanner(onSuccessCallback);
      },
      function () {
        // Permissão negada
        App.toast(App.t('products.scanner.permission_denied'), 'error');
      }
    );
  }

  function executeProductScanner(onSuccessCallback) {
    // Verifica se está em um dispositivo móvel
    var isMobile = /Android|iPhone|iPad|iPod|BlackBerry|Opera Mini|IEMobile/i.test(
      navigator.userAgent
    );

    // Verifica se o plugin nativo está realmente disponível
    var hasNativePlugin =
      window.cordova &&
      cordova.plugins &&
      cordova.plugins.barcodeScanner &&
      typeof cordova.plugins.barcodeScanner.scan === 'function';

    // A) Usa plugin nativo APENAS em dispositivo móvel COM plugin disponível
    if (isMobile && hasNativePlugin) {
      console.log('Usando scanner nativo no formulário de produtos');
      cordova.plugins.barcodeScanner.scan(
        function (result) {
          if (!result.cancelled && result.text) {
            onSuccessCallback(result.text);
          }
        },
        function (error) {
          console.error('Erro no Scanner Cordova:', error);
          App.toast(App.t('products.scanner.native_error'), 'error');
          startProductHtml5Scanner(onSuccessCallback);
        },
        {
          prompt: 'Posicione o código de barras no centro',
          formats:
            'EAN_13,EAN_8,CODE_128,QR_CODE,UPC_A,UPC_E,CODE_39,ITF,CODABAR,CODE_93,DATA_MATRIX,PDF_417',
          orientation: 'portrait',
          preferFrontCamera: false,
          showFlipCameraButton: true,
          showTorchButton: true,
        }
      );
      return;
    }

    // B) Fallback: HTML5/QrCode ou ZXing
    console.log('Usando scanner alternativo no formulário de produtos');
    startProductHtml5Scanner(onSuccessCallback);
  }

  // ================================================================
  // startProductHtml5Scanner - COM CARREGAMENTO DINÂMICO
  // ================================================================

  function startProductHtml5Scanner(onSuccessCallback) {
    if (typeof window.Html5Qrcode !== 'undefined') {
      console.log('Html5Qrcode disponível');
      startHtml5QrScanner(onSuccessCallback);
      return;
    }

    console.warn('Html5Qrcode não encontrado. Tentando carregar de js/...');

    var script = document.createElement('script');
    script.src = 'js/html5-qrcode.min.js';
    script.onload = function () {
      console.log('Html5Qrcode carregado dinamicamente de js/');
      if (typeof window.Html5Qrcode !== 'undefined') {
        startHtml5QrScanner(onSuccessCallback);
      } else {
        fallbackToZxing(onSuccessCallback);
      }
    };
    script.onerror = function () {
      console.error('Falha ao carregar Html5Qrcode de js/');
      tryLoadHtml5QrFromVendor(onSuccessCallback);
    };
    document.head.appendChild(script);
  }

  function tryLoadHtml5QrFromVendor(onSuccessCallback) {
    console.warn('Tentando carregar de js/vendor/...');
    var script = document.createElement('script');
    script.src = 'js/vendor/html5-qrcode.min.js';
    script.onload = function () {
      console.log('Html5Qrcode carregado de js/vendor/');
      if (typeof window.Html5Qrcode !== 'undefined') {
        startHtml5QrScanner(onSuccessCallback);
      } else {
        fallbackToZxing(onSuccessCallback);
      }
    };
    script.onerror = function () {
      console.error('Falha ao carregar Html5Qrcode de ambos os caminhos');
      fallbackToZxing(onSuccessCallback);
    };
    document.head.appendChild(script);
  }

  // ================================================================
  // FALLBACK: Usar ZXing com foto
  // ================================================================

  function fallbackToZxing(onSuccessCallback) {
    if (typeof window.ZXing !== 'undefined') {
      console.log('Usando ZXing como fallback');
      App.toast(App.t('products.scanner.select_photo'), 'info');
      if (els.scannerFile) {
        els.scannerFile.click();
      } else {
        App.toast(App.t('products.scanner.file_unavailable'), 'error');
      }
      return;
    }

    App.toast(App.t('products.scanner.unavailable'), 'error');
  }

  // ================================================================
  // LEITURA DE CÓDIGO COM ZXing
  // ================================================================

  function readBarcodeWithZxing(file, onSuccessCallback) {
    if (typeof window.ZXing === 'undefined') {
      App.toast(App.t('products.scanner.library_unavailable'), 'error');
      return;
    }

    App.toast(App.t('products.scanner.processing'), 'info');

    var reader = new FileReader();
    reader.onload = function (evt) {
      var img = new Image();
      img.onload = function () {
        try {
          var codeReader = new window.ZXing.BrowserMultiFormatReader();
          codeReader
            .decodeFromImageElement(img)
            .then(function (result) {
              var scannedCode = result.getText();
              onSuccessCallback(scannedCode);
              App.toast(App.t('products.barcode.read_success'), 'success');
            })
            .catch(function () {
              App.toast(App.t('products.scanner.no_code_recognized'), 'error');
            });
        } catch (err) {
          console.error('Erro ao processar imagem:', err);
          App.toast(App.t('products.scanner.image_error'), 'error');
        }
      };
      img.src = evt.target.result;
    };
    reader.readAsDataURL(file);
  }

  // ================================================================
  // LANTERNA (FLASH)
  // ================================================================

  function toggleFlash() {
    if (!html5QrCode) {
      App.toast(App.t('products.scanner.not_started'), 'error');
      return;
    }

    scannerFlashOn = !scannerFlashOn;

    try {
      if (html5QrCode.torch) {
        html5QrCode.torch(scannerFlashOn);
      } else {
        var track = html5QrCode.getRunningTrack();
        if (track && track.applyConstraints) {
          track
            .applyConstraints({
              advanced: [{ torch: scannerFlashOn }],
            })
            .catch(function () {});
        }
      }
      updateFlashButton();
    } catch (e) {
      console.warn('Flash não suportado:', e);
      App.toast(App.t('products.scanner.flash_unavailable'), 'error');
      scannerFlashOn = false;
      updateFlashButton();
    }
  }

  function updateFlashButton() {
    if (els.scannerFlashBtn) {
      els.scannerFlashBtn.textContent = scannerFlashOn ? 'Lanterna ligada' : 'Lanterna desligada';
      els.scannerFlashBtn.classList.toggle('btn-active', scannerFlashOn);
    }
  }

  // ================================================================
  // startHtml5QrScanner - Com SUPORTE UNIVERSAL (Angola)
  // ================================================================

  function startHtml5QrScanner(onSuccessCallback) {
    if (!els.scannerModal) {
      App.toast(App.t('products.scanner.modal_not_found'), 'error');
      return;
    }

    var regionElement = document.getElementById('product-scanner-region');
    if (!regionElement) {
      App.toast(App.t('products.scanner.camera_not_found'), 'error');
      return;
    }

    els.scannerModal.classList.remove('hidden');
    requestAnimationFrame(function () {
      els.scannerModal.classList.add('modal-visible');
    });

    try {
      if (!html5QrCode) {
        html5QrCode = new window.Html5Qrcode('product-scanner-region');
      }

      var config = {
        fps: 20,
        qrbox: { width: 320, height: 180 },
      };

      // ============================================================
      // SUPORTE UNIVERSAL - TODOS OS FORMATOS USADOS EM ANGOLA
      // ============================================================
      if (window.Html5QrcodeSupportedFormats) {
        var F = window.Html5QrcodeSupportedFormats;
        config.formatsToSupport = [
          // Retalho e Ponto de Venda (Angola)
          F.EAN_13, // Principal formato em Angola (prefixo 606)
          F.EAN_8, // Produtos com embalagens pequenas
          F.UPC_A, // Produtos importados da América do Norte
          F.UPC_E, // Versão compacta do UPC

          // Logística e Armazenamento (Angola)
          F.CODE_128, // GS1-128, gestão de inventário
          F.ITF, // ITF-14 para caixas de cartão

          // Padrões Industriais Gerais
          F.CODE_39, // Controlo de stock e ativos
          F.CODE_93, // Aplicações industriais
          F.CODABAR, // Bibliotecas, correios

          // Códigos 2D (Pagamentos e Faturação em Angola)
          F.QR_CODE, // Pagamentos Multicaixa Express, faturas AGT
          F.DATA_MATRIX, // Indústria farmacêutica, componentes
          F.PDF_417, // Documentos, cartões de identidade

          // Outros formatos
          F.RSS_14, // GS1 DataBar (produtos frescos)
          F.RSS_EXPANDED, // GS1 DataBar Expanded
        ];
        console.log('Formatos suportados (Angola):', config.formatsToSupport.length);
      }

      html5QrCode
        .start(
          { facingMode: 'environment' },
          config,
          function (decodedText) {
            console.log('CÓDIGO LIDO COM SUCESSO:', decodedText);

            try {
              if (navigator.vibrate) navigator.vibrate(50);
            } catch (e) {}

            // Feedback sonoro (beep)
            try {
              var ctx = new (window.AudioContext || window.webkitAudioContext)();
              var osc = ctx.createOscillator();
              var gain = ctx.createGain();
              osc.type = 'sine';
              osc.frequency.value = 1200;
              gain.gain.value = 0.1;
              osc.connect(gain);
              gain.connect(ctx.destination);
              osc.start();
              setTimeout(function () {
                osc.stop();
                ctx.close();
              }, 100);
            } catch (e) {}

            closeProductScanner()
              .then(function () {
                onSuccessCallback(decodedText);
              })
              .catch(function () {
                onSuccessCallback(decodedText);
              });
          },
          function (errorMessage) {
            console.debug('Frame error (ignorado):', errorMessage);
          }
        )
        .then(function () {
          console.log('Scanner HTML5 iniciado com sucesso.');
          scannerFlashOn = false;
          updateFlashButton();
          App.toast(App.t('products.scanner.aim_barcode'), 'info');
        })
        .catch(function (err) {
          console.warn('Câmara ao vivo indisponível:', err);
          closeProductScanner();
          App.toast(App.t('products.scanner.camera_unavailable'), 'error');
          if (els.scannerFile) els.scannerFile.click();
        });
    } catch (err) {
      console.error('Erro ao iniciar scanner:', err);
      closeProductScanner();
      App.toast(App.t('products.scanner.start_error'), 'error');
      if (els.scannerFile) els.scannerFile.click();
    }
  }

  // ================================================================
  // closeProductScanner - Fecha o scanner
  // ================================================================

  function closeProductScanner() {
    return new Promise(function (resolve) {
      if (scannerFlashOn) {
        scannerFlashOn = false;
        updateFlashButton();
      }

      if (html5QrCode) {
        html5QrCode
          .stop()
          .then(function () {
            html5QrCode.clear();
            hideScannerModal();
            resolve();
          })
          .catch(function () {
            try {
              html5QrCode.clear();
            } catch (e) {}
            hideScannerModal();
            resolve();
          });
      } else {
        hideScannerModal();
        resolve();
      }
    });
  }

  function hideScannerModal() {
    if (els.scannerModal) {
      els.scannerModal.classList.remove('modal-visible');
      setTimeout(function () {
        els.scannerModal.classList.add('hidden');
      }, 250);
    }
  }

  // ================================================================
  // FIM DO SCANNER
  // ================================================================

  // -----------------------------------------------------------------------
  // Add / Edit modal
  // -----------------------------------------------------------------------
  // v1.7 — stock que o produto tinha QUANDO o formulário abriu. O submit não
  // grava mais o valor absoluto do campo: aplica o DELTA sobre o stock fresco
  // da BD dentro de uma transação. Sem isto, vendas ocorridas com o modal
  // aberto eram esmagadas pelo número velho (lost update clássico).
  var editingOriginalStock = 0;

  function openModal(product) {
    editingProductId = product ? product.id : null;
    editingOriginalStock = product ? Number(product.stockQuantity) || 0 : 0;
    els.modalTitle.textContent = product ? 'Editar Produto' : 'Novo Produto';
    els.modalDeleteBtn.classList.toggle('hidden', !product);

    els.fieldName.value = product ? product.name : '';
    if (product) {
      els.fieldBarcode.value = product.barcode;
    } else {
      // v1.5 — geração à prova de colisão; preview atualizado quando chegar o código
      // v1.7 — com rede de segurança: falha da verificação não deixa o campo vazio
      window
        .generateUniqueBarcode()
        .then(function (code) {
          els.fieldBarcode.value = code;
          renderBarcodePreview();
        })
        .catch(function () {
          els.fieldBarcode.value = window.generateBarcode();
          renderBarcodePreview();
        });
    }
    renderCategorySelect();
    els.fieldCategory.value = product ? product.category : '';
    els.fieldNewCategory.value = '';
    els.fieldPrice.value = product ? product.price : '';
    els.fieldStock.value = product ? product.stockQuantity : 0;
    els.fieldMinStock.value = product ? product.minStockThreshold || 0 : 5;
    renderBarcodePreview();

    els.modal.classList.remove('hidden');
    requestAnimationFrame(function () {
      els.modal.classList.add('modal-visible');
    });
  }

  function closeModal() {
    if (html5QrCode) {
      closeProductScanner();
    }
    els.modal.classList.remove('modal-visible');
    setTimeout(function () {
      els.modal.classList.add('hidden');
    }, 200);
    editingProductId = null;
  }

  function onSubmitForm(e) {
    e.preventDefault();

    var name = els.fieldName.value.trim();
    var barcode = els.fieldBarcode.value.trim();
    var category = (els.fieldNewCategory.value.trim() || els.fieldCategory.value || '').trim();
    var price = App.parseCurrencyInput(els.fieldPrice.value);
    var stock = parseInt(els.fieldStock.value, 10);
    var minStock = parseInt(els.fieldMinStock.value, 10);

    if (!name) {
      App.toast(App.t('products.field.name_required'), 'error');
      return;
    }
    if (!barcode) {
      App.toast(App.t('products.field.barcode_required'), 'error');
      return;
    }
    if (!category) {
      App.toast(App.t('products.field.category_required'), 'error');
      return;
    }
    if (isNaN(price) || price < 0) {
      App.toast(App.t('products.field.price_invalid'), 'error');
      return;
    }
    if (isNaN(stock) || stock < 0) stock = 0;
    if (isNaN(minStock) || minStock < 0) minStock = 0;

    ensureCategory(category)
      .then(function () {
        return checkBarcodeUnique(barcode);
      })
      .then(function (isUnique) {
        if (!isUnique) throw new Error('DUPLICATE_BARCODE');
        var payload = {
          name: name,
          barcode: barcode,
          category: category,
          price: price,
          minStockThreshold: minStock,
          updatedAt: new Date().toISOString(),
        };
        if (editingProductId != null) {
          // v1.7 — o stock do formulário é um DELTA sobre o valor que existia
          // ao abrir o modal, aplicado dentro de tx sobre o stock ATUAL da BD:
          // vendas/ajustes entretanto ocorridos nunca são pisados.
          var delta = stock - editingOriginalStock;
          return window.db.transaction(
            'rw',
            window.db.products,
            window.db.stockMovements,
            function () {
              return window.db.products.get(editingProductId).then(function (fresh) {
                if (!fresh)
                  throw new Error('Este produto já não existe — foi eliminado por outro ecrã.');
                var appliedStock = Math.max(0, (Number(fresh.stockQuantity) || 0) + delta);
                payload.stockQuantity = appliedStock;
                // v1.10 (F2) — trilha: editar o campo stock também é mutação
                // (só registra quando o saldo realmente muda).
                var appliedDelta = appliedStock - fresh.stockQuantity;
                var trail = App.buildStockMovement(
                  editingProductId,
                  'edit',
                  appliedDelta,
                  appliedStock,
                  {
                    userName: operatorName(),
                  }
                );
                if (trail) window.db.stockMovements.add(trail);
                return window.db.products.update(editingProductId, payload).then(function () {
                  return { wasEdit: true, stock: appliedStock, drifted: appliedStock !== stock };
                });
              });
            }
          );
        } else {
          payload.stockQuantity = stock;
          payload.createdAt = new Date().toISOString();
          return window.db.products.add(payload).then(function (newId) {
            // v1.10 (F2) — trilha: entrada inicial do produto novo.
            var trail = App.buildStockMovement(
              newId,
              'initial',
              Number(stock) || 0,
              Number(stock) || 0,
              {
                userName: operatorName(),
              }
            );
            var record = trail ? window.db.stockMovements.add(trail) : Promise.resolve();
            return record.then(function () {
              return { wasEdit: false, stock: stock, drifted: false };
            });
          });
        }
      })
      .then(function (result) {
        App.toast(
          result.wasEdit ? App.t('products.updated') : App.t('products.created'),
          'success'
        );
        // v1.7 — transparência: se vendas entretanto alteraram o stock, diz
        // ao operador qual o stock real gravado em vez de surpreender depois.
        if (result.wasEdit && result.drifted) {
          App.toast(App.tf('products.stock.drift_note', result.stock), 'info');
        }
        closeModal();
        refresh();
      })
      .catch(function (err) {
        if (err && err.message === 'DUPLICATE_BARCODE') {
          App.toast(App.t('products.barcode.duplicate'), 'error');
        } else if (
          err &&
          (err.name === 'ConstraintError' || (err.inner && err.inner.name === 'ConstraintError'))
        ) {
          // v1.7 — corrida no índice único &barcode (verificação fora da tx)
          App.toast(App.t('products.barcode.duplicate'), 'error');
        } else {
          console.error(err);
          App.toast(err && err.message ? err.message : App.t('products.save_error'), 'error');
        }
      });
  }

  function checkBarcodeUnique(barcode) {
    return window.db.products
      .where('barcode')
      .equals(barcode)
      .first()
      .then(function (existing) {
        if (!existing) return true;
        return editingProductId != null && existing.id === editingProductId;
      });
  }

  // -----------------------------------------------------------------------
  // Pré-visualização e impressão de etiqueta (código de barras via JsBarcode)
  // -----------------------------------------------------------------------
  function renderBarcodePreview() {
    var code = els.fieldBarcode.value.trim();
    if (!code || typeof window.JsBarcode === 'undefined') {
      els.barcodePreview.innerHTML = '';
      return;
    }
    try {
      window.JsBarcode(els.barcodePreview, code, {
        format: 'CODE128',
        width: 2,
        height: 50,
        fontSize: 13,
        margin: 6,
        displayValue: true,
      });
    } catch (err) {
      els.barcodePreview.innerHTML = '';
    }
  }

  function onPrintLabel() {
    var name = els.fieldName.value.trim();
    var code = els.fieldBarcode.value.trim();
    var price = App.parseCurrencyInput(els.fieldPrice.value);
    if (!code) {
      App.toast(App.t('products.field.barcode_required'), 'error');
      return;
    }
    if (typeof window.JsBarcode === 'undefined') {
      App.toast(App.t('products.barcode.library_unavailable'), 'error');
      return;
    }
    // v4 — pergunta a quantidade de etiquetas antes de imprimir.
    openLabelQtyModal({ name: name || 'Produto', price: price, barcode: code });
  }

  // -----------------------------------------------------------------------
  // v4 — Impressão de etiquetas em série (quantidade escolhida)
  // -----------------------------------------------------------------------
  function openLabelQtyModal(product) {
    if (typeof window.JsBarcode === 'undefined') {
      App.toast(App.t('products.barcode.library_unavailable'), 'error');
      return;
    }
    var overlay = document.createElement('div');
    overlay.className = 'modal-overlay';
    overlay.innerHTML =
      '<div class="modal-box">' +
      '<div class="modal-box-header"><h2>Imprimir Etiquetas</h2></div>' +
      '<p class="card-subtitle">' +
      escapeHtml(product.name) +
      (product.price ? ' · ' + App.formatKz(product.price) : '') +
      '</p>' +
      '<label class="field-label">Quantidade de etiquetas</label>' +
      '<input id="product-label-qty" type="number" min="1" max="100" value="6" class="input-field">' +
      '<button type="button" class="btn btn-primary btn-block btn-lg" data-action="print">Imprimir</button>' +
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
    overlay.querySelector('[data-action="print"]').addEventListener('click', function () {
      var qty = parseInt(overlay.querySelector('#product-label-qty').value, 10);
      if (isNaN(qty) || qty < 1) qty = 1;
      if (qty > 100) qty = 100;
      close();
      printLabelsForProduct(product, qty);
    });
    setTimeout(function () {
      var input = overlay.querySelector('#product-label-qty');
      try {
        input.focus();
        input.select();
      } catch (e) {}
    }, 250);
  }

  /** Gera o código de barras (canvas → PNG) e imprime `count` etiquetas em
   *  série na impressora padrão (ou via impressão do sistema). */
  function printLabelsForProduct(product, count) {
    var canvas = document.createElement('canvas');
    try {
      window.JsBarcode(canvas, product.barcode, {
        format: 'CODE128',
        width: 2,
        height: 60,
        fontSize: 14,
        margin: 8,
        displayValue: true,
      });
    } catch (err) {
      App.toast(App.t('products.label.generate_error'), 'error');
      return;
    }
    var barcodeDataUrl = canvas.toDataURL('image/png');
    var labelText =
      (product.name || 'Produto') + (product.price ? '\n' + App.formatKz(product.price) : '');

    window
      .getSettings()
      .then(function (settings) {
        var printerPromise = settings.defaultPrinterId
          ? window.db.printers.get(settings.defaultPrinterId)
          : Promise.resolve(null);
        return printerPromise.then(function (printer) {
          App.toast(
            App.tf(
              'products.label.printing',
              count,
              count > 1 ? 's' : '',
              printer ? ' ' + printer.name : ' (sistema)'
            ),
            'info'
          );
          // v1.7 — a fila da impressora serializa os trabalhos; aqui contamos
          // sucesso/falha por etiqueta: antes, se a k.ª falhasse, abortávamos
          // sem dizer quantas saíram e a loja não sabia o que refazer.
          var sent = 0;
          var failed = 0;
          var jobs = [];
          for (var i = 0; i < count; i++) {
            jobs.push(
              window.Printer.print(printer, labelText, {
                logoDataUrl: barcodeDataUrl,
                paperWidth: settings.paperWidth,
              })
                .then(function () {
                  sent += 1;
                })
                .catch(function () {
                  failed += 1;
                })
            );
          }
          return Promise.all(jobs).then(function () {
            if (failed > 0) {
              App.toast(
                sent > 0
                  ? App.tf('products.label.partial_success', sent, count, failed)
                  : App.t('products.label.none_printed'),
                sent > 0 ? 'info' : 'error'
              );
              return;
            }
            App.toast(
              App.tf('products.label.sent', count, count > 1 ? 's' : '', count > 1 ? '' : ''),
              'success'
            );
          });
        });
      })
      .catch(function (err) {
        console.error(err);
        App.toast(App.t('products.label.print_error'), 'error');
      });
  }

  function ensureCategory(name) {
    return window.db.categories
      .where('name')
      .equals(name)
      .first()
      .then(function (existing) {
        if (existing) return existing;
        return window.db.categories.add({ name: name });
      });
  }

  function onDeleteProduct() {
    if (!editingProductId) return;
    App.confirm(App.t('products.delete.confirm'), { dangerous: true, confirmText: 'Eliminar' })
      .then(function (ok) {
        if (!ok) return;
        return window.db.products.delete(editingProductId).then(function () {
          App.toast(App.t('products.delete.success'), 'success');
          closeModal();
          refresh();
        });
      })
      .catch(function (err) {
        console.error(err);
        App.toast(App.t('products.delete.error'), 'error');
      });
  }

  // v1.25 — reutilizado pelo ecrã de etiquetas em série.
  Products.printLabels = printLabelsForProduct;

  window.Products = Products;
  // -----------------------------------------------------------------------
  // v1.10 (F2) — Histórico de movimentos de stock do produto
  // -----------------------------------------------------------------------
  function showProductHistory(product) {
    // v1.26 — aceita objeto ou ID (event delegation da lista virtual).
    if (typeof product !== 'object') {
      product = allProductsCache.find(function (x) { return x.id === Number(product); });
      if (!product) return;
    }
    var modal = document.getElementById('product-history-modal');
    var list = document.getElementById('product-history-list');
    var empty = document.getElementById('product-history-empty');
    document.getElementById('product-history-title').textContent =
      'Histórico de Stock — ' + escapeHtml(product.name);

    list.innerHTML = '';
    empty.classList.add('hidden');
    modal.classList.remove('hidden');

    window.db.stockMovements
      .where('productId')
      .equals(product.id)
      .reverse()
      .sortBy('createdAt')
      .then(function (rows) {
        var items = rows.slice(0, 50); // trazemos as mais recentes
        if (!items.length) {
          empty.classList.remove('hidden');
          return;
        }

        list.innerHTML = items
          .map(function (m) {
            var sign = m.delta > 0 ? '+' : '';
            var cls = m.delta > 0 ? 'positive' : m.delta < 0 ? 'negative' : '';
            var typeLabel = App.STOCK_MOVEMENT_LABELS[m.type] || m.type;
            var refText = m.note ? ' · ' + escapeHtml(String(m.note)) : '';
            refText += m.refId ? ' #' + m.refId : '';
            return (
              '<div class="movement-row">' +
              '<div class="movement-row-header">' +
              '<span class="movement-row-type">' +
              typeLabel +
              refText +
              '</span>' +
              '<span class="movement-row-qty ' +
              cls +
              '">' +
              sign +
              m.delta +
              ' un.</span>' +
              '</div>' +
              '<div class="movement-row-meta">' +
              '<span>Saldo: ' +
              (Number(m.resultingStock) || 0) +
              '</span>' +
              '<span>' +
              formatTrailDate(m.createdAt) +
              (m.userName ? ' · ' + escapeHtml(m.userName) : '') +
              '</span>' +
              '</div>' +
              '</div>'
            );
          })
          .join('');
      })
      .catch(function (err) {
        console.error(err);
        App.toast(App.t('products.history.load_error'), 'error');
        modal.classList.add('hidden');
      });
  }

  function formatTrailDate(iso) {
    if (!iso) return '—';
    try {
      var d = new Date(iso);
      return (
        d.toLocaleDateString('pt-AO', { day: '2-digit', month: '2-digit', year: '2-digit' }) +
        ' ' +
        d.toLocaleTimeString('pt-AO', { hour: '2-digit', minute: '2-digit' })
      );
    } catch (e) {
      return iso;
    }
  }

  // -----------------------------------------------------------------------
  // v1.11 (Q2) — Renomear categoria
  // -----------------------------------------------------------------------
  function renameCategory(oldName) {
    var raw = window.prompt('Renomear categoria "' + oldName + '" para:', oldName);
    if (raw === null) return;
    var newName = raw.trim();
    if (!newName) {
      App.toast(App.t('products.category.name_empty'), 'error');
      return;
    }
    if (newName === oldName) return;
    // Verifica duplicado
    var exists = allCategories.some(function (c) {
      return c.name === newName;
    });
    if (exists) {
      App.toast(App.t('products.category.duplicate'), 'error');
      return;
    }
    // Conta produtos afetados antes de agir
    var affected = allProducts.filter(function (p) {
      return p.category === oldName;
    }).length;
    if (affected === 0) {
      // Só renomeia na tabela de categorias
      window.db.categories.where('name').equals(oldName).modify({ name: newName }).then(refresh);
      return;
    }
    App.confirm(App.tf('products.category.rename_confirm', oldName, newName, affected), {
      confirmText: App.t('products.category.rename_btn'),
    }).then(function (ok) {
      if (!ok) return;
      window.db
        .transaction('rw', window.db.categories, window.db.products, function () {
          return window.db.categories
            .where('name')
            .equals(oldName)
            .modify({ name: newName })
            .then(function () {
              return window.db.products
                .where('category')
                .equals(oldName)
                .modify({ category: newName });
            });
        })
        .then(refresh)
        .catch(function (err) {
          console.error(err);
          App.toast(App.t('products.category.rename_error'), 'error');
        });
    });
  }

  // Render function for virtual list items
  function renderProductRow(product) {
    var isLow = product.stockQuantity <= (product.minStockThreshold || 0);
    var row = document.createElement('div');
    row.className = 'product-row';
    row.innerHTML =
      // Tile neutro com inicial da categoria (fallback: nome) — âncora visual
      // de varrimento, estilo lista shadcn (sem cor fake, sem emoji)
      '<div class="product-row-tile" aria-hidden="true">' +
      escapeHtml((product.category || product.name || '?').charAt(0).toUpperCase()) +
      '</div>' +
      '<div class="product-row-main" data-action="edit">' +
      '<div class="product-row-name">' +
      escapeHtml(product.name) +
      (isLow ? ' <span class="tag-low">Stock baixo</span>' : '') +
      '</div>' +
      '<div class="product-row-meta">' +
      escapeHtml(product.category || 'Sem categoria') +
      (product.barcode
        ? ' · <span class="product-row-barcode">' + escapeHtml(product.barcode) + '</span>'
        : '') +
      '</div>' +
      // Preço em linha própria: é O dado do produto, em mono com peso
      '<div class="product-row-price">' +
      App.formatKz(product.price) +
      '</div>' +
      '</div>' +
      '<div class="product-row-side">' +
      '<div class="product-row-stock-controls">' +
      '<button type="button" class="qty-btn" data-action="dec" data-product-id="' + product.id + '" aria-label="Diminuir stock">−</button>' +
      '<span class="qty-value' +
      (isLow ? ' qty-value-low' : '') +
      '">' +
      product.stockQuantity +
      '</span>' +
      '<button type="button" class="qty-btn" data-action="inc" data-product-id="' + product.id + '" aria-label="Aumentar stock">+</button>' +
      '</div>' +
      '<div class="product-row-tools">' +
      // v1.10 (F2) — botão Histórico abre a trilha de movimentos.
      '<button type="button" class="row-tool" data-action="history" aria-label="Histórico de stock"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg></button>' +
      // v4 — impressão rápida de etiquetas a partir da lista
      '<button type="button" class="row-tool" data-action="label" aria-label="Imprimir etiquetas"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20.59 13.41l-7.17 7.17a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.83z"/><line x1="7" y1="7" x2="7.01" y2="7"/></svg></button>' +
      '</div>' +
      '</div>';

    row.querySelector('[data-action="edit"]').addEventListener('click', function () {
      openModal(product);
    });
    // v1.10 (F2) — histórico de movimentos do produto
    row.querySelector('[data-action="history"]').addEventListener('click', function (e) {
      e.stopPropagation();
      showProductHistory(product);
    });
    // v4 — impressão rápida de etiquetas a partir da lista
    row.querySelector('[data-action="label"]').addEventListener('click', function (e) {
      e.stopPropagation();
      openLabelQtyModal(product);
    });
    row.querySelector('[data-action="dec"]').addEventListener('click', function (e) {
      e.stopPropagation();
      adjustStock(product.id, -1);
    });
    row.querySelector('[data-action="inc"]').addEventListener('click', function (e) {
      e.stopPropagation();
      adjustStock(product.id, 1);
    });
    // A lista é VIRTUAL: createVirtualList inser via `innerHTML`, o que
    // descarta event listeners. Os controlos usam event delegation em
    // `data-product-id` (ver bindEvents) — devolver HTML é correto.
    return row.outerHTML;
  }
})(window);
