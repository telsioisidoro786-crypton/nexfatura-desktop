/**
 * login.js — NexFatura v1.12
 * Tela de Login Estruturada: seleção de papel + PIN por usuário
 * Substitui o lock screen genérico por um fluxo de login por papel:
 *   Administrador > Acesso total ao sistema
 *   Lojista     > Gestão da loja (produtos, caixa, clientes, compras, relatórios)
 *   Caixista    > Frente de caixa (PDV, clientes, entregas)
 *
 * Fluxo:
 * 1. Usuário seleciona papel (ou sistema detecta último papel usado)
 * 2. Lista usuários ativos desse papel
 * 3. Usuário seleciona seu nome e digita PIN
 * 4. Validação via Security.verifyPin() + migração legado
 * 5. Cria sessão com role normalizado + branchId (para lojista)
 * 6. Redireciona para dashboard específico do papel
 */
(function (window) {
  'use strict';

  var Login = {};
  var els = {};
  var currentRole = null; // 'admin' | 'lojista' | 'caixista'
  var usersByRole = { admin: [], lojista: [], caixista: [] };
  var loginAttempts = 0;
  var MAX_LOGIN_ATTEMPTS = 5;

  // Textos por papel para UI
  // Ícones Lucide inline (SVG) — substituem emojis
  var ICON_SHIELD =
    '<svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z"/></svg>';
  var ICON_STORE =
    '<svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m2 7 4.16-4.16a2 2 0 0 1 1.42-.59h8.84a2 2 0 0 1 1.42.59L22 7"/><path d="M4 7v10a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7"/><path d="M9 12a3 3 0 1 0 6 0"/></svg>';
  var ICON_BANKNOTE =
    '<svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect width="20" height="12" x="2" y="6" rx="2"/><circle cx="12" cy="12" r="2"/><path d="M6 12h.01M18 12h.01"/></svg>';

  var ROLE_META = {
    admin: {
      label: 'Administrador',
      icon: ICON_SHIELD,
      description: 'Acesso total: configurações, usuários, backup, multi-loja, auditoria',
      color: 'var(--color-admin, #3f3f46)',
      dashboardView: 'settings', // Admin cai direto em Settings
    },
    lojista: {
      label: 'Lojista / Gerente',
      icon: ICON_STORE,
      description: 'Gestão da loja: produtos, caixa, clientes, compras, relatórios, entregas',
      color: 'var(--color-lojista, #059669)',
      dashboardView: 'products', // Lojista cai em Produtos
    },
    caixista: {
      label: 'Caixista / Operador',
      icon: ICON_BANKNOTE,
      description: 'Frente de caixa: vendas, clientes, entregas',
      color: 'var(--color-caixista, #0891b2)',
      dashboardView: 'pdv', // Caixista cai no PDV
    },
  };

  // -----------------------------------------------------------------------
  // Init
  // -----------------------------------------------------------------------
  Login.init = function () {
    cacheEls();
    bindEvents();
    // Retornar promise para que boot() possa aguardar carregamento de usuários
    return loadUsersByRole()
      .then(renderRoleCards)
      .catch(function (err) {
        console.error('[Login] Erro no init:', err);
        App.toast(App.t('login.load_error'), 'error');
      });
  };

  Login.onShow = function () {
    // Limpa estado anterior
    currentRole = null;
    loginAttempts = 0;
    // Repõe a etapa 1 (cartões de papel): selectRole esconde o container e,
    // sem isto, o logout deixava os cartões invisíveis — só o título aparecia.
    showRoleSelection();
    // Recarregar usuários caso tenham mudado (ex.: admin adicionou/removeu)
    loadUsersByRole()
      .then(renderRoleCards)
      .catch(function (err) {
        console.error('[Login] Erro ao recarregar usuários no onShow:', err);
        renderRoleCards(); // Fallback para cache
      });
    // Foca no primeiro card se houver
    var firstCard = els.roleCards.querySelector('.role-card');
    if (firstCard) firstCard.focus();
  };

  function cacheEls() {
    // Container principal
    els.loginScreen = document.getElementById('login-screen');
    els.loginContent = document.getElementById('login-content');

    // Etapa 1: Seleção de papel
    els.roleCards = document.getElementById('login-role-cards');
    els.roleTitle = document.getElementById('login-role-title');
    els.roleSubtitle = document.getElementById('login-role-subtitle');

    // Etapa 2: Seleção de usuário (após escolher papel)
    els.userSection = document.getElementById('login-user-section');
    els.userBackBtn = document.getElementById('login-user-back');
    els.userList = document.getElementById('login-user-list');
    els.userTitle = document.getElementById('login-user-title');
    els.userSubtitle = document.getElementById('login-user-subtitle');

    // Etapa 3: PIN
    els.pinSection = document.getElementById('login-pin-section');
    els.pinBackBtn = document.getElementById('login-pin-back');
    els.pinUserName = document.getElementById('login-pin-username');
    els.pinRoleBadge = document.getElementById('login-pin-role-badge');
    els.pinInput = document.getElementById('login-pin-input');
    els.pinError = document.getElementById('login-pin-error');
    els.pinHint = document.getElementById('login-pin-hint');
    els.pinSubmitBtn = document.getElementById('login-pin-submit');
    els.pinForgotBtn = document.getElementById('login-pin-forgot');

    // Loading
    els.loadingOverlay = document.getElementById('login-loading-overlay');
    els.loadingText = document.getElementById('login-loading-text');

    // Branding
    els.logo = document.getElementById('login-logo');
    els.version = document.getElementById('login-version');
  }

  function bindEvents() {
    // Voltar da seleção de usuário para papel
    if (els.userBackBtn) {
      els.userBackBtn.addEventListener('click', showRoleSelection);
    }

    // Voltar do PIN para seleção de usuário
    if (els.pinBackBtn) {
      els.pinBackBtn.addEventListener('click', showUserSelection);
    }

    // Submit PIN
    if (els.pinSubmitBtn) {
      els.pinSubmitBtn.addEventListener('click', handlePinSubmit);
    }
    if (els.pinInput) {
      els.pinInput.addEventListener('keydown', function (e) {
        if (e.key === 'Enter') {
          e.preventDefault();
          handlePinSubmit();
        }
      });
    }

    // Esqueci PIN (apenas admin pode resetar próprio PIN via recovery)
    if (els.pinForgotBtn) {
      els.pinForgotBtn.addEventListener('click', handleForgotPin);
    }
  }

  // -----------------------------------------------------------------------
  // Carregar usuários por papel
  // -----------------------------------------------------------------------
  function loadUsersByRole() {
    return window.db.users
      .where('active')
      .equals(1)
      .toArray()
      .then(function (users) {
        usersByRole = { admin: [], lojista: [], caixista: [] };
        users.forEach(function (u) {
          var role = normalizeRole(u.role);
          if (usersByRole[role]) {
            usersByRole[role].push(u);
          }
        });
        // Ordena por username
        Object.keys(usersByRole).forEach(function (r) {
          usersByRole[r].sort(function (a, b) {
            return (a.username || '').localeCompare(b.username || '');
          });
        });
      })
      .catch(function (err) {
        console.error('loadUsersByRole failed:', err);
        usersByRole = { admin: [], lojista: [], caixista: [] };
      });
  }

  function normalizeRole(role) {
    var r = String(role || '')
      .toLowerCase()
      .trim();
    if (r === 'admin' || r === 'administrador') return 'admin';
    if (r === 'lojista' || r === 'gestor' || r === 'gerente') return 'lojista';
    return 'caixista';
  }

  // -----------------------------------------------------------------------
  // Renderização — Etapa 1: Cards de Papel
  // -----------------------------------------------------------------------
  function renderRoleCards() {
    if (!els.roleCards) return;

    els.roleCards.innerHTML = '';
    els.roleTitle.textContent = 'Como você quer entrar?';
    els.roleSubtitle.textContent = 'Selecione seu perfil de acesso';

    Object.keys(ROLE_META).forEach(function (roleKey) {
      var meta = ROLE_META[roleKey];
      var users = usersByRole[roleKey] || [];
      var hasUsers = users.length > 0;

      var card = document.createElement('button');
      card.type = 'button';
      card.className = `role-card${hasUsers ? '' : ' role-card-disabled'}`;
      card.setAttribute('data-role', roleKey);
      card.setAttribute('tabindex', '0');
      card.innerHTML =
        `<div class="role-card-icon" style="color: ${meta.color};">${meta.icon}</div>` +
        `<div class="role-card-info">` +
        `<h3 class="role-card-label">${meta.label}</h3>` +
        `<p class="role-card-desc">${meta.description}</p>` +
        `<span class="role-card-count">${users.length} usuário(s) ativo(s)</span>` +
        `</div>${
          hasUsers
            ? '<span class="role-card-arrow"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m9 18 6-6-6-6"/></svg></span>'
            : '<span class="role-card-lock"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect width="18" height="11" x="3" y="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg></span>'
        }`;

      if (hasUsers) {
        card.addEventListener('click', function () {
          selectRole(roleKey);
        });
        card.addEventListener('keydown', function (e) {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            selectRole(roleKey);
          }
        });
      } else {
        card.addEventListener('click', function () {
          App.toast('Nenhum usuário ativo para este perfil', 'warning');
        });
      }

      els.roleCards.appendChild(card);
    });
  }

  // -----------------------------------------------------------------------
  // Navegação entre etapas
  // -----------------------------------------------------------------------
  function selectRole(role) {
    currentRole = role;
    var users = usersByRole[role] || [];
    var meta = ROLE_META[role];

    // Atualiza UI
    els.roleTitle.textContent = meta.label;
    els.roleSubtitle.textContent = 'Selecione seu usuário';

    // Popula lista de usuários
    els.userList.innerHTML = '';
    users.forEach(function (u) {
      var isDefaultPin = false; // Será verificado assincronamente
      var item = document.createElement('button');
      item.type = 'button';
      item.className = 'user-list-item';
      item.setAttribute('data-user-id', u.id);
      item.setAttribute('tabindex', '0');
      item.innerHTML =
        `<div class="user-list-avatar">${(u.username || 'U')[0].toUpperCase()}</div>` +
        `<div class="user-list-info">` +
        `<span class="user-list-name">${escapeHtml(u.username)}</span>` +
        `<span class="user-list-role">${meta.label}</span>` +
        `</div>` +
        `<span class="user-list-arrow"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m9 18 6-6-6-6"/></svg></span>`;
      item.addEventListener('click', function () {
        selectUser(u);
      });
      item.addEventListener('keydown', function (e) {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          selectUser(u);
        }
      });
      els.userList.appendChild(item);

      // Verifica se é PIN padrão para mostrar hint
      checkDefaultPin(u.id).then(function (isDefault) {
        if (isDefault) {
          var badge = document.createElement('span');
          badge.className = 'user-list-default-badge';
          badge.textContent = 'PIN padrão';
          item.querySelector('.user-list-info').appendChild(badge);
        }
      });
    });

    // Mostra seção de usuários, esconde cards
    els.roleCards.classList.add('hidden');
    els.userSection.classList.remove('hidden');
    els.userSection.style.animation = 'slideIn 0.3s ease';
  }

  function showRoleSelection() {
    currentRole = null;
    els.userSection.classList.add('hidden');
    hidePinSection();
    renderRoleCards();
    els.roleCards.classList.remove('hidden');
  }

  function selectUser(user) {
    // Verifica PIN padrão antes de ir para tela de PIN
    checkDefaultPin(user.id).then(function (isDefault) {
      var meta = ROLE_META[currentRole];

      els.pinUserName.textContent = escapeHtml(user.username);
      els.pinRoleBadge.textContent = meta.label;
      els.pinRoleBadge.style.background = meta.color;
      els.pinRoleBadge.className = 'pin-role-badge';

      if (isDefault) {
        els.pinHint.textContent = `Primeiro acesso: use PIN padrão "${window.DEFAULT_ADMIN_PIN}" e defina um novo`;
        els.pinHint.classList.remove('hidden');
        els.pinHint.classList.add('pin-hint-warning');
      } else {
        els.pinHint.classList.add('hidden');
      }

      // Guarda usuário selecionado no dataset do botão submit
      els.pinSubmitBtn.dataset.userId = user.id;
      els.pinSubmitBtn.dataset.username = user.username;
      els.pinSubmitBtn.dataset.role = currentRole;

      // Foca no input PIN
      showPinSection();
      setTimeout(function () {
        els.pinInput.focus();
      }, 300);
    });
  }

  function showUserSelection() {
    hidePinSection();
    els.userSection.classList.remove('hidden');
  }

  function showPinSection() {
    els.userSection.classList.add('hidden');
    els.pinSection.classList.remove('hidden');
    els.pinInput.value = '';
    hidePinError();
    loginAttempts = 0;
  }

  function hidePinSection() {
    els.pinSection.classList.add('hidden');
    els.pinInput.value = '';
    hidePinError();
  }

  function hideUserSection() {
    els.userSection.classList.add('hidden');
  }

  // -----------------------------------------------------------------------
  // Helpers
  // -----------------------------------------------------------------------
  function checkDefaultPin(userId) {
    return window.db.users
      .get(userId)
      .then(function (u) {
        if (!u) return false;
        return window.Security.isDefaultPinHash(u.pinHash);
      })
      .catch(function () {
        return false;
      });
  }

  function showPinError(msg) {
    els.pinError.textContent = msg;
    els.pinError.classList.remove('hidden');
    els.pinInput.classList.add('input-error');
  }

  function hidePinError() {
    els.pinError.classList.add('hidden');
    els.pinInput.classList.remove('input-error');
  }

  function setLoading(show, text) {
    if (els.loadingOverlay) {
      if (show) {
        els.loadingText.textContent = text || 'A autenticar...';
        els.loadingOverlay.classList.remove('hidden');
      } else {
        els.loadingOverlay.classList.add('hidden');
      }
    }
  }

  // -----------------------------------------------------------------------
  // Login Logic
  // -----------------------------------------------------------------------
  function handlePinSubmit() {
    var pin = els.pinInput.value.trim();
    var userId = Number(els.pinSubmitBtn.dataset.userId);
    var username = els.pinSubmitBtn.dataset.username;
    var role = els.pinSubmitBtn.dataset.role;

    if (!pin) {
      showPinError('Digite seu PIN');
      els.pinInput.focus();
      return;
    }
    if (!/^\d{4,12}$/.test(pin)) {
      showPinError('PIN deve ter 4 a 12 dígitos');
      els.pinInput.value = '';
      els.pinInput.focus();
      return;
    }

    setLoading(true, 'Verificando credenciais...');
    hidePinError();

    window.db.users
      .get(userId)
      .then(function (user) {
        if (!user || !user.active) {
          setLoading(false);
          showPinError('Usuário não encontrado ou inativo');
          return;
        }

        // Verifica lockout
        var lock = window.Security.checkLockout(user.username);
        if (lock.locked) {
          setLoading(false);
          showPinError(`Conta bloqueada por ${lock.remainingMin} min. Tente novamente mais tarde.`);
          return;
        }

        // Verifica PIN
        return window.Security.verifyPin(pin, user.pinHash).then(function (result) {
          if (!result.ok) {
            var after = window.Security.recordFailure(user.username);
            setLoading(false);
            showPinError(
              after.locked
                ? `Conta bloqueada por ${after.remainingMin} min.`
                : `PIN incorreto (${after.attemptsLeft} tentativa(s) restante(s))`
            );
            els.pinInput.value = '';
            return;
          }

          // Sucesso! Limpa falhas
          window.Security.clearFailures(user.username);

          // Migração legado → PBKDF2 se necessário
          var proceed = function () {
            completeLogin(user, role, pin);
          };
          var ensureHash = Promise.resolve();
          if (result.needsUpgrade) {
            ensureHash = window.Security.hashPin(pin)
              .then(function (hash) {
                user.pinHash = hash; // hash consistente para a verificação abaixo
                return window.db.users.update(user.id, { pinHash: hash });
              })
              .catch(function (err) {
                console.error('Migration failed:', err);
                // Continua mesmo se migração falhar (hash legado ainda valida)
              });
          }
          ensureHash
            .then(function () {
              // Força troca se PIN padrão — verifica DEPOIS da migração: antes,
              // o primeiro login (hash legado) saltava esta verificação e o
              // PIN de fábrica nunca obrigava à troca no 1º acesso.
              return window.Security.isDefaultPinHash(user.pinHash);
            })
            .then(function (isDefault) {
              if (isDefault) {
                setLoading(false);
                showPinChangeModal(user, proceed);
              } else {
                proceed();
              }
            })
            .catch(function () {
              proceed();
            });
        });
      })
      .catch(function (err) {
        console.error('Login error:', err);
        setLoading(false);
        showPinError('Erro ao autenticar. Tente novamente.');
      });
  }

  function completeLogin(user, role, pin) {
    var normalizedRole = normalizeRole(role);
    var now = new Date().toISOString();

    // Atualiza lastLogin
    window.db.users.update(user.id, { lastLoginAt: now }).catch(function () {});

    // Inicializa criptografia de dados em repouso com o PIN do usuário logado
    if (window.CryptoNexFatura && typeof window.CryptoNexFatura.init === 'function') {
      window.CryptoNexFatura.init(pin).catch(function (err) {
        console.warn('[Crypto] Falha ao inicializar criptografia:', err);
      });
    }

    // Cria sessão no App.state
    window.App.state.currentUser = {
      id: user.id,
      username: user.username,
      role: normalizedRole,
      branchId: user.branchId || null,
      loginAt: now,
    };

    // Salva último papel/usuário para próxima vez
    localStorage.setItem('nexfatura_last_role', normalizedRole);
    localStorage.setItem('nexfatura_last_user', String(user.id));

    setLoading(true, 'Carregando dashboard...');

    // Aplica UI do papel
    applyRoleUI(normalizedRole);

    // Chip do header com o usuário logado (renderHeaderChip é privado do auth.js)
    if (window.Auth && typeof window.Auth.renderHeaderChip === 'function') {
      window.Auth.renderHeaderChip();
    }

    // v1.26.3 — GERAR O JWT PRIMEIRO: o router exige isSessionFresh() e,
    // se o token ainda não existir, volta ao login (loop de inicialização).
    var tokenPromise =
      window.Auth && typeof window.Auth.createSessionToken === 'function'
        ? window.Auth.createSessionToken(window.App.state.currentUser).then(function (token) {
            if (typeof window.Auth.setSessionToken === 'function') {
              window.Auth.setSessionToken(token);
            }
          }).catch(function () {})
        : Promise.resolve();

    // Navega para dashboard do papel só depois de o JWT estar gravado.
    var dashboardView = ROLE_META[normalizedRole].dashboardView;
    tokenPromise.then(function () {
      setTimeout(function () {
        setLoading(false);
        hideLoginScreen();
        window.App.navigate(dashboardView);
        window.App.toast(
          `Bem-vindo, ${user.username} (${ROLE_META[normalizedRole].label})`,
          'success'
        );

        // Refresh específico do papel
        if (normalizedRole === 'lojista' && window.Products) window.Products.onShow();
        if (normalizedRole === 'admin' && window.Settings) window.Settings.onShow();
        if (window.App.refreshStockAlert) window.App.refreshStockAlert(true);
      }, 300);
    });

    // Inicia temporizador de inatividade para timeout de sessão
    if (window.Auth && typeof window.Auth.startSessionTimeout === 'function') {
      window.Auth.startSessionTimeout();
    }
  }

  function showPinChangeModal(user, onSuccess) {
    // Idempotente: se já existe um modal de troca aberto, reuse-o (o duplo
    // submit do formulário de PIN pode disparar duas invocações em corrida)
    var existing = document.querySelector('.modal-overlay.pin-change-overlay:not(.hidden)');
    if (existing) return;
    var overlay = document.createElement('div');
    // pin-change-overlay: z-index acima do .login-screen (5000) — sem isto o
    // modal nasce por baixo do ecrã de login (z 60 vs 5000) e fica inatingível.
    overlay.className = 'modal-overlay pin-change-overlay';
    overlay.innerHTML =
      '<div class="modal-box">' +
      '<div class="modal-box-header"><h2>Alterar PIN Padrão</h2></div>' +
      '<p class="card-subtitle">Por segurança, você deve definir um novo PIN diferente do padrão.</p>' +
      '<form class="modal-form">' +
      '<label class="field-label" for="pin-change-new">Novo PIN (4-12 dígitos)</label>' +
      '<input id="pin-change-new" type="password" inputmode="numeric" autocomplete="new-password" maxlength="12" class="input-field" required>' +
      '<label class="field-label" for="pin-change-confirm">Confirmar PIN</label>' +
      '<input id="pin-change-confirm" type="password" inputmode="numeric" autocomplete="new-password" maxlength="12" class="input-field" required>' +
      '<p id="pin-change-error" class="pin-change-error hidden"></p>' +
      '<button type="submit" class="btn btn-primary btn-block btn-lg">Continuar</button>' +
      '</form></div>';
    document.body.appendChild(overlay);
    requestAnimationFrame(function () {
      overlay.classList.add('modal-visible');
    });

    var errorEl = overlay.querySelector('#pin-change-error');
    var newInput = overlay.querySelector('#pin-change-new');
    var confirmInput = overlay.querySelector('#pin-change-confirm');

    function showError(msg) {
      errorEl.textContent = msg;
      errorEl.classList.remove('hidden');
    }
    function hideError() {
      errorEl.classList.add('hidden');
    }

    overlay.querySelector('form').addEventListener('submit', function (e) {
      e.preventDefault();
      hideError();
      var newPin = newInput.value.trim();
      var confirmPin = confirmInput.value.trim();

      if (!/^\d{4,12}$/.test(newPin)) {
        showError('PIN deve ter 4-12 dígitos');
        return;
      }
      if (newPin !== confirmPin) {
        showError('PINs não coincidem');
        return;
      }
      if (newPin === window.DEFAULT_ADMIN_PIN) {
        showError('Não pode usar o PIN padrão');
        return;
      }

      window.Security.hashPin(newPin)
        .then(function (hash) {
          return window.db.users.update(user.id, { pinHash: hash });
        })
        .then(function () {
          overlay.classList.remove('modal-visible');
          setTimeout(function () {
            overlay.remove();
          }, 200);
          onSuccess();
        })
        .catch(function (err) {
          console.error(err);
          showError('Erro ao salvar PIN');
        });
    });

    setTimeout(function () {
      newInput.focus();
    }, 250);
  }

  /**
   * v1.26 — Recuperação de PIN pelo ecrã de login.
   * O modal do settings.js exigia currentUser (impossível antes do login),
   * por isso "Esqueci o PIN" nunca abria. Agora pedimos a chave NXF de
   * recuperação + novo PIN, sem sessão autenticada. Apenas perfis 'admin'
   * podem recuperar — para os restantes mantemos a mensagem de contacto.
   */
  function handleForgotPin() {
    if (currentRole && currentRole !== 'admin') {
      App.toast('Entre em contato com o administrador para redefinir seu PIN', 'info');
      return;
    }
    if (!window.PinRecovery) {
      App.toast('Recuperação de PIN indisponível', 'error');
      return;
    }

    var overlay = document.createElement('div');
    overlay.className = 'modal-overlay';
    overlay.innerHTML =
      '<div class="modal-box">' +
      '<div class="modal-box-header"><h2>Recuperar PIN</h2>' +
      '<button type="button" class="icon-btn" data-action="close" aria-label="Fechar">' +
      '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>' +
      '</button></div>' +
      '<p class="card-subtitle">Introduza a chave de recuperação NXF (mostrada pelo administrador em Definições → Segurança) e escolha um novo PIN.</p>' +
      '<form class="modal-form">' +
      '<label class="field-label" for="pin-rec-key">Chave de recuperação NXF</label>' +
      '<input id="pin-rec-key" type="text" autocomplete="off" spellcheck="false" placeholder="NXF-XXXX-XXXX-XXXX" class="input-field" required>' +
      '<label class="field-label" for="pin-rec-new">Novo PIN (4 a 12 dígitos)</label>' +
      '<input id="pin-rec-new" type="password" inputmode="numeric" autocomplete="new-password" maxlength="12" class="input-field" required>' +
      '<label class="field-label" for="pin-rec-confirm">Confirmar novo PIN</label>' +
      '<input id="pin-rec-confirm" type="password" inputmode="numeric" autocomplete="new-password" maxlength="12" class="input-field" required>' +
      '<p id="pin-rec-erro" class="pin-change-error hidden"></p>' +
      '<button type="submit" class="btn btn-primary btn-block btn-lg">Redefinir PIN</button>' +
      '</form></div>';
    document.body.appendChild(overlay);
    requestAnimationFrame(function () { overlay.classList.add('modal-visible'); });

    var erro = overlay.querySelector('#pin-rec-erro');
    var chaveInput = overlay.querySelector('#pin-rec-key');
    var novoInput = overlay.querySelector('#pin-rec-new');
    var confirmaInput = overlay.querySelector('#pin-rec-confirm');

    function mostrarErro(msg) {
      erro.textContent = msg;
      erro.classList.remove('hidden');
    }

    function fechar() {
      overlay.classList.remove('modal-visible');
      setTimeout(function () { overlay.remove(); }, 200);
    }

    overlay.querySelector('[data-action="close"]').addEventListener('click', fechar);
    overlay.addEventListener('click', function (e) {
      if (e.target === overlay) fechar();
    });

    overlay.querySelector('form').addEventListener('submit', function (e) {
      e.preventDefault();
      erro.classList.add('hidden');
      var novo = novoInput.value.trim();
      var confirma = confirmaInput.value.trim();

      if (!/^\d{4,12}$/.test(novo)) {
        mostrarErro('PIN deve ter 4 a 12 dígitos.');
        return;
      }
      if (novo !== confirma) {
        mostrarErro('Os PINs não coincidem.');
        return;
      }

      var btn = overlay.querySelector('button[type="submit"]');
      btn.disabled = true;
      window.PinRecovery.redefinirPin(chaveInput.value, novo).then(function (res) {
        btn.disabled = false;
        if (!res.ok) {
          mostrarErro(res.erro || 'Não foi possível redefinir o PIN.');
          return;
        }
        fechar();
        App.toast('PIN redefinido com sucesso. Introduza o novo PIN.', 'success');
        // Volta ao passo do PIN com o utilizador admin já selecionado.
        var adminBtn = document.querySelector('#login-user-list .user-list-item');
        if (adminBtn) adminBtn.click();
      }).catch(function (err) {
        btn.disabled = false;
        mostrarErro('Erro ao redefinir PIN: ' + (err && err.message ? err.message : 'desconhecido'));
      });
    });

    setTimeout(function () { chaveInput.focus(); }, 250);
  }

  // -----------------------------------------------------------------------
  // Aplicar UI por papel (esconde/mostra tabs, botões)
  // -----------------------------------------------------------------------
  function applyRoleUI(role) {
    var user = window.App.state.currentUser;
    if (!user) return;

    // Tabs principais
    document.querySelectorAll('.tab-btn[data-view]').forEach(function (btn) {
      var view = btn.getAttribute('data-view');
      var allowed = window.Auth.ACCESS_BY_ROLE[role] || window.Auth.ACCESS_BY_ROLE.caixista;
      btn.classList.toggle('hidden', allowed.indexOf(view) === -1);
    });

    // Submenu "Mais" - itens
    document.querySelectorAll('.submenu-item').forEach(function (item) {
      var view = item.getAttribute('data-view');
      var allowed = window.Auth.ACCESS_BY_ROLE[role] || window.Auth.ACCESS_BY_ROLE.caixista;
      item.classList.toggle('hidden', allowed.indexOf(view) === -1);
    });

    // Botão "Mais" visível se houver itens no submenu
    var moreWrap = document.querySelector('.tab-more-wrap');
    if (moreWrap) {
      var anySubVisible = Array.prototype.some.call(
        document.querySelectorAll('.submenu-item'),
        function (el) {
          return !el.classList.contains('hidden');
        }
      );
      moreWrap.classList.toggle('hidden', !anySubVisible);
    }

    // Botões admin-only no Register
    var adminOnlyIds = ['register-sangria-btn', 'register-suprimento-btn', 'register-close-btn'];
    adminOnlyIds.forEach(function (id) {
      var el = document.getElementById(id);
      if (el) el.classList.toggle('hidden', role !== 'admin');
    });

    // Card de usuários em Settings
    var usersCard = document.getElementById('settings-users-card');
    if (usersCard) usersCard.classList.toggle('hidden', role !== 'admin');

    // Branch selector (apenas admin/lojista) — está dentro de .card
    var branchSelect = document.getElementById('settings-branch-select');
    if (branchSelect) {
      var card = branchSelect.closest('.card');
      if (card) card.classList.toggle('hidden', role === 'caixista');
    }
  }

  function hideLoginScreen() {
    if (els.loginScreen) {
      els.loginScreen.classList.add('hidden');
      els.loginScreen.style.display = 'none';
    }
    // Mostra app principal
    var appMain = document.querySelector('.app-main');
    var appHeader = document.querySelector('.app-header');
    var tabBar = document.querySelector('.tab-bar');
    if (appMain) appMain.classList.remove('hidden');
    if (appHeader) appHeader.classList.remove('hidden');
    if (tabBar) tabBar.classList.remove('hidden');
  }

  function escapeHtml(str) {
    return window.App
      ? window.App.escapeHtml(str)
      : String(str)
          .replace(/&/g, '&amp;')
          .replace(/</g, '&lt;')
          .replace(/>/g, '&gt;')
          .replace(/"/g, '&quot;')
          .replace(/'/g, '&#39;')
          .replace(/`/g, '&#96;');
  }

  // -----------------------------------------------------------------------
  // API Pública
  // -----------------------------------------------------------------------
  Login.showLoginScreen = function () {
    if (els.loginScreen) {
      els.loginScreen.classList.remove('hidden');
      els.loginScreen.style.display = 'flex';
      Login.onShow();
    }
  };

  Login.logout = function () {
    // Limpa chave de criptografia da memória
    if (window.CryptoNexFatura && typeof window.CryptoNexFatura.destroy === 'function') {
      window.CryptoNexFatura.destroy();
    }
    window.App.state.currentUser = null;
    // v1.26.2 — apagar também o JWT e o segredo usado para o assinar.
    if (window.Auth && typeof window.Auth.clearSessionToken === 'function') {
      window.Auth.clearSessionToken();
    }
    try { localStorage.removeItem('nexfatura_jwt_secret'); } catch (_) {}
    localStorage.removeItem('nexfatura_last_role');
    localStorage.removeItem('nexfatura_last_user');
    // Esconde app principal
    var appMain = document.querySelector('.app-main');
    var appHeader = document.querySelector('.app-header');
    var tabBar = document.querySelector('.tab-bar');
    if (appMain) appMain.classList.add('hidden');
    if (appHeader) appHeader.classList.add('hidden');
    if (tabBar) tabBar.classList.add('hidden');
    // Mostra login
    Login.showLoginScreen();
  };

  Login.getCurrentRole = function () {
    var u = window.App.state.currentUser;
    return u ? normalizeRole(u.role) : null;
  };

  Login.isRole = function (role) {
    return Login.getCurrentRole() === role;
  };

  Login.canAccess = function (viewName) {
    return window.Auth && window.Auth.canAccess ? window.Auth.canAccess(viewName) : false;
  };

  // Export internal functions/constants for testing
  Login.normalizeRole = normalizeRole;
  Login.ROLE_META = ROLE_META;

  window.Login = Login;
})(window);
