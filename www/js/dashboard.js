/**
 * dashboard.js — NexFatura v1.26 — Visão Geral (dashboard com gráficos)
 *
 * Aggregador único que cruza: vendas, despesas, compras, stock, entregas,
 * clientes (fiado) e documentos fiscais. Tudo local/offline-first.
 * Gráficos via Charts.js (SVG) e animações Motion.
 */
import { animate, stagger } from './vendor/motion.mjs';

(function (root) {
  'use strict';

  var Dashboard = {};
  var els = {};
  var PERIODO = 30; // dias

  function inicioPeriodo() {
    var d = new Date();
    d.setHours(0, 0, 0, 0);
    d.setDate(d.getDate() - (PERIODO - 1));
    return d.toISOString();
  }

  function soma(lista, campo) {
    return lista.reduce(function (s, r) { return s + (Number(r[campo]) || 0); }, 0);
  }

  /** Calcula todas as métricas. Devolve Promise<obj>. */
  function agregar() {
    var db = root.db;
    if (!db) return Promise.resolve(null);
    var de = inicioPeriodo();

    return Promise.all([
      db.sales.where('createdAt').aboveOrEqual(de).toArray().catch(function () { return []; }),
      db.expenses.where('createdAt').aboveOrEqual(de).toArray().catch(function () { return []; }),
      db.purchases.where('createdAt').aboveOrEqual(de).toArray().catch(function () { return []; }),
      db.products.toArray().catch(function () { return []; }),
      db.deliveries.where('createdAt').aboveOrEqual(de).toArray().catch(function () { return []; }),
      db.customers.toArray().catch(function () { return []; }),
      db.creditTx.toArray().catch(function () { return []; }),
      db.fiscalDocs.toArray().catch(function () { return []; }),
      db.stockBatches.toArray().catch(function () { return []; }), // v1.28.2
    ]).then(function (r) {
      var vendas = r[0].filter(function (s) { return s.status === 'completed'; });
      var despesas = r[1], compras = r[2], produtos = r[3];
      var entregas = r[4], _clientes = r[5], creditTx = r[6], fiscal = r[7], lotes = r[8] || [];

      var totalVendas = soma(vendas, 'total');
      var totalDespesas = soma(despesas, 'amount');
      var totalCompras = soma(compras, 'total');
      var lucro = totalVendas - totalCompras - totalDespesas;

      // Pagamentos
      var pag = {};
      vendas.forEach(function (s) {
        var m = s.paymentMethod || 'Outro';
        pag[m] = (pag[m] || 0) + (Number(s.total) || 0);
      });
      var pagamentos = Object.keys(pag).map(function (k) {
        return { label: k, value: Math.round(pag[k] * 100) / 100 };
      }).sort(function (a, b) { return b.value - a.value; });

      // Top produtos (receita)
      var porProduto = {};
      vendas.forEach(function (s) {
        (s.items || []).forEach(function (i) {
          var e = porProduto[i.productId] || { label: i.name, value: 0 };
          e.value += (Number(i.price) || 0) * (Number(i.qty) || 0);
          porProduto[i.productId] = e;
        });
      });
      var topProdutos = Object.keys(porProduto).map(function (k) { return porProduto[k]; })
        .sort(function (a, b) { return b.value - a.value; }).slice(0, 6)
        .map(function (e) { return { label: e.label, value: Math.round(e.value * 100) / 100 }; });

      // Evolução diária de vendas (últimos N dias)
      var dias = [];
      for (var i = PERIODO - 1; i >= 0; i--) {
        var d = new Date(); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - i);
        dias.push(d.toISOString().slice(0, 10));
      }
      var porDia = {};
      dias.forEach(function (k) { porDia[k] = 0; });
      vendas.forEach(function (s) {
        var k = String(s.createdAt || '').slice(0, 10);
        if (porDia[k] !== undefined) porDia[k] += Number(s.total) || 0;
      });
      var evolucao = dias.map(function (k) { return Math.round(porDia[k] * 100) / 100; });

      // Alertas de stock
      var alertas = produtos.filter(function (p) {
        var minimo = Number(p.minStockThreshold) || (root.App && root.App.state && root.App.state.settings && root.App.state.settings.lowStockDefault) || 0;
        return (Number(p.stockQuantity) || 0) <= minimo;
      }).length;

      // Fiado
      var saldo = {};
      creditTx.forEach(function (t) {
        var id = t.customerId;
        if (!id) return;
        saldo[id] = (saldo[id] || 0) + (Number(t.type) === 1 || t.type === 'debit' ? (Number(t.amount) || 0) : -(Number(t.amount) || 0));
      });
      // Fallback: some apenas valores positivos dos clientes
      var divida = r[5].reduce(function (s, c) { return s + Math.max(0, Number(c.balance) || 0); }, 0);

      var entregasPendentes = entregas.filter(function (d) {
        return d.status === 'pending' || d.status === 'enroute';
      }).length;

      var porAssinar = fiscal.filter(function (d) { return d.status === 'pending-sign' || d.status === 'unsigned'; }).length;

      // v1.28.2 — lista unificada de alertas para o dashboard.
      var listaAlertas = [];
      if (alertas > 0) {
        listaAlertas.push({
          tipo: 'stock', titulo: 'Stock baixo',
          detalhe: alertas + ' produto(s) abaixo do mínimo', acao: 'products'
        });
      }
      var hoje = new Date().toISOString().slice(0, 10);
      var lotesExpirando = lotes.filter(function (l) {
        return l.expiry && String(l.expiry).slice(0, 10) <= hoje && Number(l.qty) > 0;
      }).length;
      if (lotesExpirando > 0) {
        listaAlertas.push({
          tipo: 'lotes', titulo: 'Lotes a expirar',
          detalhe: lotesExpirando + ' lote(s) vencido(s) com stock', acao: 'products'
        });
      }
      if (porAssinar > 0) {
        listaAlertas.push({
          tipo: 'fiscal', titulo: 'Documentos por assinar',
          detalhe: porAssinar + ' documento(s) fiscal(is) pendente(s)', acao: 'fiscal'
        });
      }
      if (entregasPendentes > 0) {
        listaAlertas.push({
          tipo: 'entregas', titulo: 'Entregas pendentes',
          detalhe: entregasPendentes + ' entrega(s) por concluir', acao: 'deliveries'
        });
      }
      if (divida > 0) {
        listaAlertas.push({
          tipo: 'fiado', titulo: 'Dívida em fiado',
          detalhe: fmtKzLocal(divida) + ' em crédito a clientes', acao: 'customers'
        });
      }

      function fmtKzLocal(v) {
        return root.App && root.App.formatKz ? root.App.formatKz(v) : String(v);
      }

      return {
        periodo: PERIODO,
        totalVendas: totalVendas,
        totalDespesas: totalDespesas,
        totalCompras: totalCompras,
        lucro: lucro,
        pedidos: vendas.length,
        ticketMedio: vendas.length ? totalVendas / vendas.length : 0,
        pagamentos: pagamentos,
        topProdutos: topProdutos,
        evolucao: evolucao,
        alertas: alertas,
        divida: divida,
        entregasPendentes: entregasPendentes,
        porAssinar: porAssinar,
        listaAlertas: listaAlertas,
      };
    });
  }

  function texto(id, valor) {
    var e = document.getElementById(id);
    if (e) e.textContent = valor;
  }

  // v1.28.2 — ícones SVG inline (sem emojis, estilo Lucide/ShadCN)
  function svg(paths) {
    return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" ' +
      'stroke-linecap="round" stroke-linejoin="round">' + paths + '</svg>';
  }
  function iconCheck() { return svg('<path d="M20 6 9 17l-5-5"/>'); }
  function iconArrow() { return svg('<path d="m9 18 6-6-6-6"/>'); }
  function iconAlerta(tipo) {
    if (tipo === 'stock' || tipo === 'lotes') {
      return svg('<path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"/><path d="M12 9v4M12 17h.01"/>');
    }
    if (tipo === 'fiscal') {
      return svg('<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6M9 13h6M9 17h4"/>');
    }
    return svg('<circle cx="12" cy="12" r="10"/><path d="M12 8v4M12 16h.01"/>');
  }

  function render(dados) {
    if (!dados) return;
    var fmt = root.App && root.App.formatKz ? root.App.formatKz : function (v) { return String(v); };

    texto('dash-total', fmt(dados.totalVendas));
    texto('dash-pedidos', String(dados.pedidos));
    texto('dash-ticket', fmt(dados.ticketMedio));
    texto('dash-lucro', fmt(dados.lucro));
    texto('dash-despesas', fmt(dados.totalDespesas));
    texto('dash-compras', fmt(dados.totalCompras));
    texto('dash-alertas', String(dados.alertas));
    texto('dash-divida', fmt(dados.divida));
    texto('dash-entregas', String(dados.entregasPendentes));
    texto('dash-fiscal', String(dados.porAssinar));

    // v1.28.2 — alertas acionáveis
    texto('dash-alertas-total', String((dados.listaAlertas || []).length));
    var caixa = document.getElementById('dash-alertas-lista');
    if (caixa) {
      var alertas = dados.listaAlertas || [];
      if (!alertas.length) {
        caixa.innerHTML = '<p class="dash-alerta-ok">' +
          iconCheck() + ' Sem alertas — tudo em ordem.</p>';
      } else {
        caixa.innerHTML = alertas.map(function (a) {
          return '<button type="button" class="dash-alerta" data-acao="' + a.acao + '">' +
            '<span class="dash-alerta-ico">' + iconAlerta(a.tipo) + '</span>' +
            '<span class="dash-alerta-main"><strong>' + a.titulo + '</strong>' +
            '<small>' + a.detalhe + '</small></span>' +
            iconArrow() + '</button>';
        }).join('');
        caixa.querySelectorAll('.dash-alerta').forEach(function (b) {
          b.addEventListener('click', function () {
            var v = b.getAttribute('data-acao');
            if (root.App && root.App.navigate) root.App.navigate(v);
          });
        });
      }
    }
    texto('dash-periodo', 'Últimos ' + dados.periodo + ' dias');

    var lucroEl = document.getElementById('dash-lucro');
    if (lucroEl) lucroEl.style.color = dados.lucro >= 0 ? 'var(--color-primary)' : 'var(--color-danger)';

    if (root.Charts) {
      root.Charts.donut(document.getElementById('dash-pagamentos-chart'), dados.pagamentos, {
        formatar: fmt, size: 148, central: fmt(dados.totalVendas), centralLabel: 'Vendas'
      });
      root.Charts.bars(document.getElementById('dash-produtos-chart'), dados.topProdutos, {
        formatar: fmt, limite: 6
      });
      root.Charts.sparkline(document.getElementById('dash-evolucao-chart'), dados.evolucao, {
        height: 64, color: '#10b981'
      });
    }

    // Animar entrada dos cards
    try {
      var cards = document.querySelectorAll('#view-dashboard .metric-card, #view-dashboard .card');
      animate(cards, { opacity: [0, 1], y: [10, 0] },
        { duration: 0.35, delay: stagger(0.04) });
    } catch (_) {}
  }

  // v1.28.2 — explicador local (só leitura, sem modelo externo)
  function fecharExplicador() {
    var el = document.getElementById('nexfatura-explicador');
    if (el) el.remove();
  }

  function mostrarExplicador(dados) {
    fecharExplicador();
    if (!dados || !dados.ok) {
      if (root.App && root.App.toast) root.App.toast('Não foi possível analisar os dados.', 'error');
      return;
    }
    var fmt = root.App && root.App.formatKz ? root.App.formatKz : function (v) { return String(v); };
    var DIV = document.createElement('div');
    DIV.id = 'nexfatura-explicador';
    DIV.className = 'explicador-overlay';
    var fatores = (dados.fatores || []).map(function (f) {
      var positivo = f.direcao === 'positivo';
      return '<div class="explicador-fator">' +
        '<span class="explicador-sinal ' + (positivo ? 'up' : 'down') + '">' +
        (positivo ? '+' : '−') + '</span>' +
        '<span class="explicador-fator-main"><strong>' + f.titulo + '</strong>' +
        '<small>' + f.detalhe + '</small></span>' +
        '<span class="explicador-impacto ' + (positivo ? 'up' : 'down') + '">' +
        (positivo ? '+' : '−') + fmt(Math.abs(f.impacto)) + '</span>' +
        '</div>';
    }).join('');

    DIV.innerHTML =
      '<div class="explicador-card" role="dialog" aria-label="Explicação do resultado">' +
      '<div class="explicador-head"><h2>Explicação do resultado</h2>' +
      '<button type="button" class="icon-btn" id="explicador-fechar" aria-label="Fechar">' +
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M18 6 6 18M6 6l12 12"/></svg>' +
      '</button></div>' +
      '<p class="explicador-resumo">' + dados.resumo + '</p>' +
      '<div class="explicador-metrics">' +
      '<div><span>Lucro atual</span><strong>' + fmt(dados.lucro.atual) + '</strong></div>' +
      '<div><span>Período anterior</span><strong>' + fmt(dados.lucro.anterior) + '</strong></div>' +
      '<div><span>Variação</span><strong class="' + (dados.lucro.delta >= 0 ? 'up' : 'down') + '">' +
      (dados.lucro.delta >= 0 ? '+' : '−') + fmt(Math.abs(dados.lucro.delta)) + '</strong></div>' +
      '</div>' +
      '<h3 class="explicador-titulo">Principais fatores</h3>' +
      '<div class="explicador-fatores">' + (fatores || '<p class="explicador-vazio">Sem variações relevantes.</p>') + '</div>' +
      '<p class="explicador-aviso">' + dados.aviso + '</p>' +
      '</div>';

    document.body.appendChild(DIV);
    DIV.addEventListener('click', function (e) { if (e.target === DIV) fecharExplicador(); });
    document.getElementById('explicador-fechar').addEventListener('click', fecharExplicador);
  }

  function abrirExplicador() {
    if (!root.ReportExplainer) return;
    var btn = document.getElementById('dash-explicar');
    var htmlOriginal = btn ? btn.innerHTML : '';
    if (btn) { btn.disabled = true; btn.textContent = 'A analisar…'; }
    root.ReportExplainer.analisar()
      .then(mostrarExplicador)
      .catch(function () {
        if (root.App && root.App.toast) root.App.toast('Não foi possível analisar os dados.', 'error');
      })
      .then(function () {
        if (btn) { btn.disabled = false; btn.innerHTML = htmlOriginal; }
      });
  }

  function init() {
    if (els.ready) return;
    els.ready = true;
    var btn = document.getElementById('dash-refresh');
    if (btn) btn.addEventListener('click', function () { Dashboard.refresh().catch(function () {}); });
    var explicar = document.getElementById('dash-explicar');
    if (explicar) explicar.addEventListener('click', abrirExplicador);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();

  Dashboard.onShow = function () { init(); return agregar().then(render); };
  Dashboard.aggregate = agregar;
  Dashboard.refresh = Dashboard.onShow;

  root.Dashboard = Dashboard;
  if (typeof module !== 'undefined' && module.exports) module.exports = Dashboard;
})(typeof window !== 'undefined' ? window : globalThis);
