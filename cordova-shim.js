/**
 * cordova-shim.js — Compatibilidade Cordova no desktop (Electron).
 * Substitui cordova.js: emula device, cordova.exec, plugins de impressora
 * e dispara deviceready para que o bundle do app inicialize normalmente.
 */
(function (w) {
  'use strict';

  w.device = {
    platform: 'win32',
    model: 'Desktop PC',
    version: 'Windows',
    uuid: 'nexfatura-desktop-install',
    cordova: 'desktop-shim',
  };

  w.cordova = {
    platform: 'win32',
    version: 'desktop',
    exec: function (sucesso, erro, servico, acao) {
      // Serviços de segurança: no desktop não há assinatura APK/root.
      if (servico === 'AppProtection') {
        if (acao === 'verificarAssinatura') {
          sucesso && sucesso({ assinado: true, valido: true, certSha256: 'desktop', esperado: 'desktop' });
        } else {
          sucesso && sucesso();
        }
        return true;
      }
      if (servico === 'RootDetection') {
        sucesso && sucesso([false, 'desktop: root não aplicável']);
        return true;
      }
      erro && erro('Serviço não disponível no desktop: ' + servico + '/' + acao);
      return false;
    },
  };

  // Plugin bluetooth-serial → imprime pelo Windows ao receber bytes ESC/POS.
  w.bluetoothSerial = {
    list: function (ok) { ok && ok([]); },
    discoverUnpaired: function (ok) { ok && ok([]); },
    isEnabled: function (ok) { ok && ok(true); },
    isConnected: function (ok) { ok && ok(false); },
    connect: function (mac, ok, err) {
      if (w.Desktop) ok && ok(); else err && err('Desktop indisponível');
    },
    disconnect: function (ok) { ok && ok(); },
    write: function (bytes, ok, err) {
      try {
        if (!w.Desktop) throw new Error('Desktop indisponível');
        let texto = '';
        if (bytes && bytes.buffer) {
          const arr = new Uint8Array(bytes.buffer);
          // Extrai apenas os bytes imprimíveis (ignora comandos ESC/POS de controle).
          for (let i = 0; i < arr.length; i++) {
            const c = arr[i];
            if (c === 10) texto += '\n';
            else if (c >= 32 && c !== 127) texto += String.fromCharCode(c);
          }
        } else if (typeof bytes === 'string') {
          texto = bytes.replace(/[\x00-\x09\x0b-\x1f]/g, '');
        }
        w.Desktop.imprimir(texto).then(function () { ok && ok(); }, function (e) { err && err(e.message); });
      } catch (e) {
        err && err(e.message);
      }
    },
  };

  // Plugin BTPrinter → delega para impressão Windows (sem Bluetooth).
  w.BTPrinter = {
    list: function (ok) { ok && ok(['Impressora do Windows']); },
    status: function (ok) { ok && ok(); },
    connect: function (ok) { ok && ok(); },
    print: function (ok, err, texto) {
      if (!w.Desktop) return err && err('Desktop indisponível');
      w.Desktop.imprimir(String(texto || '').replace(/[\x00-\x09\x0b-\x1f]/g, ''))
        .then(function () { ok && ok(); }, function (e) { err && err(e.message); });
    },
    printPOSCommand: function (ok) { ok && ok(); },
  };

  // Notificações locais via Electron.
  w.cordova.plugins = w.cordova.plugins || {};
  w.cordova.plugins.notification = {
    local: {
      schedule: function (opts, ok) {
        w.Desktop && w.Desktop.notificar(opts.title || 'NexFatura', opts.text || opts.body || '');
        ok && ok();
      },
    },
  };

  // v1.21 — leitor USB HID via WebHID (sem dependências nativas).
  // Pistolas em modo teclado enviam relatórios de 8 bytes: modifier, ..., keycode.
  // Mapa HID usage → caractere (o necessário para dígitos, letras e símbolos comuns).
  var HID_MAP = {
    4:'a',5:'b',6:'c',7:'d',8:'e',9:'f',10:'g',11:'h',12:'i',13:'j',14:'k',15:'l',16:'m',
    17:'n',18:'o',19:'p',20:'q',21:'r',22:'s',23:'t',24:'u',25:'v',26:'w',27:'x',28:'y',29:'z',
    30:'1',31:'2',32:'3',33:'4',34:'5',35:'6',36:'7',37:'8',38:'9',39:'0',
    40:'\n',44:' ',45:'-',46:'=',47:'[',48:']',49:'\\',51:';',52:"'",53:'`',54:',',55:'.',56:'/',
    57:'!',58:'@',59:'#',60:'$',61:'%',62:'^',63:'&',64:'*',65:'(',66:')',
    79:'→',80:'←',81:'↓',82:'↑',
  };
  var SHIFT_MAP = {
    30:'!',31:'@',32:'#',33:'$',34:'%',35:'^',36:'&',37:'*',38:'(',39:')',
    45:'_',46:'+',47:'{',48:'}',49:'|',51:':',52:'"',53:'~',54:'<',55:'>',56:'?',
  };
  var bufferHid = '';

  function hidParaTexto(dados) {
    var arr = new Uint8Array(dados);
    var shift = !!(arr[0] & 0x22);
    var out = '';
    for (var i = 0; i < arr.length; i++) {
      var k = arr[i];
      if (k === 0 || k === 1) continue;
      if (k === 40 || k === 0x58) { out += '\n'; continue; } // Enter
      if (k === 42 || k === 0x29) { continue; } // Esc
      var ch = shift && SHIFT_MAP[k] ? SHIFT_MAP[k] : HID_MAP[k];
      if (ch) out += ch;
    }
    return out;
  }

  function emitirCodigo() {
    var codigo = bufferHid.trim();
    bufferHid = '';
    if (codigo.length >= 3 && w.dispatchEvent) {
      w.dispatchEvent(new CustomEvent('nexfatura:hid-barcode', { detail: codigo }));
    }
  }

  function iniciarHid() {
    if (!w.navigator || !w.navigator.hid) return;
    w.navigator.hid.getDevices().then(function (devices) {
      if (devices.length) return dispositivosHid(devices);
      return w.navigator.hid.requestDevice({ filters: [] }).then(dispositivosHid).catch(function () {});
    }).catch(function () {});
  }

  function dispositivosHid(devices) {
    devices.forEach(function (device) {
      try {
        device.open().then(function () {
          device.addEventListener('inputreport', function (e) {
            var texto = hidParaTexto(e.data.buffer || e.data);
            for (var i = 0; i < texto.length; i++) {
              if (texto[i] === '\n') emitirCodigo();
              else bufferHid += texto[i];
            }
          });
        }).catch(function () {});
      } catch (_) {}
    });
  }

  // Tentar automaticamente dispositivos já emparelhados; senão o botão de scan
  // do PDV pode pedir permissão ao utilizador.
  setTimeout(iniciarHid, 1500);
  w.__nexfaturaHid = { start: iniciarHid, map: HID_MAP };

  function ready() {
    setTimeout(function () {
      w.dispatchEvent && w.dispatchEvent(new Event('deviceready'));
      if (w.document && w.document.dispatchEvent) w.document.dispatchEvent(new Event('deviceready'));
    }, 0);
  }
  var doc = w.document;
  if (!doc || doc.readyState === 'complete') ready();
  else doc.addEventListener('DOMContentLoaded', ready);
})(typeof window !== 'undefined' ? window : globalThis);
