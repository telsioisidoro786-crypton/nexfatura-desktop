/**
 * scanner-mlkit.js — NexFatura v1.16+
 *
 * Leitor de código de barras/QR usando Google ML Kit Vision via plugin Cordova
 * (cordova-plugin-mlkit-barcode-scanner ou smartscanner-cordova).
 *
 * Este módulo é uma ALTERNATIVA mais moderna e rápida ao
 * phonegap-plugin-barcodescanner já existente em pdv.js/products.js.
 *
 * Vantagens do ML Kit:
 *  - Leitura muito mais rápida e precisa (especialmente EAN-13, UPC, QR)
 *  - Suporte a múltiplos formatos simultâneos
 *  - Funciona offline (modelo no dispositivo)
 *  - Android e iOS
 *
 * APIs esperadas (plugin Cordova global):
 *   window.MLKitBarcodeScanner.scan(opts, success, error)   // cordova-plugin-mlkit-barcode-scanner
 *   ou
 *   window.SmartScannerPlugin.executeScanner(opts, success, error)  // smartscanner-cordova
 *
 * Uso:
 *   BarcodeScannerMLKit.configure({ enabled: true, preferNative: true })
 *   var resultado = await BarcodeScannerMLKit.scan()
 *   // => { text: '1234567890123', format: 'EAN_13', cancelled: false }
 *
 * Integra-se com pdv.js e products.js como alternativa ao barcodeScanner existente.
 */

