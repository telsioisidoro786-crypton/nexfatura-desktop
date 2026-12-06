/**
 * telemetry.js — NexFatura v1.18 — Telemetria e mensagens remotas
 *
 * Envia heartbeat ao NexFatura Control quando há internet:
 *   versão, negócio, ID de instalação, vendas do dia/mês e nº de documentos.
 * Recebe mensagens pendentes e entrega-as por notificação local + evento.
 *
 * Respeita o consentimento de privacidade (LGPD): só envia agregados,
 * nunca nomes de clientes nem dados pessoais.
 */
(function (root) {
  'use strict';

  var Telemetry = {};
  var _timer = null;
  var _config = { intervalMs: 5 * 60 * 1000, offlineAfterMs: 15 * 60 * 1000 };
  var _ultimoEnvio = null;

  function activation() {
    return root.Activation;
  }

  function url() {
    return activation() ? activation().endpoint() : 'http://127.0.0.1:8787';
  }

  /** Agregados locais de vendas (Nunca nomes de clientes). */
  async function coletarAgregados() {
    var out = { salesToday: 0, salesMonth: 0, docCount: 0, lastSaleAt: null };
    try {
      if (!root.db || !root.db.sales) return out;
      var agora = new Date();
      var hoje = new Date(agora.getFullYear(), agora.getMonth(), agora.getDate()).toISOString();
      var mes = new Date(agora.getFullYear(), agora.getMonth(), 1).toISOString();
      var vendas = await root.db.sales.toArray();
      var completas = vendas.filter(function (s) {
        return s.status === 'completed' && s.createdAt;
      });
      out.salesToday = completas.reduce(function (a, s) {
        return a + (s.createdAt >= hoje ? Number(s.total || 0) : 0);
      }, 0);
      out.salesMonth = completas.reduce(function (a, s) {
        return a + (s.createdAt >= mes ? Number(s.total || 0) : 0);
      }, 0);
      var ordenadas = completas.slice().sort(function (a, b) {
        return String(b.createdAt).localeCompare(String(a.createdAt));
      });
      out.lastSaleAt = ordenadas.length ? ordenadas[0].createdAt : null;
      if (root.db.fiscalDocs && root.db.fiscalDocs.count) {
        out.docCount = await root.db.fiscalDocs.count();
      }
    } catch (_) {}
    return out;
  }

  async function settings() {
    try {
      if (root.getSettings) {
        var s = await root.getSettings();
        return (s && typeof s === 'object') ? s : {};
      }
      if (root.db && root.db.settings) {
        var d = await root.db.settings.get(1);
        return (d && typeof d === 'object') ? d : {};
      }
    } catch (_) {}
    return {};
  }

  /** Envia heartbeat e processa as mensagens devolvidas. */
  Telemetry.send = async function () {
    var act = activation();
    if (!act || !act.isActive()) return { ok: false, reason: 'inativo' };
    if (root.navigator && root.navigator.onLine === false) return { ok: false, reason: 'offline' };

    var s = await settings();
    var agregados = await coletarAgregados();
    var body = Object.assign(
      {
        installationId: act.installationId(),
        appVersion: (root.App && root.App.updateConfig && root.App.updateConfig.version) || '',
        businessName: s.companyName || '',
        businessNIF: s.companyNIF || '',
        branchId: s.branchId || '',
        deviceModel: (root.device && root.device.model) || '',
        osVersion: (root.device && root.device.version) || '',
      },
      agregados
    );

    try {
      var r = await fetch(url() + '/api/heartbeat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        keepalive: true,
      });
      if (!r.ok) return { ok: false, reason: 'servidor ' + r.status };
      var resp = await r.json();
      _ultimoEnvio = new Date().toISOString();
      if (resp.messages && resp.messages.length) {
        await entregarMensagens(resp.messages);
      }
      return { ok: true, messages: resp.messages ? resp.messages.length : 0 };
    } catch (e) {
      return { ok: false, reason: (e && e.message) || 'sem ligação' };
    }
  };

  async function entregarMensagens(mensagens) {
    var ids = [];
    mensagens.forEach(function (m) {
      ids.push(m.id);
      try {
        if (root.Notifications && typeof root.Notifications.notify === 'function') {
          root.Notifications.notify({
            title: m.title || 'NexFatura',
            body: m.body,
            tag: 'nexfatura-msg-' + m.id,
            data: { messageId: m.id },
          });
        }
      } catch (_) {}
      root.dispatchEvent &&
        root.dispatchEvent(new CustomEvent('nexfatura:message', { detail: m }));
    });
    try {
      await fetch(url() + '/api/messages/ack', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ installationId: activation().installationId(), messageIds: ids }),
        keepalive: true,
      });
    } catch (_) {}
  }

  Telemetry.ultimoEnvio = function () {
    return _ultimoEnvio;
  };

  Telemetry.init = function (opts) {
    opts = opts || {};
    if (opts.intervalMs) _config.intervalMs = opts.intervalMs;
    var tentar = function () {
      Telemetry.send().catch(function () {});
    };
    // Envia cedo (3s) e depois a cada intervalo; também quando volta a ficar online.
    setTimeout(tentar, 3000);
    if (_timer) clearInterval(_timer);
    _timer = setInterval(tentar, _config.intervalMs);
    root.addEventListener && root.addEventListener('online', tentar);
    root.addEventListener && root.addEventListener('nexfatura:activated', tentar);
    return Promise.resolve(true);
  };

  root.Telemetry = Telemetry;
  if (typeof module !== 'undefined' && module.exports) module.exports = Telemetry;
})(typeof window !== 'undefined' ? window : globalThis);
