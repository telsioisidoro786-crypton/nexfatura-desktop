/**
 * notifications.js — NexFatura — Notificações locais para app Cordova (offline).
 *
 * O repositório expo-dynamic-notifications (https://github.com/rit3zh/expo-dynamic-notifications)
 * é exclusivo do ecossistema Expo/React Native e NÃO é compatível com Cordova WebView.
 * Este módulo implementa a mesma funcionalidade usando:
 *  1. cordova-plugin-local-notifications (dispositivo nativo)
 *  2. Web Notification API (navegador/WebView sem plugin)
 *  3. App.toast (fallback silencioso sem permissão)
 *
 * Uso:
 *   Notifications.requestPermission()           — solicita permissão ao utilizador
 *   Notifications.notify({title, body, tag, data})  — dispara notificação local
 *   Notifications.isSupported()                 — true se algum canal está disponível
 *   Notifications.hasPermission()               — verifica permissão atual
 *   Notifications.onClick(cb)                   — regista callback de clique
 */
(function (root) {
  'use strict';

  var Notifications = {};
  var _clickCb = null;
  var _granted = null; // true | false | null (desconhecido)
  var _channelId = 'nexfatura_deliveries';

  // -----------------------------------------------------------------------
  // Detecção de suporte
  // -----------------------------------------------------------------------
  Notifications.isSupported = function () {
    var hasWeb = !!root.Notification;
    var hasCordova = !!(
      root.cordova &&
      root.cordova.plugins &&
      root.cordova.plugins.localNotification
    );
    return hasWeb || hasCordova;
  };

  // -----------------------------------------------------------------------
  // Permissão
  // -----------------------------------------------------------------------
  Notifications.hasPermission = function () {
    if (_granted !== null) return _granted;
    if (root.Notification) {
      _granted = root.Notification.permission === 'granted';
      return _granted;
    }
    if (root.cordova && root.cordova.plugins && root.cordova.plugins.localNotification) {
      // Cordova plugin: assume permitido até prova em contrário (verifica no notify)
      _granted = true;
      return true;
    }
    _granted = false;
    return false;
  };

  Notifications.requestPermission = function () {
    return new Promise(function (resolve) {
      if (root.Notification && root.Notification.requestPermission) {
        root.Notification.requestPermission(function (perm) {
          _granted = perm === 'granted';
          resolve(_granted);
        });
        return;
      }
      if (
        root.cordova &&
        root.cordova.plugins &&
        root.cordova.plugins.notification &&
        root.cordova.plugins.notification.local
      ) {
        root.cordova.plugins.notification.local.hasPermission(function (granted) {
          _granted = granted === true || granted === 'granted';
          resolve(_granted);
        });
        return;
      }
      _granted = false;
      resolve(false);
    });
  };

  // -----------------------------------------------------------------------
  // Disparar notificação
  // -----------------------------------------------------------------------
  Notifications.notify = function (opts) {
    opts = opts || {};
    var title = opts.title || 'NexFatura';
    var body = opts.body || '';
    var tag = opts.tag || 'default';
    var data = opts.data || {};

    // Se ainda não pedimos permissão, tenta uma vez (não bloqueia se negar)
    if (_granted === null) {
      Notifications.hasPermission();
    }

    var granted = Notifications.hasPermission();
    if (!granted) {
      // Sem permissão — fallback silencioso via toast (se houver App)
      if (root.App && typeof root.App.toast === 'function') {
        root.App.toast(title + ': ' + body, 'info');
      }
      return Promise.resolve({ sent: false, reason: 'no_permission' });
    }

    // Canal 1: cordova-plugin-local-notification (plugin katzer, dispositivo nativo)
    if (
      root.cordova &&
      root.cordova.plugins &&
      root.cordova.plugins.notification &&
      root.cordova.plugins.notification.local &&
      typeof root.cordova.plugins.notification.local.schedule === 'function'
    ) {
      var cordovaOpts = {
        id: Date.now(),
        title: title,
        text: body,
        smallIcon: 'res://ic_notification',
        icon: 'res://ic_notification',
        sound: 'file://sounds/notification.mp3',
        data: data,
        autoCancel: true,
      };
      root.cordova.plugins.notification.local.schedule(cordovaOpts);
      return Promise.resolve({ sent: true, channel: 'cordova' });
    }

    // Canal 2: Web Notification API (navegador / WebView sem plugin Cordova)
    if (root.Notification && root.Notification.permission === 'granted') {
      var n = new root.Notification(title, {
        body: body,
        tag: tag,
        icon: 'img/icon.png',
        data: data,
        silent: false,
      });
      n.onclick = function () {
        if (typeof _clickCb === 'function') _clickCb(data);
        n.close();
      };
      return Promise.resolve({ sent: true, channel: 'web' });
    }

    // Canal 3: fallback toast
    if (root.App && typeof root.App.toast === 'function') {
      root.App.toast(title + ': ' + body, 'info');
    }
    return Promise.resolve({ sent: false, reason: 'no_channel' });
  };

  // -----------------------------------------------------------------------
  // Callback de clique na notificação
  // -----------------------------------------------------------------------
  Notifications.onClick = function (cb) {
    _clickCb = cb;
  };

  // -----------------------------------------------------------------------
  // Geofencing: distância em metros entre entregador e cliente
  // -----------------------------------------------------------------------
  /** Distância Haversine em metros entre dois pontos {lat, lng}. */
  Notifications.haversineMeters = function (a, b) {
    if (!a || !b || isNaN(a.lat) || isNaN(b.lat) || isNaN(a.lng) || isNaN(b.lng)) return null;
    var R = 6371000; // raio da Terra em metros
    var rad = Math.PI / 180;
    var dLat = (b.lat - a.lat) * rad;
    var dLng = (b.lng - a.lng) * rad;
    var s =
      Math.sin(dLat / 2) * Math.sin(dLat / 2) +
      Math.cos(a.lat * rad) * Math.cos(b.lat * rad) *
        Math.sin(dLng / 2) * Math.sin(dLng / 2);
    return Math.round(2 * R * Math.atan2(Math.sqrt(s), Math.sqrt(1 - s)));
  };

  /** Verifica se a posição do entregador está dentro do raio do cliente. */
  Notifications.isNearCustomer = function (driverPos, customerPos, radiusMeters) {
    if (!driverPos || !customerPos) return false;
    var dist = Notifications.haversineMeters(driverPos, customerPos);
    if (dist === null) return false;
    return dist <= (radiusMeters || 50);
  };

  root.Notifications = Notifications;
  if (typeof module !== 'undefined' && module.exports) module.exports = Notifications;
})(typeof window !== 'undefined' ? window : globalThis);
