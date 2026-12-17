/**
 * motion-intro.js — NexFatura v1.27.3
 * Motion Presentation de entrada — determinística, frame-exact, sem dependências.
 *
 * Princípios aplicados (repos indicados):
 *  - claude-motion: ease(0.16,1,0.3,1) nas entradas, saídas a metade da duração,
 *    stagger de 0,09 s, UM acento de cor, timeline nomeada, review por frames.
 *  - huashu-design: anti-AI-slop (sem gradiente roxo, sem emoji, sem setas "→"),
 *    identidade própria (esmeralda sobre zinc), tipografia limpa.
 *  - hyperframes: seek(t) puro — qualquer frame é reproduzível.
 *  - three.js: apenas um glow radial sutil em CSS (sem WebGL, app leve).
 *
 * Usa Web Animations API nativa (WAAPI): funciona offline, sem bundle vendor,
 * sem risco de ofuscação pelo Terser, e não distorce o SVG do monograma.
 */
(function (root) {
  'use strict';

  var Intro = {};
  var els = {};
  var reduzido = false;
  var timeline = [];
  var el_timer = null;
  var _bootTerminado = false;
  var _introTerminada = false;
  var _callbacksFim = [];

  // ease-out cúbico determinístico (equivalente a cubic-bezier(0.16,1,0.3,1))
  // aplicado em seek(); saídas usam metade da duração (regra claude-motion).

  // Timeline nomeada (claude-motion): cada fase é um timestamp.
  var TL = {
    glow: 0.00,
    mark: 0.08,
    word: 0.38,
    sub: 0.55,
    bar: 0.60,
    pronto: 1.75,
    fim: 2.20,
  };

  function init() {
    els.root = document.getElementById('app-loading');
    if (!els.root) return false;
    els.glow = els.root.querySelector('.motion-intro-glow');
    els.mark = document.getElementById('mi-mark');
    els.word = document.getElementById('mi-word');
    els.sub = document.getElementById('mi-sub');
    els.fill = document.getElementById('mi-fill');
    els.status = document.getElementById('loading-status');
    try { reduzido = matchMedia('(prefers-reduced-motion: reduce)').matches; }
    catch (_) {}
    // Esconder splash nativo sem falhar se o plugin não estiver pronto.
    try {
      if (root.cordova && navigator.splashscreen && typeof navigator.splashscreen.hide === 'function') {
        navigator.splashscreen.hide();
      }
    } catch (_) {}
    return true;
  }

  /** seek(t) puro — aplica o estado da apresentação num instante arbitrário. */
  function seek(t) {
    if (!els.root) return;
    var f = function (inicio, dur, a, b) {
      var p = Math.max(0, Math.min(1, (t - inicio) / dur));
      var e = 1 - Math.pow(1 - p, 3); // aproximação determinística de ease-out
      return a + (b - a) * e;
    };

    if (els.glow) {
      var g = f(TL.glow, 0.7, 0, 1);
      els.glow.style.opacity = String(g);
      els.glow.style.transform = 'scale(' + (0.7 + 0.3 * g) + ')';
    }
    if (els.mark) {
      // Animar o CONTAINER, nunca o <svg> — evita deformação do monograma.
      var m = f(TL.mark, 0.75, 0, 1);
      els.mark.style.opacity = String(m);
      els.mark.style.transform = 'scale(' + (0.86 + 0.14 * m) + ') rotate(' + (-4 + 4 * m) + 'deg)';
      els.mark.style.transformOrigin = 'center center';
    }
    if (els.word) {
      var w = f(TL.word, 0.5, 0, 1);
      els.word.style.opacity = String(w);
      els.word.style.transform = 'translateY(' + (12 - 12 * w) + 'px)';
      els.word.style.letterSpacing = (0.16 - 0.15 * w).toFixed(3) + 'em';
    }
    if (els.sub) {
      var s = f(TL.sub, 0.45, 0, 1);
      els.sub.style.opacity = String(s);
      els.sub.style.transform = 'translateY(' + (8 - 8 * s) + 'px)';
    }
    if (els.fill) {
      var b = f(TL.bar, 1.5, 0, 100);
      els.fill.style.width = b.toFixed(1) + '%';
    }
    if (els.status && t >= TL.pronto) els.status.textContent = 'Pronto';
  }

  /** Executa a apresentação com rAF (frame-exact) e devolve Promise. */
  Intro.play = function (onDone) {
    if (!init()) { if (onDone) onDone(); return Promise.resolve(); }

    function terminar() {
      if (el_timer) { clearTimeout(el_timer); el_timer = null; }
      _introTerminada = true;
      if (_bootTerminado || reduzido) {
        esconderAgora();
        if (onDone) onDone();
      }
      var cbs = _callbacksFim.slice();
      _callbacksFim = [];
      cbs.forEach(function (fn) { try { fn(); } catch (_) {} });
      // Se o boot ainda nao terminou, esperar por bootDone() para esconder.
    }

    if (reduzido) {
      seek(99);
      return Promise.resolve().then(terminar);
    }

    var inicio = performance.now();
    var ultimo = -1;
    function frame(agora) {
      var t = (agora - inicio) / 1000;
      // amostrar a ~60 fps, determinístico
      var idx = Math.floor(t * 60);
      if (idx !== ultimo) { ultimo = idx; seek(t); }
      if (t >= TL.fim) { terminar(); return; }
      var id = requestAnimationFrame(frame);
      timeline.push(id);
    }
    var id0 = requestAnimationFrame(frame);
    timeline.push(id0);

    // Skip ao toque.
    els.root.addEventListener('click', function () { terminar(); }, { once: true });

    return new Promise(function (resolve) {
      el_timer = setTimeout(resolve, (TL.fim + 0.2) * 1000);
    });
  };

  /** Para testes/review: devolve o estado de um frame sem o executar. */
  Intro.reviewFrame = function (t) {
    if (!els.root) init();
    seek(t);
    return {
      glow: els.glow ? els.glow.style.opacity : null,
      mark: els.mark ? els.mark.style.transform : null,
      word: els.word ? els.word.style.opacity : null,
      bar: els.fill ? els.fill.style.width : null,
    };
  };

  /** Sinalizado pelo boot: esconde so quando a apresentacao terminar. */
  Intro.bootDone = function () {
    _bootTerminado = true;
    if (_introTerminada) esconderAgora();
  };

  function esconderAgora() {
    if (!els.root) return;
    els.root.classList.add('motion-intro-done');
    setTimeout(function () {
      if (els.root && els.root.parentNode) els.root.parentNode.removeChild(els.root);
    }, 260);
  }

  Intro.status = function (texto) { if (els.status) els.status.textContent = texto; };
  Intro.onFinished = function (fn) {
    if (_introTerminada || reduzido) fn();
    else _callbacksFim.push(fn);
  };
  Intro.isPlaying = function () { return !!els.root && !_introTerminada && !reduzido; };
  Intro.isTerminada = function () { return _introTerminada; };
  Intro.init = init;
  Intro.timeline = TL;
  root.MotionIntro = Intro;
  if (typeof module !== 'undefined' && module.exports) module.exports = Intro;
})(typeof window !== 'undefined' ? window : globalThis);
