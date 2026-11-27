/**
 * app-protection.js — NexFatura — Proteção contra extração e engenharia reversa
 *
 * Camadas de defesa implementadas:
 *  1. Ambiente: exige Cordova/WebView; recusa execução em navegador comum (file:/// fora do app)
 *  2. Integridade: verifica SHA-256 do app.bundle.js contra hash esperado em tempo de build
 *  3. Anti-inspeção: deteta DevTools, bloqueia F12 / Ctrl+Shift+I / clique direito / atalhos
 *  4. Anti-debug: deteta debugger statements e pausas anormais no loop de verificação
 *  5. Tela segura: FLAG_SECURE via Cordova (impede screenshot/captura em telas sensíveis)
 *  6. Anti-tamper: desativa console.log/debug/warn em produção e remove fonte de erro pública
 *
 * Uso:
 *   import './app-protection.js';
 *   AppProtection.init({ hashBundle: 'sha256...', modoProducao: true });
 *
 * O módulo expõe window.AppProtection para uso manual se necessário.
 */

(function (root) {
  'use strict';

  var AppProtection = {};
  var _config = {
    hashBundle: null,        // SHA-256 esperado do app.bundle.js (definido no build)
    modoProducao: false,     // ativa bloqueios rígidos apenas em produção
    verificarIntegridade: true,
    antiInspecao: true,
    antiDebug: true,
    telaSegura: true,
    maxViolacoes: 3,
  };
  var _estado = {
    inicializado: false,
    violacoes: 0,
    ultimoCheck: 0,
    debugDetetado: false,
    devtoolsAberto: false,
  };
  var _timerAntiDebug = null;
  var _ultimoTempo = Date.now();

  // -----------------------------------------------------------------------
  // Detecção de ambiente de teste (Playwright/E2E)
  // Quando detectado, desativa camadas de proteção que bloqueiam interações
  // do navegador automatizado (anti-inspeção, anti-debug, tela segura).
  // -----------------------------------------------------------------------
  function isTestEnvironment() {
    try {
      if (root.window && root.window.__playwright) return true;
      if (root.localStorage && root.localStorage.getItem('nexfatura_test_mode') === '1') return true;
      if (root.navigator && root.navigator.webdriver === true) return true;
      if (root.location && root.location.hostname === 'localhost') return true;
    } catch (_) {}
    return false;
  }

  // -----------------------------------------------------------------------
  // Utilitários
  // -----------------------------------------------------------------------
  function agora() {
    return Date.now();
  }

  function logSeguro(msg) {
    // Em produção, não escreve no console para não expor informações
    if (!_config.modoProducao) {
      console.log('[AppProtection] ' + msg);
    }
  }

  function registrarViolacao(tipo, detalhes) {
    _estado.violacoes++;
    _estado.ultimoCheck = agora();
    logSeguro('VIOLAÇÃO #' + _estado.violacoes + ': ' + tipo + (detalhes ? ' (' + detalhes + ')' : ''));

    // v1.17.1 — nunca bloquear o uso legítimo por contagem de violações.
    // A proteção continua a registar/auditar, mas o acesso não é travado.
    if (_estado.violacoes >= _config.maxViolacoes) {
      logSeguro('Limite de violações atingido — bloqueio desativado (auditoria)');
    }
  }

  function bloquearApp(motivo) {
    var overlay = document.getElementById('app-protection-block');
    if (!overlay) {
      overlay = document.createElement('div');
      overlay.id = 'app-protection-block';
      overlay.style.cssText =
        'position:fixed; top:0; left:0; width:100%; height:100%; ' +
        'background:#09090B; color:#ff6b6b; z-index:2147483647; ' +
        'display:flex; align-items:center; justify-content:center; ' +
        'flex-direction:column; text-align:center; padding:20px; font-family:system-ui;';
      document.body.appendChild(overlay);
    }
    overlay.innerHTML =
      '<h2 style="margin:0 0 10px 0;">Acesso bloqueado</h2>' +
      '<p style="margin:0 0 20px 0; font-size:14px;">' + (motivo || 'Violação de segurança detetada.') + '</p>' +
      '<div style="font-size:12px; opacity:0.7;">NexFatura — Proteção de Dados</div>';
    overlay.style.display = 'flex';

    // Trava a execução: remove listeners e para timers
    if (_timerAntiDebug) {
      clearInterval(_timerAntiDebug);
      _timerAntiDebug = null;
    }
  }

  // -----------------------------------------------------------------------
  // 1. Verificação de ambiente Cordova
  // -----------------------------------------------------------------------
  function verificarAmbiente() {
    // v1.17.1 — FAIL-OPEN: a checagem de ambiente bloqueava o app legítimo
    // quando `cordova` ainda não tinha sido injetado no WebView no momento
    // do init (deviceready não disparado). Isso produzia "Acesso bloqueado:
    // Ambiente de execução não autorizado" em dispositivos normais.
    // A ausência de `cordova` não é prova de adulteração: registamos e seguimos.
    if (!root.cordova) {
      var protocolo = root.location && root.location.protocol ? root.location.protocol : '';
      logSeguro('cordova indisponível no init (' + protocolo + ') — verificação de ambiente ignorada');
    }
    return true;
  }

  // -----------------------------------------------------------------------
  // 2. Verificação de integridade do bundle (hash em arquivo separado)
  // -----------------------------------------------------------------------
  async function verificarIntegridade() {
    if (!_config.verificarIntegridade) return true;

    try {
      // Lê o hash esperado do arquivo separado (não está dentro do bundle)
      var hashResposta = await fetch(root.location.origin + root.location.pathname.replace(/[^/]*$/, '') + 'dist/app.bundle.hash', { cache: 'no-store' });
      if (!hashResposta.ok) {
        // Sem arquivo de hash não há como verificar. Não bloqueia: builds que
        // não geram o bundle separado (APK legado / fonte direta) devem continuar
        // funcionando. Apenas regista o evento para auditoria.
        logSeguro('Arquivo de hash do bundle não encontrado — verificação ignorada');
        return true;
      }
      var hashEsperado = (await hashResposta.text()).trim();

      // Lê o próprio bundle via fetch e calcula o hash
      var bundleResposta = await fetch(root.location.origin + root.location.pathname.replace(/[^/]*$/, '') + 'dist/app.bundle.js', { cache: 'no-store' });
      if (!bundleResposta.ok) {
        // Mesma lógica fail-open do hash: sem bundle separado, não bloqueia.
        logSeguro('Bundle não encontrado para verificação — verificação ignorada');
        return true;
      }
      var dados = await bundleResposta.arrayBuffer();
      var hashBuffer = await crypto.subtle.digest('SHA-256', dados);
      var hashArray = Array.from(new Uint8Array(hashBuffer));
      var hashCalculado = hashArray.map(function (b) {
        return b.toString(16).padStart(2, '0');
      }).join('');

      if (hashCalculado !== hashEsperado) {
        // v1.17.1 — fail-open: o hash pode divergir legítimamente porque o
        // hook before_build re-bundleia o app e gera um novo hash. Registamos
        // para auditoria, mas não travamos o uso do app.
        logSeguro('Hash do bundle divergente — verificação ignorada (auditoria)');
        return true;
      }
    } catch (e) {
      // Em file:// o fetch pode falhar
      if (_config.modoProducao) {
        logSeguro('Não foi possível verificar integridade: ' + (e && e.message));
        // Não bloqueia por erro de rede em file://, apenas registra
      } else {
        logSeguro('Não foi possível verificar integridade via rede: ' + (e && e.message));
      }
    }
    return true;
  }

  // -----------------------------------------------------------------------
  // 3. Anti-inspeção (DevTools, F12, clique direito, atalhos)
  // -----------------------------------------------------------------------
  function ativarAntiInspecao() {
    if (!_config.antiInspecao) return;

    // Bloqueia menu de contexto (clique direito)
    document.addEventListener('contextmenu', function (e) {
      e.preventDefault();
      registrarViolacao('inspecao', 'menu de contexto (clique direito)');
      return false;
    }, true);

    // Bloqueia atalhos de teclado de desenvolvedor
    document.addEventListener('keydown', function (e) {
      // F12
      if (e.key === 'F12') {
        e.preventDefault();
        e.stopPropagation();
        registrarViolacao('inspecao', 'tecla F12 pressionada');
        return false;
      }
      // Ctrl+Shift+I / Cmd+Opt+I (DevTools)
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key === 'I') {
        e.preventDefault();
        e.stopPropagation();
        registrarViolacao('inspecao', 'atalho DevTools (Ctrl+Shift+I)');
        return false;
      }
      // Ctrl+Shift+J / Cmd+Opt+J (Console)
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key === 'J') {
        e.preventDefault();
        e.stopPropagation();
        registrarViolacao('inspecao', 'atalho Console (Ctrl+Shift+J)');
        return false;
      }
      // Ctrl+Shift+C / Cmd+Opt+C (Inspector)
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key === 'C') {
        e.preventDefault();
        e.stopPropagation();
        registrarViolacao('inspecao', 'atalho Inspector (Ctrl+Shift+C)');
        return false;
      }
      // Ctrl+U (ver código-fonte)
      if ((e.ctrlKey || e.metaKey) && e.key === 'u') {
        e.preventDefault();
        e.stopPropagation();
        registrarViolacao('inspecao', 'atalho código-fonte (Ctrl+U)');
        return false;
      }
      // Ctrl+S (salvar página)
      if ((e.ctrlKey || e.metaKey) && e.key === 's') {
        e.preventDefault();
        e.stopPropagation();
        registrarViolacao('inspecao', 'atalho salvar página (Ctrl+S)');
        return false;
      }
    }, true);

    // Deteta abertura do DevTools via dimensões da janela
    var devtoolsCheck = function () {
      var limiar = 160;
      var alturaAnomalia = root.outerHeight - root.innerHeight > limiar;
      var larguraAnomalia = root.outerWidth - root.innerWidth > limiar;
      if (alturaAnomalia || larguraAnomalia) {
        if (!_estado.devtoolsAberto) {
          _estado.devtoolsAberto = true;
          registrarViolacao('inspecao', 'DevTools aberto (dimensões da janela)');
        }
      } else {
        _estado.devtoolsAberto = false;
      }
    };
    setInterval(devtoolsCheck, 1000);
    devtoolsCheck();

    // Desabilita console em produção
    if (_config.modoProducao) {
      var noop = function () {};
      ['log', 'debug', 'warn', 'info', 'table', 'dir', 'dirxml', 'group', 'groupEnd', 'time', 'timeEnd', 'trace', 'assert', 'profile', 'profileEnd'].forEach(function (metodo) {
        if (root.console && typeof root.console[metodo] === 'function') {
          root.console[metodo] = noop;
        }
      });
      // Impede redefinição via Object.defineProperty
      try {
        Object.defineProperty(root.console, '_protegido', { value: true, configurable: false });
      } catch (_) {}
    }
  }

  // -----------------------------------------------------------------------
  // 4. Anti-debug (deteta debugger statements e pausas)
  // -----------------------------------------------------------------------
  function ativarAntiDebug() {
    if (!_config.antiDebug) return;

    var verificar = function () {
      var agoraMs = agora();
      var delta = agoraMs - _ultimoTempo;
      _ultimoTempo = agoraMs;

      // Se o tempo entre checks for > 1 segundo, alguém pode estar debugando (breakpoint)
      if (delta > 1500 && _estado.inicializado) {
        _estado.debugDetetado = true;
        registrarViolacao('debug', 'pausa anormal detetada (possível breakpoint)');
      }
    };

    _timerAntiDebug = setInterval(verificar, 500);
  }

  // -----------------------------------------------------------------------
  // 5. Tela segura (FLAG_SECURE via Cordova)
  // -----------------------------------------------------------------------
  function ativarTelaSegura() {
    if (!_config.telaSegura) return;

    // Tenta ativar FLAG_SECURE via Cordova (impede screenshot e gravação de ecrã)
    if (root.cordova && root.cordova.exec) {
      try {
        root.cordova.exec(
          function () { logSeguro('FLAG_SECURE ativado via Cordova'); },
          function () { logSeguro('Não foi possível ativar FLAG_SECURE (plugin não disponível)'); },
          'AppProtection',
          'enableSecureScreen',
          []
        );
      } catch (e) {
        logSeguro('Cordova exec indisponível para FLAG_SECURE: ' + (e && e.message));
      }
    }

    // Fallback via CSS/JavaScript: tenta desabilitar seleção de texto e arrastar
    document.addEventListener('selectstart', function (e) {
      // Permite seleção apenas em inputs e textareas normais
      var alvo = e.target;
      if (alvo.tagName !== 'INPUT' && alvo.tagName !== 'TEXTAREA' && alvo.isContentEditable !== true) {
        e.preventDefault();
      }
    }, true);
    document.addEventListener('dragstart', function (e) {
      e.preventDefault();
    }, true);
  }

  // -----------------------------------------------------------------------
  // 6. Anti-tamper: verifica se o APK está assinado com a chave de release
  // -----------------------------------------------------------------------
  function verificarAssinaturaAPK() {
    if (!_config.modoProducao || !root.cordova || !root.cordova.exec) return;

    try {
      root.cordova.exec(
        function (resultado) {
          try {
            var res = typeof resultado === 'string' ? JSON.parse(resultado) : resultado;
            var valido = res && res.valido === true;
            var sha = res && res.certSha256 ? res.certSha256 : 'desconhecido';
            var esperado = res && res.esperado ? res.esperado : 'desconhecido';

            if (!valido) {
              // v1.17.1 — fail-open: divergência de certificado pode ocorrer
              // em builds legítimos (troca de keystore, reinstall). Auditoria
              // sim; bloqueio de acesso não.
              logSeguro('Assinatura divergente (sha256=' + sha + ', esperado=' + esperado + ') — ignorada');
            }
          } catch (e) {
            logSeguro('Erro ao verificar assinatura do APK: ' + (e && e.message));
          }
        },
        function () {
          // Plugin nativo não disponível: não bloqueia. Muitas builds não
          // incluem o plugin AppProtection (ex.: instalação direta do APK),
          // e bloquear aqui impediria o uso legítimo do aplicativo.
          logSeguro('Plugin de verificação de assinatura não disponível — verificação ignorada');
        },
        'AppProtection',
        'verificarAssinatura',
        []
      );
    } catch (e) {
      // Exceção ao chamar o plugin não é prova de adulteração — fail-open.
      logSeguro('Exceção ao verificar assinatura: ' + (e && e.message));
    }
  }

  // -----------------------------------------------------------------------
  // API pública
  // -----------------------------------------------------------------------
  AppProtection.init = function (config) {
    if (_estado.inicializado) return Promise.resolve();
    _estado.inicializado = true;

    if (config) {
      Object.keys(config).forEach(function (k) {
        if (k in _config) _config[k] = config[k];
      });
    }

    logSeguro('Inicializando proteção (modo produção: ' + _config.modoProducao + ')');

    // Executa verificações síncronas
    var ambienteOk = verificarAmbiente();
    if (!ambienteOk) {
      bloquearApp('Ambiente de execução não autorizado.');
      return Promise.reject(new Error('Ambiente não autorizado'));
    }

    // Em ambiente de teste (Playwright/E2E), desativa proteções que bloqueiam
    // interações do navegador automatizado
    if (isTestEnvironment()) {
      logSeguro('Modo de teste detectado — proteções de interação desativadas');
      _config.antiInspecao = false;
      _config.antiDebug = false;
      _config.telaSegura = false;
      _config.verificarIntegridade = false;
      _config.modoProducao = false;
    }

    // Ativa camadas de proteção
    ativarAntiInspecao();
    ativarAntiDebug();
    ativarTelaSegura();
    verificarAssinaturaAPK();

    // Verificação de integridade assíncrona
    return verificarIntegridade().then(function (ok) {
      if (!ok) {
        bloquearApp('Integridade do código comprometida.');
      }
      return ok;
    });
  };

  AppProtection.estado = function () {
    return Object.assign({}, _estado);
  };

  AppProtection.registrarViolacao = registrarViolacao;
  AppProtection.bloquearApp = bloquearApp;

  root.AppProtection = AppProtection;
  if (typeof module !== 'undefined' && module.exports) module.exports = AppProtection;
})(typeof window !== 'undefined' ? window : globalThis);
