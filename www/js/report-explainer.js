/**
 * report-explainer.js — NexFatura v1.28.1
 *
 * "Copiloto financeiro" local, determinístico e SOMENTE DE LEITURA.
 * Cruza vendas, compras e despesas dos últimos 30 dias com os 30 dias
 * anteriores e explica a variação do lucro em linguagem simples.
 *
 * REGRAS (guardrails):
 *  - não escreve na base de dados (só .toArray());
 *  - não altera preços, descontos, stock, caixa nem licenças;
 *  - não envia dados para fora do dispositivo;
 *  - não usa modelo externo — apenas médias e diferenças;
 *  - se não houver dados suficientes, diz isso em vez de inventar.
 */
(function (root) {
  'use strict';

  var Explain = {};
  var DIAS = 30;

  function fmtMoeda(v) {
    if (root.App && typeof root.App.formatKz === 'function') return root.App.formatKz(v);
    return String(Math.round(Number(v || 0) * 100) / 100);
  }

  function janela(diasAtras) {
    var hoje = new Date();
    hoje.setHours(0, 0, 0, 0);
    var fim = new Date(hoje);
    fim.setDate(fim.getDate() - diasAtras * DIAS + 1);
    var inicio = new Date(fim);
    inicio.setDate(inicio.getDate() - DIAS);
    return { inicio: inicio.toISOString(), fim: fim.toISOString() };
  }

  function dentro(registro, jan) {
    var t = registro && registro.createdAt;
    if (!t) return false;
    return t >= jan.inicio && t < jan.fim;
  }

  function soma(lista, campo) {
    return lista.reduce(function (s, r) { return s + (Number(r[campo]) || 0); }, 0);
  }

  function vendasValidas(lista) {
    return lista.filter(function (s) { return s.status === 'completed'; });
  }

  function porCategoria(lista, campo) {
    var mapa = {};
    lista.forEach(function (r) {
      var k = String(r[campo] || 'Outros');
      mapa[k] = (mapa[k] || 0) + (Number(r.amount) || 0);
    });
    return mapa;
  }

  function porProduto(vendas) {
    var mapa = {};
    vendas.forEach(function (s) {
      (s.items || []).forEach(function (i) {
        var k = String(i.name || i.productName || 'Produto');
        mapa[k] = (mapa[k] || 0) + (Number(i.price || 0) * Number(i.qty || 0));
      });
    });
    return mapa;
  }

  function maiorVariacao(atual, anterior) {
    var chaves = Object.keys(atual);
    var melhor = null;
    chaves.forEach(function (k) {
      var delta = (atual[k] || 0) - (anterior[k] || 0);
      if (!melhor || Math.abs(delta) > Math.abs(melhor.delta)) melhor = { nome: k, delta: delta };
    });
    return melhor;
  }

  function pct(atual, anterior) {
    if (!anterior) return null;
    return Math.round(((atual - anterior) / Math.abs(anterior)) * 1000) / 10;
  }

  /**
   * Analisa o período atual vs. anterior. Não escreve nada.
   * @returns {Promise<object>}
   */
  Explain.analisar = function () {
    var db = root.db;
    if (!db) return Promise.resolve({ ok: false, reason: 'Base de dados indisponível.' });

    var janAtual = janela(0);
    var janAnterior = janela(1);

    return Promise.all([
      db.sales.toArray().catch(function () { return []; }),
      db.expenses.toArray().catch(function () { return []; }),
      db.purchases.toArray().catch(function () { return []; }),
    ]).then(function (r) {
      var vendas = r[0] || [], despesas = r[1] || [], compras = r[2] || [];

      var vA = vendasValidas(vendas.filter(function (x) { return dentro(x, janAtual); }));
      var vP = vendasValidas(vendas.filter(function (x) { return dentro(x, janAnterior); }));
      var dA = despesas.filter(function (x) { return dentro(x, janAtual); });
      var dP = despesas.filter(function (x) { return dentro(x, janAnterior); });
      var cA = compras.filter(function (x) { return dentro(x, janAtual); });
      var cP = compras.filter(function (x) { return dentro(x, janAnterior); });

      var receitaA = soma(vA, 'total'), receitaP = soma(vP, 'total');
      var comprasA = soma(cA, 'total'), comprasP = soma(cP, 'total');
      var despesasA = soma(dA, 'amount'), despesasP = soma(dP, 'amount');
      var lucroA = receitaA - comprasA - despesasA;
      var lucroP = receitaP - comprasP - despesasP;
      var deltaLucro = lucroA - lucroP;

      var fatores = [];
      function adicionar(titulo, detalhe, impacto, tipo) {
        if (Math.abs(impacto) < 0.005) return;
        fatores.push({
          titulo: titulo, detalhe: detalhe,
          impacto: Math.round(impacto * 100) / 100,
          tipo: tipo,
          direcao: impacto >= 0 ? 'positivo' : 'negativo',
        });
      }

      var dReceita = receitaA - receitaP;
      adicionar(
        dReceita >= 0 ? 'Vendas subiram' : 'Vendas baixaram',
        fmtMoeda(Math.abs(dReceita)) + ' face aos 30 dias anteriores (' +
          vA.length + ' vs ' + vP.length + ' vendas)',
        dReceita, 'receita'
      );

      var dCompras = comprasA - comprasP;
      adicionar(
        dCompras >= 0 ? 'Compras subiram' : 'Compras desceram',
        fmtMoeda(Math.abs(dCompras)) + ' face aos 30 dias anteriores',
        -dCompras, 'compras'
      );

      var dDespesas = despesasA - despesasP;
      adicionar(
        dDespesas >= 0 ? 'Despesas subiram' : 'Despesas desceram',
        fmtMoeda(Math.abs(dDespesas)) + ' face aos 30 dias anteriores',
        -dDespesas, 'despesas'
      );

      var catA = porCategoria(dA, 'category'), catP = porCategoria(dP, 'category');
      var cat = maiorVariacao(catA, catP);
      if (cat && Math.abs(cat.delta) >= 0.005) {
        adicionar('Categoria "' + cat.nome + '"',
          'Variou ' + fmtMoeda(Math.abs(cat.delta)) + ' nas despesas',
          -cat.delta, 'categoria');
      }

      var prodA = porProduto(vA), prodP = porProduto(vP);
      var prod = maiorVariacao(prodA, prodP);
      if (prod && Math.abs(prod.delta) >= 0.005) {
        adicionar('Produto "' + prod.nome + '"',
          'Receita variou ' + fmtMoeda(Math.abs(prod.delta)),
          prod.delta, 'produto');
      }

      fatores.sort(function (a, b) { return Math.abs(b.impacto) - Math.abs(a.impacto); });

      var resumo;
      if (vA.length === 0 && vP.length === 0) {
        resumo = 'Ainda não há vendas registadas nos últimos 60 dias. ' +
          'O explicador começa a mostrar resultados assim que houver movimento.';
      } else if (Math.abs(deltaLucro) < 0.005) {
        resumo = 'O lucro manteve-se praticamente igual nos últimos 30 dias (' +
          fmtMoeda(lucroA) + ').';
      } else {
        var varPct = pct(lucroA, lucroP);
        resumo = 'O lucro ' + (deltaLucro >= 0 ? 'subiu' : 'baixou') + ' ' +
          fmtMoeda(Math.abs(deltaLucro)) +
          (varPct !== null ? ' (' + (varPct >= 0 ? '+' : '') + varPct + '%)' : '') +
          ' face aos 30 dias anteriores. ' +
          (fatores[0] ? 'O principal fator foi ' + fatores[0].titulo.toLowerCase() + '.' : '');
      }

      return {
        ok: true,
        geradoEm: new Date().toISOString(),
        periodoAtual: janAtual,
        periodoAnterior: janAnterior,
        lucro: {
          atual: Math.round(lucroA * 100) / 100,
          anterior: Math.round(lucroP * 100) / 100,
          delta: Math.round(deltaLucro * 100) / 100,
          pct: pct(lucroA, lucroP),
        },
        receita: { atual: Math.round(receitaA * 100) / 100, anterior: Math.round(receitaP * 100) / 100 },
        compras: { atual: Math.round(comprasA * 100) / 100, anterior: Math.round(comprasP * 100) / 100 },
        despesas: { atual: Math.round(despesasA * 100) / 100, anterior: Math.round(despesasP * 100) / 100 },
        fatores: fatores.slice(0, 5),
        resumo: resumo,
        aviso: 'Análise local e informativa. Não altera dados nem envia informações para fora do dispositivo.',
      };
    });
  };

  root.ReportExplainer = Explain;
  if (typeof module !== 'undefined' && module.exports) module.exports = Explain;
})(typeof window !== 'undefined' ? window : globalThis);
