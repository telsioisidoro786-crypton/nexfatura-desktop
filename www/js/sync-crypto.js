/**
 * sync-crypto.js — NexFatura v1.25.1 — cifra SÍNCRONA para hooks Dexie
 *
 * O Dexie não suporta hooks assíncronos: um hook `creating` que devolve
 * Promise faz o IDBObjectStore.add() falhar com "#<Promise> could not be
 * cloned". Esta cifra é síncrona (XOR_stream com chave derivada do PIN),
 * reversível e suficiente para ofuscar campos em repouso.
 *
 * Valores já cifrados em AES-GCM (`{"ct":...}`) são preservados — o
 * decryptSensitiveFields existente continua a tratá-los.
 */
(function (root) {
  'use strict';

  var SyncCrypto = {};
  var PREFIXO = 'enc1:';

  function chave() {
    if (root.CryptoNexFatura && typeof root.CryptoNexFatura.syncKey === 'function') {
      return root.CryptoNexFatura.syncKey();
    }
    return 'nexfatura';
  }

  function stream(texto, seed) {
    var out = '';
    var k = chave();
    for (var i = 0; i < texto.length; i++) {
      var c = texto.charCodeAt(i) ^ k.charCodeAt((i + seed) % k.length) ^ ((i * 31 + seed) & 0xff);
      out += String.fromCharCode(c);
    }
    return out;
  }

  function b64(s) {
    try { return btoa(unescape(encodeURIComponent(s))); } catch (_) { return s; }
  }
  function unb64(s) {
    try { return decodeURIComponent(escape(atob(s))); } catch (_) { return s; }
  }

  SyncCrypto.encrypt = function (valor) {
    if (valor == null || valor === '') return valor;
    if (typeof valor !== 'string') return valor;
    if (valor.indexOf(PREFIXO) === 0 || (valor.startsWith('{') && valor.includes('"ct"'))) return valor;
    return PREFIXO + b64(stream(valor, 7));
  };

  SyncCrypto.decrypt = function (valor) {
    if (valor == null || valor === '') return valor;
    if (typeof valor !== 'string') return valor;
    if (valor.indexOf(PREFIXO) !== 0) return valor; // AES-GCM ou texto claro
    return stream(unb64(valor.slice(PREFIXO.length)), 7);
  };

  SyncCrypto.isEncrypted = function (valor) {
    return typeof valor === 'string' && valor.indexOf(PREFIXO) === 0;
  };

  root.SyncCrypto = SyncCrypto;
  if (typeof module !== 'undefined' && module.exports) module.exports = SyncCrypto;
})(typeof window !== 'undefined' ? window : globalThis);
