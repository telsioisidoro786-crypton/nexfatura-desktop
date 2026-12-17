/**
 * boot-early.mjs — Código que precisa rodar ANTES do bundle principal
 * Movido do index.html inline scripts para remover 'unsafe-inline' do CSP
 */

// Global Error Display (development only)
if (typeof window !== 'undefined') {
  // v1.26.3 — FAIL-SAFE: se o MotionIntro falhar por qualquer motivo,
  // remover o overlay de carregamento após 4 s para nunca travar o app.
  setTimeout(function () {
    var el = document.getElementById('app-loading');
    if (el && el.parentNode) el.parentNode.removeChild(el);
  }, 4000);

  window.addEventListener('error', function (e) {
    var display = document.getElementById('error-display');
    var content = document.getElementById('error-content');
    if (display && content) {
      content.textContent = `Error: ${e.message}\nFile: ${e.filename}:${e.lineno}:${
        e.colno
      }\n\nStack:\n${(e.error && e.error.stack) || 'No stack trace'}`;
      display.style.display = 'block';
    }
    console.error('Global error:', e);
  });

  window.addEventListener('unhandledrejection', function (e) {
    var display = document.getElementById('error-display');
    var content = document.getElementById('error-content');
    if (display && content) {
      content.textContent = `Unhandled Promise Rejection: ${
        (e.reason && e.reason.message) || e.reason
      }\n\nStack:\n${(e.reason && e.reason.stack) || 'No stack trace'}`;
      display.style.display = 'block';
    }
    console.error('Unhandled rejection:', e.reason);
  });
  console.log('Global error handlers installed');

  // Loading Indicator API
  window.setLoadingStatus = function (msg) {
    var el = document.getElementById('loading-status');
    if (el) el.textContent = msg;
  };
  window.hideLoading = function () {
    // v1.26.3 — se o MotionIntro estiver ativo, nao esconder antes de ele terminar:
    // e ele que decide quando移除 o overlay (coordenado via bootDone()).
    if (window.MotionIntro && typeof window.MotionIntro.isPlaying === 'function' &&
        window.MotionIntro.isPlaying()) return;
    var el = document.getElementById('app-loading');
    if (el) {
      el.style.opacity = '0';
      el.style.transition = 'opacity 0.3s';
      setTimeout(function () {
        el.style.display = 'none';
      }, 300);
    }
  };
  console.log('Loading indicator ready');

  // Fallback: se após 20s o loading ainda estiver visível, mostra erro
  setTimeout(function () {
    var loadingEl = document.getElementById('app-loading');
    if (loadingEl && loadingEl.style.display !== 'none') {
      console.warn('[boot-early] Loading travado após 20s - mostrando erro');
      loadingEl.innerHTML =
        '<div style="color:#ff6b6b; text-align:center; padding:20px; max-width:90%;">' +
        '<h3>Erro ao carregar aplicação</h3>' +
        '<p>A aplicação não conseguiu iniciar.</p>' +
        '<p style="font-size:12px; opacity:0.7;">Verifique o console do navegador (F12) para detalhes.</p>' +
        '<button onclick="location.reload()" class="btn btn-primary" style="margin-top:16px; padding:12px 24px;">Recarregar Página</button>' +
        '</div>';
      loadingEl.style.display = 'flex';
    }
  }, 20000);
}

export {};
