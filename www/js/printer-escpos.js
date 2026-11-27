/**
 * printer-escpos.js — NexFatura v1.16.1+
 *
 * Impressão térmica ESC/POS via plugin Cordova `cordova-bluetooth-printer-plugin`
 * (window.BTPrinter), alternativa ao transporte SPP genérico de printer.js.
 *
 * API REAL do plugin instalado (confirmada em
 * plugins/cordova-bluetooth-printer-plugin/www/BluetoothPrinter.js):
 *   BTPrinter.status(success, error)
 *   BTPrinter.list(success, error)               -> array de NOMES (strings)
 *   BTPrinter.connect(success, error, name)      -> callback PRIMEIRO
 *   BTPrinter.disconnect(success, error)
 *   BTPrinter.print(success, error, str)         -> texto (codificado IBM860 no Java)
 *   BTPrinter.printPOSCommand(success, error, hex) -> ex.: "1D 56 42 00"
 *
 * A versão anterior deste arquivo chamava printText/printQRCode/printBarcode
 * e usava connect(name, ok, err) — nenhum desses métodos existe no plugin,
 * pelo que isAvailable() devolvia sempre false e a impressão nunca funcionava.
 * Agora usamos apenas a API real e geramos QR/código de barras como comandos
 * ESC/POS brutos via printPOSCommand.
 *
 * Todo o fluxo passa pelo PrintQueue para evitar entrelaçamento de bytes.
 */

