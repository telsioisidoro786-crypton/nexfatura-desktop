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
