/**
 * charts.js — NexFatura v1.26 — Gráficos SVG reutilizáveis (zero dependências)
 *
 * Segue o padrão já usado em reports.js: SVG puro, funciona offline, Cordova
 * e Electron. Animações opcionais com Motion (vendor local).
 *
 * API:
 *   Charts.donut(el, dados, opcoes)      -> [{label, value, color}]
 *   Charts.bars(el, dados, opcoes)       -> [{label, value, color?}]
 *   Charts.sparkline(el, valores, opts)
 */
import { animate, stagger } from './vendor/motion.mjs';

(function (root) {
  'use strict';

  var Charts = {};

  var PALETA = ['#10b981', '#3b82f6', '#8b5cf6', '#f59e0b', '#ef4444', '#06b6d4', '#ec4899'];

  function reduzido() {
    try { return root.matchMedia('(prefers-reduced-motion: reduce)').matches; }
    catch (_) { return false; }
  }

  function svgEl(tag, attrs) {
    var e = document.createElementNS('http://www.w3.org/2000/svg', tag);
    Object.keys(attrs || {}).forEach(function (k) { e.setAttribute(k, attrs[k]); });
    return e;
  }

  function animar(nodes, opts) {
    if (reduzido() || !nodes || !nodes.length) return;
    try {
      animate(nodes, { opacity: [0, 1], scale: [0.85, 1] },
        { duration: 0.45, ease: [0.2, 0.9, 0.3, 1], delay: stagger(0.06, { startDelay: 0.05 }) });
    } catch (_) {}
  }

  /** Gráfico de rosca (doughnut). `dados`: [{label, value, color?}]. */
  Charts.donut = function (el, dados, opcoes) {
    if (!el) return;
    opcoes = opcoes || {};
    el.innerHTML = '';
    var total = dados.reduce(function (s, d) { return s + (Number(d.value) || 0); }, 0);
    if (total <= 0) {
      el.innerHTML = '<p class="chart-empty">Sem dados para apresentar.</p>';
      return;
    }

    var size = opcoes.size || 150;
    var raio = size / 2 - 12;
    var espessura = opcoes.thickness || 22;
    var centro = size / 2;
    var circ = 2 * Math.PI * raio;
    var offset = 0;
    var segmentos = [];

    var svg = svgEl('svg', {
      viewBox: '0 0 ' + size + ' ' + size,
      width: '100%', height: size,
      preserveAspectRatio: 'xMidYMid meet',
      class: 'chart-donut',
      role: 'img',
      'aria-label': opcoes.ariaLabel || 'Gráfico de rosca'
    });

    svg.appendChild(svgEl('circle', {
      cx: centro, cy: centro, r: raio, fill: 'none',
      stroke: 'var(--color-border)', 'stroke-width': espessura, opacity: 0.35
    }));

    dados.forEach(function (d, i) {
      var valor = Number(d.value) || 0;
      if (valor <= 0) return;
      var frac = valor / total;
      var comprimento = frac * circ;
      var cor = d.color || PALETA[i % PALETA.length];
      var c = svgEl('circle', {
        cx: centro, cy: centro, r: raio, fill: 'none',
        stroke: cor, 'stroke-width': espessura,
        'stroke-dasharray': comprimento + ' ' + (circ - comprimento),
        'stroke-dashoffset': -offset,
        transform: 'rotate(-90 ' + centro + ' ' + centro + ')',
        class: 'chart-donut-seg'
      });
      var titulo = svgEl('title', {});
      titulo.textContent = d.label + ': ' + (opcoes.formatar ? opcoes.formatar(valor) : valor);
      c.appendChild(titulo);
      svg.appendChild(c);
      segmentos.push(c);
      offset += comprimento;
    });

    // Valor central
    var txt = svgEl('text', {
      x: centro, y: centro - 2, 'text-anchor': 'middle',
      class: 'chart-donut-center-value'
    });
    txt.textContent = opcoes.central || (opcoes.formatar ? opcoes.formatar(total) : String(total));
    svg.appendChild(txt);
    var lbl = svgEl('text', {
      x: centro, y: centro + 15, 'text-anchor': 'middle',
      class: 'chart-donut-center-label'
    });
    lbl.textContent = opcoes.centralLabel || 'Total';
    svg.appendChild(lbl);

    el.appendChild(svg);

    if (opcoes.legenda !== false) {
      var leg = document.createElement('div');
      leg.className = 'chart-legend';
      dados.forEach(function (d, i) {
        var item = document.createElement('span');
        item.className = 'chart-legend-item';
        var cor = d.color || PALETA[i % PALETA.length];
        item.innerHTML =
          '<span class="chart-legend-dot" style="background:' + cor + '"></span>' +
          '<span>' + (d.label || '') + '</span>' +
          (opcoes.mostrarValor === false ? '' :
            '<strong>' + (opcoes.formatar ? opcoes.formatar(d.value) : d.value) + '</strong>');
        leg.appendChild(item);
      });
      el.appendChild(leg);
    }

    animar(segmentos);
  };

  /** Gráfico de barras horizontais. `dados`: [{label, value, color?}]. */
  Charts.bars = function (el, dados, opcoes) {
    if (!el) return;
    opcoes = opcoes || {};
    el.innerHTML = '';
    var max = Math.max.apply(null, dados.map(function (d) { return Number(d.value) || 0; }));
    if (!(max > 0)) max = 1;
    var barras = [];
    dados.slice(0, opcoes.limite || 10).forEach(function (d, i) {
      var pct = Math.max(2, Math.round(((Number(d.value) || 0) / max) * 100));
      var linha = document.createElement('div');
      linha.className = 'chart-bar-row';
      var cor = d.color || PALETA[i % PALETA.length];
      linha.innerHTML =
        '<div class="chart-bar-label">' + (d.label || '') + '</div>' +
        '<div class="chart-bar-track"><div class="chart-bar-fill" style="width:' + pct + '%;background:' + cor + '" title="' +
        (opcoes.formatar ? opcoes.formatar(d.value) : d.value) + '"></div></div>' +
        '<div class="chart-bar-value">' + (opcoes.formatar ? opcoes.formatar(d.value) : d.value) + '</div>';
      el.appendChild(linha);
      barras.push(linha.querySelector('.chart-bar-fill'));
    });
    animar(barras);
  };

  /** Sparkline simples (linha + área) para evolução temporal. */
  Charts.sparkline = function (el, valores, opcoes) {
    if (!el || !valores || !valores.length) return;
    opcoes = opcoes || {};
    el.innerHTML = '';
    var W = opcoes.width || 240, H = opcoes.height || 56, pad = 4;
    var max = Math.max.apply(null, valores);
    var min = Math.min.apply(null, valores);
    var range = max - min || 1;
    var pts = valores.map(function (v, i) {
      var x = pad + (i * (W - pad * 2)) / Math.max(1, valores.length - 1);
      var y = H - pad - ((v - min) / range) * (H - pad * 2);
      return x.toFixed(1) + ',' + y.toFixed(1);
    });
    var cor = opcoes.color || '#10b981';
    var svg = svgEl('svg', { viewBox: '0 0 ' + W + ' ' + H, width: '100%', height: H, class: 'chart-sparkline' });
    svg.appendChild(svgEl('polygon', {
      points: pad + ',' + (H - pad) + ' ' + pts.join(' ') + ' ' + (W - pad) + ',' + (H - pad),
      fill: cor, opacity: 0.12
    }));
    var linha = svgEl('polyline', { points: pts.join(' '), fill: 'none', stroke: cor, 'stroke-width': 2, 'stroke-linejoin': 'round' });
    svg.appendChild(linha);
    el.appendChild(svg);
    animar([linha]);
  };

  root.Charts = Charts;
  if (typeof module !== 'undefined' && module.exports) module.exports = Charts;
})(typeof window !== 'undefined' ? window : globalThis);
