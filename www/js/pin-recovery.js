/**
 * pin-recovery.js — NexFatura v1.26
 * Recuperação de PIN do administrador via chave NXF (offline-first).
 *
 * A chave é gerada no primeiro arranque, guardada em `settings.recoveryKey`
 * (ofuscada em base64 — o dispositivo é o cofre) e mostrada ao administrador
 * em Definições → Segurança. Sem ela ninguém redefini o PIN.
 */
(function (root) {
  'use strict';

  var Recovery = {};
  var KEY_FIELD = 'recoveryKey';
  var PREFIX = 'NXF-';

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

  function ofuscar(txt) {
    try { return btoa(unescape(encodeURIComponent(txt))); } catch (_) { return txt; }
  }
  function desofuscar(txt) {
    try { return decodeURIComponent(escape(atob(txt))); } catch (_) { return txt; }
  }

  function lerArmazenado() {
    try {
      return root.localStorage && root.localStorage.getItem('nexfatura_recovery_key');
    } catch (_) { return null; }
  }
  function gravar(chave) {
    try {
      root.localStorage.setItem('nexfatura_recovery_key', ofuscar(chave));
    } catch (_) {}
    return root.getSettings && root.getSettings()
      .then(function (s) {
        return root.db.settings.update(1, { [KEY_FIELD]: ofuscar(chave) });
      })
      .catch(function () {});
  }

  /** Garante que existe chave; devolve Promise<chave>. */
  Recovery.ensure = function () {
    var guardada = lerArmazenado();
    if (guardada) return Promise.resolve(desofuscar(guardada));
    // Tenta também o campo das settings (migração/backups).
    if (root.getSettings) {
      return root.getSettings().then(function (s) {
        var v = s && s[KEY_FIELD];
        if (v) {
          var chave = desofuscar(v);
          try { root.localStorage.setItem('nexfatura_recovery_key', v); } catch (_) {}
          return chave;
        }
        var nova = gerar();
        gravar(nova);
        return nova;
      }).catch(function () {
        var nova = gerar();
        gravar(nova);
        return nova;
      });
    }
    var nova = gerar();
    gravar(nova);
    return Promise.resolve(nova);
  };

  /** Devolve a chave atual (para mostrar ao administrador). */
  Recovery.get = function () {
    return Recovery.ensure();
  };

  /** Normaliza a entrada do utilizador: maiúsculas, remove espaços. */
  function normalizar(v) {
    return String(v || '').toUpperCase().replace(/[^A-Z0-9-]/g, '');
  }

  /**
   * Redefine o PIN do administrador.
   * @param {string} chave  Chave NXF introduzida
   * @param {string} novoPin Novo PIN (4-12 dígitos)
   * @returns Promise<{ok:boolean, erro?:string}>
   */
  Recovery.redefinirPin = function (chave, novoPin) {
    if (!/^\d{4,12}$/.test(String(novoPin || ''))) {
      return Promise.resolve({ ok: false, erro: 'PIN deve ter 4 a 12 dígitos.' });
    }
    if (String(novoPin) === root.DEFAULT_ADMIN_PIN) {
      return Promise.resolve({ ok: false, erro: 'Não pode usar o PIN padrão.' });
    }
    return Recovery.ensure().then(function (esperada) {
      if (normalizar(chave) !== normalizar(esperada)) {
        return { ok: false, erro: 'Chave de recuperação inválida.' };
      }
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
    }).catch(function (err) {
      return { ok: false, erro: 'Erro ao redefinir PIN: ' + (err && err.message ? err.message : 'desconhecido') };
    });
  };

  /** Gera uma nova chave (invalida a anterior). Só para admin autenticado. */
  Recovery.renovar = function () {
    var nova = gerar();
    return gravar(nova).then(function () { return nova; });
  };

  root.PinRecovery = Recovery;
  if (typeof module !== 'undefined' && module.exports) module.exports = Recovery;
})(typeof window !== 'undefined' ? window : globalThis);
