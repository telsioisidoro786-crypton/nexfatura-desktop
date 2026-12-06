/**
 * pdv.js — NexFatura (Mini-PDV Offline)
 * Frente de Caixa: pesquisa/scan de produtos, carrinho, checkout num único
 * bottom sheet, finalização de venda, leitores de código de barras
 * (câmara nativa Cordova, câmara ao vivo HTML5, ficheiro/foto e pistola física USB/Bluetooth), e
 * recibo com partilha por WhatsApp / impressão térmica.
 */
(function (window) {
  'use strict';

  var PDV = {};
  var els = {};
  var currentCategory = 'Todos';
  var currentSearch = '';
  var allProducts = [];
  var allCategories = [];
  var lastSale = null;
  // v1.16.1 — documento fiscal (FT/NC/ND) da última venda, para impressão fiscal.
  var lastFiscalDoc = null;
  var lastFiscalPromise = null;

  // Scanner de câmara e leitor físico (pistola em modo teclado/HID)
  var html5QrCode = null;
  var scannerRunning = false;
  var barcodeBuffer = '';
  var barcodeTimer = null;

  // v3 — Cliente selecionado para venda fiado
  var pendingFiadoCustomer = null;

  // -----------------------------------------------------------------------
  // Init
  // -----------------------------------------------------------------------
  PDV.init = function () {
    cacheEls();
    bindEvents();
    bindPhysicalBarcodeScanner();
    // v1.7 — recupera um carrinho deixado por um crash/fecho abrupto.
    // A transação da venda revalida stock e produtos, por isso um carrinho
    // «velho» nunca cria venda inválida — no pior caso o caixista ajusta qty.
    restorePersistedCart();
    renderCartBar();
    // Retornar promise para que boot() possa aguardar
    return loadCategories()
      .then(loadProducts)
      .catch(function (err) {
        console.error('[PDV] Erro no init:', err);
        App.toast(App.t('pdv.load_error'), 'error');
      });
  };

  PDV.onShow = function () {
    console.log('[PDV] onShow() chamado');
    loadCategories()
      .then(loadProducts)
      .catch(function (err) {
        console.error('[PDV] ERRO no onShow():', err);
      });
    App.refreshRegisterBadge();
  };

  function cacheEls() {
    els.searchInput = document.getElementById('pdv-search-input');
    els.scanBtn = document.getElementById('pdv-scan-btn');
    els.reprintBtn = document.getElementById('pdv-reprint-btn');
    els.scanFile = document.getElementById('pdv-scan-file');
    els.categoryChips = document.getElementById('pdv-category-chips');
    els.grid = document.getElementById('pdv-product-grid');
    els.emptyState = document.getElementById('pdv-empty-state');

    els.cartBar = document.getElementById('pdv-cart-bar');
    els.cartCount = document.getElementById('pdv-cart-count');
    els.cartTotal = document.getElementById('pdv-cart-total');
    els.cartViewBtn = document.getElementById('pdv-cart-view-btn');

    els.cartSheet = document.getElementById('pdv-cart-sheet');
    els.cartItems = document.getElementById('pdv-cart-items');
    els.cartCloseBtn = document.getElementById('pdv-cart-close-btn');
    els.cartEmptyMsg = document.getElementById('pdv-cart-empty-msg');

    els.discountInput = document.getElementById('pdv-discount-input');
    // v4 — tipo de desconto da venda: valor absoluto (Kz) ou percentagem (%)
    els.discountType = document.getElementById('pdv-discount-type');
    els.paymentMethod = document.getElementById('pdv-payment-method');
    // v1.22 — pagamento misto
    els.splitRow = document.getElementById('pdv-split-row');
    els.splitMethodA = document.getElementById('pdv-split-method-a');
    els.splitAmountA = document.getElementById('pdv-split-amount-a');
    els.splitMethodB = document.getElementById('pdv-split-method-b');
    els.splitAmountB = document.getElementById('pdv-split-amount-b');
    els.splitHint = document.getElementById('pdv-split-hint');
    els.cashReceived = document.getElementById('pdv-cash-received');
    els.changeRow = document.getElementById('pdv-change-row');
    els.changeDisplay = document.getElementById('pdv-change-display');
    els.subtotalDisplay = document.getElementById('pdv-subtotal-display');
    els.grandTotalDisplay = document.getElementById('pdv-grandtotal-display');
    els.finalizeBtn = document.getElementById('pdv-finalize-btn');
    els.proformaBtn = document.getElementById('pdv-proforma-btn');

    // v3 — venda fiado: linha de escolha de cliente no checkout
    els.customerRow = document.getElementById('pdv-customer-row');
    els.customerNameDisplay = document.getElementById('pdv-customer-name');
    els.customerChooseBtn = document.getElementById('pdv-customer-choose-btn');

    // v1.6 — criar entrega a partir da venda
    els.deliveryCheck = document.getElementById('pdv-delivery-check');

    els.scannerModal = document.getElementById('pdv-scanner-modal');
    els.scannerCloseBtn = document.getElementById('pdv-scanner-close-btn');
    els.scannerRegion = document.getElementById('pdv-scanner-region');
    els.scannerPhotoFallbackBtn = document.getElementById('pdv-scanner-photo-fallback-btn');

    els.receiptModal = document.getElementById('pdv-receipt-modal');
    els.receiptLogo = document.getElementById('pdv-receipt-logo');
    els.receiptContent = document.getElementById('pdv-receipt-content');
    els.printBtn = document.getElementById('pdv-print-btn');
    els.whatsappBtn = document.getElementById('pdv-whatsapp-btn');
    els.receiptCloseBtn = document.getElementById('pdv-receipt-close-btn');
    els.newSaleBtn = document.getElementById('pdv-new-sale-btn');
  }

  function bindEvents() {
    // Debounce: evita reconstruir a grelha a cada tecla em listas grandes.
    var searchDebounce = null;
    if (els.searchInput)
      els.searchInput.addEventListener('input', function () {
        clearTimeout(searchDebounce);
        searchDebounce = setTimeout(function () {
          currentSearch = els.searchInput.value.trim().toLowerCase();
          renderGrid();
        }, 150);
      });

    if (els.scanBtn) els.scanBtn.addEventListener('click', openScanner);
    // v1.7 — reimprimir o último recibo (ex.: atolou, cliente pediu cópia).
    if (els.reprintBtn) {
      els.reprintBtn.addEventListener('click', reprintLastReceipt);
    }
    if (els.scanFile) els.scanFile.addEventListener('change', handleScanFile);
    if (els.scannerCloseBtn) els.scannerCloseBtn.addEventListener('click', closeScanner);
    if (els.scannerPhotoFallbackBtn)
      els.scannerPhotoFallbackBtn.addEventListener('click', function () {
        closeScanner();
        if (els.scanFile) els.scanFile.click();
      });

    if (els.cartViewBtn) els.cartViewBtn.addEventListener('click', openCartSheet);
    if (els.cartCloseBtn) els.cartCloseBtn.addEventListener('click', closeCartSheet);
    if (els.cartSheet)
      els.cartSheet.addEventListener('click', function (e) {
        if (e.target === els.cartSheet) closeCartSheet();
      });

    if (els.discountInput) els.discountInput.addEventListener('input', renderCartTotals);
    // v4 — alternância Kz / % no desconto da venda
    if (els.discountType) {
      els.discountType.addEventListener('change', renderCartTotals);
    }
    if (els.paymentMethod) els.paymentMethod.addEventListener('change', onPaymentMethodChange);
    if (els.splitAmountA) els.splitAmountA.addEventListener('input', updateSplitHint);
    if (els.splitAmountB) els.splitAmountB.addEventListener('input', updateSplitHint);
    if (els.cashReceived) els.cashReceived.addEventListener('input', renderCartTotals);
    if (els.finalizeBtn) els.finalizeBtn.addEventListener('click', requestFinalize);
    if (els.proformaBtn) els.proformaBtn.addEventListener('click', saveAsProforma);

    // v1.6 — desmarcar a entrega descarta dados já confirmados (ex.: mudou de ideias)
    if (els.deliveryCheck) {
      els.deliveryCheck.addEventListener('change', function () {
        if (!els.deliveryCheck.checked) pendingDeliveryData = null;
      });
    }

    if (els.customerChooseBtn) {
      els.customerChooseBtn.addEventListener('click', chooseFiadoCustomer);
    }

    if (els.receiptCloseBtn) els.receiptCloseBtn.addEventListener('click', closeReceiptModal);
    if (els.newSaleBtn)
      els.newSaleBtn.addEventListener('click', function () {
        closeReceiptModal();
        App.navigate('pdv');
      });
    if (els.whatsappBtn) els.whatsappBtn.addEventListener('click', sendWhatsApp);
    if (els.printBtn) els.printBtn.addEventListener('click', printReceipt);
  }

  // -----------------------------------------------------------------------
  // Leitor físico de código de barras (pistola USB/Bluetooth em modo HID)
  // -----------------------------------------------------------------------
  function bindPhysicalBarcodeScanner() {
    // v1.21 — leitor USB HID nativo do desktop (via ponte Electron).
    // O código chega já completo e éprocessado exatamente como o teclado.
    window.addEventListener('nexfatura:hid-barcode', function (e) {
      if (App.state.currentView !== 'pdv') return;
      if (document.querySelector('.modal-overlay:not(.hidden)')) return;
      var codigo = String((e && e.detail) || '').trim();
      if (codigo.length >= 3) onBarcodeDecoded(codigo);
    });

    window.addEventListener('keydown', function (e) {
      if (App.state.currentView !== 'pdv') return;
      if (document.querySelector('.modal-overlay:not(.hidden)')) return;
      if (document.activeElement === els.searchInput) return;

      if (e.key === 'Enter') {
        if (barcodeBuffer.length >= 3) onBarcodeDecoded(barcodeBuffer);
        barcodeBuffer = '';
      } else if (e.key && e.key.length === 1) {
        barcodeBuffer += e.key;
        clearTimeout(barcodeTimer);
        barcodeTimer = setTimeout(function () {
          barcodeBuffer = '';
        }, 200);
      }
    });
  }

  // -----------------------------------------------------------------------
  // Data loading
  // -----------------------------------------------------------------------
  function loadCategories() {
    console.log('[PDV] loadCategories() iniciado');
    return window.db.categories
      .orderBy('name')
      .toArray()
      .then(function (cats) {
        console.log('[PDV] Categorias carregadas:', cats.length);
        allCategories = cats;
        renderCategoryChips();
      })
      .catch(function (err) {
        console.error('[PDV] ERRO loadCategories():', err);
        App.toast(App.t('pdv.load_error') || 'Erro ao carregar categorias', 'error');
        allCategories = [];
        renderCategoryChips();
      });
  }

  function loadProducts() {
    console.log('[PDV] loadProducts() iniciado');
    return window.db.products
      .orderBy('name')
      .toArray()
      .then(function (products) {
        console.log('[PDV] Produtos carregados:', products.length);
        allProducts = products;
        renderGrid();
      })
      .catch(function (err) {
        console.error('[PDV] ERRO loadProducts():', err);
        App.toast(App.t('pdv.load_error') || 'Erro ao carregar produtos', 'error');
        allProducts = [];
        renderGrid();
      });
  }

  // -----------------------------------------------------------------------
  // Category chips
  // -----------------------------------------------------------------------
  function renderCategoryChips() {
    if (!els.categoryChips) {
      console.warn('[PDV] Elemento categoryChips não encontrado no DOM');
      return;
    }
    var names = ['Todos'].concat(
      allCategories.map(function (c) {
        return c.name;
      })
    );
    els.categoryChips.innerHTML = '';
    names.forEach(function (name) {
      var chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'chip' + (name === currentCategory ? ' chip-active' : '');
      chip.textContent = name;
      chip.addEventListener('click', function () {
        currentCategory = name;
        renderCategoryChips();
        renderGrid();
      });
      els.categoryChips.appendChild(chip);
    });
  }

  // -----------------------------------------------------------------------
  // Product grid
  // -----------------------------------------------------------------------
  function renderGrid() {
    if (!els.grid) {
      console.warn('[PDV] Elemento grid (pdv-product-grid) não encontrado no DOM');
      return;
    }
    if (!els.emptyState) {
      console.warn('[PDV] Elemento emptyState não encontrado no DOM');
    }

    var filtered = allProducts.filter(function (p) {
      var matchesCategory = currentCategory === 'Todos' || p.category === currentCategory;
      var haystack = (p.name + ' ' + (p.barcode || '')).toLowerCase();
      var matchesSearch = !currentSearch || haystack.indexOf(currentSearch) !== -1;
      return matchesCategory && matchesSearch;
    });

    console.log('[PDV] renderGrid:', filtered.length, 'produtos de', allProducts.length, 'total');
    els.grid.innerHTML = '';
    if (els.emptyState) els.emptyState.classList.toggle('hidden', filtered.length !== 0);

    filtered.forEach(function (p) {
      var cartItem = App.state.cart.find(function (i) {
        return i.productId === p.id;
      });
      var qtyInCart = cartItem ? cartItem.qty : 0;
      var outOfStock = p.stockQuantity <= 0;

      var card = document.createElement('button');
      card.type = 'button';
      card.className = 'product-card' + (outOfStock ? ' product-card-disabled' : '');
      card.disabled = outOfStock;

      card.innerHTML =
        (qtyInCart > 0 ? '<span class="cart-qty-badge">x' + qtyInCart + '</span>' : '') +
        '<div class="product-card-name">' +
        escapeHtml(p.name) +
        '</div>' +
        '<div class="product-card-price">' +
        App.formatKz(p.price) +
        '</div>' +
        '<div class="product-card-stock' +
        (p.stockQuantity <=
        (App.effectiveMinStock ? App.effectiveMinStock(p) : p.minStockThreshold || 0)
          ? ' product-card-stock-low'
          : '') +
        '">' +
        (outOfStock ? 'Esgotado' : 'Stock: ' + p.stockQuantity) +
        '</div>';

      card.addEventListener('click', function () {
        addToCart(p);
      });
      els.grid.appendChild(card);
    });
  }

  var escapeHtml = window.App.escapeHtml; // centralizado em app.js

  // -----------------------------------------------------------------------
  // Leitura de código de barras:
  // 1. Plugin nativo Cordova (se no dispositivo)
  // 2. Câmara ao vivo (Html5Qrcode)
  // 3. Ficheiro/foto (Html5Qrcode com redimensionamento otimizado)
  // -----------------------------------------------------------------------
  function openScanner() {
    // Usa a função de permissão do App
    App.startScannerWithPermission(
      function () {
        // Permissão concedida - executar o scanner
        executeScanner();
      },
      function () {
        // Permissão negada - mostrar mensagem
        App.toast(App.t('scanner.permission_denied'), 'error');
      }
    );
  }

  function executeScanner() {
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
      console.log('Usando scanner nativo');
      cordova.plugins.barcodeScanner.scan(
        function (result) {
          if (!result.cancelled && result.text) {
            onBarcodeDecoded(result.text);
          }
        },
        function (error) {
          console.error('Erro no Scanner Cordova:', error);
          App.toast(App.t('scanner.native_error'), 'error');
          startLiveScanner();
        },
        {
          preferFrontCamera: false,
          showFlipCameraButton: true,
          showTorchButton: true,
          torchOn: false,
          prompt: 'Posicione o código de barras dentro da área de leitura',
          resultDisplayDuration: 500,
          formats: 'EAN_13,EAN_8,CODE_128,QR_CODE,UPC_A,UPC_E',
          orientation: 'portrait',
          disableAnimations: true,
          disableSuccessBeep: false,
        }
      );
      return;
    }

    // B) Fallback: HTML5/QrCode
    console.log('Usando scanner HTML5');
    startLiveScanner();
  }

  function startLiveScanner() {
    if (typeof window.Html5Qrcode === 'undefined') {
      App.toast(App.t('scanner.unavailable'), 'error');
      els.scanFile.click();
      return;
    }

    els.scannerModal.classList.remove('hidden');
    requestAnimationFrame(function () {
      els.scannerModal.classList.add('modal-visible');
    });

    if (!html5QrCode) html5QrCode = new window.Html5Qrcode('pdv-scanner-region');

    var config = { fps: 10, qrbox: { width: 250, height: 140 } };
    if (window.Html5QrcodeSupportedFormats) {
      var F = window.Html5QrcodeSupportedFormats;
      config.formatsToSupport = [F.EAN_13, F.EAN_8, F.UPC_A, F.UPC_E, F.CODE_128, F.CODE_39];
    }

    html5QrCode
      .start(
        { facingMode: 'environment' },
        config,
        function (decodedText) {
          closeScanner();
          onBarcodeDecoded(decodedText);
        },
        function () {
          /* ignora falhas de frame individuais durante a leitura */
        }
      )
      .then(function () {
        scannerRunning = true;
      })
      .catch(function (err) {
        console.warn('Câmara ao vivo indisponível:', err);
        closeScanner();
        App.toast(App.t('scanner.access_error'), 'error');
        els.scanFile.click();
      });
  }

  function closeScanner() {
    if (html5QrCode && scannerRunning) {
      scannerRunning = false;
      html5QrCode
        .stop()
        .then(function () {
          html5QrCode.clear();
        })
        .catch(function () {});
    }
    els.scannerModal.classList.remove('modal-visible');
    setTimeout(function () {
      els.scannerModal.classList.add('hidden');
    }, 200);
  }

  // -----------------------------------------------------------------------
  // CORREÇÃO: handleScanFile com redimensionamento otimizado
  // -----------------------------------------------------------------------
  function handleScanFile(e) {
    var file = e.target.files && e.target.files[0];
    e.target.value = ''; // Limpa o input para permitir selecionar novamente a mesma foto
    if (!file) return;

    App.toast(App.t('scanner.processing'), 'info');

    // 1. Tenta carregar a imagem num Canvas redimensionado para evitar crash de resolução
    var reader = new FileReader();
    reader.onload = function (evt) {
      var img = new Image();
      img.onload = function () {
        var canvas = document.createElement('canvas');
        var ctx = canvas.getContext('2d');

        // Limita a imagem a um máximo de 1200px para garantir processamento rápido e nítido
        var maxDim = 1200;
        var width = img.width;
        var height = img.height;

        if (width > height) {
          if (width > maxDim) {
            height = Math.round((height * maxDim) / width);
            width = maxDim;
          }
        } else {
          if (height > maxDim) {
            width = Math.round((width * maxDim) / height);
            height = maxDim;
          }
        }

        canvas.width = width;
        canvas.height = height;
        ctx.drawImage(img, 0, 0, width, height);

        // Converter o canvas processado para Blob/File aceitável pelo Html5Qrcode
        canvas.toBlob(
          function (blob) {
            if (!blob) {
              App.toast(App.t('scanner.optimize_error'), 'error');
              return;
            }

            var optimizedFile = new File([blob], 'barcode_scan.jpg', { type: 'image/jpeg' });

            if (typeof window.Html5Qrcode !== 'undefined') {
              var tempScanner = new window.Html5Qrcode('pdv-scanner-region');
              tempScanner
                .scanFile(optimizedFile, true)
                .then(function (decodedText) {
                  onBarcodeDecoded(decodedText);
                })
                .catch(function (err) {
                  console.warn('Erro na leitura da foto:', err);
                  App.toast(App.t('scanner.read_error'), 'error');
                })
                .finally(function () {
                  tempScanner.clear();
                });
            } else {
              App.toast(App.t('scanner.lib_error'), 'error');
            }
          },
          'image/jpeg',
          0.9
        );
      };

      img.onerror = function () {
        App.toast(App.t('scanner.invalid_file'), 'error');
      };

      img.src = evt.target.result;
    };

    reader.readAsDataURL(file);
  }

  function onBarcodeDecoded(code) {
    code = String(code).trim();
    var match = allProducts.find(function (p) {
      return p.barcode === code;
    });
    if (match) {
      addToCart(match);
      App.toast(App.tf('pdv.product_added', match.name), 'success');
    } else {
      els.searchInput.value = code;
      currentSearch = code.toLowerCase();
      renderGrid();
      App.toast(App.tf('pdv.code_not_found', code), 'error');
    }
  }

  // -----------------------------------------------------------------------
  // Cart
  // -----------------------------------------------------------------------
  // v1.7 — persistência do carrinho. Antes vivia só em App.state (memória):
  // a WebView a morrer a meio da digitação perdia a venda inteira. O espelho
  // em localStorage é gravado a CADA mutação e limpo sincronamente na mesma
  // microtask do commit da venda — encolhendo a janela «venda gravada mas
  // carrinho ainda visível» para milissegundos.
  var CART_STORAGE_KEY = 'nexfatura_cart_v1';

  function persistCart() {
    try {
      localStorage.setItem(CART_STORAGE_KEY, JSON.stringify(App.state.cart));
    } catch (e) {
      /* quota cheia — segue em memória */
    }
  }

  function restorePersistedCart() {
    try {
      // v1.14 — localStorage é input hostil (XML/xtr attacks não, mas JSON
      // malformado polui protótipos): parse sem proto-chaves.
      var raw;
      if (window.DbGuard) {
        var sp = window.DbGuard.safeParse(localStorage.getItem(CART_STORAGE_KEY) || '[]');
        if (!sp.ok) throw new Error(sp.error);
        raw = sp.value;
      } else {
        raw = JSON.parse(localStorage.getItem(CART_STORAGE_KEY) || '[]');
      }
      if (!Array.isArray(raw)) throw new Error('formato inválido');
      App.state.cart = raw
        .filter(function (i) {
          return (
            i &&
            Number(i.productId) > 0 &&
            Number(i.qty) > 0 &&
            typeof i.price === 'number' &&
            isFinite(i.price)
          );
        })
        .map(function (i) {
          return {
            productId: Number(i.productId),
            barcode: i.barcode || '',
            name: String(i.name || 'Produto'),
            price: Number(i.price),
            qty: Number(i.qty),
            discount: Number(i.discount) || 0,
            stockQuantity: Number(i.stockQuantity) || 0,
          };
        });
    } catch (e) {
      App.state.cart = [];
    }
  }

  function playBeep() {
    try {
      var ctx = new (window.AudioContext || window.webkitAudioContext)();
      var osc = ctx.createOscillator();
      var gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.value = 1800;
      gain.gain.value = 0.08;
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      setTimeout(function () {
        osc.stop();
        ctx.close();
      }, 90);
    } catch (e) {
      /* áudio bloqueado sem interação prévia — ignora silenciosamente */
    }
  }

  /** Feedback tátil curto ao adicionar produtos (silencioso onde não suportado). */
  function vibrateTick() {
    try {
      if (navigator.vibrate) navigator.vibrate(15);
    } catch (e) {
      /* ignora */
    }
  }

  function addToCart(product) {
    // v1.24 — aviso de lote próximo/fora da validade ao adicionar ao carrinho.
    if (window.Batches && window.Batches.estado) {
      window.Batches.estado(product.id).then(function (estado) {
        if (estado.status === 'expirado') {
          App.toast('Atenção: ' + product.name + ' tem stock Expirado!', 'error');
        } else if (estado.status === 'proximo') {
          App.toast('Atenção: ' + product.name + ' tem lotes a expirar em breve.', 'info');
        }
      }).catch(function () {});
    }
    var item = App.state.cart.find(function (i) {
      return i.productId === product.id;
    });
    var currentQty = item ? item.qty : 0;
    // v7 — validação atômica: consulta a BD para stock atual dentro de tx,
    // pois o carrinho em memória pode ficar desatualizado em cenários de
    // múltiplos toques concorrentes ou recuperação de carrinho persistente.
    if (currentQty + 1 > product.stockQuantity) {
      // Ainda faz preview rápido, mas permite o usuário tentar de qualquer forma
      // (o bloqueio real acontece no checkout/startSale onde há validação BD)
    }
    if (item) {
      item.qty += 1;
    } else {
      App.state.cart.push({
        productId: product.id,
        barcode: product.barcode,
        name: product.name,
        price: product.price,
        qty: 1,
        discount: 0,
        stockQuantity: product.stockQuantity,
      });
      item = App.state.cart.find(function (i) {
        return i.productId === product.id;
      });
    }
    playBeep();
    vibrateTick();
    persistCart();
    // v4 — aviso imediato quando a venda aproxima o produto do stock mínimo
    // ou o esgota por completo.
    // v1.14 — limiar EFETIVO: produto sem override usa o padrão global
    // (settings.lowStockDefault); 0 global = avisos desligados.
    var minThreshold = App.effectiveMinStock
      ? App.effectiveMinStock(product)
      : product.minStockThreshold || 0;
    if (minThreshold > 0) {
      var remainingAfter = product.stockQuantity - item.qty;
      if (remainingAfter <= 0) {
        App.toast(App.tf('pdv.stock.will_empty', product.name), 'error');
      } else if (remainingAfter <= minThreshold) {
        App.toast(App.tf('pdv.stock.low', product.name, remainingAfter), 'info');
      }
    }
    renderGrid();
    renderCartBar();
    if (!els.cartSheet.classList.contains('hidden')) renderCartSheet();
  }

  function changeCartQty(productId, delta) {
    var item = App.state.cart.find(function (i) {
      return i.productId === productId;
    });
    if (!item) return;
    var newQty = item.qty + delta;
    if (newQty <= 0) {
      App.state.cart = App.state.cart.filter(function (i) {
        return i.productId !== productId;
      });
    } else if (newQty > item.stockQuantity) {
      App.toast(App.tf('pdv.stock.max_reached', item.name), 'error');
      return;
    } else {
      item.qty = newQty;
    }
    persistCart();
    renderGrid();
    renderCartBar();
    renderCartSheet();
  }

  function removeCartItem(productId) {
    App.state.cart = App.state.cart.filter(function (i) {
      return i.productId !== productId;
    });
    persistCart();
    renderGrid();
    renderCartBar();
    renderCartSheet();
  }

  function cartSubtotal() {
    return App.state.cart.reduce(function (sum, i) {
      return sum + i.price * i.qty;
    }, 0);
  }

  function cartItemCount() {
    return App.state.cart.reduce(function (sum, i) {
      return sum + i.qty;
    }, 0);
  }

  function renderCartBar() {
    var count = cartItemCount();
    // v4 — a barra mostra o total líquido dos descontos por linha.
    var lineDiscounts = App.state.cart.reduce(function (sum, i) {
      return sum + (i.discount || 0);
    }, 0);
    els.cartCount.textContent = count + (count === 1 ? ' item' : ' itens');
    els.cartTotal.textContent = App.formatKz(cartSubtotal() - lineDiscounts);
    els.cartBar.classList.toggle('hidden', count === 0);
  }

  // -----------------------------------------------------------------------
  // Checkout bottom sheet
  // -----------------------------------------------------------------------
  function openCartSheet() {
    if (App.state.cart.length === 0) return;
    renderCartSheet();
    els.cartSheet.classList.remove('hidden');
    requestAnimationFrame(function () {
      els.cartSheet.classList.add('sheet-visible');
    });
  }

  function closeCartSheet() {
    els.cartSheet.classList.remove('sheet-visible');
    setTimeout(function () {
      els.cartSheet.classList.add('hidden');
    }, 200);
  }

  function renderCartSheet() {
    els.cartItems.innerHTML = '';
    els.cartEmptyMsg.classList.toggle('hidden', App.state.cart.length !== 0);

    App.state.cart.forEach(function (item) {
      var gross = item.price * item.qty;
      var lineDisc = item.discount || 0;
      var row = document.createElement('div');
      row.className = 'cart-item-row';
      row.innerHTML =
        '<div class="cart-item-info">' +
        '<div class="cart-item-name">' +
        escapeHtml(item.name) +
        '</div>' +
        '<div class="cart-item-price">' +
        App.formatKz(item.price) +
        ' x ' +
        item.qty +
        ' = ' +
        (lineDisc > 0
          ? '<span class="cart-item-gross">' +
            App.formatKz(gross) +
            '</span> ' +
            App.formatKz(gross - lineDisc) +
            ' <span class="cart-item-disc-tag">−' +
            App.formatKz(lineDisc) +
            '</span>'
          : App.formatKz(gross)) +
        '</div>' +
        '</div>' +
        '<div class="cart-item-controls">' +
        '<button type="button" class="qty-btn qty-btn-disc" data-action="disc" aria-label="Desconto na linha">%</button>' +
        '<button type="button" class="qty-btn" data-action="dec">−</button>' +
        '<span class="qty-value">' +
        item.qty +
        '</span>' +
        '<button type="button" class="qty-btn" data-action="inc">+</button>' +
        '<button type="button" class="qty-remove" data-action="remove" aria-label="Remover"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg></button>' +
        '</div>';
      row.querySelector('[data-action="dec"]').addEventListener('click', function () {
        changeCartQty(item.productId, -1);
      });
      row.querySelector('[data-action="inc"]').addEventListener('click', function () {
        changeCartQty(item.productId, 1);
      });
      row.querySelector('[data-action="remove"]').addEventListener('click', function () {
        removeCartItem(item.productId);
      });
      // v4 — desconto por linha
      row.querySelector('[data-action="disc"]').addEventListener('click', function () {
        openLineDiscountModal(item);
      });
      els.cartItems.appendChild(row);
    });

    renderCartTotals();
  }

  function onPaymentMethodChange() {
    var isCash = els.paymentMethod.value === 'Dinheiro';
    var isCredit = els.paymentMethod.value === 'Fiado (Cliente)';
    var isSplit = els.paymentMethod.value === 'Misto';
    if (els.splitRow) {
      els.splitRow.classList.toggle('hidden', !isSplit);
      if (isSplit) updateSplitHint();
    }
    els.changeRow.classList.toggle('hidden', !isCash);
    if (!isCash) els.cashReceived.value = '';
    if (els.customerRow) {
      els.customerRow.classList.toggle('hidden', !isCredit);
      // v7 — ao sair do método fiado esquece o cliente escolhido: a próxima
      // venda a crédito tem de selecionar novamente, nunca «herda» o anterior.
      if (!isCredit && pendingFiadoCustomer) {
        pendingFiadoCustomer = null;
        renderCustomerChip();
      }
    }
    renderCartTotals();
  }

  /** v1.22 — mostra a soma das parcelas vs. total da venda. */
  function updateSplitHint() {
    if (!els.splitHint || !els.splitAmountA || !els.splitAmountB) return;
    var a = App.parseCurrencyInput(els.splitAmountA.value);
    var b = App.parseCurrencyInput(els.splitAmountB.value);
    var total = (totalsCache && totalsCache.total != null) ? totalsCache.total : 0;
    var diff = Math.round((a + b - total) * 100) / 100;
    els.splitHint.textContent = diff === 0
      ? 'Parcelas conferem com o total.'
      : 'Diferença: ' + App.formatKz(Math.abs(diff)) + (diff > 0 ? ' a mais' : ' em falta') + '.';
    els.splitHint.style.color = diff === 0 ? 'var(--success, #22c55e)' : 'var(--danger, #ef4444)';
  }

  /** v3 — abre o seletor de clientes para a venda fiado. */
  function chooseFiadoCustomer() {
    window.Customers.pickCustomer().then(function (customer) {
      if (customer) {
        pendingFiadoCustomer = customer;
        renderCustomerChip();
      }
    });
  }

  function renderCustomerChip() {
    if (!els.customerNameDisplay) return;
    els.customerNameDisplay.textContent = pendingFiadoCustomer
      ? pendingFiadoCustomer.name
      : 'Toque em «Escolher» para selecionar o cliente.';
  }

  // v7 — limita o spam de avisos quando o desconto % é reduzido a 100%.
  var lastPercentClampToast = 0;
  // v1.22 — último total calculado (para validar pagamento misto).
  var totalsCache = null;

  function renderCartTotals() {
    var subtotal = cartSubtotal();
    // v4 — descontos por linha + desconto da venda (valor ou %)
    var lineDiscounts = App.state.cart.reduce(function (sum, i) {
      return sum + (i.discount || 0);
    }, 0);
    var rawInput = App.parseCurrencyInput(els.discountInput.value);
    // v1.6 — a matemática vive em pdv-core.js (testada fora do browser);
    // aqui só tratamos da UI: avisar clamp de % e mostrar valores.
    var t = window.PdvCore.computeTotals(
      subtotal,
      lineDiscounts,
      rawInput,
      els.discountType && els.discountType.value === 'percent' ? 'percent' : 'amount'
    );
    if (t.clampedPercent !== null) {
      els.discountInput.value = '100';
      var now = Date.now();
      if (now - lastPercentClampToast > 1500) {
        lastPercentClampToast = now;
        App.toast(App.t('pdv.discount.max_exceeded'), 'info');
      }
    }
    var discount = t.discount;
    var total = t.total;
    totalsCache = { subtotal: subtotal, discount: discount, total: total };

    els.subtotalDisplay.textContent = App.formatKz(subtotal);
    els.grandTotalDisplay.textContent = App.formatKz(total);

    if (els.paymentMethod.value === 'Dinheiro') {
      var received = App.parseCurrencyInput(els.cashReceived.value);
      var change = received - total;
      els.changeDisplay.textContent = App.formatKz(change > 0 ? change : 0);
      els.changeDisplay.classList.toggle('change-negative', change < 0);
    }

    return {
      subtotal: subtotal,
      lineDiscounts: lineDiscounts,
      saleDiscount: t.saleDiscount,
      discount: discount,
      total: total,
    };
  }

  // -----------------------------------------------------------------------
  // v4 — Desconto por linha do carrinho (modal dinâmico)
  // -----------------------------------------------------------------------
  function openLineDiscountModal(item) {
    var gross = item.price * item.qty;
    var overlay = document.createElement('div');
    overlay.className = 'modal-overlay';
    overlay.innerHTML =
      '<div class="modal-box line-discount-box">' +
      '<div class="modal-box-header"><h2>Desconto na linha</h2></div>' +
      '<p class="card-subtitle">' +
      escapeHtml(item.name) +
      ' — ' +
      item.qty +
      ' × ' +
      App.formatKz(item.price) +
      ' = <strong>' +
      App.formatKz(gross) +
      '</strong></p>' +
      '<div class="input-with-button">' +
      '<input type="text" inputmode="decimal" class="input-field" id="pdv-line-disc-value" placeholder="0">' +
      '<select id="pdv-line-disc-type" class="select-field"><option value="amount">Kz</option><option value="percent">%</option></select>' +
      '</div>' +
      '<p class="card-subtitle" id="pdv-line-disc-preview"></p>' +
      '<button type="button" class="btn btn-primary btn-block" data-action="apply">Aplicar Desconto</button>' +
      '<button type="button" class="btn btn-ghost btn-block" data-action="clear">Remover Desconto</button>' +
      '<button type="button" class="btn btn-ghost btn-block" data-action="cancel">Cancelar</button>' +
      '</div>';
    document.body.appendChild(overlay);
    requestAnimationFrame(function () {
      overlay.classList.add('modal-visible');
    });

    var valueInput = overlay.querySelector('#pdv-line-disc-value');
    var typeSelect = overlay.querySelector('#pdv-line-disc-type');
    var preview = overlay.querySelector('#pdv-line-disc-preview');

    function computeAbs() {
      var v = App.parseCurrencyInput(valueInput.value);
      if (v < 0) v = 0;
      // v7 — percentagem limitada a 100% e desconto arredondado a 2 casas.
      if (typeSelect.value === 'percent') {
        if (v > 100) v = 100;
        return Math.round(gross * (v / 100) * 100) / 100;
      }
      return v;
    }
    function renderPreview() {
      var abs = computeAbs();
      if (abs > gross) abs = gross;
      preview.textContent =
        'Desconto: ' + App.formatKz(abs) + ' · Linha fica: ' + App.formatKz(gross - abs);
    }
    valueInput.addEventListener('input', renderPreview);
    typeSelect.addEventListener('change', renderPreview);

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
    overlay.querySelector('[data-action="clear"]').addEventListener('click', function () {
      item.discount = 0;
      persistCart();
      close();
      renderCartSheet();
      renderCartBar();
    });
    overlay.querySelector('[data-action="apply"]').addEventListener('click', function () {
      var abs = computeAbs();
      if (abs <= 0) {
        App.toast(App.t('pdv.discount.required'), 'error');
        return;
      }
      if (abs > gross) abs = gross;
      item.discount = Math.round(abs * 100) / 100;
      persistCart();
      close();
      renderCartSheet();
      renderCartBar();
      App.toast(App.t('pdv.discount.applied'), 'success');
    });
    renderPreview();
    setTimeout(function () {
      try {
        valueInput.focus();
      } catch (e) {}
    }, 250);
  }

  // -----------------------------------------------------------------------
  // Finalize sale
  // -----------------------------------------------------------------------

  // v1.6 — dados da entrega recolhidos no modal de checkout (null = sem entrega)
  var pendingDeliveryData = null;

  /**
   * v1.6 — ponto de entrada do botão «Finalizar Venda».
   * Se o utilizador marcou «Criar entrega a domicílio» e ainda não deu os dados,
   * abre o modal da entrega primeiro; a venda só arranca depois de confirmado.
   */
  function requestFinalize() {
    // v1.7 — segundo toque ignorado: antes, dois toques rápidos com entrega
    // marcada empilhavam dois modais de entrega (o botão só era travado dentro
    // de startSale, depois do modal).
    if (els.finalizeBtn.disabled) return;
    var wantsDelivery = els.deliveryCheck && els.deliveryCheck.checked;
    if (!wantsDelivery || pendingDeliveryData) {
      startSale(pendingDeliveryData);
      return;
    }
    els.finalizeBtn.disabled = true; // os handlers de fecho do modal reativam
    openDeliveryForSaleModal(function (data) {
      pendingDeliveryData = data;
      startSale(data);
    });
  }

  /** Modal dos dados de entrega no checkout (endereço é o único campo sem origem automática). */
  function openDeliveryForSaleModal(onConfirm) {
    var overlay = document.createElement('div');
    overlay.className = 'modal-overlay';
    overlay.innerHTML =
      '<div class="modal-box">' +
      '<div class="modal-box-header"><h2>Entrega desta venda</h2>' +
      '<button type="button" data-action="close" class="icon-btn" aria-label="Fechar">' +
      '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>' +
      '</button></div>' +
      '<form>' +
      '<label class="field-label" for="pdv-delivery-name">Nome do cliente *</label>' +
      '<input id="pdv-delivery-name" type="text" class="input-field" maxlength="60" required>' +
      '<label class="field-label" for="pdv-delivery-phone">Telefone *</label>' +
      '<input id="pdv-delivery-phone" type="tel" class="input-field" placeholder="Ex.: 923 000 000" required>' +
      '<label class="field-label" for="pdv-delivery-address">Endereço de entrega *</label>' +
      '<textarea id="pdv-delivery-address" class="input-field textarea-field" rows="2" maxlength="200" placeholder="Bairro, rua, casa/nº, ponto de referência…" required></textarea>' +
      '<label class="field-label" for="pdv-delivery-items">Artigos a entregar *</label>' +
      '<textarea id="pdv-delivery-items" class="input-field textarea-field" rows="3" maxlength="500"></textarea>' +
      '<div class="delivery-form-grid">' +
      '<div><label class="field-label" for="pdv-delivery-fee">Taxa de entrega (Kz)</label>' +
      '<input id="pdv-delivery-fee" type="number" inputmode="decimal" min="0" step="1" class="input-field" placeholder="0"></div>' +
      '<div><label class="field-label" for="pdv-delivery-schedule">Agendada para</label>' +
      '<input id="pdv-delivery-schedule" type="datetime-local" class="input-field"></div>' +
      '</div>' +
      '<label class="field-label" for="pdv-delivery-notes">Notas (opcional)</label>' +
      '<textarea id="pdv-delivery-notes" class="input-field textarea-field" rows="2" maxlength="300"></textarea>' +
      '<button type="submit" class="btn btn-primary btn-block btn-lg">Confirmar e Finalizar Venda</button>' +
      '</form></div>';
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
    overlay.querySelector('[data-action="close"]').addEventListener('click', function () {
      els.finalizeBtn.disabled = false;
      closeOverlay();
    });
    overlay.addEventListener('click', function (e) {
      if (e.target === overlay) {
        els.finalizeBtn.disabled = false;
        closeOverlay();
      }
    });

    // Pré-preenchimento: cliente fiado escolhido preenche nome/telefone; artigos vêm do carrinho.
    overlay.querySelector('#pdv-delivery-name').value = pendingFiadoCustomer
      ? pendingFiadoCustomer.name
      : '';
    overlay.querySelector('#pdv-delivery-phone').value =
      (pendingFiadoCustomer && pendingFiadoCustomer.phone) || '';
    overlay.querySelector('#pdv-delivery-items').value = window.PdvCore.itemsToText(App.state.cart);

    overlay.querySelector('form').addEventListener('submit', function (e) {
      e.preventDefault();
      var data = {
        name: overlay.querySelector('#pdv-delivery-name').value.trim(),
        phone: overlay.querySelector('#pdv-delivery-phone').value.trim(),
        address: overlay.querySelector('#pdv-delivery-address').value.trim(),
        itemsText: overlay.querySelector('#pdv-delivery-items').value.trim(),
        fee: Number(overlay.querySelector('#pdv-delivery-fee').value) || 0,
        notes: overlay.querySelector('#pdv-delivery-notes').value.trim(),
        scheduledFor: overlay.querySelector('#pdv-delivery-schedule').value || '',
      };
      if (!data.name || !data.phone || !data.address || !data.itemsText) {
        App.toast(App.t('deliveries.fill_required'), 'error');
        return;
      }
      closeOverlay();
      onConfirm(data);
    });
  }

  // v1.14 — Guardar carrinho como pro-forma
  function saveAsProforma() {
    if (App.state.cart.length === 0) {
      App.toast(App.t('pdv.cart_empty'), 'error');
      return;
    }
    if (!window.Proforma) {
      App.toast(App.t('pdv.proforma_module_missing'), 'error');
      return;
    }

    var lines = App.state.cart.map(function (item) {
      var gross = item.price * item.qty;
      var discountPct = item.discount && gross > 0 ? Math.round((item.discount / gross) * 100) : 0;
      return {
        description: item.name,
        productCode: item.productCode || item.barcode || null,
        unitPriceCents: Math.round(item.price * 100),
        qtyMilli: Math.round(item.qty * 1000),
        discountPct: discountPct,
        rateKey: 'IVA_NOR',
      };
    });

    window.Proforma.create({
      customerId: pendingFiadoCustomer ? pendingFiadoCustomer.id : null,
      customerName: pendingFiadoCustomer ? pendingFiadoCustomer.name : null,
      customerTaxId: pendingFiadoCustomer ? pendingFiadoCustomer.taxId : null,
      lines: lines,
      status: 'draft',
    }).then(function (result) {
      App.toast(App.tf('pdv.proforma_saved', result.number), 'success');
      App.state.cart = [];
      persistCart();
      renderCartBar();
      renderGrid();
      closeCartSheet();
    }).catch(function (err) {
      console.error('[Proforma] Erro ao salvar:', err);
      App.toast(App.t('pdv.proforma_save_error'), 'error');
    });
  }

  function startSale(deliveryData) {
    if (App.state.cart.length === 0) {
      App.toast(App.t('pdv.cart_empty'), 'error');
      return;
    }
    if (!App.state.activeRegisterSession) {
      App.toast(App.t('pdv.register_required'), 'error');
      return;
    }

    // v7 — trava o botão desde o primeiro toque: sem isto, dois toques rápidos
    // no método fiado abriam dois seletores de cliente sobrepostos.
    els.finalizeBtn.disabled = true;
    function unlock() {
      els.finalizeBtn.disabled = false;
    }

    var totals = renderCartTotals();

    // v1.7 — a taxa de entrega passa a ser RECEITA da venda: entra no total,
    // no dinheiro recebido/troco, no débito fiado e no caixa. Antes era só um
    // campo informativo da entrega — o valor cobrado à porta evaporava-se da
    // contabilidade.
    var deliveryFee = deliveryData
      ? Math.max(0, window.PdvCore.round2(Number(deliveryData.fee) || 0))
      : 0;
    var grandTotal = window.PdvCore.round2(totals.total + deliveryFee);

    var paymentMethod = els.paymentMethod.value;

    // v1.22 — pagamento misto: valida as duas parcelas antes de gravar.
    var splitPayments = null;
    if (paymentMethod === 'Misto') {
      var pa = App.parseCurrencyInput(els.splitAmountA && els.splitAmountA.value);
      var pb = App.parseCurrencyInput(els.splitAmountB && els.splitAmountB.value);
      if (pa <= 0 || pb <= 0) {
        App.toast('Indique os valores das duas parcelas do pagamento misto.', 'error');
        unlock();
        return;
      }
      var soma = window.PdvCore.round2(pa + pb);
      if (Math.abs(soma - grandTotal) > 0.005) {
        App.toast('As parcelas não somam o total da venda (' + App.formatKz(grandTotal) + ').', 'error');
        unlock();
        return;
      }
      splitPayments = [
        { method: els.splitMethodA.value, amount: pa },
        { method: els.splitMethodB.value, amount: pb },
      ];
      // Se uma das parcelas for fiado, exige cliente.
      if (splitPayments.some(function (p) { return p.method === 'Fiado (Cliente)'; }) && !pendingFiadoCustomer) {
        window.Customers.pickCustomer().then(function (customer) {
          if (!customer) {
            App.toast(App.t('pdv.credit.customer_required'), 'error');
            unlock();
            return;
          }
          pendingFiadoCustomer = customer;
          renderCustomerChip();
          startSale(pendingDeliveryData);
        }).catch(function () { unlock(); });
        return;
      }
    }

    // v3 — Venda fiado exige cliente. Se ainda não foi escolhido, abre o seletor
    // e retoma automaticamente a finalização depois da escolha (o botão continua
    // travado até concluir, evitando seletores duplicados).
    if (paymentMethod === 'Fiado (Cliente)' && !pendingFiadoCustomer) {
      window.Customers.pickCustomer()
        .then(function (customer) {
          if (!customer) {
            App.toast(App.t('pdv.credit.customer_required'), 'error');
            unlock();
            return;
          }
          pendingFiadoCustomer = customer;
          renderCustomerChip();
          // v1.6 — retoma direto: os dados de entrega (se pedidos) já foram
          // confirmados antes de abrir o seletor de cliente.
          startSale(pendingDeliveryData);
        })
        .catch(function () {
          unlock();
        });
      return;
    }

    var cashReceived = 0;
    var change = 0;
    var splitPayments = null;
    if (paymentMethod === 'Dinheiro') {
      cashReceived = App.parseCurrencyInput(els.cashReceived.value);
      if (cashReceived < grandTotal) {
        App.toast(App.t('pdv.payment.insufficient'), 'error');
        unlock();
        return;
      }
      change = cashReceived - grandTotal;
    } else if (paymentMethod === 'Misto') {
      var a = App.parseCurrencyInput(els.splitAmountA.value);
      var b = App.parseCurrencyInput(els.splitAmountB.value);
      var soma = Math.round((a + b) * 100) / 100;
      if (a <= 0 || b <= 0 || Math.abs(soma - grandTotal) > 0.01) {
        App.toast('Pagamento misto: as parcelas devem somar ' + App.formatKz(grandTotal) + '.', 'error');
        unlock();
        return;
      }
      splitPayments = [
        { method: els.splitMethodA.value, amount: a },
        { method: els.splitMethodB.value, amount: b },
      ];
      // Se uma parcela for em dinheiro, regista o valor recebido para o troco.
      var parcelaDinheiro = splitPayments.find(function (p) { return p.method === 'Dinheiro'; });
      if (parcelaDinheiro) {
        cashReceived = parcelaDinheiro.amount;
        change = 0;
      }
    }

    var saleItems = App.state.cart.map(function (i) {
      return {
        productId: i.productId,
        name: i.name,
        price: i.price,
        qty: i.qty,
        discount: i.discount || 0,
      }; // v4 — desconto por linha
    });
    var sessionId = App.state.activeRegisterSession.id;
    // v3 — auditoria: quem efetuou a venda
    var user = App.state.currentUser;
    var userName = user ? user.username : null;

    // v7 — settings entra na transação: o contador de recibos é reservado,
    // escrito e a venda gravada tudo junto (tudo ou nada).
    // v1.7.1 (Sprint 3) — registerSessions também: a sessão é revalidada
    // DENTRO da transação. Antes confiava só na memória (App.state): se o
    // caixa fechasse entre abrir o carrinho e finalizar, a venda ficava
    // ancorada numa sessão fechada — recibo órfão fora do Relatório Z.
    // v1.10 (F2) — stockMovements: cada saída de mercadoria fica na trilha,
    // gravada na MESMA transação da venda (rollback = trilha limpa).
    // v1.25.2 — a reserva do número GLOBAL (Sequence.next → fetch) tem de
    // acontecer ANTES da transação Dexie: operações não-Dexie dentro de uma
    // transação fazem o "Transaction committed too early".
    var globalSeqPromise =
      window.Sequence && window.Sequence.next
        ? window.Sequence.next('receipt', '')
        : Promise.resolve(null);

    globalSeqPromise
      .then(function (globalSeq) {
        return globalSeq;
      })
      .then(function (globalSeq) {
        return window.db
      .transaction(
        'rw',
        window.db.sales,
        window.db.products,
        window.db.creditTx,
        window.db.settings,
        window.db.registerSessions,
        window.db.stockMovements,
        function () {
          return window.db.registerSessions.get(sessionId).then(function (session) {
            if (!session || session.status !== 'open') {
              throw new Error(
                'O caixa fechou-se entretanto — a venda não foi gravada. Abra o caixa e finalize novamente.'
              );
            }
            return window.db.settings.get(1).then(function (s) {
              var seq = Number(s && s.receiptCounter) || 0;
              if (globalSeq != null) seq = Math.max(seq, globalSeq);
              // Reserva o próximo nº verificando o índice único &receiptNumber:
              // mesmo que um restauro de backup recue o contador, avança até achar
              // um número livre em vez de falhar com ConstraintError.
              function livre(candidate) {
                return window.db.sales
                  .where('receiptNumber')
                  .equals(candidate)
                  .first()
                  .then(function (existing) {
                    return existing ? null : candidate;
                  });
              }

              // v1.25.2 — número global já reservado FORA da transação.
              // Aqui só verificamos o índice único (operação Dexie, segura).
              function reserveReceipt() {
                var candidato = globalSeq != null ? globalSeq : seq + 1;
                return livre(window.generateReceiptNumber(candidato)).then(function (ok) {
                  if (ok) {
                    seq = Math.max(seq, candidato);
                    return window.generateReceiptNumber(candidato);
                  }
                  // Colisão local: avança pelo contador local sem novo fetch.
                  seq += 1;
                  return reserveReceipt();
                });
              }
              return reserveReceipt().then(function (receiptNumber) {
                var sale = {
                  receiptNumber: receiptNumber,
                  registerSessionId: sessionId,
                  items: saleItems,
                  subtotal: totals.subtotal,
                  discount: totals.discount,
                  // v1.7 — total da venda = produtos líquidos + taxa de entrega
                  deliveryFee: deliveryFee,
                  total: grandTotal,
                  paymentMethod: paymentMethod,
                  // v1.22 — detalhe do pagamento misto (compatível com vendas antigas).
                  payments: splitPayments,
                  cashReceived: cashReceived,
                  change: change,
                  status: 'completed',
                  createdAt: new Date().toISOString(),
                  // v3 — auditoria e cliente fiado
                  userName: userName,
                  customerId: pendingFiadoCustomer ? pendingFiadoCustomer.id : null,
                  customerName: pendingFiadoCustomer ? pendingFiadoCustomer.name : null,
                };
                return window.db.sales.add(sale).then(function (saleId) {
                  sale.id = saleId;
                  // v3/v1.22 — regista o débito na conta-corrente do cliente.
                  // No pagamento misto, só a parcela fiada entra como dívida.
                  var creditAmount =
                    paymentMethod === 'Misto' && splitPayments
                      ? splitPayments.reduce(function (s, p) {
                          return s + (p.method === 'Fiado (Cliente)' ? p.amount : 0);
                        }, 0)
                      : (paymentMethod === 'Fiado (Cliente)' ? grandTotal : 0);
                  var creditPromise =
                    creditAmount > 0 && pendingFiadoCustomer
                      ? window.db.creditTx.add({
                          customerId: pendingFiadoCustomer.id,
                          saleId: saleId,
                          type: 'debit',
                          amount: window.PdvCore.round2(creditAmount),
                          note: paymentMethod === 'Misto' ? 'Pagamento misto — parcela fiada' : '',
                          receiptNumber: receiptNumber,
                          userName: userName,
                          createdAt: new Date().toISOString(),
                        })
                      : Promise.resolve(null);
                  return creditPromise.then(function () {
                    // v7 — revalida o stock REAL dentro da transação. Se outra venda
                    // ou ajuste entretanto reduziu o stock abaixo do pedido, lança
                    // erro → Dexie faz rollback de venda+crédito (antes vendia na
                    // mesma e esmagava o stock a zero em silêncio).
                    var stockUpdates = saleItems.map(function (i) {
                      return window.db.products.get(i.productId).then(function (product) {
                        if (!product) {
                          throw new Error('Produto "' + i.name + '" já não existe no catálogo.');
                        }
                        if (product.stockQuantity < i.qty) {
                          throw new Error(
                            'Stock insuficiente de "' +
                              i.name +
                              '": disponível ' +
                              product.stockQuantity +
                              ' un., pedido ' +
                              i.qty +
                              '. Ajuste as quantidades e finalize novamente.'
                          );
                        }
                        var newStock = product.stockQuantity - i.qty;
                        // v1.10 (F2) — trilha: saída pela venda, com o nº do recibo.
                        var trail = App.buildStockMovement(i.productId, 'sale', -i.qty, newStock, {
                          refType: 'sale',
                          userName: userName,
                          note: receiptNumber,
                        });
                        var trilhaPromise = trail
                          ? window.db.stockMovements.add(trail)
                          : Promise.resolve(null);
                        return trilhaPromise.then(function () {
                          return window.db.products.update(i.productId, {
                            stockQuantity: newStock,
                            updatedAt: new Date().toISOString(),
                          });
                        });
                      });
                    });
                    return Promise.all(stockUpdates).then(function () {
                      var saveCounter = s
                        ? window.db.settings.update(1, { receiptCounter: seq })
                        : window.db.settings.add({ id: 1, receiptCounter: seq });
                      return saveCounter.then(function () {
                        return sale;
                      });
                    }); // fecha Promise.all(stockUpdates)
                  }); // fecha creditPromise.then
                }); // fecha sales.add.then
              }); // fecha reserveReceipt.then
            }); // fecha settings.get.then
          }); // v1.7.1 — fecha o callback da revalidação da sessão
        }
      );
      })
      .then(function (sale) {
        // v1.7 — limpeza do carrinho na PRIMEIRA linha pós-commit, incluindo o
        // espelho persistido (síncrono): se a WebView morrer entre o commit e
        // aqui, o risco de venda duplicada fica reduzido a uma janela de ~ms.
        App.state.cart = [];
        persistCart();
        // v1.14 — a venda pode ter empurrado produtos para baixo do limiar:
        // atualiza o badge e avisa (toast) se houver stock baixo agora.
        if (window.App.refreshStockAlert) window.App.refreshStockAlert(true);
        // v1.13 — Motor fiscal AGT/SAF-T: emite a FT correspondente. NON-BLOCKING
        // por design: a venda nunca depende da emissão; falhas ficam registadas
        // no console (o documento fiscal é emitido/corrigido a partir do registo
        // da venda imutável — nunca ao contrário).
        if (window.Fiscal && window.Fiscal.store && window.Fiscal.store.issueForSale) {
          lastFiscalDoc = null;
          lastFiscalPromise = window.Fiscal.store
            .issueForSale(window.db, sale, window.FiscalConfig)
            .then(function (doc) {
              lastFiscalDoc = doc;
              console.log(
                '[Fiscal] FT emitida:',
                doc.docNo,
                'hash:',
                String(doc.hash).slice(0, 12)
              );
              return doc;
            })
            .catch(function (e) {
              console.warn('[Fiscal] emissão de FT falhou (venda mantida):', e && e.message);
              return null;
            });
        } else {
          lastFiscalPromise = null;
        }
        // v7 — esquece o cliente fiado desta venda: a próxima tem de escolher
        // novamente (antes reaproveitava o cliente anterior silenciosamente).
        pendingFiadoCustomer = null;
        renderCustomerChip();
        renderCartBar();
        closeCartSheet();
        els.discountInput.value = '';
        els.cashReceived.value = '';
        els.paymentMethod.value = 'Dinheiro';
        onPaymentMethodChange();

        // v1.6 — a entrega nasce DEPOIS de a venda estar garantida: se falhar,
        // a venda continua válida e o utilizador pode registá-la à mão nas Entregas.
        var deliveryPromise;
        if (deliveryData) {
          var nowIso = new Date().toISOString();
          var record = window.PdvCore.buildDeliveryFromSale(sale, deliveryData, userName, nowIso);
          if (deliveryData.itemsText) record.itemsText = deliveryData.itemsText;
          deliveryPromise = window.db.deliveries
            .add(record)
            .then(function (deliveryId) {
              App.toast(App.tf('pdv.sale_with_delivery', deliveryId), 'success');
            })
            .catch(function (err) {
              console.error(err);
              App.toast(App.tf('pdv.sale_delivery_error', err.message), 'error');
            });
        } else {
          deliveryPromise = Promise.resolve();
        }

        deliveryPromise.then(function () {
          pendingDeliveryData = null;
          if (els.deliveryCheck) els.deliveryCheck.checked = false;
          loadProducts();
          openReceiptModal(sale);
          if (!deliveryData) App.toast(App.t('pdv.sale.success'), 'success');
        });
      })
      .catch(function (err) {
        console.error('[pdv] erro ao finalizar venda:', err);
        App.toast(App.tf('pdv.sale.error', err.message), 'error');
      })
      .finally(function () {
        els.finalizeBtn.disabled = false;
      });
  }

  // -----------------------------------------------------------------------
  // Receipt
  // -----------------------------------------------------------------------
  function centerLine(text, width) {
    text = String(text || '');
    if (text.length >= width) return text;
    var pad = Math.floor((width - text.length) / 2);
    return new Array(pad + 1).join(' ') + text;
  }

  function buildReceiptText(sale, settings, fiscalDoc) {
    // Defesa: em alguns fluxos assíncronos o settings pode chegar null.
    // Nunca deixar uma venda concluída falhar por causa disto.
    settings = settings || {};
    if (typeof settings !== 'object') settings = {};
    // v1.16.1 — quando o documento fiscal já foi emitido, o recibo passa a
    // ser também um documento fiscal: n.º, NIF do cliente, IVA e hash AGT.
    var doc = fiscalDoc || null;
    var cols =
      window.Printer && window.Printer.columnsForPaperWidth
        ? window.Printer.columnsForPaperWidth(settings.paperWidth)
        : 32;
    var rule = new Array(cols + 1).join('=');

    var lines = [];
    lines.push(rule);
    lines.push(centerLine(settings.companyName || 'NexFatura', cols));
    if (settings.companyAddress) lines.push(centerLine(settings.companyAddress, cols));
    if (settings.companyNIF) lines.push(centerLine('NIF: ' + settings.companyNIF, cols));
    if (settings.companyPhone) lines.push(centerLine('Tel: ' + settings.companyPhone, cols));
    lines.push(rule);
    lines.push('Recibo: ' + sale.receiptNumber);
    lines.push('Data: ' + App.formatDateTime(sale.createdAt));
    if (sale.customerName) lines.push('Cliente: ' + sale.customerName);
    if (sale.userName) lines.push('Operador: ' + sale.userName);
    if (doc) {
      lines.push(new Array(cols + 1).join('-'));
      lines.push(centerLine('DOCUMENTO FISCAL', cols));
      lines.push(centerLine(doc.docNo || '', cols));
      if (doc.customer && doc.customer.taxId)
        lines.push('NIF/Contribuinte: ' + doc.customer.taxId);
      if (doc.customer && doc.customer.name) lines.push('Nome: ' + doc.customer.name);
      if (doc.taxCents) lines.push('IVA: ' + App.formatKz(doc.taxCents / 100));
      if (doc.hash) lines.push('Hash AGT: ' + String(doc.hash).slice(0, 16));
      if (doc.sigState === 'signed') lines.push('Documento assinado digitalmente');
    }
    if (sale.paymentMethod === 'Fiado (Cliente)') lines.push('*** VENDA A CRÉDITO ***');
    lines.push(new Array(cols + 1).join('-'));
    sale.items.forEach(function (i) {
      lines.push(i.name);
      // v4 — linhas com desconto mostram o valor líquido e o desconto aplicado.
      if (i.discount > 0) {
        lines.push(
          '  ' +
            i.qty +
            ' x ' +
            App.formatKz(i.price) +
            ' = ' +
            App.formatKz(i.price * i.qty - i.discount)
        );
        lines.push('  Desconto linha: -' + App.formatKz(i.discount));
      } else {
        lines.push(
          '  ' + i.qty + ' x ' + App.formatKz(i.price) + ' = ' + App.formatKz(i.price * i.qty)
        );
      }
    });
    lines.push(new Array(cols + 1).join('-'));
    lines.push('Subtotal: ' + App.formatKz(sale.subtotal));
    if (sale.discount > 0) lines.push('Desconto: -' + App.formatKz(sale.discount));
    // v1.7 — taxa de entrega visível no recibo (já incluída no total).
    if (sale.deliveryFee > 0) lines.push('Taxa de entrega: ' + App.formatKz(sale.deliveryFee));
    lines.push('TOTAL: ' + App.formatKz(sale.total));
    lines.push('Pagamento: ' + sale.paymentMethod);
    // v1.22 — detalhe das parcelas no pagamento misto.
    if (sale.paymentMethod === 'Misto' && Array.isArray(sale.payments)) {
      sale.payments.forEach(function (p) {
        lines.push('  ' + p.method + ': ' + App.formatKz(p.amount));
      });
    }
    // v1.23 — referência Multicaixa impressa no recibo (já anexada à venda).
    var refMulticaixa = sale.multicaixaRef || null;
    if (window.Multicaixa && window.Multicaixa.usada(sale) && !refMulticaixa) {
      refMulticaixa = window.Multicaixa.gerarSync
        ? window.Multicaixa.gerarSync(sale)
        : null;
    }
    if (refMulticaixa) {
      lines.push(new Array(cols + 1).join('-'));
      lines.push(centerLine('MULTICAIXA', cols));
      refMulticaixa.linhas.forEach(function (l) { lines.push(l); });
    }
    if (sale.paymentMethod === 'Dinheiro') {
      lines.push('Valor recebido: ' + App.formatKz(sale.cashReceived));
      lines.push('Troco: ' + App.formatKz(sale.change));
    } else if (sale.paymentMethod === 'Express / Transferência') {
      if (settings.paymentExpressNumber) lines.push('Express: ' + settings.paymentExpressNumber);
      if (settings.paymentBankName) lines.push('Banco: ' + settings.paymentBankName);
      if (settings.paymentIBAN) lines.push('IBAN: ' + settings.paymentIBAN);
      if (settings.paymentAccountHolder) lines.push('Titular: ' + settings.paymentAccountHolder);
    }
    lines.push(rule);
    lines.push(centerLine(settings.receiptFooter || 'Obrigado pela preferência!', cols));
    lines.push(rule);
    return lines.join('\n');
  }

  function openReceiptModal(sale) {
    lastSale = sale;
    window.getSettings().then(function (settings) {
      settings = settings || {};
      if (settings.companyLogo) {
        els.receiptLogo.src = settings.companyLogo;
        els.receiptLogo.classList.remove('hidden');
      } else {
        els.receiptLogo.classList.add('hidden');
      }
      els.receiptContent.textContent = buildReceiptText(sale, settings, lastFiscalDoc);
      els.receiptModal.classList.remove('hidden');
      requestAnimationFrame(function () {
        els.receiptModal.classList.add('modal-visible');
      });
      // A FT é assíncrona (fire-and-forget). Quando chegar, atualiza o texto
      // do modal para incluir n.º fiscal / NIF / hash sem exigir novo toque.
      if (lastFiscalPromise && !lastFiscalDoc) {
        lastFiscalPromise.then(function () {
          if (lastSale !== sale || els.receiptModal.classList.contains('hidden')) return;
          window.getSettings().then(function (s2) {
            els.receiptContent.textContent = buildReceiptText(sale, s2, lastFiscalDoc);
          });
        });
      }
    });
  }

  function closeReceiptModal() {
    els.receiptModal.classList.remove('modal-visible');
    setTimeout(function () {
      els.receiptModal.classList.add('hidden');
    }, 200);
  }

  function printReceipt() {
    if (!lastSale) return;
    // v1.16.1 — espera pela FT (se ainda estiver a ser emitida) para que o
    // recibo impresso contenha os dados fiscais, não apenas os da venda.
    var fiscalWait = lastFiscalPromise || Promise.resolve(null);
    Promise.all([window.getSettings(), fiscalWait])
      .then(function (resultados) {
        var settings = resultados[0];
        // v1.23 — anexa a referência Multicaixa antes de montar o texto.
        var anexar = window.Multicaixa && window.Multicaixa.anexar
          ? window.Multicaixa.anexar(lastSale)
          : Promise.resolve(lastSale);
        return anexar.then(function () {
          var text = buildReceiptText(lastSale, settings, lastFiscalDoc);
        var printerPromise = settings.defaultPrinterId
          ? window.db.printers.get(settings.defaultPrinterId)
          : Promise.resolve(null);

        return printerPromise.then(function (printer) {
          App.toast(
            printer
              ? App.tf('pdv.printing.sending', printer.name)
              : App.t('pdv.printing.no_printer'),
            'info'
          );
          return window.Printer.print(printer, text, {
            logoDataUrl: settings.companyLogo,
            paperWidth: settings.paperWidth,
          });
        });
        });
      })
      .then(function () {
        App.toast(App.t('pdv.printing.sent'), 'success');
      })
      .catch(function (err) {
        console.error(err);
        // v1.7 — mensagem acionável (timeout, papel, alcance) em vez de genérica.
        var detail =
          window.Printer && window.Printer.describeError
            ? window.Printer.describeError(err)
            : 'Falha ao imprimir. Verifique a impressora em Definições.';
        App.toast(detail, 'error');
      });
  }

  /**
   * v1.7 — Reimprimir o último recibo. Usa a venda em memória quando existe;
   * após reiniciar a aplicação, vai à BD buscar a última venda concluída
   * (índice createdAt), por isso sobrevive a fechamentos do dia/aparelho.
   */
  function reprintLastReceipt() {
    if (lastSale) {
      openReceiptModal(lastSale);
      return;
    }
    window.db.sales
      .orderBy('createdAt')
      .reverse()
      .first()
      .then(function (sale) {
        if (!sale) {
          App.toast(App.t('pdv.no_sales'), 'info');
          return;
        }
        // v1.21 — recupera o documento fiscal da venda (após restart).
        lastFiscalDoc = null;
        if (window.db.fiscalDocs && window.db.fiscalDocs.toArray) {
          return window.db.fiscalDocs.toArray().then(function (docs) {
            var encontrado = docs.find(function (d) {
              return d.sourceRef && d.sourceRef.saleId === sale.id;
            });
            if (encontrado) lastFiscalDoc = encontrado;
            openReceiptModal(sale);
          });
        }
        openReceiptModal(sale);
      })
      .catch(function (err) {
        console.error(err);
        App.toast(App.t('pdv.load_receipt_error'), 'error');
      });
  }

  function sendWhatsApp() {
    if (!lastSale) return;
    window.getSettings().then(function (settings) {
      var text = encodeURIComponent(buildReceiptText(lastSale, settings, lastFiscalDoc));
      var url = 'https://wa.me/?text=' + text;
      if (window.cordova && window.cordova.InAppBrowser) {
        window.cordova.InAppBrowser.open(url, '_system');
      } else {
        window.open(url, '_system');
      }
    });
  }

  window.PDV = PDV;
})(window);
