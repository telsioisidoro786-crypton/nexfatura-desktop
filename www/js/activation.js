/**
 * activation.js — NexFatura v1.18 — Licenciamento de instalação
 *
 * Cada instalação só funciona com uma licença válida emitida pelo
 * NexFatura Control (servidor local do administrador).
 *
 * - Gera um installationId (UUID) estável no primeiro arranque.
 * - Guarda o activationToken assinado pelo servidor após ativação.
 * - Mostra um overlay de ativação quando não há token (bloqueia o app).
 * - Expõe window.Activation para o telemetry e para o painel de définições.
 *
 * O token é validado localmente por estrutura (payload.sig) e pelo servidor
 * no endpoint /api/verify. Sem token válido, o app não permite o uso do PDV.
 */
(function (root) {
  'use strict';

  var Activation = {};
  var KEY_IID = 'nexfatura_installation_id';
  var KEY_TOKEN = 'nexfatura_activation_token';
  var DEFAULT_ENDPOINT = 'http://127.0.0.1:8787';
  var OVERLAY_ID = 'nexfatura-activation-overlay';
  // v1.26.2 — chave PÚBLICA Ed25519 do painel (data/license-public.key).
  // Pública = segura de distribuir: serve para VERIFICAR assinaturas, nunca
  // para as criar. Mesmo com engenharia reversa ninguém forja um .nxact.
  var ACTIVATION_PUBLIC_KEY_B64 = 'MCowBQYDK2VwAyEAL8xk4Y7w4kg3fVcpMAriVxm/XE6m4HnEMLb5X523S6U=';

  function uuid() {
    if (root.crypto && typeof root.crypto.randomUUID === 'function') return root.crypto.randomUUID();
    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, function (c) {
      var r = (Math.random() * 16) | 0;
      var v = c === 'x' ? r : (r & 0x3) | 0x8;
      return v.toString(16);
    });
  }

  function ls() {
    try { return root.localStorage; } catch (_) { return null; }
  }

  /** ID estável da instalação (anónimo). */
  Activation.installationId = function () {
    var s = ls();
    if (!s) return 'sem-storage';
    var id = s.getItem(KEY_IID);
    if (!id) {
      id = uuid();
      s.setItem(KEY_IID, id);
    }
    return id;
  };

  Activation.endpoint = function () {
    var s = ls();
    var url = s && s.getItem('nexfatura_control_url');
    return (url || DEFAULT_ENDPOINT).replace(/\/$/, '');
  };

  Activation.setEndpoint = function (url) {
    var s = ls();
    if (s && url) s.setItem('nexfatura_control_url', String(url).replace(/\/$/, ''));
  };

  Activation.token = function () {
    var s = ls();
    return s ? s.getItem(KEY_TOKEN) : null;
  };

  /** v1.27.0 — gravar token no Keystore/Keychain (com fallback). */
  Activation.saveToken = function (token) {
    var s = ls();
    if (s) s.setItem(KEY_TOKEN, token); // compatibilidade / leitura síncrona
    if (root.SecureStore && root.SecureStore.set) {
      root.SecureStore.set('nexfatura_activation_token', token).catch(function () {});
    }
  };

  function b64urlToBytes(s) {
    return Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), function (ch) {
      return ch.charCodeAt(0);
    });
  }

  /**
   * v1.26.3 — verificação Ed25519 com fallback nativo no Desktop.
   * O WebCrypto do renderer Electron pode não suportar Ed25519
   * ("Algorithm Unrecognized name"); nesse caso usamos a ponte IPC
   * window.Desktop.verifyEd25519 (Node crypto no processo principal).
   */
  function verifyEd25519(corpo, assinatura) {
    var c = root.crypto;
    function b64(s) { return Uint8Array.from(atob(s), function (ch) { return ch.charCodeAt(0); }); }
    var webCrypto = null;
    if (c && c.subtle) {
      webCrypto = c.subtle
        .importKey('spki', b64(ACTIVATION_PUBLIC_KEY_B64), { name: 'Ed25519' }, false, ['verify'])
        .then(function (key) {
          return c.subtle.verify('Ed25519', key, b64urlToBytes(assinatura), new TextEncoder().encode(corpo));
        })
        .catch(function () { return null; }); // null = tentar fallback
    }
    return Promise.resolve(webCrypto).then(function (r) {
      if (r !== null) return r;
      if (root.Desktop && typeof root.Desktop.verifyEd25519 === 'function') {
        return root.Desktop.verifyEd25519(ACTIVATION_PUBLIC_KEY_B64, corpo, assinatura);
      }
      return false;
    });
  }

  /** Dados do token sem verificação criptográfica (conteúdo lido localmente). */
  Activation.info = function () {
    var t = Activation.token();
    if (!t) return null;
    try {
      return JSON.parse(new TextDecoder().decode(b64urlToBytes(String(t).split('.')[0])));
    } catch (_) {
      return null;
    }
  };

  // v1.26.2 — resultado da verificação Ed25519 feita no boot.
  var _verificado = false;

  /** Verifica assinatura Ed25519 do token guardado. Chamado no boot. */
  Activation.verifyToken = function () {
    var t = Activation.token();
    if (!t) { _verificado = false; return Promise.resolve(false); }
    var partes = String(t).split('.');
    if (partes.length !== 2) { _verificado = false; return Promise.resolve(false); }
    return verifyEd25519(partes[0], partes[1])
      .then(function (ok) {
        _verificado = !!ok;
        return _verificado;
      })
      .catch(function () { _verificado = false; return false; });
  };

  /** Está ativado? Só depois de verifyToken() no boot. */
  Activation.isActive = function () {
    if (!_verificado) return false;
    var info = Activation.info();
    if (!info || !info.installationId) return false;
    if (info.validUntil && info.validUntil < new Date().toISOString().slice(0, 10)) return false;
    return true;
  };

  /**
   * v1.26.3 — revalidação online de revogação. Best-effort: sem rede, o app
   * continua ativo (offline-first). Com rede, um .nxact revogado é rejeitado.
   */
  Activation.checkRevocation = function () {
    var info = Activation.info();
    if (!info || !info.licenseId) return Promise.resolve(true);
    try {
      return fetch(Activation.endpoint() + '/api/revocations', { cache: 'no-store' })
        .then(function (r) { return r.ok ? r.json() : null; })
        .then(function (b) {
          if (!b || !b.revogadas) return true; // offline / servidor indisponível
          var revogada = b.revogadas.some(function (x) {
            return Number(x.licenseId) === Number(info.licenseId);
          });
          if (revogada) {
            _verificado = false;
            var s = ls();
            if (s) s.removeItem(KEY_TOKEN);
            try {
              root.dispatchEvent && root.dispatchEvent(new CustomEvent('nexfatura:license-revoked', {
                detail: { licenseId: info.licenseId }
              }));
            } catch (_) {}
            return false;
          }
          return true;
        })
        .catch(function () { return true; }); // offline-first
    } catch (_) { return Promise.resolve(true); }
  };

  /**
   * v1.26.1 — valida e importa um ficheiro de ativação offline (.nxact).
   * Formato: <base64url payload>.<base64url HMAC-SHA256> (chave partilhada).
   * Não precisa de rede: funciona em qualquer lugar.
   */
  Activation.importActivationFile = function (texto) {
    var raw = String(texto || '').trim();
    var partes = raw.split('.');
    if (partes.length !== 2) return Promise.reject(new Error('Ficheiro de ativação inválido.'));
    var corpo = partes[0];
    var assinatura = partes[1];
    return verifyEd25519(corpo, assinatura)
      .then(function (valido) {
        if (!valido) throw new Error('Assinatura inválida — ficheiro alterado ou de outra versão.');
        var payload = JSON.parse(new TextDecoder().decode(b64urlToBytes(corpo)));
        if (payload.app !== 'NexFatura' || payload.type !== 'activation') {
          throw new Error('Ficheiro não é uma ativação NexFatura.');
        }
        if (payload.validUntil && payload.validUntil < new Date().toISOString().slice(0, 10)) {
          throw new Error('Esta licença expirou.');
        }
        if (payload.installationId && payload.installationId !== Activation.installationId()) {
          throw new Error('Este ficheiro é para outro dispositivo.');
        }
        // Token assinado com Ed25519 — formato payload.assinatura.
        var token = corpo + '.' + assinatura;
        var s = ls();
        Activation.saveToken(token);
        _verificado = true;
        Activation.hideOverlay();
        root.dispatchEvent && root.dispatchEvent(new CustomEvent('nexfatura:activated', {
          detail: { ok: true, businessName: payload.businessName, validUntil: payload.validUntil }
        }));
        return { ok: true, businessName: payload.businessName, validUntil: payload.validUntil };
      });
  };

  /** Envia a chave ao servidor e guarda o token devolvido. */
  Activation.activate = function (licenseKey, businessName, businessNIF) {
    var iid = Activation.installationId();
    var body = {
      licenseKey: licenseKey,
      installationId: iid,
      businessName: businessName || '',
      businessNIF: businessNIF || '',
      branchId: '',
      appVersion: (root.App && root.App.updateConfig && root.App.updateConfig.version) || '',
      deviceModel: (root.device && root.device.model) || '',
      osVersion: (root.device && root.device.version) || '',
    };
    return fetch(Activation.endpoint() + '/api/activate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
      .then(function (r) {
        return r.json().then(function (b) { return { ok: r.ok, body: b }; });
      })
      .then(function (r) {
        if (!r.ok || !r.body.ok) throw new Error(r.body.reason || 'Ativação recusada.');
        var s = ls();
        Activation.saveToken(r.body.activationToken);
        _verificado = true;
        Activation.hideOverlay();
        root.dispatchEvent && root.dispatchEvent(new CustomEvent('nexfatura:activated', { detail: r.body }));
        return r.body;
      });
  };

  Activation.deactivate = function () {
    var s = ls();
    if (s) s.removeItem(KEY_TOKEN);
  };

  /** Overlay de ativação (bloqueia o uso até introduzir uma chave válida). */
  Activation.showOverlay = function () {
    if (document.getElementById(OVERLAY_ID)) return;
    var div = document.createElement('div');
    div.id = OVERLAY_ID;
    div.style.cssText =
      'position:fixed;inset:0;z-index:2147483647;background:#0b0b0f;color:#e9e9ef;' +
      'display:flex;align-items:flex-start;justify-content:center;font:14px system-ui;' +
      'padding:20px 14px;overflow-y:auto;overscroll-behavior:contain;' +
      '-webkit-overflow-scrolling:touch;';
    div.innerHTML =
      '<div style="max-width:420px;width:100%;background:#17171e;border:1px solid #2a2a35;' +
      'border-radius:14px;padding:22px 20px;margin:auto 0">' +
      '<h1 style="margin:0 0 6px;font-size:20px">NexFatura — Ativação</h1>' +
      '<p style="color:#9a9aa8;margin:0 0 12px;font-size:13px;line-height:1.45">Introduza a chave de licença fornecida pelo administrador para ativar este dispositivo.</p>' +
      '<label style="display:block;margin-bottom:12px">Endereço do servidor' +
      '<input id="act-endpoint" placeholder="http://192.168.1.10:8787" style="width:100%;padding:11px;' +
      'margin-top:6px;background:#0f0f14;color:#fff;border:1px solid #2a2a35;border-radius:8px;' +
      'font-family:ui-monospace,monospace" autocapitalize="off" autocorrect="off" spellcheck="false"></label>' +
      '<p style="color:#6a6a78;font-size:11px;margin:-6px 0 14px">No telemóvel, use o IP do computador na rede (ex.: 192.168.1.10), não 127.0.0.1.</p>' +
      '<label style="display:block;margin-bottom:12px">Chave de licença' +
      '<input id="act-key" placeholder="NXF-XXXX-XXXX-XXXX-XXXX" style="width:100%;padding:11px;' +
      'margin-top:6px;background:#0f0f14;color:#fff;border:1px solid #2a2a35;border-radius:8px;' +
      'font-family:ui-monospace,monospace;text-transform:uppercase"></label>' +
      '<label style="display:block;margin-bottom:12px">Nome do negócio' +
      '<input id="act-business" style="width:100%;padding:11px;margin-top:6px;background:#0f0f14;' +
      'color:#fff;border:1px solid #2a2a35;border-radius:8px"></label>' +
      '<label style="display:block;margin-bottom:10px">NIF (opcional)' +
      '<input id="act-nif" style="width:100%;padding:10px;margin-top:5px;background:#0f0f14;' +
      'color:#fff;border:1px solid #2a2a35;border-radius:8px"></label>' +
      '<p style="color:#6a6a78;font-size:11px;margin:0 0 8px;line-height:1.4">Tem um ficheiro de ativação? Importe-o aqui — funciona sem internet.</p>' +
      '<input id="act-file" type="file" accept=".nxact,application/octet-stream" style="display:none">' +
      '<button id="act-import-btn" style="width:100%;padding:11px;margin-bottom:8px;background:#064e3b;color:#d1fae5;' +
      'border:1px solid #10b981;border-radius:8px;font-weight:700;cursor:pointer">Importar ficheiro de ativação</button>' +
      '<p id="act-error" style="color:#ef4444;min-height:20px"></p>' +
      '<button id="act-btn" style="width:100%;padding:12px;background:#6d5efc;color:#fff;' +
      'border:0;border-radius:8px;font-weight:700;cursor:pointer">Ativar online</button>' +
      '<p style="color:#6a6a78;font-size:11px;margin-top:14px">ID desta instalação: <span id="act-iid"></span></p>' +
      '</div>';
    document.body.appendChild(div);
    // v1.26.2 — atribuir por .value (não por template string) evita XSS local.
    document.getElementById('act-endpoint').value = Activation.endpoint() || '';
    document.getElementById('act-iid').textContent = Activation.installationId();

    // v1.26.1 — importação de ficheiro .nxact (sem rede).
    var fileInput = document.getElementById('act-file');
    document.getElementById('act-import-btn').addEventListener('click', function () {
      fileInput.click();
    });
    fileInput.addEventListener('change', function () {
      var f = fileInput.files && fileInput.files[0];
      if (!f) return;
      var err = document.getElementById('act-error');
      var btn = document.getElementById('act-import-btn');
      err.textContent = '';
      btn.disabled = true;
      btn.textContent = 'A importar…';
      var reader = new FileReader();
      reader.onload = function () {
        Activation.importActivationFile(String(reader.result)).then(function () {
          btn.textContent = 'Importado ✓';
        }).catch(function (e) {
          err.textContent = (e && e.message) || 'Não foi possível importar o ficheiro.';
          btn.disabled = false;
          btn.textContent = 'Importar ficheiro de ativação';
        });
      };
      reader.onerror = function () {
        err.textContent = 'Falha ao ler o ficheiro.';
        btn.disabled = false;
        btn.textContent = 'Importar ficheiro de ativação';
      };
      reader.readAsText(f);
    });

    document.getElementById('act-btn').addEventListener('click', function () {
      var btn = this;
      var err = document.getElementById('act-error');
      err.textContent = '';
      var url = document.getElementById('act-endpoint').value.trim();
      if (!/^https?:\/\/[^\s]+$/i.test(url)) {
        err.textContent = 'Endereço inválido. Use http://IP:8787 (ex.: http://192.168.1.10:8787).';
        return;
      }
      Activation.setEndpoint(url);
      btn.disabled = true;
      btn.textContent = 'A ativar…';
      Activation.activate(
        document.getElementById('act-key').value,
        document.getElementById('act-business').value,
        document.getElementById('act-nif').value
      ).catch(function (e) {
        var msg = e && e.message ? e.message : '';
        if (/failed to fetch|networkerror|network request failed/i.test(msg)) {
          err.textContent =
            'Não foi possível ligar ao servidor ' + url +
            '. Confirme que o painel está ligado, que o PC e o telemóvel estão na mesma rede ' +
            'e que o endereço é o IP do PC (não 127.0.0.1).';
        } else {
          err.textContent = msg || 'Falha ao ativar. Verifique o servidor e a chave.';
        }
        btn.disabled = false;
        btn.textContent = 'Ativar online';
      });
    });
  };

  Activation.hideOverlay = function () {
    var el = document.getElementById(OVERLAY_ID);
    if (el) el.remove();
  };

  /**
   * v1.27.5 — mostrar o overlay só depois do Motion Presentation terminar.
   * Sem isto, o modal (z-index 2147483647) cobre a apresentação (99998).
   */
  function showOverlayWhenReady() {
    if (root.MotionIntro && typeof root.MotionIntro.isPlaying === 'function' &&
        root.MotionIntro.isPlaying() && typeof root.MotionIntro.onFinished === 'function') {
      root.MotionIntro.onFinished(function () { Activation.showOverlay(); });
    } else {
      Activation.showOverlay();
    }
  }


  /**
   * Chamado no boot: verifica assinatura Ed25519 do token guardado ANTES de
   * confiar nele. Um token modificado no localStorage é rejeitado aqui.
   */
  Activation.init = function () {
    return Activation.verifyToken().then(function (ok) {
      if (!ok || !Activation.isActive()) {
        showOverlayWhenReady();
        return false;
      }
      // v1.26.3 — se houver rede, verificar revogação (não bloqueia se offline).
      return Activation.checkRevocation().then(function (aindaValida) {
        if (!aindaValida) {
          showOverlayWhenReady();
          return false;
        }
        return true;
      });
    });
  };

  root.Activation = Activation;
  if (typeof module !== 'undefined' && module.exports) module.exports = Activation;
})(typeof window !== 'undefined' ? window : globalThis);
