/**
 * printer.js — Mini-PDV Offline
 * Camada de abstração para impressoras térmicas ESC/POS ligadas por
 * Bluetooth ou USB. Deteta automaticamente as APIs disponíveis no
 * dispositivo/WebView e escolhe o melhor caminho de ligação:
 *
 *  Bluetooth clássico (SPP) → plugin Cordova `cordova-plugin-bluetooth-serial`
 *                              (window.bluetoothSerial) — recomendado, é o
 *                              protocolo usado pela maioria das impressoras
 *                              térmicas económicas de 58mm/80mm.
 *  Bluetooth de baixa energia → Web Bluetooth API (navigator.bluetooth),
 *                              funciona em WebViews Chromium recentes, mas só
 *                              cobre impressoras BLE (menos comuns).
 *  USB                       → WebUSB API (navigator.usb).
 *
 * Se nenhuma API estiver disponível, é sempre oferecida uma alternativa de
 * "Impressão do sistema" (window.print) para que a funcionalidade nunca
 * fique completamente bloqueada em ambientes de desenvolvimento/teste.
 *
 * v1.7 "Impressão à prova de loja": todos os trabalhos passam pela
 * PrintQueue (js/print-queue.js) — nunca há duas impressões a entrelaçar
 * bytes — e cada ligação/escrita tem watchdog com retry único.
 */
