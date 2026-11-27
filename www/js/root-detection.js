/**
 * root-detection.js — NexFatura — Detecção de dispositivo rootado (v1.16)
 *
 * Deteta se o dispositivo Android está rootado usando verificações nativas via Cordova.
 * Quando um dispositivo rootado é detetado, a aplicação bloqueia o acesso com uma
 * mensagem de segurança e regista o evento na auditoria.
 *
 * Uso: RootDetection.check().then(function(result) { ... });
 *
 *   RootDetection.isRooted() -> boolean
 *   RootDetection.isChecked() -> boolean
 *   RootDetection.getDetails() -> string
 */

(function (root) {
  'use strict';

  var RootDetection = {};
  var _rooted = false;
  var _details = '';
  var _checked = false;

  // -----------------------------------------------------------------------
  // Verificação de root via plugin Cordova (Android nativo)
  // -----------------------------------------------------------------------
  /**
   * Executa a verificação de root.
   * @returns {Promise<{rooted: boolean, details: string}>}
   */
  RootDetection.check = function () {
    return new Promise(function (resolve, reject) {
      try {
        if (root.cordova && root.cordova.exec) {
          root.cordova.exec(
            function (result) {
              // result é um array [rooted(boolean), details(string)] vindo do Java
              var rooted = result[0] === true || result[0] === 'true';
              var details = result[1] || '';
              _rooted = rooted;
              _details = details;
              _checked = true;

              // Registra evento de auditoria se rootado
              if (rooted && root.window && root.window.Audit && typeof root.window.Audit.log === 'function') {
                root.window.Audit.log({
                  action: 'security',
                  viewName: 'root-detection',
                  table: 'root_detection',
                  recordId: null,
                  details: { rooted: true, details: details }
                }).catch(function () { /* falha silenciosa */ });
              }

              resolve({ rooted: rooted, details: details });
            },
            function (err) {
              // Plugin não disponível (ex.: não é Android ou não instalado)
              // Consideramos não rootado, mas registamos que não pudemos verificar
              _rooted = false;
              _details = 'plugin não disponível: ' + (err || 'desconhecido');
              _checked = true;
              resolve({ rooted: false, details: _details });
            },
            'RootDetection',
            'checkRoot',
            []
          );
        } else {
          // Sem Cordova (ex.: execução no navegador desktop)
          _rooted = false;
          _details = 'execução fora do Cordova (não é Android)';
          _checked = true;
          resolve({ rooted: false, details: _details });
        }
      } catch (e) {
        _rooted = false;
        _details = 'erro na verificação: ' + (e && e.message);
        _checked = true;
        reject(new Error(_details));
      }
    });
  };

  /**
   * Retorna se o último check detetou root.
   * @returns {boolean}
   */
  RootDetection.isRooted = function () {
    return _rooted === true;
  };

  /**
   * Retorna se a verificação já foi executada.
   * @returns {boolean}
   */
  RootDetection.isChecked = function () {
    return _checked === true;
  };

  /**
   * Retorna os detalhes do último check.
   * @returns {string}
   */
  RootDetection.getDetails = function () {
    return _details;
  };

  root.RootDetection = RootDetection;
  if (typeof module !== 'undefined' && module.exports) module.exports = RootDetection;
})(typeof window !== 'undefined' ? window : globalThis);
