/**
 * secure-store.js — NexFatura v1.27.0
 * Armazenamento seguro (Android Keystore / iOS Keychain) para tokens sensíveis.
 * Fallback para localStorage apenas quando o plugin não está disponível
 * (browser/desktop) — nunca falha a app por causa disso.
 */
(function (root) {
  'use strict';

  var SecureStore = {};
  var _ss = null;
  var _pronto = null;

  function iniciar() {
    if (_pronto) return _pronto;
    _pronto = new Promise(function (resolve) {
      try {
        if (root.cordova && root.cordova.plugins && root.cordova.plugins.SecureStorage) {
          var SS = root.cordova.plugins.SecureStorage;
          _ss = new SS(function () { resolve(true); }, function () { resolve(false); }, 'nexfatura_secrets');
          setTimeout(function () { resolve(!!_ss); }, 2500);
        } else {
          resolve(false);
        }
      } catch (_) { resolve(false); }
    });
    return _pronto;
  }

  /** Guarda valor. Devolve Promise<boolean> (true = keystore usado). */
  SecureStore.set = function (chave, valor) {
    return iniciar().then(function (ok) {
      if (ok && _ss) {
        return new Promise(function (resolve) {
          try {
            _ss.set(function () { resolve(true); }, function () {
              try { root.localStorage.setItem(chave, valor); } catch (_) {}
              resolve(false);
            }, chave, String(valor));
          } catch (_) {
            try { root.localStorage.setItem(chave, valor); } catch (_) {}
            resolve(false);
          }
        });
      }
      try { root.localStorage.setItem(chave, valor); } catch (_) {}
      return false;
    });
  };

  /** Lê valor. Devolve Promise<string|null>. */
  SecureStore.get = function (chave) {
    return iniciar().then(function (ok) {
      if (ok && _ss) {
        return new Promise(function (resolve) {
          try {
            _ss.get(function (v) { resolve(v); }, function () {
              resolve(root.localStorage ? root.localStorage.getItem(chave) : null);
            }, chave);
          } catch (_) {
            resolve(root.localStorage ? root.localStorage.getItem(chave) : null);
          }
        });
      }
      return root.localStorage ? root.localStorage.getItem(chave) : null;
    });
  };

  SecureStore.remove = function (chave) {
    return iniciar().then(function (ok) {
      if (ok && _ss) {
        try { _ss.remove(function () {}, function () {}, chave); } catch (_) {}
      }
      try { root.localStorage.removeItem(chave); } catch (_) {}
    });
  };

  root.SecureStore = SecureStore;
  if (typeof module !== 'undefined' && module.exports) module.exports = SecureStore;
})(typeof window !== 'undefined' ? window : globalThis);