(function (window) {
  'use strict';

  var EscposPrinter = {};
  var _config = { enabled: false };

  // -----------------------------------------------------------------------
  // Helpers
  // -----------------------------------------------------------------------
  function delay(ms) {
    return new Promise(function (resolve) {
      setTimeout(resolve, ms);
    });
  }

  function errMsg(err) {
    return (err && err.message) || (typeof err === 'string' ? err : 'erro desconhecido');
  }

  function toHex(bytes) {
    return Array.prototype.map
      .call(bytes, function (b) {
        return ('0' + (b & 0xff).toString(16)).slice(-2).toUpperCase();
      })
      .join(' ');
  }

  // -----------------------------------------------------------------------
  // Configuração
  // -----------------------------------------------------------------------
  EscposPrinter.configure = function (opts) {
    opts = opts || {};
    if (opts.enabled != null) _config.enabled = Boolean(opts.enabled);
    return _config;
  };

  EscposPrinter.loadConfig = function () {
    if (!window.db || !window.db.settings) return Promise.resolve(_config);
    return window.db.settings
      .get(1)
      .then(function (s) {
        if (s) _config.enabled = Boolean(s.escposEnabled);
        return _config;
      })
      .catch(function () {
        return _config;
      });
  };

  /**
   * Disponível quando o plugin expõe `print` e `printPOSCommand`.
   * (Antes testava `printText`, que não existe → sempre false.)
   */
  EscposPrinter.isAvailable = function () {
    var p = window.BTPrinter;
    return !!(
      p &&
      typeof p.print === 'function' &&
      typeof p.printPOSCommand === 'function' &&
      typeof p.connect === 'function' &&
      typeof p.list === 'function'
    );
  };

  /** Lista impressoras (o plugin devolve nomes, não objetos). */
  EscposPrinter.list = function () {
    if (!EscposPrinter.isAvailable()) {
      return Promise.reject(new Error('Plugin de impressora térmica não disponível.'));
    }
    return new Promise(function (resolve, reject) {
      window.BTPrinter.list(
        function (devices) {
          resolve(
            (devices || []).map(function (d) {
              var nome = typeof d === 'string' ? d : d.name || d.address || 'Impressora';
              return {
                name: nome,
                identifier: nome, // o plugin conecta por NOME
                transport: 'escpos-bluetooth',
                paired: true,
              };
            })
          );
        },
        function (err) {
          reject(new Error('Falha ao listar impressoras: ' + errMsg(err)));
        }
      );
    });
  };

  /** Liga à impressora pelo nome (API real: callbacks primeiro). */
  function connectByName(nome) {
    return new Promise(function (resolve, reject) {
      window.BTPrinter.connect(
        function () {
          resolve();
        },
        function (err) {
          reject(new Error('Não foi possível ligar à impressora: ' + errMsg(err)));
        },
        nome
      );
    });
  }

  /** Envia texto (IBM860 no lado nativo). */
  function printTextRaw(texto) {
    return new Promise(function (resolve, reject) {
      window.BTPrinter.print(
        function () {
          resolve();
        },
        function (err) {
          reject(new Error('Falha ao enviar dados para a impressora: ' + errMsg(err)));
        },
        texto
      );
    });
  }

  /** Envia uma sequência de bytes ESC/POS como hex string. */
  function printCommand(bytes) {
    return new Promise(function (resolve, reject) {
      window.BTPrinter.printPOSCommand(
        function () {
          resolve();
        },
        function (err) {
          reject(new Error('Falha ao enviar comando ESC/POS: ' + errMsg(err)));
        },
        toHex(bytes)
      );
    });
  }

  /**
   * Imprime um recibo completo: conecta, envia o texto, corta o papel.
   * @param {object} printer { name, identifier, transport }
   * @param {string} texto texto/ESC-POS pronto
   */
  EscposPrinter.printText = function (printer, texto) {
    if (!EscposPrinter.isAvailable()) {
      return Promise.reject(new Error('Plugin de impressora térmica não disponível.'));
    }
    // v1.21 — o gate `escposEnabled` foi removido: a delegação em Printer.print
    // só encaminha aqui impressoras com transport 'escpos-bluetooth', portanto
    // a própria seleção da impressora já é a autorização explícita.
    var nome = (printer && (printer.identifier || printer.name)) || printer;
    if (!nome) return Promise.reject(new Error('Impressora não informada.'));

    return connectByName(nome)
      .then(function () {
        return printTextRaw(texto || '');
      })
      .then(function () {
        return printCommand([0x1d, 0x56, 0x42, 0x00]); // GS V B 0 — corte parcial
      });
  };

  /** Imprime pelo PrintQueue (serialização) com um retry em falhas transitórias. */
  EscposPrinter.print = function (printer, texto) {
    if (!printer) return Promise.reject(new Error('Impressora não informada.'));
    var enqueue = window.PrintQueue && window.PrintQueue.enqueue;
    if (!enqueue) return EscposPrinter.printText(printer, texto);

    return enqueue(function () {
      return EscposPrinter.printText(printer, texto).catch(function (err) {
        var msg = String((err && err.message) || err);
        if (
          msg.includes('não disponível') ||
          msg.includes('desabilitada') ||
          msg.includes('Não foi possível ligar')
        ) {
          throw err;
        }
        return delay(600).then(function () {
          return EscposPrinter.printText(printer, texto);
        });
      });
    });
  };

  // -----------------------------------------------------------------------
  // Comandos ESC/POS (helpers)
  // -----------------------------------------------------------------------
  EscposPrinter.cmdInit = function () {
    return String.fromCharCode(0x1b, 0x40);
  };
  EscposPrinter.cmdBoldOn = function () {
    return String.fromCharCode(0x1b, 0x45, 0x01);
  };
  EscposPrinter.cmdBoldOff = function () {
    return String.fromCharCode(0x1b, 0x45, 0x00);
  };
  EscposPrinter.cmdCenter = function () {
    return String.fromCharCode(0x1b, 0x61, 0x01);
  };
  EscposPrinter.cmdLeft = function () {
    return String.fromCharCode(0x1b, 0x61, 0x00);
  };
  EscposPrinter.cmdRight = function () {
    return String.fromCharCode(0x1b, 0x61, 0x02);
  };
  EscposPrinter.cmdCut = function () {
    return String.fromCharCode(0x1d, 0x56, 0x42, 0x00);
  };
  EscposPrinter.cmdFeed = function (n) {
    return String.fromCharCode(0x1b, 0x64, n);
  };

  /**
   * Gera comandos ESC/POS para QR Code (GS ( k) — modelo 2, correção M.
   * Devolve um array de arrays de bytes (um comando por chamada).
   */
  EscposPrinter.cmdQrCode = function (data) {
    var texto = String(data || '');
    var bytes = [];
    for (var i = 0; i < texto.length; i++) {
      var c = texto.charCodeAt(i);
      bytes.push(c <= 0xff ? c : 0x3f);
    }
    var n = bytes.length + 2;
    var pL = n & 0xff;
    var pH = (n >> 8) & 0xff;
    return [
      // GS ( k  pL pH  cn 49 65 0  — seleciona modelo QR (cn=49, fn=65)
      [0x1d, 0x28, 0x6b, pL, pH, 0x31, 0x41, 0x00],
      // GS ( k  pL pH  cn 49 66  m  — tamanho do módulo (m=6) e tipo de erro (0)
      [0x1d, 0x28, 0x6b, 0x03, 0x00, 0x31, 0x42, 0x06, 0x00],
      // GS ( k  pL pH  cn 49 67  — grava os dados
      [0x1d, 0x28, 0x6b, pL, pH, 0x31, 0x43].concat(bytes),
      // GS ( k  pL pH  cn 49 81  48 — imprime o QR
      [0x1d, 0x28, 0x6b, 0x03, 0x00, 0x31, 0x51, 0x30],
    ];
  };

  /**
   * Gera comandos ESC/POS para código de barras CODE128 (GS h / GS k).
   */
  EscposPrinter.cmdBarcode = function (data) {
    var texto = String(data || '');
    var bytes = [];
    for (var i = 0; i < texto.length; i++) bytes.push(texto.charCodeAt(i) & 0xff);
    return [
      [0x1d, 0x68, 0x28], // GS h 40 — altura
      [0x1d, 0x6b, 0x49, bytes.length].concat(bytes), // GS k 73 (CODE128) n data
    ];
  };

  /** Imprime um QR e/ou código de barras na impressora ligada. */
  EscposPrinter.printQr = function (printer, data) {
    var cmds = EscposPrinter.cmdQrCode(data);
    var nome = (printer && (printer.identifier || printer.name)) || printer;
    return connectByName(nome).then(function () {
      return cmds.reduce(function (chain, bytes) {
        return chain.then(function () {
          return printCommand(bytes);
        });
      }, Promise.resolve());
    });
  };

  EscposPrinter.printBarcode = function (printer, data) {
    var cmds = EscposPrinter.cmdBarcode(data);
    var nome = (printer && (printer.identifier || printer.name)) || printer;
    return connectByName(nome).then(function () {
      return cmds.reduce(function (chain, bytes) {
        return chain.then(function () {
          return printCommand(bytes);
        });
      }, Promise.resolve());
    });
  };

  /** Recibo simples: texto + alimentação + corte. */
  EscposPrinter.buildReceipt = function (linhas, opts) {
    opts = opts || {};
    var partes = [EscposPrinter.cmdInit()];
    if (opts.logoCentered !== false) partes.push(EscposPrinter.cmdCenter());
    (linhas || []).forEach(function (linha) {
      partes.push(linha, '\n');
    });
    partes.push(EscposPrinter.cmdFeed(3));
    if (opts.cut !== false) partes.push(EscposPrinter.cmdCut());
    return partes.join('');
  };

  window.EscposPrinter = EscposPrinter;
  if (typeof module !== 'undefined' && module.exports) module.exports = EscposPrinter;
})(typeof window !== 'undefined' ? window : globalThis);