(function (window) {
  'use strict';

  var BarcodeScannerMLKit = {};
  var _config = {
    enabled: false,
    preferNative: true, // tentar plugin nativo antes do HTML5
    formats: [
      'EAN_13',
      'EAN_8',
      'CODE_128',
      'QR_CODE',
      'UPC_A',
      'UPC_E',
      'CODE_39',
      'ITF',
      'PDF_417',
      'DATA_MATRIX',
    ],
    showTorchButton: true,
    showFlipCameraButton: true,
    prompt: 'Posicione o código de barras dentro da área de leitura',
    resultDisplayDuration: 500,
    orientation: 'portrait',
  };

  // -----------------------------------------------------------------------
  // Helpers
  // -----------------------------------------------------------------------
  function toast(msg, type) {
    if (window.App && typeof window.App.toast === 'function')
      window.App.toast(msg, type);
  }

  function t(key, fallback) {
    if (window.App && typeof window.App.t === 'function') {
      var v = window.App.t(key);
      if (v && v !== key) return v;
    }
    return fallback || key;
  }

  function isMobile() {
    return /Android|iPhone|iPad|iPod|BlackBerry|Opera Mini|IEMobile/i.test(
      window.navigator.userAgent || ''
    );
  }

  // -----------------------------------------------------------------------
  // Configuração
  // -----------------------------------------------------------------------
  BarcodeScannerMLKit.configure = function (opts) {
    opts = opts || {};
    if (opts.enabled != null) _config.enabled = Boolean(opts.enabled);
    if (opts.preferNative != null) _config.preferNative = Boolean(opts.preferNative);
    if (opts.formats) _config.formats = opts.formats;
    if (opts.prompt) _config.prompt = String(opts.prompt);
    if (opts.resultDisplayDuration != null)
      _config.resultDisplayDuration = Number(opts.resultDisplayDuration);
    if (opts.orientation) _config.orientation = String(opts.orientation);
    return _config;
  };

  BarcodeScannerMLKit.loadConfig = function () {
    if (!window.db || !window.db.settings) return Promise.resolve(_config);
    return window.db.settings
      .get(1)
      .then(function (s) {
        if (!s) return _config;
        _config.enabled = s.scannerMlkitEnabled || false;
        _config.preferNative = s.scannerMlkitPreferNative !== false;
        return _config;
      })
      .catch(function () {
        return _config;
      });
  };

  // -----------------------------------------------------------------------
  // Detetar qual plugin nativo está disponível
  // -----------------------------------------------------------------------
  function getNativePlugin() {
    // cordova-plugin-mlkit-barcode-scanner — o plugin faz clobbers em
    // `cordova.plugins.mlkit.barcodeScanner` (ver plugin.xml). O nome antigo
    // `MLKitBarcodeScanner` nunca existiu, por isso o módulo era código morto.
    if (
      window.cordova &&
      window.cordova.plugins &&
      window.cordova.plugins.mlkit &&
      window.cordova.plugins.mlkit.barcodeScanner &&
      typeof window.cordova.plugins.mlkit.barcodeScanner.scan === 'function'
    ) {
      return 'mlkit';
    }
    if (
      window.cordova &&
      window.cordova.plugins &&
      window.cordova.plugins.MLKitBarcodeScanner &&
      typeof window.cordova.plugins.MLKitBarcodeScanner.scan === 'function'
    ) {
      return 'mlkit';
    }
    // smartscanner-cordova (@idpass/smartscanner-cordova)
    if (
      window.SmartScannerPlugin &&
      typeof window.SmartScannerPlugin.executeScanner === 'function'
    ) {
      return 'smartscanner';
    }
    // fallback legado phonegap-plugin-barcodescanner
    if (
      window.cordova &&
      window.cordova.plugins &&
      window.cordova.plugins.barcodeScanner &&
      typeof window.cordova.plugins.barcodeScanner.scan === 'function'
    ) {
      return 'barcodescanner';
    }
    return null;
  }

  BarcodeScannerMLKit.isNativeAvailable = function () {
    return getNativePlugin() !== null;
  };

  // -----------------------------------------------------------------------
  // Scan via plugin nativo (ML Kit / SmartScanner / BarcodeScanner legado)
  // -----------------------------------------------------------------------
  BarcodeScannerMLKit.scanNative = function () {
    var plugin = getNativePlugin();
    if (!plugin) {
      return Promise.reject(new Error('Nenhum plugin nativo de scanner disponível.'));
    }

    if (plugin === 'mlkit') {
      return new Promise(function (resolve, reject) {
        var nativo = (window.cordova.plugins.mlkit && window.cordova.plugins.mlkit.barcodeScanner) ||
          window.cordova.plugins.MLKitBarcodeScanner;
        nativo.scan(
          {
            formats: _config.formats.join(','),
            prompt: _config.prompt,
            showTorchButton: _config.showTorchButton,
            showFlipCameraButton: _config.showFlipCameraButton,
            resultDisplayDuration: _config.resultDisplayDuration,
            orientation: _config.orientation,
            disableAnimations: true,
            disableSuccessBeep: false,
          },
          function (result) {
            if (!result || result.cancelled) {
              resolve({ cancelled: true, text: null, format: null });
              return;
            }
            resolve({
              cancelled: false,
              text: result.text || '',
              format: result.format || null,
            });
          },
          function (err) {
            reject(new Error('Erro no scanner ML Kit: ' + (err && err.message || err)));
          }
        );
      });
    }

    if (plugin === 'smartscanner') {
      return new Promise(function (resolve, reject) {
        window.SmartScannerPlugin.executeScanner(
          {
            action: 'START_SCANNER',
            options: {
              mode: 'barcode',
              barcodeFormats: _config.formats,
              config: {
                background: '#000000',
                label: _config.prompt,
                torchButton: _config.showTorchButton,
                flipCameraButton: _config.showFlipCameraButton,
              },
            },
          },
          function (result) {
            if (!result || result.cancelled) {
              resolve({ cancelled: true, text: null, format: null });
              return;
            }
            resolve({
              cancelled: false,
              text: result.text || '',
              format: result.format || null,
            });
          },
          function (err) {
            reject(new Error('Erro no SmartScanner: ' + (err && err.message || err)));
          }
        );
      });
    }

    // barcodescanner (legado)
    return new Promise(function (resolve, reject) {
      window.cordova.plugins.barcodeScanner.scan(
        function (result) {
          if (!result || result.cancelled) {
            resolve({ cancelled: true, text: null, format: null });
            return;
          }
          resolve({
            cancelled: false,
            text: result.text || '',
            format: result.format || null,
          });
        },
        function (err) {
          reject(new Error('Erro no scanner: ' + (err && err.message || err)));
        },
        {
          preferFrontCamera: false,
          showFlipCameraButton: _config.showFlipCameraButton,
          showTorchButton: _config.showTorchButton,
          torchOn: false,
          prompt: _config.prompt,
          resultDisplayDuration: _config.resultDisplayDuration,
          formats: _config.formats.join(','),
          orientation: _config.orientation,
          disableAnimations: true,
          disableSuccessBeep: false,
        }
      );
    });
  };

  // -----------------------------------------------------------------------
  // Scan público: tenta nativo, depois HTML5 fallback
  // -----------------------------------------------------------------------
  /**
   * Executa a leitura de código de barras.
   * Tenta plugin nativo (ML Kit) primeiro se habilitado e disponível;
   * senão, retorna um erro indicando que o fallback HTML5 deve ser usado.
   * @returns {Promise<{cancelled: boolean, text: string|null, format: string|null}>}
   */
  BarcodeScannerMLKit.scan = function () {
    if (!_config.enabled) {
      return Promise.reject(new Error('Scanner ML Kit desabilitado nas definições.'));
    }
    if (!isMobile()) {
      return Promise.reject(new Error('Scanner nativo só disponível em dispositivo móvel.'));
    }
    var plugin = getNativePlugin();
    if (!plugin) {
      return Promise.reject(
        new Error('Nenhum plugin nativo de scanner instalado. Use fallback HTML5.')
      );
    }
    return BarcodeScannerMLKit.scanNative().catch(function (err) {
      toast(t('scanner.native_error', 'Erro no scanner nativo.'), 'error');
      throw err;
    });
  };

  // -----------------------------------------------------------------------
  // Decodificar código lido (integra com pdv.js / products.js)
  // -----------------------------------------------------------------------
  /**
   * Recebe o texto do código de barras e devolve o produto correspondente
   * do IndexedDB, ou null se não encontrar.
   * @param {string} codigo texto do código de barras
   * @returns {Promise<object|null>}
   */
  BarcodeScannerMLKit.findProductByBarcode = function (codigo) {
    if (!window.db || !window.db.products) {
      return Promise.reject(new Error('Base de dados não disponível.'));
    }
    codigo = String(codigo).trim();
    if (!codigo) return Promise.resolve(null);
    return window.db.products
      .where('barcode')
      .equalsIgnoreCase(codigo)
      .first()
      .then(function (produto) {
        return produto || null;
      })
      .catch(function () {
        return null;
      });
  };

  // Export global
  window.BarcodeScannerMLKit = BarcodeScannerMLKit;
})(window);
