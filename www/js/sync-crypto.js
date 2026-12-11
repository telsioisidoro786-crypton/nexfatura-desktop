/**
 * sync-crypto.js — NexFatura v1.26.2 — cifra SÍNCRONA para hooks Dexie
 *
 * O Dexie não suporta hooks assíncronos. Esta cifra usa um keystream
 * HMAC-like (SHA-256 de chave aleatória por instalação + contador) com MAC
 * de integridade — SEM chave fixa, SEM fallback previsível.
 *
 * Formato: enc2:<base64(cipher||mac)>  — 16 bytes de MAC (SHA-256 truncado).
 * Valores antigos enc1: continuam a ser lidos (migração progressiva).
 */
(function (root) {
  'use strict';

  var SyncCrypto = {};
  var PREFIXO = 'enc2:';
  var PREFIXO_ANTIGO = 'enc1:';
  var CHAVE_KEY = 'nexfatura_field_key';
  var _chave = null;

  /** Chave aleatória de 32 bytes por instalação — nunca derivada de string fixa. */
  function chave() {
    if (_chave) return _chave;
    var s = null;
    try { s = root.localStorage && root.localStorage.getItem(CHAVE_KEY); } catch (_) {}
    if (!s) {
      var bytes = new Uint8Array(32);
      (root.crypto || crypto).getRandomValues(bytes);
      s = Array.from(bytes, function (b) { return b.toString(16).padStart(2, '0'); }).join('');
      try { root.localStorage && root.localStorage.setItem(CHAVE_KEY, s); } catch (_) {}
    }
    _chave = s;
    return s;
  }

  function sha(input) {
    var api = root.FiscalSha256;
    if (!api || typeof api.sha256Bytes !== 'function') {
      throw new Error('FiscalSha256 indisponível — não é seguro gravar campos sensíveis.');
    }
    return api.sha256Bytes(input);
  }

  function bytesToStr(bytes) {
    var out = '';
    for (var i = 0; i < bytes.length; i++) out += String.fromCharCode(bytes[i]);
    return out;
  }
  function strToBytes(s) {
    var out = new Uint8Array(s.length);
    for (var i = 0; i < s.length; i++) out[i] = s.charCodeAt(i) & 0xff;
    return out;
  }
  function b64(s) {
    try { return btoa(unescape(encodeURIComponent(s))); } catch (_) { return btoa(s); }
  }
  function unb64(s) {
    try { return decodeURIComponent(escape(atob(s))); } catch (_) { return atob(s); }
  }

  /** Keystream determinístico: SHA256(chave | contador | comprimento). */
  function keystream(tamanho) {
    var k = chave();
    var out = new Uint8Array(tamanho);
    var bloco = 0, pos = 0;
    while (pos < tamanho) {
      var blocoBytes = sha(k + '|' + bloco + '|' + tamanho);
      var n = Math.min(32, tamanho - pos);
      out.set(blocoBytes.subarray(0, n), pos);
      pos += n;
      bloco += 1;
    }
    return out;
  }

  function cifrar(texto) {
    var dados = strToBytes(texto);
    var ks = keystream(dados.length);
    var cripto = new Uint8Array(dados.length);
    for (var i = 0; i < dados.length; i++) cripto[i] = dados[i] ^ ks[i];
    // MAC: SHA256(chave | ciphertext) truncado a 16 bytes.
    var macCompleto = sha(chave() + '|mac|' + bytesToStr(cripto));
    var mac = macCompleto.subarray(0, 16);
    var total = new Uint8Array(cripto.length + 16);
    total.set(cripto, 0);
    total.set(mac, cripto.length);
    return PREFIXO + b64(bytesToStr(total));
  }

  function decifrar(texto) {
    var bruto = unb64(texto.slice(PREFIXO.length));
    if (bruto.length < 16) throw new Error('Ciphertext inválido.');
    var cripto = strToBytes(bruto.slice(0, bruto.length - 16));
    var mac = strToBytes(bruto.slice(bruto.length - 16));
    var esperado = sha(chave() + '|mac|' + bytesToStr(cripto)).subarray(0, 16);
    for (var j = 0; j < 16; j++) {
      if (mac[j] !== esperado[j]) throw new Error('Integridade do campo violada — valor não foi alterado.');
    }
    var ks = keystream(cripto.length);
    var claro = new Uint8Array(cripto.length);
    for (var i = 0; i < cripto.length; i++) claro[i] = cripto[i] ^ ks[i];
    return bytesToStr(claro);
  }

  /** Compatibilidade: descifra o formato antigo enc1: (XOR fraco). */
  function decifrarAntigo(texto) {
    var bruto = unb64(texto.slice(PREFIXO_ANTIGO.length));
    var k = chave();
    var out = '';
    for (var i = 0; i < bruto.length; i++) {
      out += String.fromCharCode(bruto.charCodeAt(i) ^ k.charCodeAt((i + 7) % k.length) ^ ((i * 31 + 7) & 0xff));
    }
    return out;
  }

  SyncCrypto.encrypt = function (valor) {
    if (valor == null || valor === '') return valor;
    if (typeof valor !== 'string') return valor;
    if (valor.indexOf(PREFIXO) === 0 || valor.indexOf(PREFIXO_ANTIGO) === 0 ||
        (valor.startsWith('{') && valor.includes('"ct"'))) return valor;
    return cifrar(valor);
  };

  SyncCrypto.decrypt = function (valor) {
    if (valor == null || valor === '') return valor;
    if (typeof valor !== 'string') return valor;
    if (valor.indexOf(PREFIXO) === 0) {
      try { return decifrar(valor); }
      catch (e) { return ''; } // falhar fechado: não devolver dados possivelmente adulterados
    }
    if (valor.indexOf(PREFIXO_ANTIGO) === 0) {
      try { return decifrarAntigo(valor); } catch (_) { return ''; }
    }
    return valor;
  };

  SyncCrypto.isEncrypted = function (valor) {
    return typeof valor === 'string' &&
      (valor.indexOf(PREFIXO) === 0 || valor.indexOf(PREFIXO_ANTIGO) === 0);
  };

  root.SyncCrypto = SyncCrypto;
  if (typeof module !== 'undefined' && module.exports) module.exports = SyncCrypto;
})(typeof window !== 'undefined' ? window : globalThis);
