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
    ]).then(function (r) {
      var vendas = r[0].filter(function (s) { return s.status === 'completed'; });
      var despesas = r[1], compras = r[2], produtos = r[3];
      var entregas = r[4], _clientes = r[5], creditTx = r[6], fiscal = r[7];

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
      };
    });
  }

  function texto(id, valor) {
    var e = document.getElementById(id);
    if (e) e.textContent = valor;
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

  function init() {
    if (els.ready) return;
    els.ready = true;
    var btn = document.getElementById('dash-refresh');
    if (btn) btn.addEventListener('click', function () { Dashboard.refresh().catch(function () {}); });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();

  Dashboard.onShow = function () { init(); return agregar().then(render); };
  Dashboard.aggregate = agregar;
  Dashboard.refresh = Dashboard.onShow;

  root.Dashboard = Dashboard;
  if (typeof module !== 'undefined' && module.exports) module.exports = Dashboard;
})(typeof window !== 'undefined' ? window : globalThis);
