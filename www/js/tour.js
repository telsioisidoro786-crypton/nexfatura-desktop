/**
 * tour.js — NexFatura v1.26 — Tela de apresentação guiada ("Como Funciona")
 *
 * Visual: profissional e contido. Ícones SVG (Lucide/ShadCN), sem emojis.
 * Animações: Motion (motiondivision/motion, via vendor local, offline-first).
 * Fallback: animações CSS nativas se o Motion não estiver disponível.
 * Funciona no APK e no Desktop (mesmo bundle).
 */
import { animate, stagger } from './vendor/motion.mjs';

(function (root) {
  'use strict';

  var Tour = {};

  /* Ícones Lucide (SVG inline, stroke-based, 24×24) */
  var ICONS = {
    zap: '<path d="M4 14a1 1 0 0 1-.78-1.63l9.9-12.1a1 1 0 0 1 1.8.63l-.5 6h5.5a1 1 0 0 1 .78 1.63l-9.9 12.1a1 1 0 0 1-1.8-.63l.5-6H4z"/>',
    shoppingCart: '<circle cx="9" cy="21" r="1"/><circle cx="20" cy="21" r="1"/><path d="M1 1h4l2.68 13.39a2 2 0 0 0 2 1.61h9.72a2 2 0 0 0 2-1.61L23 6H6"/>',
    receipt: '<path d="M4 2v20l2-1 2 1 2-1 2 1 2-1 2 1 2-1 2 1V2l-2 1-2-1-2 1-2-1-2 1-2-1-2 1Z"/><path d="M8 7h8M8 11h8M8 15h5"/>',
    printer: '<path d="M6 9V2h12v7"/><path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"/><path d="M6 14h12v8H6z"/>',
    refresh: '<path d="M21 2v6h-6"/><path d="M3 12a9 9 0 0 1 15-6.7L21 8"/><path d="M3 22v-6h6"/><path d="M21 12a9 9 0 0 1-15 6.7L3 16"/>',
    shield: '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><path d="m9 12 2 2 4-4"/>',
    chart: '<path d="M3 3v18h18"/><path d="M7 16l4-5 3 3 5-7"/>',
    arrowRight: '<path d="M5 12h14M12 5l7 7-7 7"/>',
    arrowLeft: '<path d="m12 19-7-7 7-7M19 12H5"/>',
    check: '<path d="M20 6 9 17l-5-5"/>',
  };

  function icon(name, cls) {
    return '<svg class="' + (cls || 'tour-icon') + '" viewBox="0 0 24 24" fill="none" ' +
      'stroke="currentColor" stroke-width="1.75" stroke-linecap="round" ' +
      'stroke-linejoin="round" aria-hidden="true">' + (ICONS[name] || '') + '</svg>';
  }

  var SLIDES = [
    {
      icon: 'zap',
      titulo: 'Tudo no aparelho',
      texto: 'O NexFatura funciona 100% offline. Produtos, clientes, vendas e documentos fiscais ficam guardados no telemóvel ou computador — sem servidor obrigatório e sem mensalidade.',
      pontos: ['Offline-first', 'Dados locais', 'Sem mensalidade'],
    },
    {
      icon: 'shoppingCart',
      titulo: 'Ponto de Venda rápido',
      texto: 'Leia o código de barras com a câmara, uma pistola USB ou digite manualmente. O carrinho atualiza na hora, com descontos, troco e taxa de entrega.',
      pontos: ['Scanner / Leitor', 'Carrinho persistente', 'Venda em segundos'],
    },
    {
      icon: 'receipt',
      titulo: 'Faturação fiscal AGT',
      texto: 'Cada venda gera automaticamente uma FT com número sequencial, cadeia de hash, assinatura digital e QR fiscal. Exporte SAF-T (AO) para a auditoria.',
      pontos: ['FT e NC', 'Hash + assinatura', 'SAF-T AO'],
    },
    {
      icon: 'printer',
      titulo: 'Impressão térmica',
      texto: 'Imprima o recibo na impressora Bluetooth (APK) ou USB (Desktop). A fatura sai em duas vias — cliente e empresa — com nome, preços, IVA, hash e QR.',
      pontos: ['Bluetooth / USB', '2 vias', 'QR fiscal'],
    },
    {
      icon: 'refresh',
      titulo: 'Celular + Desktop sincronizados',
      texto: 'A mesma licença liga os seus dispositivos. Sincronize pela internet ou por ficheiro USB. Os números de recibo são coordenados para nunca haver duplicados.',
      pontos: ['Nuvem ou USB', 'Mesma empresa', 'Sem duplicados'],
    },
    {
      icon: 'shield',
      titulo: 'Licença e painel de controlo',
      texto: 'Cada negócio ativa com uma chave NXF. O administrador vê quem está online, em que versão, envia mensagens e gere licenças — tudo numa área privada.',
      pontos: ['Chave NXF', 'Presença online', 'Mensagens'],
    },
    {
      icon: 'chart',
      titulo: 'Gestão completa',
      texto: 'Produtos com stock e validade, clientes com fiado, compras, entregas, caixa, despesas e relatórios. Um sistema feito para o retalho angolano.',
      pontos: ['Stock e lotes', 'Despesas', 'Relatórios'],
    },
  ];

  var atual = 0;
  var els = {};
  var reduzido = false;

  function init() {
    if (els.ready) return;
    els.progress = document.getElementById('tour-progress');
    els.stage = document.getElementById('tour-stage');
    els.counter = document.getElementById('tour-counter');
    els.prev = document.getElementById('tour-prev');
    els.next = document.getElementById('tour-next');
    if (!els.stage) return;

    try {
      reduzido = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    } catch (_) {}

    els.prev.addEventListener('click', function () {
      atual = (atual - 1 + SLIDES.length) % SLIDES.length;
      render();
    });
    els.next.addEventListener('click', function () {
      if (atual === SLIDES.length - 1) {
        atual = 0;
        if (root.App && root.App.navigate) root.App.navigate('pdv');
        return;
      }
      atual += 1;
      render();
    });
    els.ready = true;
  }

  /** Animação principal com Motion; degrada para CSS se indisponível. */
  function animateIn() {
    if (reduzido) return;
    try {
      var card = els.stage.querySelector('.tour-card');
      var ico = els.stage.querySelector('.tour-icon');
      var title = els.stage.querySelector('.tour-card-title');
      var text = els.stage.querySelector('.tour-card-text');
      var pontos = els.stage.querySelectorAll('.tour-point');
      if (!card) return;

      animate(card, { opacity: [0, 1], y: [18, 0], scale: [0.985, 1] },
        { duration: 0.42, ease: [0.2, 0.9, 0.3, 1] });
      if (ico) animate(ico, { opacity: [0, 1], scale: [0.55, 1], rotate: [-10, 0] },
        { duration: 0.5, ease: [0.2, 1.2, 0.4, 1], delay: 0.06 });
      if (title) animate(title, { opacity: [0, 1], y: [10, 0] },
        { duration: 0.35, delay: 0.1 });
      if (text) animate(text, { opacity: [0, 1], y: [10, 0] },
        { duration: 0.35, delay: 0.15 });
      if (pontos.length) animate(pontos, { opacity: [0, 1], y: [8, 0] },
        { duration: 0.3, delay: stagger(0.07, { startDelay: 0.2 }) });
    } catch (_) {
      /* fallback: CSS @keyframes tour-in já trata da entrada */
    }
  }

  function render() {
    if (!els.ready) return;
    var s = SLIDES[atual];

    els.progress.innerHTML = SLIDES.map(function (_, i) {
      return '<button type="button" class="tour-dot' + (i === atual ? ' active' : '') +
        '" data-i="' + i + '" aria-label="Passo ' + (i + 1) + '"' +
        (i === atual ? ' aria-current="step"' : '') + '></button>';
    }).join('');
    els.progress.querySelectorAll('.tour-dot').forEach(function (b) {
      b.addEventListener('click', function () {
        atual = Number(b.getAttribute('data-i'));
        render();
      });
    });

    els.stage.innerHTML =
      '<article class="tour-card">' +
      '<div class="tour-icon-wrap">' + icon(s.icon) + '</div>' +
      '<h2 class="tour-card-title">' + s.titulo + '</h2>' +
      '<p class="tour-card-text">' + s.texto + '</p>' +
      '<div class="tour-points">' +
      s.pontos.map(function (p) {
        return '<span class="tour-point">' + icon('check', 'tour-check') + p + '</span>';
      }).join('') +
      '</div></article>';

    els.counter.textContent = (atual + 1) + ' / ' + SLIDES.length;
    els.prev.style.visibility = atual === 0 ? 'hidden' : 'visible';
    els.next.innerHTML = atual === SLIDES.length - 1
      ? 'Começar a usar' + icon('arrowRight', 'tour-btn-icon')
      : 'Seguinte' + icon('arrowRight', 'tour-btn-icon');
    els.prev.innerHTML = icon('arrowLeft', 'tour-btn-icon') + 'Anterior';

    var tip = document.querySelector('.tour-tip');
    if (tip) tip.style.visibility = atual === 0 ? 'hidden' : 'visible';

    animateIn();
  }

  Tour.init = init;
  Tour.onShow = function () {
    init();
    atual = 0;
    render();
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
  root.Tour = Tour;
  if (typeof module !== 'undefined' && module.exports) module.exports = Tour;
})(typeof window !== 'undefined' ? window : globalThis);
