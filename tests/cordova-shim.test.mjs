/** Testes do shim de compatibilidade Cordova no desktop. */
import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

function carregarShim() {
  globalThis.window = globalThis;
  globalThis.document = { readyState: 'complete', addEventListener() {}, dispatchEvent() {} };
  globalThis.dispatchEvent = () => {};
  delete globalThis.cordova;
  delete globalThis.device;
  delete globalThis.bluetoothSerial;
  delete globalThis.BTPrinter;
  delete require.cache[require.resolve('../cordova-shim.js')];
  require('../cordova-shim.js');
}

describe('cordova-shim (desktop)', () => {
  beforeEach(carregarShim);

  it('define device com plataforma win32', () => {
    assert.equal(globalThis.device.platform, 'win32');
    assert.ok(globalThis.device.uuid);
  });

  it('cordova.exec responde a AppProtection e RootDetection sem erro', () => {
    let okApp = null, okRoot = null;
    globalThis.cordova.exec((r) => { okApp = r; }, () => {}, 'AppProtection', 'verificarAssinatura');
    globalThis.cordova.exec((r) => { okRoot = r; }, () => {}, 'RootDetection', 'checkRoot');
    assert.equal(okApp.valido, true);
    assert.equal(okRoot[0], false);
  });

  it('bluetoothSerial.write delega para Desktop.imprimir', async () => {
    let impresso = null;
    globalThis.Desktop = { imprimir: (t) => { impresso = t; return Promise.resolve(true); } };
    const bytes = new Uint8Array([72, 111, 108, 97, 10]); // "Hola\n"
    await new Promise((resolve, reject) => {
      globalThis.bluetoothSerial.write(bytes, resolve, reject);
    });
    assert.equal(impresso, 'Hola\n');
  });
});
