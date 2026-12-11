/**
 * motion-intro.js — NexFatura v1.26.3
 * Motion Presentation de entrada (substitui o spinner genérico e a logo Cordova).
 *
 * Princípios (heygen/hyperframes, howseen/claude-motion-design, cth9191/animate):
 *  - sequência DETERMINÍSTICA por tempo: seek(t) — mesmos frames, sempre;
 *  - springs closed-form (sem easing "AI" genérico);
 *  - transições com intenção: nada de fade aleatório;
 *  - identidade própria: fundo zinc-950, esmeralda, monograma N.
 *
 * O splash NATIVO do Cordova é escondido no início (navigator.splashscreen.hide())
 * e a apresentação corre no WebView, depois desaparece suavemente.
 */
import { animate } from './vendor/motion.mjs';

(function (root) {
  'use strict';

  var Intro = {};
  var els = {};
  var reduzido = false;

  function init() {
    // Re-consulta sempre os elementos (permite replay em testes/desenvolvimento).
    els.root = document.getElementById('app-loading');
    if (!els.root) return;
    els.mark = document.getElementById('mi-mark');
    els.word = document.getElementById('mi-word');
    els.sub = document.getElementById('mi-sub');
    els.fill = document.getElementById('mi-fill');
    els.status = document.getElementById('loading-status');
    try { reduzido = matchMedia('(prefers-reduced-motion: reduce)').matches; }
    catch (_) {}

    // Esconder splash nativo (a imagem res/screen.png já é a nossa marca).
    try {
      if (navigator.splashscreen && typeof navigator.splashscreen.hide === 'function') {
        navigator.splashscreen.hide();
      }
    } catch (_) {}
  }

  /** eslint-disable-next-line no-unused-vars */
  function spring(t, stiffness, damping) {
    // closed-form spring: sem overshootArtificial, sem "AI motion"
    var s = stiffness || 170, d = damping || 22;
    var w = Math.sqrt(s), z = d / (2 * w);
    if (z >= 1) return 1 - (1 + w * t) * Math.exp(-w * t);
    var wd = w * Math.sqrt(1 - z * z);
    return 1 - Math.exp(-z * w * t) * (Math.cos(wd * t) + (z * w / wd) * Math.sin(wd * t));
  }

  /**
   * Executa a apresentação. Devolve Promise que resolve quando termina.
   * @param {function} onDone chamado para revelar a app
   */
  Intro.play = function (onDone) {
    init();
    if (!els.root) { if (onDone) onDone(); return Promise.resolve(); }

    function terminar() {
      els.root.classList.add('motion-intro-done');
      setTimeout(function () {
        if (els.root && els.root.parentNode) els.root.parentNode.removeChild(els.root);
        if (onDone) onDone();
      }, reduzido ? 0 : 420);
    }

    if (reduzido) {
      els.fill.style.width = '100%';
      els.status.textContent = 'Pronto';
      return Promise.resolve().then(terminar);
    }

    // Fase 0 — glow + monograma (spring)
    animate(els.root.querySelector('.motion-intro-glow'),
      { opacity: [0, 1], scale: [0.6, 1] },
      { duration: 0.7, ease: [0.2, 0.9, 0.3, 1] });
    animate(els.mark,
      { opacity: [0, 1], scale: [0.55, 1], rotate: [-8, 0] },
      { duration: 0.75, ease: [0.2, 1.15, 0.35, 1], delay: 0.05 });

    // Fase 1 — wordmark
    animate(els.word,
      { opacity: [0, 1], y: [14, 0], letterSpacing: ['0.18em', '0.01em'] },
      { duration: 0.5, delay: 0.32, ease: [0.2, 0.9, 0.3, 1] });

    // Fase 2 — subtítulo + barra (determinístico por tempo)
    animate(els.sub,
      { opacity: [0, 1], y: [8, 0] },
      { duration: 0.5, delay: 0.75, ease: [0.2, 0.9, 0.3, 1] });
    animate(els.fill,
      { width: ['0%', '100%'] },
      { duration: 1.5, delay: 0.45, ease: [0.3, 0.7, 0.2, 1] });

    // Fase 3 — estado e encerramento (tempo mínimo visível ≈ 2,2 s)
    setTimeout(function () { els.status.textContent = 'Pronto'; }, 1650);
    var timer = setTimeout(terminar, 2200);

    // Skip ao toque (utilizadores frequentes não precisam de esperar).
    els.root.addEventListener('click', function () {
      clearTimeout(timer);
      terminar();
    }, { once: true });

    return new Promise(function (resolve) { setTimeout(resolve, 2620); });
  };

  /** Mostra apenas o estado de carregamento (sem apresentação completa). */
  Intro.status = function (texto) {
    if (els.status) els.status.textContent = texto;
  };

  Intro.init = init;
  root.MotionIntro = Intro;
  if (typeof module !== 'undefined' && module.exports) module.exports = Intro;
})(typeof window !== 'undefined' ? window : globalThis);
