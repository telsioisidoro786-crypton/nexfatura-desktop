/**
 * auth.js �?" NexFatura v1.12
 * Gestão de Sessão e Controle de Acesso por Papel (RBAC)
 *
 * Papéis:
 *   - admin:      Acesso total (settings, usuários, backup, multi-loja, auditoria)
 *   - lojista:    Gestão da loja (produtos, caixa, clientes, compras, relatórios, entregas)
 *   - caixista:   Frente de caixa (PDV, clientes, entregas)
 *
 * Responsabilidades:
 *   - Validação de permissões (Auth.canAccess)
 *   - Aplicação de UI por papel (Auth.applyRoleUI)
 *   - Lock screen (bloqueio de sessão ativa)
 *   - Logout / troca de usuário
 *   - Gestão de usuários em Settings (apenas admin)
 *
 * A tela de LOGIN inicial é gerenciada por login.js.
 * Este módulo cuida do BLOQUEIO (lock screen) quando app já está logado.
 */
(function (window) {
  'use strict';

  var Auth = {};
  var els = {};
  var lockScreenShown = false;
  var lockEventsBound = false;
  /** Usuário da sessão no momento do bloqueio (fonte de verdade do lock) */
  var lockUser = null;

  // -----------------------------------------------------------------------
  // Timeout de sessão por inatividade (Sprint 3 — proteção)
  // -----------------------------------------------------------------------
  /** Tempo padrão de inatividade antes do bloqueio automático (15 min) */
  var DEFAULT_SESSION_TIMEOUT_MIN = 15;
  /** Intervalo de verificação do timer (1 min) */
  var SESSION_CHECK_INTERVAL_MS = 60 * 1000;
  var sessionTimeoutMs = DEFAULT_SESSION_TIMEOUT_MIN * 60 * 1000; // 0 = desligado
  var sessionTimer = null;
  var lastActivity = Date.now();
  var sessionTimeoutActive = false;

  // -----------------------------------------------------------------------
  // Timeout absoluto de sessão (Sprint 4 — proteção)
  // Força reautenticação após tempo máximo desde o login, independentemente
  // de atividade. Independente do timeout de inatividade.
  // -----------------------------------------------------------------------
  /** Tempo máximo absoluto de sessão antes de forçar novo login (8 horas) */
  var DEFAULT_SESSION_ABSOLUTE_TIMEOUT_HOURS = 8;
  /** Intervalo de verificação do timer absoluto (5 min) */
  var SESSION_ABSOLUTE_CHECK_INTERVAL_MS = 5 * 60 * 1000;
  var sessionAbsoluteTimeoutMs = DEFAULT_SESSION_ABSOLUTE_TIMEOUT_HOURS * 60 * 60 * 1000; // 0 = desligado
  var sessionAbsoluteTimer = null;
  var sessionStartTime = null; // timestamp do login mais recente
  var sessionAbsoluteTimeoutActive = false;

  // -----------------------------------------------------------------------
  // JWT Session Token (Sprint 4 — proteção)
  // Emite e valida um token JWT assinado com HMAC-SHA256 para sessão ativa.
  // O token é armazenado em localStorage e verificado em cada navegação.
  // Chave secreta é gerada uma vez e persistida em localStorage.
  // -----------------------------------------------------------------------
  var JWT_SECRET_KEY = 'nexfatura_jwt_secret'; // chave armazenada em localStorage
  var JWT_ALG = 'HS256';
  var JWT_ISSUER = 'nexfatura';
  var JWT_TOKEN_KEY = 'nexfatura_session_token';

  function b64urlEncode(buf) {
    return btoa(String.fromCharCode.apply(null, new Uint8Array(buf)))
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=+$/, '');
  }

  function b64urlDecode(str) {
    str = str.replace(/-/g, '+').replace(/_/g, '/');
    while (str.length % 4) str += '=';
    return decodeURIComponent(
      Array.prototype.map.call(atob(str), function (c) {
        return '%' + ('00' + c.charCodeAt(0).toString(16)).slice(-2);
      }).join('')
    );
  }

  async function deriveJwtSecret() {
    var stored = localStorage.getItem(JWT_SECRET_KEY);
    if (stored) return stored;
    var secret = b64urlEncode(crypto.getRandomValues(new Uint8Array(32)));
    try { localStorage.setItem(JWT_SECRET_KEY, secret); } catch (_) {}
    return secret;
  }

  async function signJwt(headerObj, payloadObj) {
    var header = b64urlEncode(new TextEncoder().encode(JSON.stringify(headerObj)));
    var payload = b64urlEncode(new TextEncoder().encode(JSON.stringify(payloadObj)));
    var signingInput = header + '.' + payload;

    var secret = await deriveJwtSecret();
    var key = await crypto.subtle.importKey(
      'raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' },
      false, ['sign']
    );
    var sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(signingInput));
    return signingInput + '.' + b64urlEncode(new Uint8Array(sig));
  }

  async function verifyJwt(token) {
    var parts = token.split('.');
    if (parts.length !== 3) return null;
    try {
      var header = JSON.parse(b64urlDecode(parts[0]));
      var payload = JSON.parse(b64urlDecode(parts[1]));
      if (header.alg !== JWT_ALG) return null;
      if (payload.iss !== JWT_ISSUER) return null;
      if (payload.exp && payload.exp * 1000 < Date.now()) return null; // expirado

      var key = await crypto.subtle.importKey(
        'raw', new TextEncoder().encode(await deriveJwtSecret()),
        { name: 'HMAC', hash: 'SHA-256' }, false, ['verify']
      );
      var valid = await crypto.subtle.verify(
        'HMAC', key,
        new Uint8Array(atob(parts[2].replace(/-/g, '+').replace(/_/g, '/')).split('').map(function(c){return c.charCodeAt(0);})),
        new TextEncoder().encode(parts[0] + '.' + parts[1])
      );
      return valid ? payload : null;
    } catch (e) {
      return null;
    }
  }

  async function createSessionToken(user) {
    var now = Math.floor(Date.now() / 1000);
    var payload = {
      iss: JWT_ISSUER,
      sub: user.id,
      username: user.username,
      role: user.role,
      branchId: user.branchId || null,
      iat: now,
      exp: now + sessionAbsoluteTimeoutMs / 1000,
    };
    return await signJwt({ alg: JWT_ALG, typ: 'JWT' }, payload);
  }

  /** v1.21.3 — devolve o payload da sessão (para restaurar utilizador após reload). */
  async function getSessionPayload() {
    try {
      var token = localStorage.getItem(JWT_TOKEN_KEY);
      if (!token) return null;
      return await verifyJwt(token);
    } catch (_) {
      return null;
    }
  }

  /**
   * v1.26.2 — verificação SÍNCRONA para o router: lê apenas exp/iat do payload.
   * A verificação criptográfica completa (verifyJwt) corre no boot via
   * getSessionPayload(). Evita a armadilha de tratar uma Promise como boolean.
   */
  function isSessionFresh() {
    try {
      var token = localStorage.getItem(JWT_TOKEN_KEY);
      if (!token) return false;
      // JWT padrão: header.payload.signature — o exp está no 2.º segmento.
      var partes = String(token).split('.');
      if (partes.length < 2) return false;
      var payload = JSON.parse(atob(partes[1].replace(/-/g, '+').replace(/_/g, '/')));
      if (!payload || !payload.exp) return false;
      return Date.now() < payload.exp * 1000;
    } catch (_) { return false; }
  }

  /** Verifica se o token JWT da sessão é válido. Chamado em cada navegação. */
  async function verifySessionToken() {
    try {
      var token = localStorage.getItem(JWT_TOKEN_KEY);
      if (!token) return false;
      var payload = await verifyJwt(token);
      return !!payload;
    } catch (e) {
      return false;
    }
  }

  // -----------------------------------------------------------------------
  // Estado e Helpers
  // -----------------------------------------------------------------------
  function getUser() {
    return window.App ? window.App.state.currentUser : null;
  }
  function isLogged() {
    return !!getUser();
  }

  /** Normaliza papel: admin | lojista | caixista (fallback seguro) */
  function normalizeRole(role) {
    var r = String(role || '')
      .toLowerCase()
      .trim();
    if (r === 'admin' || r === 'administrador') return 'admin';
    if (r === 'lojista' || r === 'gestor' || r === 'gerente') return 'lojista';
    if (r === 'contabilista' || r === 'contabilidade' || r === 'auditor') return 'contabilista';
    return 'caixista';
  }

  function getCurrentRole() {
    var u = getUser();
    return u ? normalizeRole(u.role) : null;
  }

  function isAdmin() {
    return getCurrentRole() === 'admin';
  }
  function isLojista() {
    return getCurrentRole() === 'lojista';
  }
  function isCaixista() {
    return getCurrentRole() === 'caixista';
  }

  // -----------------------------------------------------------------------
  // Matriz de Acesso (RBAC)
  // -----------------------------------------------------------------------
  var ACCESS_BY_ROLE = {
    admin: [
      'pdv',
      'dashboard',
      'products',
      'register',
      'reports',
      'customers',
      'deliveries',
      'purchases',
      'fiscal',
      'proforma',
      'tour',
      'settings',
    ],
    lojista: [
      'pdv',
      'dashboard',
      'products',
      'register',
      'reports',
      'customers',
      'deliveries',
      'purchases',
      'fiscal',
      'proforma',
      'tour',
      // settings apenas para perfil próprio
    ],
    caixista: ['pdv', 'customers', 'deliveries', 'dashboard', 'tour'],
    // v1.24 — contabilista: só leitura/exportação, nunca fatura nem mexe em caixa.
    contabilista: ['reports', 'fiscal', 'expenses', 'dashboard', 'tour'],
  };

  /**
   * Verifica se uma vista é acessível para o papel atual.
   * SEM usuário logado: retorna false (login.js controla acesso inicial).
   * COM usuário: aplica regras de papel.
   */
  Auth.canAccess = function (viewName) {
    var role = getCurrentRole();
    if (!role) return false;
    var allowed = ACCESS_BY_ROLE[role] || ACCESS_BY_ROLE.caixista;
    return allowed.indexOf(viewName) !== -1;
  };

  // -----------------------------------------------------------------------
  // Init (chamado pelo app.js após dbReady)
  // -----------------------------------------------------------------------
  Auth.init = function () {
    try {
      cacheEls();
      validateRequiredElements();
      bindEvents();
      // Não mostra lock screen aqui �?" login.js gerencia login inicial
      // Lock screen só aparece via Auth.maybeShowLock() ou botão de bloqueio
      // Renderizar chip do usuário no header
      renderHeaderChip();
      // Renderizar card de usuários em Settings (se admin)
      if (typeof Auth.renderUsersCard === 'function') {
        Auth.renderUsersCard();
      }
    } catch (err) {
      console.error('Auth.init: erro inesperado:', err);
      showInitError('Erro de inicialização da autenticação: ' + err.message);
    }
    // Liga detecção de inatividade para timeout de sessão
    bindActivityListeners();
    // Retornar promise resolvida para consistência com outros módulos
    return Promise.resolve();
  };

  function cacheEls() {
    // Lock screen (bloqueio de sessão ativa)
    els.overlay = document.getElementById('auth-lock');
    els.pinInput = document.getElementById('lock-pin-input');
    els.loginBtn = document.getElementById('lock-login-btn');
    els.logoutBtn = document.getElementById('lock-logout-btn');
    els.error = document.getElementById('lock-error');
    els.hint = document.getElementById('lock-hint');
    els.userAvatar = document.getElementById('lock-user-avatar');
    els.userName = document.getElementById('lock-user-name');
    els.userRole = document.getElementById('lock-user-role');

    // Header
    els.chip = document.getElementById('header-user-chip');
    els.lockBtn = document.getElementById('btn-lock');

    // Settings - gestão usuários
    els.usersCard = document.getElementById('settings-users-card');
    els.usersList = document.getElementById('settings-users-list');
    els.addUserBtn = document.getElementById('settings-add-user-btn');
  }

  function validateRequiredElements() {
    var requiredEls = ['overlay', 'pinInput', 'loginBtn', 'error', 'hint'];
    var missing = requiredEls.filter(function (key) {
      return !els[key];
    });
    // Lock screen elements só existem no DOM após login (são injetados dinamicamente ou estão hidden)
    // Se não existirem, apenas logamos e continuamos - Auth.init não deve falhar o boot
    if (missing.length > 0) {
      console.warn(
        'Auth.init: elementos de lock screen não encontrados (normal no boot inicial):',
        missing
      );
      return;
    }
  }

  function showInitError(msg) {
    var errEl = document.getElementById('lock-error');
    if (errEl) {
      errEl.textContent = msg;
      errEl.classList.remove('hidden');
    }
  }

  function bindEvents() {
    // Header + Settings: existem no index.html desde o boot
    if (els.lockBtn) els.lockBtn.addEventListener('click', lockSession);
    if (els.addUserBtn)
      els.addUserBtn.addEventListener('click', function () {
        openUserForm(null);
      });
    // Elementos do lock screen são criados dinamicamente (podem não existir
    // ainda no boot) - o binding real acontece no primeiro showLock
    bindLockEvents();
  }

  /** Liga os eventos do lock screen. Idempotente: precisa do DOM criado. */
  function bindLockEvents() {
    if (lockEventsBound || !els.pinInput) return;
    lockEventsBound = true;
    if (els.loginBtn) els.loginBtn.addEventListener('click', tryUnlock);
    els.pinInput.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') {
        e.preventDefault();
        tryUnlock();
      }
    });
    // Saída de emergência: encerra a sessão e volta ao ecrã de login
    if (els.logoutBtn)
      els.logoutBtn.addEventListener('click', function () {
        Auth.hideLock();
        Auth.logout();
      });
  }

  // -----------------------------------------------------------------------
  // Lock Screen (Bloqueio de Sessão Ativa)
  // -----------------------------------------------------------------------
  /**
   * Cria os elementos do lock screen dinamicamente se não existirem.
   * O lock screen é usado para re-autenticação (quando usuário já está logado).
   */
  function ensureLockScreenElements() {
    if (document.getElementById('auth-lock')) return; // Já existe

    // Cadeado Lucide (SVG inline — sem emojis, consistente com o design system)
    var lockSvg =
      '<svg xmlns="http://www.w3.org/2000/svg" width="28" height="28" viewBox="0 0 24 24" fill="none"' +
      ' stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
      '<rect width="18" height="11" x="3" y="11" rx="2" ry="2"></rect>' +
      '<path d="M7 11V7a5 5 0 0 1 10 0v4"></path></svg>';

    var lockHtml =
      '<div id="auth-lock" class="auth-lock hidden">' +
      '<div class="lock-box">' +
      '<div class="lock-icon-badge">' +
      lockSvg +
      '</div>' +
      '<h2 class="lock-title">Sessão Bloqueada</h2>' +
      '<p class="lock-subtitle">Digite seu PIN para continuar</p>' +
      '<div class="lock-user">' +
      '<div id="lock-user-avatar" class="lock-user-avatar"></div>' +
      '<div class="lock-user-meta">' +
      '<span id="lock-user-name" class="lock-user-name"></span>' +
      '<span id="lock-user-role" class="lock-user-role"></span>' +
      '</div>' +
      '</div>' +
      '<input id="lock-pin-input" type="password" inputmode="numeric" autocomplete="new-password" maxlength="12" placeholder="PIN" class="input-field lock-pin-input">' +
      '<p id="lock-hint" class="lock-hint hidden"></p>' +
      '<p id="lock-error" class="lock-error hidden"></p>' +
      '<button id="lock-login-btn" type="button" class="btn btn-primary btn-block btn-lg">Desbloquear</button>' +
      '<button id="lock-logout-btn" type="button" class="btn btn-ghost btn-block lock-logout-btn">Terminar sessão</button>' +
      '</div></div>';

    document.body.insertAdjacentHTML('beforeend', lockHtml);
  }
  /**
   * Mostra lock screen para desbloquear sessão atual.
   * Diferente do login inicial: só permite o usuário logado atualmente.
   */
  Auth.showLock = function () {
    if (lockScreenShown) return;
    lockScreenShown = true;

    console.log('[Auth] showLock called for current user');

    // Garante que os elementos existem (cria dinamicamente se necessário)
    ensureLockScreenElements();
    cacheEls(); // Recarrega referências após criação
    bindLockEvents(); // Agora o DOM existe, pode ligar os handlers

    hideError();
    if (!els.pinInput || !els.overlay || !els.hint || !els.error) {
      console.error('showLock: required DOM elements not found');
      lockScreenShown = false;
      return;
    }

    els.pinInput.value = '';

    var currentUser = getUser();
    if (!currentUser) {
      // Sem usuário logado �?" delega para login.js
      lockScreenShown = false;
      if (window.Login && window.Login.showLoginScreen) {
        window.Login.showLoginScreen();
      }
      return;
    }

    lockUser = currentUser;

    // Chip de identidade: avatar com iniciais, nome e papel
    if (els.userName) els.userName.textContent = currentUser.username || '';
    if (els.userRole) els.userRole.textContent = getRoleLabel(currentUser.role);
    if (els.userAvatar) {
      var initials = String(currentUser.username || '?')
        .trim()
        .split(/\s+/)
        .map(function (w) {
          return w.charAt(0);
        })
        .slice(0, 2)
        .join('')
        .toUpperCase();
      els.userAvatar.textContent = initials || '?';
      els.userAvatar.className = 'lock-user-avatar role-' + normalizeRole(currentUser.role);
    }

    updateHint(currentUser);
    showOverlay();
  };

  function showOverlay() {
    els.overlay.classList.remove('hidden');
    requestAnimationFrame(function () {
      els.overlay.classList.add('modal-visible');
    });
    setTimeout(function () {
      els.pinInput.focus();
    }, 250);
  }

  Auth.hideLock = function () {
    if (!els.overlay) return;
    els.overlay.classList.remove('modal-visible');
    setTimeout(function () {
      els.overlay.classList.add('hidden');
      lockScreenShown = false;
    }, 200);
  };

  function showError(msg) {
    if (!els.error) return;
    els.error.textContent = msg;
    els.error.classList.remove('hidden');
  }
  function hideError() {
    if (els.error) els.error.classList.add('hidden');
  }

  function updateHint(user) {
    if (!els.hint) return;
    var u = user || lockUser;
    if (!u || !u.id) {
      els.hint.classList.add('hidden');
      return;
    }
    window.db.users
      .get(u.id)
      .then(function (dbUser) {
        if (!dbUser) {
          els.hint.classList.add('hidden');
          return;
        }
        return window.Security.isDefaultPinHash(dbUser.pinHash).then(function (isDefault) {
          var role = normalizeRole(dbUser.role);
          if ((role === 'admin' || role === 'lojista') && isDefault) {
            els.hint.textContent =
              'Primeiro acesso: use PIN padrão "' + window.DEFAULT_ADMIN_PIN + '" e defina um novo';
            els.hint.classList.remove('hidden');
          } else {
            els.hint.classList.add('hidden');
          }
        });
      })
      .catch(function () {
        els.hint.classList.add('hidden');
      });
  }

  function getRoleLabel(role) {
    var r = normalizeRole(role);
    return r === 'admin' ? 'Administrador' : r === 'lojista' ? 'Lojista'
      : r === 'contabilista' ? 'Contabilista' : 'Caixista';
  }

  // -----------------------------------------------------------------------
  // Desbloqueio (Unlock)
  // -----------------------------------------------------------------------
  function tryUnlock() {
    if (!els.pinInput) return;
    var pin = els.pinInput.value.trim();
    if (!/^\d{4,12}$/.test(pin)) {
      showError('PIN deve ter 4 a 12 dígitos');
      els.pinInput.value = '';
      return;
    }

    // Só permite desbloquear o próprio usuário da sessão
    var currentUser = getUser();
    if (!currentUser || (lockUser && lockUser.id !== currentUser.id)) {
      showError('Sessão inválida');
      return;
    }
    var userId = currentUser.id;

    // Verifica lockout
    var lock = window.Security.checkLockout(currentUser.username);
    if (lock.locked) {
      showError('Conta bloqueada por ' + lock.remainingMin + ' min. Tente novamente mais tarde.');
      els.pinInput.value = '';
      return;
    }

    // Verifica PIN
    window.db.users
      .get(userId)
      .then(function (user) {
        if (!user || !user.active) {
          showError('Usuário não disponível');
          return;
        }
        return window.Security.verifyPin(pin, user.pinHash).then(function (result) {
          if (!result.ok) {
            var after = window.Security.recordFailure(currentUser.username);
            showError(
              after.locked
                ? 'Conta bloqueada por ' + after.remainingMin + ' min.'
                : 'PIN incorreto (' + after.attemptsLeft + ' tentativa(s) restante(s))'
            );
            els.pinInput.value = '';
            return;
          }

          window.Security.clearFailures(currentUser.username);

          // Migração legado se necessário
          var proceed = function () {
            finishUnlock(user);
          };
          if (result.needsUpgrade) {
            window.Security.hashPin(pin)
              .then(function (hash) {
                return window.db.users.update(user.id, { pinHash: hash });
              })
              .then(proceed)
              .catch(proceed);
            return;
          }

          // Força troca se PIN padrão
          return window.Security.isDefaultPinHash(user.pinHash).then(function (isDefault) {
            if (isDefault) {
              openUserForm(user, 'pin', { forced: true, onSuccess: proceed });
            } else {
              proceed();
            }
          });
        });
      })
      .catch(function (err) {
        console.error(err);
        showError('Erro ao verificar PIN');
      });
  }

  function finishUnlock(user) {
    hideError();
    els.pinInput.value = '';
    Auth.hideLock();
    window.App.toast('Sessão desbloqueada', 'success');
    // Reinicia temporizador de inatividade
    resetSessionTimer();
    startSessionTimeout();
    // Atualiza badge de estoque
    if (window.App.refreshStockAlert) window.App.refreshStockAlert(false);
  }

  // -----------------------------------------------------------------------
  // Timeout de sessão por inatividade
  // -----------------------------------------------------------------------
  /** Reseta o temporizador de inatividade. Chamado em qualquer ação do usuário. */
  function resetSessionTimer() {
    lastActivity = Date.now();
  }

  /** Para o temporizador de inatividade (logout ou app em background). */
  function stopSessionTimeout() {
    if (sessionTimer) {
      clearInterval(sessionTimer);
      sessionTimer = null;
    }
    sessionTimeoutActive = false;
  }

  /** Inicia o temporizador de inatividade (após login bem-sucedido). */
  function startSessionTimeout() {
    stopSessionTimeout();
    if (sessionTimeoutMs <= 0) return; // desligado
    sessionTimeoutActive = true;
    sessionTimer = setInterval(function () {
      if (!isLogged()) {
        stopSessionTimeout();
        return;
      }
      if (lockScreenShown) return; // já bloqueado
      var agora = Date.now();
      if (agora - lastActivity >= sessionTimeoutMs) {
        stopSessionTimeout();
        lockScreenShown = true; // evita reentrada
        Auth.showLock();
        window.App.toast(
          window.App.t
            ? window.App.t('session.timeout', 'Sessão bloqueada por inatividade.')
            : 'Sessão bloqueada por inatividade.',
          'warning'
        );
      }
    }, SESSION_CHECK_INTERVAL_MS);
    // Inicia também o timeout absoluto
    startAbsoluteSessionTimeout();
  }

  /** Liga os listeners de atividade do usuário (idempotente). */
  function bindActivityListeners() {
    var events = ['mousemove', 'keydown', 'click', 'touchstart', 'scroll'];
    events.forEach(function (ev) {
      document.addEventListener(
        ev,
        function () {
          resetSessionTimer();
        },
        true
      );
    });
    // Visibilidade da aba: pausa o timer quando o app vai para background
    document.addEventListener('visibilitychange', function () {
      if (document.hidden) {
        stopSessionTimeout();
      } else if (isLogged()) {
        startSessionTimeout();
      }
    });
  }

  /** Para o temporizador absoluto de sessão. */
  function stopAbsoluteSessionTimeout() {
    if (sessionAbsoluteTimer) {
      clearInterval(sessionAbsoluteTimer);
      sessionAbsoluteTimer = null;
    }
    sessionAbsoluteTimeoutActive = false;
  }

  /** Inicia o temporizador absoluto de sessão (após login bem-sucedido). */
  function startAbsoluteSessionTimeout() {
    stopAbsoluteSessionTimeout();
    if (sessionAbsoluteTimeoutMs <= 0) return; // desligado
    sessionAbsoluteTimeoutActive = true;
    sessionStartTime = Date.now();
    sessionAbsoluteTimer = setInterval(function () {
      if (!isLogged()) {
        stopAbsoluteSessionTimeout();
        return;
      }
      if (lockScreenShown) return; // já bloqueado
      var agora = Date.now();
      if (agora - sessionStartTime >= sessionAbsoluteTimeoutMs) {
        stopAbsoluteSessionTimeout();
        lockScreenShown = true; // evita reentrada
        Auth.showLock();
        window.App.toast(
          window.App.t
            ? window.App.t('session.timeout_absolute', 'Sessão expirada por tempo máximo. Faça login novamente.')
            : 'Sessão expirada por tempo máximo. Faça login novamente.',
          'warning'
        );
      }
    }, SESSION_ABSOLUTE_CHECK_INTERVAL_MS);
  }

  // -----------------------------------------------------------------------
  // Bloquear Sessão (Logout temporário)
  // -----------------------------------------------------------------------
  function lockSession() {
    Auth.showLock();
  }
  // -----------------------------------------------------------------------
  // Logout Completo (Troca de Usuário)
  // -----------------------------------------------------------------------
  Auth.logout = function () {
    stopSessionTimeout(); // para o temporizador de inatividade
    stopAbsoluteSessionTimeout(); // para o temporizador absoluto
    window.App.state.currentUser = null;
    localStorage.removeItem('nexfatura_last_role');
    localStorage.removeItem('nexfatura_last_user');
    renderHeaderChip();
    // Delega para login.js
    if (window.Login && window.Login.logout) {
      window.Login.logout();
    } else {
      Auth.showLock(); // Fallback
    }
  };

  // -----------------------------------------------------------------------
  // Aplicação de Permissões à Interface
  // -----------------------------------------------------------------------
  Auth.applyRoleUI = applyRoleUI;

  function applyRoleUI() {
    var role = getCurrentRole();
    if (!role) return;

    // Tabs principais
    document.querySelectorAll('.tab-btn[data-view]').forEach(function (btn) {
      var view = btn.getAttribute('data-view');
      var allowed = ACCESS_BY_ROLE[role] || ACCESS_BY_ROLE.caixista;
      btn.classList.toggle('hidden', allowed.indexOf(view) === -1);
    });

    // Submenu "Mais"
    var moreWrap = document.querySelector('.tab-more-wrap');
    if (moreWrap) {
      var anySubVisible = Array.prototype.some.call(
        document.querySelectorAll('.submenu-item'),
        function (item) {
          return !item.classList.contains('hidden');
        }
      );
      moreWrap.classList.toggle('hidden', !anySubVisible);
    }

    // Botões admin-only no Register (sangria, suprimento, fecho)
    var adminOnlyIds = ['register-sangria-btn', 'register-suprimento-btn', 'register-close-btn'];
    adminOnlyIds.forEach(function (id) {
      var el = document.getElementById(id);
      if (el) el.classList.toggle('hidden', role !== 'admin');
    });

    // Gestão de usuários só para admin
    if (els.usersCard) els.usersCard.classList.toggle('hidden', role !== 'admin');

    // Se vista atual não permitida, volta para dashboard do papel
    var currentView = window.App.state.currentView;
    if (!Auth.canAccess(currentView)) {
      var dashboard = ROLE_DASHBOARD[role] || 'pdv';
      window.App.navigate(dashboard);
    }
  }

  var ROLE_DASHBOARD = {
    admin: 'settings',
    lojista: 'products',
    caixista: 'pdv',
    contabilista: 'reports',
  };

  function renderHeaderChip() {
    var user = getUser();
    if (!els.chip) return;
    if (user) {
      var roleLabel = getRoleLabel(user.role);
      // Chip limpo: "papel · nome" só quando distintos (evita "Admin · Admin")
      els.chip.textContent =
        roleLabel.toLowerCase() === String(user.username || '').toLowerCase()
          ? roleLabel
          : roleLabel + ' · ' + user.username;
      els.chip.className = 'badge badge-open user-chip role-' + normalizeRole(user.role);
    } else {
      els.chip.textContent = '';
      els.chip.className = 'badge badge-closed hidden';
    }
  }
  // Exposto para login.js (completeLogin) — sem isto o chip do header só
  // aparecia no init (usuário null) e ficava escondido depois do login.
  Auth.renderHeaderChip = renderHeaderChip;

  // -----------------------------------------------------------------------
  // Gestão de Usuários (Settings �?" apenas admin)
  // -----------------------------------------------------------------------
  Auth.renderUsersCard = renderUsersCard;

  function renderUsersCard() {
    if (!els.usersList || !isAdmin()) return;
    window.db.users
      .toArray()
      .then(function (users) {
        users.sort(function (a, b) {
          return (a.username || '').localeCompare(b.username || '');
        });
        els.usersList.innerHTML = '';
        users.forEach(function (u) {
          var row = document.createElement('div');
          row.className = 'printer-row';
          var currentUser = getUser();
          var self = currentUser && u.id === currentUser.id;
          var role = normalizeRole(u.role);
          var roleLabels = { admin: 'Administrador', lojista: 'Lojista', caixista: 'Caixista' };
          var roleColors = { admin: 'tag-admin', lojista: 'tag-lojista', caixista: 'tag-caixista' };
          var roleTag =
            '<span class="tag-default ' +
            (roleColors[role] || '') +
            '">' +
            roleLabels[role] +
            '</span>';
          var activeTag = !u.active ? '<span class="tag-cancelled">Inativo</span>' : '';
          var selfTag = self ? '<span class="tag-default">(Você)</span>' : '';
          var branchTag = u.branchId
            ? '<span class="tag-info">Loja: ' + escapeHtml(u.branchId) + '</span>'
            : '';

          row.innerHTML =
            '<div class="printer-row-main">' +
            '<div class="printer-row-name">' +
            escapeHtml(u.username) +
            roleTag +
            activeTag +
            selfTag +
            branchTag +
            '</div>' +
            '<div class="printer-row-meta">PIN �?��?��?��?�' +
            (u.lastLoginAt ? ' · �sltimo: ' + formatDateShort(u.lastLoginAt) : '') +
            '</div>' +
            '</div>' +
            '<div class="printer-row-actions">' +
            '<button type="button" class="btn btn-outline btn-sm" data-action="pin">' +
            (self ? 'Alterar Meu PIN' : 'Alterar PIN') +
            '</button>' +
            '<button type="button" class="btn btn-ghost btn-sm" data-action="toggle">' +
            (u.active ? 'Desativar' : 'Ativar') +
            '</button>' +
            (isAdmin() && !self
              ? '<button type="button" class="btn btn-danger btn-sm" data-action="delete">Excluir</button>'
              : '') +
            '</div>';

          row.querySelector('[data-action="pin"]').addEventListener('click', function () {
            openPinForm(u, self);
          });
          row.querySelector('[data-action="toggle"]').addEventListener('click', function () {
            toggleActive(u);
          });
          var delBtn = row.querySelector('[data-action="delete"]');
          if (delBtn)
            delBtn.addEventListener('click', function () {
              deleteUser(u);
            });
          els.usersList.appendChild(row);
        });

        var empty = document.getElementById('settings-users-empty');
        if (empty) empty.classList.toggle('hidden', users.length !== 0);
      })
      .catch(function (err) {
        console.error('renderUsersCard failed:', err);
        if (els.usersList) els.usersList.innerHTML = '';
      });
  }

  function formatDateShort(iso) {
    if (!iso) return '';
    try {
      var d = new Date(iso);
      return d.toLocaleDateString('pt-AO', { day: '2-digit', month: '2-digit', year: '2-digit' });
    } catch (e) {
      return iso;
    }
  }

  function countActiveAdmins(exceptId) {
    return window.db.users
      .filter(function (u) {
        return u.active && normalizeRole(u.role) === 'admin' && u.id !== exceptId;
      })
      .count();
  }

  function toggleActive(user) {
    var currentUser = getUser();
    if (currentUser && user.id === currentUser.id) {
      App.toast('Não pode desativar a si mesmo', 'error');
      return;
    }
    var next = user.active ? 0 : 1;
    var proceed = function () {
      window.db.users
        .update(user.id, { active: next })
        .then(function () {
          App.toast(next ? 'Usuário ativado' : 'Usuário desativado', 'success');
          renderUsersCard();
          // Se desativou usuário logado em outra sessão, força lock
          if (!next && currentUser && user.id === currentUser.id) {
            Auth.showLock();
          }
        })
        .catch(function (err) {
          console.error(err);
          App.toast('Erro ao alterar status', 'error');
        });
    };
    if (!next && normalizeRole(user.role) === 'admin') {
      countActiveAdmins(user.id).then(function (n) {
        if (n === 0) {
          App.toast('Precisa existir pelo menos um Administrador ativo', 'error');
          return;
        }
        proceed();
      });
    } else {
      proceed();
    }
  }

  /**
   * Formulário para criar usuário ou alterar PIN.
   * mode: 'new' | 'pin'
   * opts.forced: modal não fechável (troca obrigatória PIN inicial)
   * opts.isSelf: usuário está alterando próprio PIN
   */
  function openUserForm(user, modeOverride, opts) {
    var options = opts || {};
    var mode = modeOverride || (user ? 'pin' : 'new');
    var forced = !!options.forced;
    var isSelf = !!options.isSelf;
    var currentUser = getUser();
    var canAssignBranches = isAdmin(); // Só admin define branchId

    var title =
      mode === 'new'
        ? 'Novo Usuário'
        : forced
          ? 'Definir Novo PIN'
          : isSelf
            ? 'Alterar Meu PIN'
            : 'Alterar PIN';
    var subtitle =
      mode === 'new'
        ? ''
        : '<p class="card-subtitle">' +
          (forced
            ? 'Primeiro acesso: defina um PIN pessoal (não use o padrão)'
            : 'Alterando PIN de <strong>' + escapeHtml(user.username) + '</strong>') +
          '</p>';

    var branchOptions =
      '<option value="">�?" Loja padrão �?"</option>' +
      '<option value="loja1">Loja 1</option>' +
      '<option value="loja2">Loja 2</option>' +
      '<option value="central">Central</option>';

    var overlay = document.createElement('div');
    overlay.className = 'modal-overlay';
    overlay.innerHTML =
      '<div class="modal-box' +
      (mode === 'new' ? ' modal-box-tall' : '') +
      '">' +
      '<div class="modal-box-header"><h2>' +
      title +
      '</h2>' +
      (forced
        ? ''
        : '<button type="button" class="icon-btn" data-action="close" aria-label="Fechar">�o</button>') +
      '</div>' +
      '<form class="modal-form">' +
      (mode === 'new'
        ? '<label class="field-label" for="user-form-name">Nome de Usuário</label>' +
          '<input id="user-form-name" type="text" class="input-field" maxlength="24" required>' +
          '<label class="field-label" for="user-form-role">Papel</label>' +
          '<select id="user-form-role" class="input-field select-field">' +
          '<option value="caixista">Caixista (Operador de Caixa)</option>' +
          '<option value="lojista">Lojista (Gerente da Loja)</option>' +
          '<option value="contabilista">Contabilista (Só leitura/SAF-T)</option>' +
          (isAdmin() ? '<option value="admin">Administrador (Sistema)</option>' : '') +
          '</select>' +
          (canAssignBranches
            ? '<label class="field-label" for="user-form-branch">Loja (opcional)</label>' +
              '<select id="user-form-branch" class="input-field select-field">' +
              branchOptions +
              '</select>'
            : '') +
          '<label class="field-label" for="user-form-pin">PIN Inicial (4-12 dígitos)</label>' +
          '<input id="user-form-pin" type="password" inputmode="numeric" autocomplete="off" class="input-field" maxlength="12" required>'
        : subtitle +
          '<label class="field-label" for="user-form-pin">Novo PIN (4-12 dígitos)</label>' +
          '<input id="user-form-pin" type="password" inputmode="numeric" autocomplete="off" class="input-field" maxlength="12" required>' +
          '<label class="field-label" for="user-form-confirm">Confirmar PIN</label>' +
          '<input id="user-form-confirm" type="password" inputmode="numeric" autocomplete="off" class="input-field" maxlength="12" required>') +
      '<button type="submit" class="btn btn-primary btn-block btn-lg">' +
      (forced ? 'Continuar' : mode === 'new' ? 'Criar Usuário' : 'Salvar') +
      '</button>' +
      '</form></div>';
    document.body.appendChild(overlay);
    requestAnimationFrame(function () {
      overlay.classList.add('modal-visible');
    });

    function close() {
      if (forced) return;
      overlay.classList.remove('modal-visible');
      setTimeout(function () {
        overlay.remove();
      }, 200);
    }
    var closeBtn = overlay.querySelector('[data-action="close"]');
    if (closeBtn) closeBtn.addEventListener('click', close);
    overlay.addEventListener('click', function (e) {
      if (e.target === overlay) close();
    });

    // Pré-preenche se edição
    if (mode === 'pin' && user) {
      overlay.querySelector('#user-form-pin').value = '';
      overlay.querySelector('#user-form-confirm').value = '';
    }

    overlay.querySelector('form').addEventListener('submit', function (e) {
      e.preventDefault();
      var pin = overlay.querySelector('#user-form-pin').value.trim();
      var confirm = mode === 'pin' ? overlay.querySelector('#user-form-confirm').value.trim() : pin;

      if (!/^\d{4,12}$/.test(pin)) {
        App.toast('PIN deve ter 4 a 12 dígitos', 'error');
        return;
      }
      if (mode === 'pin' && pin !== confirm) {
        App.toast('PINs não coincidem', 'error');
        return;
      }
      if (forced && pin === window.DEFAULT_ADMIN_PIN) {
        App.toast('Não pode usar o PIN padrão', 'error');
        return;
      }

      window.Security.hashPin(pin)
        .then(function (hash) {
          var payload = { pinHash: hash };
          var chain;
          if (mode === 'new') {
            var name = overlay.querySelector('#user-form-name').value.trim();
            var role = overlay.querySelector('#user-form-role').value;
            var branchId = canAssignBranches
              ? overlay.querySelector('#user-form-branch').value || null
              : null;
            if (!name) {
              App.toast('Nome é obrigatório', 'error');
              return;
            }
            payload.username = name;
            payload.role = role;
            payload.active = 1;
            payload.branchId = branchId;
            payload.createdAt = new Date().toISOString();
            chain = window.db.users.add(payload);
          } else {
            chain = window.db.users.update(user.id, payload);
          }
          return chain.then(function () {
            App.toast(mode === 'new' ? 'Usuário criado' : 'PIN atualizado', 'success');
            close();
            renderUsersCard();
            if (options.onSuccess) options.onSuccess();
          });
        })
        .catch(function (err) {
          console.error(err);
          var msg =
            err && err.message && err.message.indexOf('uniqueness') !== -1
              ? 'Nome de usuário já existe'
              : 'Erro ao salvar';
          App.toast(msg, 'error');
        });
    });

    setTimeout(function () {
      var input =
        overlay.querySelector('#user-form-pin') || overlay.querySelector('#user-form-name');
      if (input) {
        input.focus();
      }
    }, 250);
  }

  function openPinForm(user, isSelf) {
    openUserForm(user, 'pin', { isSelf: isSelf });
  }

  function deleteUser(user) {
    var currentUser = getUser();
    if (currentUser && user.id === currentUser.id) {
      App.toast('Não pode excluir a si mesmo', 'error');
      return;
    }
    App.confirm('Excluir usuário "' + user.username + '"?', {
      dangerous: true,
      confirmText: 'Excluir',
    }).then(function (ok) {
      if (!ok) return;
      // Verifica se é último admin
      if (normalizeRole(user.role) === 'admin') {
        countActiveAdmins(user.id).then(function (n) {
          if (n === 0) {
            App.toast('Não pode excluir o último administrador', 'error');
            return;
          }
          doDelete();
        });
      } else {
        doDelete();
      }
    });

    function doDelete() {
      window.db.users
        .delete(user.id)
        .then(function () {
          App.toast('Usuário excluído', 'success');
          renderUsersCard();
        })
        .catch(function (err) {
          console.error(err);
          App.toast('Erro ao excluir', 'error');
        });
    }
  }

  var escapeHtml = window.App.escapeHtml;

  // Export for testing
  Auth.normalizeRole = normalizeRole;
  Auth.ACCESS_BY_ROLE = ACCESS_BY_ROLE;
  Auth.getCurrentRole = getCurrentRole;
  Auth.startSessionTimeout = startSessionTimeout;
  Auth.stopSessionTimeout = stopSessionTimeout;
  Auth.verifySessionToken = verifySessionToken;
  // v1.26.3 — o login.js chamava Auth.createSessionToken, mas a função
  // nunca era exportada → JWT não era gravado → router voltava ao login.
  Auth.createSessionToken = createSessionToken;
  Auth.isSessionFresh = isSessionFresh;
  Auth.setSessionToken = function (t) {
    try { localStorage.setItem(JWT_TOKEN_KEY, String(t)); } catch (_) {}
  };
  Auth.clearSessionToken = function () {
    try { localStorage.removeItem(JWT_TOKEN_KEY); } catch (_) {}
  };
  Auth.getSessionPayload = getSessionPayload;

  window.Auth = Auth;
})(window);
