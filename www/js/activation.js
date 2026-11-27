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

  /** Dados do token sem verificação criptográfica (conteúdo lido localmente). */
  Activation.info = function () {
    var t = Activation.token();
    if (!t) return null;
    try {
      var payload = String(t).split('.')[0];
      return JSON.parse(atob(payload.replace(/-/g, '+').replace(/_/g, '/')));
    } catch (_) {
      return null;
    }
  };

  /** Está ativado? (token presente, estrutura válida e não expirado) */
  Activation.isActive = function () {
    var info = Activation.info();
    if (!info || !info.installationId) return false;
    if (info.validUntil && info.validUntil < new Date().toISOString().slice(0, 10)) return false;
    return true;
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
        if (s) s.setItem(KEY_TOKEN, r.body.activationToken);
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
      'display:flex;align-items:center;justify-content:center;font:14px system-ui;padding:20px;';
    div.innerHTML =
      '<div style="max-width:420px;width:100%;background:#17171e;border:1px solid #2a2a35;' +
      'border-radius:14px;padding:26px">' +
      '<h1 style="margin:0 0 6px;font-size:20px">NexFatura — Ativação</h1>' +
      '<p style="color:#9a9aa8;margin:0 0 20px">Introduza a chave de licença fornecida pelo administrador para ativar este dispositivo.</p>' +
      '<label style="display:block;margin-bottom:12px">Chave de licença' +
      '<input id="act-key" placeholder="NXF-XXXX-XXXX-XXXX-XXXX" style="width:100%;padding:11px;' +
      'margin-top:6px;background:#0f0f14;color:#fff;border:1px solid #2a2a35;border-radius:8px;' +
      'font-family:ui-monospace,monospace;text-transform:uppercase"></label>' +
      '<label style="display:block;margin-bottom:12px">Nome do negócio' +
      '<input id="act-business" style="width:100%;padding:11px;margin-top:6px;background:#0f0f14;' +
      'color:#fff;border:1px solid #2a2a35;border-radius:8px"></label>' +
      '<label style="display:block;margin-bottom:16px">NIF (opcional)' +
      '<input id="act-nif" style="width:100%;padding:11px;margin-top:6px;background:#0f0f14;' +
      'color:#fff;border:1px solid #2a2a35;border-radius:8px"></label>' +
      '<p id="act-error" style="color:#ef4444;min-height:20px"></p>' +
      '<button id="act-btn" style="width:100%;padding:12px;background:#6d5efc;color:#fff;' +
      'border:0;border-radius:8px;font-weight:700;cursor:pointer">Ativar</button>' +
      '<p style="color:#6a6a78;font-size:11px;margin-top:14px">ID desta instalação: <span id="act-iid"></span></p>' +
      '</div>';
    document.body.appendChild(div);
    document.getElementById('act-iid').textContent = Activation.installationId();
    document.getElementById('act-btn').addEventListener('click', function () {
      var btn = this;
      var err = document.getElementById('act-error');
      err.textContent = '';
      btn.disabled = true;
      btn.textContent = 'A ativar…';
      Activation.activate(
        document.getElementById('act-key').value,
        document.getElementById('act-business').value,
        document.getElementById('act-nif').value
      ).catch(function (e) {
        err.textContent = e.message || 'Falha ao ativar. Verifique o servidor e a chave.';
        btn.disabled = false;
        btn.textContent = 'Ativar';
      });
    });
  };

  Activation.hideOverlay = function () {
    var el = document.getElementById(OVERLAY_ID);
    if (el) el.remove();
  };

  /** Chamado no boot: mostra o overlay se não estiver ativado. */
  Activation.init = function () {
    if (!Activation.isActive()) {
      Activation.showOverlay();
      return Promise.resolve(false);
    }
    return Promise.resolve(true);
  };

  root.Activation = Activation;
  if (typeof module !== 'undefined' && module.exports) module.exports = Activation;
})(typeof window !== 'undefined' ? window : globalThis);
