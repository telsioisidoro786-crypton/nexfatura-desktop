/**
 * pin-recovery.js — NexFatura v1.26.3
 * Recuperação de PIN do administrador via chave NXF (offline-first).
 *
 * SEGURANÇA (v1.26.3):
 *  - A chave NUNCA é guardada em texto claro: fica cifrada com SyncCrypto
 *    (enc2:, chave aleatória por instalação) no localStorage.
 *  - `settings.recoveryKeyHash` guarda só PBKDF2 da chave — irreversível e
 *    seguro de sincronizar entre APK/Desktop.
 *  - Validação por hash (não por comparação de string) + lockout progressivo.
 */
(function (root) {
  'use strict';

  var Recovery = {};
  var HASH_FIELD = 'recoveryKeyHash';
  var PREFIX = 'NXF-';
  var KEY_LOCAL = 'nexfatura_recovery_key';
  var TENTATIVAS_KEY = 'nexfatura_recovery_fails';
  var BLOQUEIO_KEY = 'nexfatura_recovery_blocked_until';
  var JANELAS = [15 * 60 * 1000, 60 * 60 * 1000, 24 * 60 * 60 * 1000];

  function rand() {
    var a = new Uint8Array(8);
    (root.crypto || crypto).getRandomValues(a);
    var alfabeto = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    return Array.prototype.map.call(a, function (b) {
      return alfabeto[b % alfabeto.length];
    }).join('');
  }

  function gerar() {
    return PREFIX + rand().slice(0, 4) + '-' + rand().slice(0, 4) + '-' + rand().slice(0, 4);
  }

  function normalizar(v) {
    return String(v || '').toUpperCase().replace(/[^A-Z0-9-]/g, '');
  }

  function lerCifrada() {
    try { return root.localStorage && root.localStorage.getItem(KEY_LOCAL); }
    catch (_) { return null; }
  }

  function cifrar(txt) {
    return root.SyncCrypto && root.SyncCrypto.encrypt
      ? root.SyncCrypto.encrypt(txt)
      : txt; // fallback apenas se SyncCrypto não carregou (não deveria acontecer)
  }
  function decifrar(txt) {
    if (!txt) return null;
    if (root.SyncCrypto && root.SyncCrypto.isEncrypted && root.SyncCrypto.isEncrypted(txt)) {
      return root.SyncCrypto.decrypt(txt);
    }
    return txt; // legado: valor antigo em base64
  }

  function gravar(chave) {
    var cifrada = cifrar(chave);
    try { root.localStorage.setItem(KEY_LOCAL, cifrada); } catch (_) {}
    if (!root.Security || typeof root.Security.hashPin !== 'function') {
      return Promise.resolve(chave);
    }
    return root.Security.hashPin(normalizar(chave)).then(function (hash) {
      if (!root.getSettings || !root.db) return chave;
      return root.getSettings().then(function (s) {
        // Só o HASH vai para as settings (e por isso para o sync/backup).
        return root.db.settings.update(1, { [HASH_FIELD]: hash });
      }).catch(function () {}).then(function () { return chave; });
    });
  }

  /** Garante que existe chave; devolve Promise<chave>. */
  Recovery.ensure = function () {
    var guardada = lerCifrada();
    if (guardada) {
      var chave = decifrar(guardada);
      if (chave) return Promise.resolve(chave);
    }
    // Migração de valores antigos guardados em settings.recoveryKey (base64).
    if (root.getSettings) {
      return root.getSettings().then(function (s) {
        var antigo = s && (s[HASH_FIELD] ? null : s.recoveryKey);
        if (antigo) {
          try { antigo = decodeURIComponent(escape(atob(antigo))); } catch (_) {}
          return gravar(antigo);
        }
        return gravar(gerar());
      }).catch(function () { return gravar(gerar()); });
    }
    return gravar(gerar());
  };

  /** Devolve a chave atual (para mostrar ao administrador autenticado). */
  Recovery.get = function () { return Recovery.ensure(); };

  // -------------------------------------------------------------------------
  // Lockout progressivo
  // -------------------------------------------------------------------------
  function bloqueioAte() {
    var v = 0;
    try { v = Number(root.localStorage.getItem(BLOQUEIO_KEY)) || 0; } catch (_) {}
    // Se o localStorage foi limpo, usar o valor em cache carregado no boot.
    return v || _bloqueioDb || 0;
  }
  var _bloqueioDb = 0;
  var _failsDb = 0;

  /** v1.27.1 — carregar contador da Dexie no boot (resiste a limpeza de storage). */
  Recovery.syncLockoutFromDb = function () {
    if (!root.getSettings) return Promise.resolve();
    return root.getSettings().then(function (s) {
      _bloqueioDb = Number(s && s.recoveryBlockedUntil) || 0;
      _failsDb = Number(s && s.recoveryFails) || 0;
      try {
        if (_failsDb && !root.localStorage.getItem(TENTATIVAS_KEY)) {
          root.localStorage.setItem(TENTATIVAS_KEY, String(_failsDb));
        }
        if (_bloqueioDb && !root.localStorage.getItem(BLOQUEIO_KEY)) {
          root.localStorage.setItem(BLOQUEIO_KEY, String(_bloqueioDb));
        }
      } catch (_) {}
    }).catch(function () {});
  };
  function falhas() {
    var v = 0;
    try { v = Number(root.localStorage.getItem(TENTATIVAS_KEY)) || 0; } catch (_) {}
    return v || _failsDb || 0;
  }
  function registarFalha() {
    var n = falhas() + 1;
    var janela = JANELAS[Math.min(n - 1, JANELAS.length - 1)];
    try {
      root.localStorage.setItem(TENTATIVAS_KEY, String(n));
      root.localStorage.setItem(BLOQUEIO_KEY, String(Date.now() + janela));
    } catch (_) {}
    // v1.27.1 — espelho na Dexie: limpar o localStorage não repõe as tentativas.
    if (root.db && root.db.settings) {
      root.db.settings.update(1, {
        recoveryFails: n,
        recoveryBlockedUntil: Date.now() + janela,
      }).catch(function () {});
    }
    return Math.ceil(janela / 1000);
  }
  function limparFalhas() {
    try {
      root.localStorage.removeItem(TENTATIVAS_KEY);
      root.localStorage.removeItem(BLOQUEIO_KEY);
    } catch (_) {}
    if (root.db && root.db.settings) {
      root.db.settings.update(1, { recoveryFails: 0, recoveryBlockedUntil: 0 }).catch(function () {});
    }
  }

  /**
   * Redefine o PIN do administrador, validando a chave por hash PBKDF2.
   * @returns Promise<{ok:boolean, erro?:string}>
   */
  Recovery.redefinirPin = function (chave, novoPin) {
    if (!/^\d{4,12}$/.test(String(novoPin || ''))) {
      return Promise.resolve({ ok: false, erro: 'PIN deve ter 4 a 12 dígitos.' });
    }
    if (String(novoPin) === root.DEFAULT_ADMIN_PIN) {
      return Promise.resolve({ ok: false, erro: 'Não pode usar o PIN padrão.' });
    }

    var ate = bloqueioAte();
    if (Date.now() < ate) {
      return Promise.resolve({
        ok: false,
        erro: 'Demasiadas tentativas. Tente novamente em ' +
          Math.ceil((ate - Date.now()) / 1000) + ' segundos.',
      });
    }

    var entrada = normalizar(chave);
    return root.getSettings().then(function (s) {
      var hashGuardado = s && s[HASH_FIELD];
      if (!hashGuardado) return { ok: false, erro: 'Chave de recuperação não inicializada.' };

      return root.Security.verifyPin(entrada, hashGuardado).then(function (r) {
        if (!r.ok) {
          var espera = registarFalha();
          return { ok: false, erro: 'Chave de recuperação inválida. Tente novamente em ' + espera + ' s.' };
        }
        limparFalhas();
        return root.db.users.where('role').equals('admin').first().then(function (admin) {
          if (!admin) return { ok: false, erro: 'Administrador não encontrado.' };
          return root.Security.hashPin(String(novoPin)).then(function (hash) {
            return root.db.users.update(admin.id, { pinHash: hash }).then(function () {
              try {
                if (root.Audit && root.Audit.log) {
                  root.Audit.log({
                    action: 'security', viewName: 'login', table: 'users',
                    recordId: admin.id, details: { tipo: 'pin_recuperado_chave_nxf' },
                  }).catch(function () {});
                }
              } catch (_) {}
              return { ok: true };
            });
          });
        });
      });
    }).catch(function (err) {
      return { ok: false, erro: 'Erro ao redefinir PIN: ' + (err && err.message ? err.message : 'desconhecido') };
    });
  };

  /** Gera uma nova chave (invalida a anterior). Só para admin autenticado. */
  Recovery.renovar = function () {
    limparFalhas();
    var nova = gerar();
    return gravar(nova).then(function () { return nova; });
  };

  root.PinRecovery = Recovery;
  if (typeof module !== 'undefined' && module.exports) module.exports = Recovery;
})(typeof window !== 'undefined' ? window : globalThis);
