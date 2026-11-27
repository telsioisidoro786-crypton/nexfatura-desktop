/**
 * crypto.js — NexFatura — Criptografia de dados em repouso (v1.15)
 *
 * Criptografa dados sensíveis antes de gravar no IndexedDB e descriptografa
 * ao ler, usando PBKDF2-SHA256 (derivação de chave a partir do PIN do admin)
 * + AES-GCM-256 (autenticado e cifrado).
 *
 * Uso:
 *   await CryptoNexFatura.init(pinDoAdmin);        // uma vez por sessão, após login
 *   const enc = await CryptoNexFatura.encrypt(textoClaro);
 *   const texto = await CryptoNexFatura.decrypt(enc);
 *   const encObj = await CryptoNexFatura.encryptObject({ cliente: 'João', valor: 123 });
 *   const obj = await CryptoNexFatura.decryptObject(encObj);
 *   CryptoNexFatura.destroy();                    // no logout
 *
 * A chave mestre é mantida apenas na memória RAM (never persisted).
 */
(function (root) {
  'use strict';

  var CryptoNexFatura = {};
  var _masterKey = null;      // CryptoKey derivada do PIN (ativa na sessão)
  var _salt = null;           // ArrayBuffer do salt usado para derivação
  var _iterations = 200000;   // custo de PBKDF2 (ajustável)
  var _initialized = false;

  // -----------------------------------------------------------------------
  // Utilitários de conversão
  // -----------------------------------------------------------------------
  function ab2b64(buf) {
    var binary = '';
    var bytes = new Uint8Array(buf);
    var len = bytes.byteLength;
    for (var i = 0; i < len; i++) binary += String.fromCharCode(bytes[i]);
    return window.btoa(binary);
  }

  function b64ab(b64) {
    var binary = window.atob(b64);
    var len = binary.length;
    var buf = new ArrayBuffer(len);
    var view = new Uint8Array(buf);
    for (var i = 0; i < len; i++) view[i] = binary.charCodeAt(i);
    return buf;
  }

  // -----------------------------------------------------------------------
  // Derivação de chave mestre a partir do PIN
  // -----------------------------------------------------------------------
  CryptoNexFatura.init = async function (pin) {
    if (!pin || String(pin).length < 4) {
      throw new Error('PIN muito curto para derivar chave de criptografia.');
    }

    // Se já existe salt salvo, reusa (mesmo PIN = mesma chave). Senão, cria novo.
    var storedSalt = localStorage.getItem('nexfatura_crypto_salt');
    if (storedSalt) {
      _salt = b64ab(storedSalt);
    } else {
      _salt = crypto.getRandomValues(new Uint8Array(16));
      localStorage.setItem('nexfatura_crypto_salt', ab2b64(_salt));
    }

    // Importa o PIN como material de chave base (senha)
    var enc = new TextEncoder();
    var pinKeyMaterial = await crypto.subtle.importKey(
      'raw',
      enc.encode(String(pin)),
      { name: 'PBKDF2' },
      false,
      ['deriveKey']
    );

    _masterKey = await crypto.subtle.deriveKey(
      {
        name: 'PBKDF2',
        salt: _salt,
        iterations: _iterations,
        hash: 'SHA-256'
      },
      pinKeyMaterial,
      { name: 'AES-GCM', length: 256 },
      false, // não extraível
      ['encrypt', 'decrypt']
    );

    _initialized = true;
    return true;
  };

  // -----------------------------------------------------------------------
  // Criptografar string
  // Retorna objeto JSON-serializável: { iv, ct, salt, iter }
  // -----------------------------------------------------------------------
  CryptoNexFatura.encrypt = function (plaintext) {
    if (!_initialized) throw new Error('CryptoNexFatura não inicializado. Chame init(pin) primeiro.');
    if (plaintext == null) return null;

    var iv = crypto.getRandomValues(new Uint8Array(12)); // 96 bits para GCM
    var enc = new TextEncoder();
    var data = enc.encode(String(plaintext));

    return crypto.subtle.encrypt(
      { name: 'AES-GCM', iv: iv },
      _masterKey,
      data
    ).then(function (ciphertextBuffer) {
      return {
        iv: ab2b64(iv),
        ct: ab2b64(ciphertextBuffer),
        salt: ab2b64(_salt),
        iter: _iterations,
        alg: 'AES-GCM-256-PBKDF2'
      };
    });
  };

  // -----------------------------------------------------------------------
  // Descriptografar objeto retornado por encrypt()
  // -----------------------------------------------------------------------
  CryptoNexFatura.decrypt = function (encrypted) {
    if (!_initialized) throw new Error('CryptoNexFatura não inicializado.');
    if (!encrypted) return null;

    var iv = b64ab(encrypted.iv);
    var ct = b64ab(encrypted.ct);

    return crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: iv },
      _masterKey,
      ct
    ).then(function (plaintextBuffer) {
      var dec = new TextDecoder();
      return dec.decode(plaintextBuffer);
    });
  };

  // -----------------------------------------------------------------------
  // Criptografar objeto (JSON)
  // -----------------------------------------------------------------------
  CryptoNexFatura.encryptObject = function (obj) {
    if (obj == null) return null;
    var json = JSON.stringify(obj);
    return CryptoNexFatura.encrypt(json);
  };

  // -----------------------------------------------------------------------
  // Descriptografar objeto (JSON)
  // -----------------------------------------------------------------------
  CryptoNexFatura.decryptObject = function (encrypted) {
    if (!encrypted) return null;
    return CryptoNexFatura.decrypt(encrypted).then(function (json) {
      return JSON.parse(json);
    });
  };

  // -----------------------------------------------------------------------
  // Limpar chave da memória (logout)
  // -----------------------------------------------------------------------
  CryptoNexFatura.destroy = function () {
    _masterKey = null;
    _initialized = false;
    localStorage.removeItem('nexfatura_crypto_salt');
  };

  // -----------------------------------------------------------------------
  // Verificar se há chave pronta
  // -----------------------------------------------------------------------
  CryptoNexFatura.isReady = function () {
    return _initialized === true && _masterKey !== null;
  };

  root.CryptoNexFatura = CryptoNexFatura;
  if (typeof module !== 'undefined' && module.exports) module.exports = CryptoNexFatura;
})(typeof window !== 'undefined' ? window : globalThis);