(function (window) {
  'use strict';

  // UUIDs típicos usados por muitas impressoras térmicas BLE genéricas
  // (ex.: módulos "GOOJPRT"/"Zjiang"). Podem não servir para todos os
  // modelos — em caso de falha, sugerimos usar Bluetooth clássico (SPP)
  // através do plugin Cordova em vez de Web Bluetooth.
  var BLE_PRINTER_SERVICE = '000018f0-0000-1000-8000-00805f9b34fb';
  var BLE_PRINTER_WRITE_CHAR = '00002af1-0000-1000-8000-00805f9b34fb';

  // Largura de impressão em pontos (dots), a 203dpi, para as duas larguras
  // de papel térmico mais comuns em Angola. Usado para o raster do
  // logótipo (imagem) — o texto usa colunas monospace, ver Printer.columnsForPaperWidth.
  var PAPER_WIDTH_PX = { 58: 384, 80: 576 };

  // -----------------------------------------------------------------------
  // v1.7 "Impressão à prova de loja" — watchdogs de transporte.
  // Sem estes limites, um Bluetooth que cai no meio de uma impressão
  // deixava a Promise pendente para sempre: recibo perdido em silêncio,
  // botão morto e loja a imprimir à mão. Códigos "BT_TIMEOUT:*" são
  // traduzidos em mensagens claras por Printer.describeError.
  // -----------------------------------------------------------------------
  var CONNECT_TIMEOUT_MS = 10000; // ligação ao dispositivo
  var WRITE_TIMEOUT_MS = 20000; // payload completo (recibos são pequenos)
  var CHUNK_TIMEOUT_MS = 5000; // cada bloco GATT/BLE
  var CHUNK_DELAY_MS = 25; // respiro entre blocos BLE

  /** Promise com watchdog: rejeita com BT_TIMEOUT:<label> se não resolver em `ms`. */
  function withTimeout(promise, ms, label) {
    return new Promise(function (resolve, reject) {
      var done = false;
      var timer = setTimeout(function () {
        if (done) return;
        done = true;
        reject(new Error(`BT_TIMEOUT:${label}`));
      }, ms);
      promise.then(
        function (value) {
          if (done) return;
          done = true;
          clearTimeout(timer);
          resolve(value);
        },
        function (err) {
          if (done) return;
          done = true;
          clearTimeout(timer);
          reject(err);
        }
      );
    });
  }

  function delay(ms) {
    return new Promise(function (resolve) {
      setTimeout(resolve, ms);
    });
  }

  /** Devolve a largura útil de impressão em pontos para uma dada largura de papel ('58' ou '80'). */
  function pxForPaperWidth(paperWidth) {
    return PAPER_WIDTH_PX[paperWidth] || PAPER_WIDTH_PX['58'];
  }

  /** Devolve o número de colunas de texto monospace para uma dada largura de papel. */
  function columnsForPaperWidth(paperWidth) {
    return paperWidth === '80' ? 48 : 32;
  }

  // -----------------------------------------------------------------------
  // Capacidades do dispositivo
  // -----------------------------------------------------------------------
  function capabilities() {
    return {
      bluetoothSerial: !!window.bluetoothSerial, // cordova-plugin-bluetooth-serial
      webBluetooth: !!navigator.bluetooth,
      webUsb: !!navigator.usb,
      systemPrint: true, // window.print() está sempre disponível como último recurso
    };
  }

  // -----------------------------------------------------------------------
  // Permissões de execução (Android 12+ exige BLUETOOTH_CONNECT/SCAN)
  // -----------------------------------------------------------------------

  /** Versão do Android inferida do user-agent (0 quando desconhecida/browser). */
  function androidVersion() {
    var m = /Android\s+(\d+)/i.exec(navigator.userAgent || '');
    return m ? parseInt(m[1], 10) : 0;
  }

  function permissionsPlugin() {
    return window.cordova && window.cordova.plugins ? window.cordova.plugins.permissions : null;
  }

  function hasPermission(perms, perm) {
    return new Promise(function (resolve) {
      perms.hasPermission(
        perm,
        function (st) {
          resolve(!!(st && st.hasPermission));
        },
        function () {
          resolve(false);
        }
      );
    });
  }

  function requestPermissions(perms, list, confirmPerm) {
    return new Promise(function (resolve) {
      perms.requestPermissions(
        list,
        function () {
          resolve(true);
        },
        function () {
          resolve(false);
        }
      );
    }).then(function (requested) {
      if (!requested) return false;
      return hasPermission(perms, confirmPerm);
    });
  }

  /**
   * Garante BLUETOOTH_CONNECT (+ SCAN) antes de qualquer operação Bluetooth.
   * Em Android < 12 ou fora do Cordova não há nada a pedir → resolve true.
   * Resolve false quando o utilizador nega — o chamador converte em erro claro.
   */
  async function ensureBluetoothPermissions() {
    var perms = permissionsPlugin();
    if (!perms || androidVersion() < 12) return true;
    var P_CONNECT = perms.BLUETOOTH_CONNECT || 'android.permission.BLUETOOTH_CONNECT';
    var P_SCAN = perms.BLUETOOTH_SCAN || 'android.permission.BLUETOOTH_SCAN';
    var granted = await hasPermission(perms, P_CONNECT);
    return granted ? true : requestPermissions(perms, [P_CONNECT, P_SCAN], P_CONNECT);
  }

  /** Descoberta de dispositivos visíveis exige localização no Android ≤ 11. */
  async function ensureLocationForScan() {
    var perms = permissionsPlugin();
    if (!perms || androidVersion() > 30) return true;
    var P_LOC = perms.ACCESS_FINE_LOCATION || 'android.permission.ACCESS_FINE_LOCATION';
    var granted = await hasPermission(perms, P_LOC);
    return granted ? true : requestPermissions(perms, [P_LOC], P_LOC);
  }

  // -----------------------------------------------------------------------
  // Descoberta de dispositivos
  // -----------------------------------------------------------------------

  /** Lista dispositivos Bluetooth. Prefere o plugin Cordova (SPP clássico). */
  async function scanBluetooth() {
    if (!window.bluetoothSerial && !(navigator && navigator.bluetooth)) {
      throw new Error('NO_BLUETOOTH_API');
    }
    var granted = await ensureBluetoothPermissions();
    if (!granted) throw new Error('BT_PERM_DENIED');

    if (window.bluetoothSerial) {
      return new Promise(function (resolve, reject) {
        window.bluetoothSerial.list(
          function (devices) {
            var paired = (devices || []).map(function (d) {
              return {
                name: d.name || d.address,
                identifier: d.address,
                transport: 'bluetoothSerial',
                paired: true,
              };
            });
            if (paired.length > 0) {
              resolve(paired);
              return;
            }

            // Nada emparelhado: procura impressoras ligadas/visíveis agora.
            ensureLocationForScan().then(function (locOk) {
              if (!locOk) {
                resolve(paired);
                return;
              }
              // Nome correto no cordova-plugin-bluetooth-serial é
              // `discoverUnpaired` (não `discoverUnpairedDevices`).
              // Antes, a descoberta falhava em silêncio e só apareciam
              // dispositivos já emparelhados — impressora nova nunca aparecia.
              window.bluetoothSerial.discoverUnpaired(
                function (found) {
                  var seen = {};
                  paired
                    .concat(
                      (found || []).map(function (d) {
                        return {
                          name: d.name || d.address,
                          identifier: d.address,
                          transport: 'bluetoothSerial',
                          paired: false,
                        };
                      })
                    )
                    .forEach(function (d) {
                      seen[d.identifier] = d;
                    });
                  resolve(
                    Object.keys(seen).map(function (k) {
                      return seen[k];
                    })
                  );
                },
                function () {
                  resolve(paired);
                }
              ); // descoberta falhou → fica com os emparelhados
            });
          },
          function (err) {
            reject(new Error(`Falha ao aceder ao Bluetooth: ${err}`));
          }
        );
      });
    }

    return navigator.bluetooth
      .requestDevice({
        acceptAllDevices: true,
        optionalServices: [BLE_PRINTER_SERVICE],
      })
      .then(function (device) {
        return [
          {
            name: device.name || 'Dispositivo Bluetooth',
            identifier: device.id,
            transport: 'webBluetooth',
            _device: device,
          },
        ];
      });
  }

  /** Seleciona um dispositivo USB via WebUSB (browser/dev; ver NO_USB_API). */
  async function scanUsb() {
    if (!(navigator && navigator.usb)) throw new Error('NO_USB_API');
    return navigator.usb.requestDevice({ acceptAllDevices: true }).then(function (device) {
      return [
        {
          name:
            device.productName ||
            `USB ${device.vendorId.toString(16)}:${device.productId.toString(16)}`,
          identifier: `${device.vendorId}:${device.productId}`,
          transport: 'webUsb',
          _device: device,
        },
      ];
    });
  }

  // -----------------------------------------------------------------------
  // Construção de comandos ESC/POS
  // -----------------------------------------------------------------------
  var ESC = 0x1b,
    GS = 0x1d,
    LF = 0x0a;

  function concatBytes(arrays) {
    var total = arrays.reduce(function (sum, a) {
      return sum + a.length;
    }, 0);
    var out = new Uint8Array(total);
    var offset = 0;
    arrays.forEach(function (a) {
      out.set(a, offset);
      offset += a.length;
    });
    return out;
  }

  function textToBytes(text) {
    // A maioria das impressoras térmicas económicas usa uma página de
    // código de 8 bits (CP437/850) em vez de UTF-8. Fazemos uma conversão
    // simples para Latin-1, que cobre corretamente os acentos do português.
    var bytes = [];
    for (var i = 0; i < text.length; i++) {
      var code = text.charCodeAt(i);
      bytes.push(code <= 0xff ? code : 0x3f); // '?' para caracteres fora do intervalo
    }
    return new Uint8Array(bytes);
  }

  /** Converte uma imagem (dataURL) num bitmap ESC/POS raster (comando GS v 0). */
  function imageToEscPosRaster(dataUrl, targetWidthPx) {
    return new Promise(function (resolve, reject) {
      var img = new Image();
      img.onload = function () {
        try {
          var scale = targetWidthPx / img.width;
          var w = targetWidthPx;
          var h = Math.round(img.height * scale);
          var canvas = document.createElement('canvas');
          canvas.width = w;
          canvas.height = h;
          var ctx = canvas.getContext('2d');
          ctx.fillStyle = '#fff';
          ctx.fillRect(0, 0, w, h);
          ctx.drawImage(img, 0, 0, w, h);
          var imageData = ctx.getImageData(0, 0, w, h).data;

          var widthBytes = Math.ceil(w / 8);
          var raster = new Uint8Array(widthBytes * h);
          for (var y = 0; y < h; y++) {
            for (var x = 0; x < w; x++) {
              var idx = (y * w + x) * 4;
              var lum =
                0.299 * imageData[idx] + 0.587 * imageData[idx + 1] + 0.114 * imageData[idx + 2];
              var isBlack = lum < 150;
              if (isBlack) {
                var byteIndex = y * widthBytes + (x >> 3);
                raster[byteIndex] |= 0x80 >> (x % 8);
              }
            }
          }

          var header = new Uint8Array([
            GS,
            0x76,
            0x30,
            0x00,
            widthBytes & 0xff,
            (widthBytes >> 8) & 0xff,
            h & 0xff,
            (h >> 8) & 0xff,
          ]);
          resolve(concatBytes([header, raster]));
        } catch (err) {
          reject(err);
        }
      };
      img.onerror = function () {
        reject(new Error('Falha ao carregar o logótipo.'));
      };
      img.src = dataUrl;
    });
  }

  /**
   * Constrói os bytes ESC/POS completos para um recibo de texto, com
   * logótipo opcional no cabeçalho.
   * @param {string} text texto do recibo (linhas separadas por \n)
   * @param {object} opts { logoDataUrl, paperWidthPx }
   */
  async function buildReceiptBytes(text, opts) {
    opts = opts || {};
    var parts = [new Uint8Array([ESC, 0x40])]; // ESC @  → inicializar

    if (opts.logoDataUrl) {
      var rasterWidthPx = opts.paperWidthPx || pxForPaperWidth(opts.paperWidth || '58');
      try {
        var raster = await imageToEscPosRaster(opts.logoDataUrl, rasterWidthPx);
        parts.push(new Uint8Array([ESC, 0x61, 0x01])); // centrar
        parts.push(raster);
        parts.push(new Uint8Array([LF]));
        parts.push(new Uint8Array([ESC, 0x61, 0x00])); // alinhar à esquerda
      } catch (e) {
        // logótipo falhou a converter — ignora e segue sem ele
      }
    }

    parts.push(textToBytes(text));
    parts.push(new Uint8Array([LF, LF, LF]));
    parts.push(new Uint8Array([GS, 0x56, 0x42, 0x00])); // corte parcial de papel
    return concatBytes(parts);
  }

  // -----------------------------------------------------------------------
  // Ligação e impressão
  // -----------------------------------------------------------------------

  /** Liga a uma impressora previamente guardada (registo da tabela `printers`). */
  async function connect(printer) {
    if (printer.type === 'bluetooth') {
      // Android 12+: ligar/ler exige BLUETOOTH_CONNECT concedido em runtime.
      var granted = await ensureBluetoothPermissions();
      if (!granted) throw new Error('BT_PERM_DENIED');
      return connectBluetooth(printer);
    }

    if (printer.type === 'usb') {
      if (!navigator.usb) throw new Error('NO_USB_API');
      var devices = await navigator.usb.getDevices();
      var vp = printer.identifier.split(':');
      var device = devices.find(function (d) {
        return d.vendorId === parseInt(vp[0], 10) && d.productId === parseInt(vp[1], 10);
      });
      if (!device) throw new Error('Dispositivo USB não encontrado. Volte a ligar em Definições.');
      await device.open();
      await device.selectConfiguration(1);
      await device.claimInterface(0);
      var iface = device.configuration.interfaces[0].alternate;
      var outEndpoint = iface.endpoints.find(function (e) {
        return e.direction === 'out';
      });
      if (!outEndpoint) throw new Error('Endpoint USB de saída não encontrado.');
      return {
        transport: 'webUsb',
        device: device,
        endpoint: outEndpoint.endpointNumber,
        printer: printer,
      };
    }

    throw new Error('TIPO_DESCONHECIDO');
  }

  /** Ligação Bluetooth propriamente dita (após permissões garantidas). */
  async function connectBluetooth(printer) {
    if (window.bluetoothSerial) {
      // Watchdog: o plugin pode ficar mudo se o aparelho saiu do alcance
      // ou a impressora foi desligada a meio do dia.
      return withTimeout(
        new Promise(function (resolve, reject) {
          window.bluetoothSerial.connect(
            printer.identifier,
            function () {
              resolve({ transport: 'bluetoothSerial', printer: printer });
            },
            function (err) {
              reject(new Error(`Não foi possível ligar via Bluetooth: ${err}`));
            }
          );
        }),
        CONNECT_TIMEOUT_MS,
        'BT_CONNECT'
      );
    }
    if (navigator.bluetooth) {
      var devices = await navigator.bluetooth.getDevices();
      var device = devices.find(function (d) {
        return d.id === printer.identifier;
      });
      if (!device)
        throw new Error('Dispositivo Bluetooth não encontrado. Volte a emparelhar em Definições.');
      var server = await withTimeout(device.gatt.connect(), CONNECT_TIMEOUT_MS, 'BT_CONNECT');
      var service = await server.getPrimaryService(BLE_PRINTER_SERVICE);
      var characteristic = await service.getCharacteristic(BLE_PRINTER_WRITE_CHAR);
      return { transport: 'webBluetooth', characteristic: characteristic, printer: printer };
    }
    throw new Error('NO_BLUETOOTH_API');
  }

  async function writeBytes(connection, bytes) {
    if (connection.transport === 'bluetoothSerial') {
      return withTimeout(
        new Promise(function (resolve, reject) {
          window.bluetoothSerial.write(bytes.buffer, resolve, function (err) {
            reject(new Error(`Falha ao enviar dados para a impressora: ${err}`));
          });
        }),
        WRITE_TIMEOUT_MS,
        'BT_WRITE'
      );
    }
    if (connection.transport === 'webBluetooth') {
      // Fragmenta em blocos de 180 bytes (limite comum de MTU em GATT writes)
      var chunks = [];
      for (var i = 0; i < bytes.length; i += 180) chunks.push(bytes.slice(i, i + 180));
      // v1.7 — pacing entre blocos: sem respiro, firmwares BLE económicos
      // descartam blocos do meio da impressão → metade do recibo em branco.
      return chunks.reduce(function (chain, chunk) {
        return chain.then(function () {
          return withTimeout(
            connection.characteristic.writeValue(chunk),
            CHUNK_TIMEOUT_MS,
            'BT_WRITE'
          ).then(function () {
            return delay(CHUNK_DELAY_MS);
          });
        });
      }, Promise.resolve());
    }
    if (connection.transport === 'webUsb') {
      return withTimeout(
        connection.device.transferOut(connection.endpoint, bytes),
        WRITE_TIMEOUT_MS,
        'USB_WRITE'
      );
    }
    throw new Error('TRANSPORTE_DESCONHECIDO');
  }

  /** Imprime uma vez: construir bytes → ligar → escrever. Sem fila nem retry. */
  async function printOnce(printer, text, opts) {
    var bytes = await buildReceiptBytes(text, opts);
    var connection = await connect(printer);
    return writeBytes(connection, bytes);
  }

  /**
   * Envia um recibo de texto para uma impressora guardada.
   * v1.7 "à prova de loja":
   *  - Todos os trabalhos passam pela PrintQueue — impressões concorrentes
   *    (recibo + etiquetas, dois toques rápidos) entrelaçavam bytes no
   *    mesmo socket e produziam lixo impresso.
   *  - UM retry com ligação nova resolve a maioria das quedas transitórias
   *    de Bluetooth; falhas que exigem ação do utilizador (permissões,
   *    API em falta) não são repetidas.
   * Faz fallback para impressão do sistema caso não exista nenhuma API de
   * ligação disponível.
   */
  async function print(printer, text, opts) {
    if (!printer) return printViaSystem(text);

    // v1.16.1 — impressoras descobertas via plugin BTPrinter usam a camada
    // ESC/POS dedicada (o nome é o identificador, não um MAC). Delegamos antes
    // da fila porque o EscposPrinter já serializa pelo PrintQueue.
    if (
      printer.transport === 'escpos-bluetooth' &&
      window.EscposPrinter &&
      window.EscposPrinter.isAvailable()
    ) {
      await window.EscposPrinter.loadConfig();
      return window.EscposPrinter.print(printer, text);
    }

    // Use window.PrintQueue.enqueue instead of import
    var enqueue = window.PrintQueue && window.PrintQueue.enqueue;
    if (!enqueue) return printOnce(printer, text, opts);
    return enqueue(async function () {
      try {
        return await printOnce(printer, text, opts);
      } catch (err) {
        var msg = String((err && err.message) || err);
        // Exigem ação do utilizador — repetir não ajuda.
        if (
          msg.includes('BT_PERM_DENIED') ||
          msg.startsWith('NO_') ||
          msg.includes('TIPO_DESCONHECIDO') ||
          msg.includes('não encontrado')
        ) {
          throw err;
        }
        await delay(600);
        return printOnce(printer, text, opts);
      }
    });
  }

  /**
   * Traduz erros de impressão em mensagens acionáveis para a loja.
   * v7 descrevia só permissões; v1.7 cobre os watchdogs e o retry falhado.
   */
  function describeError(err) {
    var msg = (err && err.message) || String(err || '');
    if (msg.includes('BT_PERM_DENIED'))
      return 'Permissão de Bluetooth negada. Autorize "Dispositivos próximos" para a aplicação nas definições do Android.';
    if (msg.includes('NO_BLUETOOTH_API')) return 'Bluetooth indisponível neste dispositivo.';
    if (msg.includes('NO_USB_API'))
      return 'Impressão USB direta não suportada no aplicativo. Use uma impressora Bluetooth ou "Impressão do sistema".';
    if (msg.includes('BT_TIMEOUT:BT_CONNECT'))
      return 'A impressora não respondeu à ligação (10s). Verifique se está ligada e ao alcance.';
    if (msg.includes('BT_TIMEOUT:BT_WRITE'))
      return 'A impressora parou a meio da impressão. Verifique papel/bateria e tente de novo.';
    if (msg.includes('BT_TIMEOUT:'))
      return 'A impressora demorou demasiado a responder. Tente novamente.';
    if (
      msg.includes('Falha ao enviar dados') ||
      msg.includes('Não foi possível ligar via Bluetooth')
    ) {
      return 'Ligação à impressora falhou após uma tentativa de recuperação. Aproxime os aparelhos e volte a tentar.';
    }
    if (msg.includes('Dispositivo USB não encontrado') || msg.includes('Volte a emparelhar'))
      return msg;
    return msg;
  }

  /** Alternativa universal: abre o diálogo de impressão do sistema (útil em
   *  testes, ambientes sem impressora térmica emparelhada, ou impressoras
   *  Wi-Fi/rede geridas pelo próprio sistema operativo). */
  async function printViaSystem(text) {
    return new Promise(function (resolve) {
      var win = window.open('', '_blank', 'width=380,height=600');
      if (!win) {
        resolve(false);
        return;
      }
      win.document.write(
        `<html><head><title>Recibo</title><style>` +
          `body{font-family:ui-monospace,Menlo,Consolas,monospace;white-space:pre-wrap;` +
          `font-size:12px;padding:12px;}</style></head><body>${text
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')}</body></html>`
      );
      win.document.close();
      win.focus();
      setTimeout(function () {
        win.print();
        resolve(true);
      }, 300);
    });
  }

  // Compatibilidade: manter global window.Printer
  var Printer = {
    pxForPaperWidth: pxForPaperWidth,
    columnsForPaperWidth: columnsForPaperWidth,
    capabilities: capabilities,
    androidVersion: androidVersion,
    ensureBluetoothPermissions: ensureBluetoothPermissions,
    ensureLocationForScan: ensureLocationForScan,
    scanBluetooth: scanBluetooth,
    scanUsb: scanUsb,
    buildReceiptBytes: buildReceiptBytes,
    connect: connect,
    print: print,
    describeError: describeError,
    printViaSystem: printViaSystem,
  };

  if (typeof window !== 'undefined') {
    window.Printer = Printer;
  }
})(window);
