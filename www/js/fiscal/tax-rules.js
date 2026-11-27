/**
 * fiscal/tax-rules.js — Tabela de impostos de Angola + cálculo de linhas/totais
 *
 * Convenção de preços: o POS NexFatura vende com preços IVA-INCLUÍDO
 * (prática de retalho angolana). O motor divide o bruto em líquido + IVA
 * por linha (bruto → líquido: arred. half-up; IVA = bruto − líquido), o que
 * GARANTE net + tax == gross ao cêntimo, sempre — sem resíduos de soma.
 *
 * Taxas (configuráveis via FiscalTaxRules.configure):
 *   IVA NOR (taxa geral) 14% — CIVA art.º 18.º
 *   IVA RED (taxa reduzida) — a AGT fixa por diploma; 5% como default
 *     EDITÁVEL — confirmar na tabela oficial em vigor antes de faturar.
 *   IVA ISE (isento) 0% — EXIGE motivo de isenção (código legal) na linha.
 *   Retenção IRT 6,5% — retenção na fonte de serviços (CIRT); é DOCUMENTAL:
 *     não altera o IVA nem o GrossTotal, informa o valor retido.
 *   Imposto do Selo — incide em operações específicas (tabela anexa ao
 *     Código do Selo); em operações sujeitas a IVA não duplica. OFF por
 *     omissão; ativar por linha com `seloPct` quando aplicável.
 *
 * Códigos SAF-T: TaxType IVA|ISE|OUT; TaxCode NOR|RED|ISE|OUT.
 */
(function (root) {
  'use strict';
  var Money = root.FiscalMoney; // carregado antes (ver ordem em main.mjs)

  var DEFAULT_RATES = {
    IVA_NOR: { key: 'IVA_NOR', type: 'IVA', code: 'NOR', pct: 14, description: 'IVA taxa geral' },
    IVA_RED: { key: 'IVA_RED', type: 'IVA', code: 'RED', pct: 5, description: 'IVA taxa reduzida' },
    IVA_ISE: {
      key: 'IVA_ISE',
      type: 'ISE',
      code: 'ISE',
      pct: 0,
      description: 'Isento (exige motivo legal)',
    },
    OUT: { key: 'OUT', type: 'OUT', code: 'OUT', pct: 0, description: 'Outro / não sujeito' },
  };

  var DEFAULT_RULES = {
    withholding: { key: 'IRT', description: 'Retenção na fonte IRT', pct: 650 }, // 6,50% em centésimos
    selo: { key: 'SELO', description: 'Imposto do Selo', pct: 0 }, // OFF por omissão
  };

  var rates = Object.assign({}, DEFAULT_RATES);
  var rules = Object.assign({}, DEFAULT_RULES);
  var PRICES_INCLUDE_TAX = true;

  function configure(opts) {
    opts = opts || {};
    if (opts.rates) {
      Object.keys(opts.rates).forEach(function (k) {
        rates[k] = Object.assign({}, rates[k], opts.rates[k]);
      });
    }
    if (opts.rules) rules = Object.assign(rules, opts.rules);
    if (typeof opts.pricesIncludeTax === 'boolean') PRICES_INCLUDE_TAX = opts.pricesIncludeTax;
    return api;
  }

  function getRate(key) {
    var r = rates[key];
    if (!r) throw new Error('[FiscalTaxRules] taxa desconhecida: ' + key);
    return r;
  }

  /**
   * Calcula UMA linha de documento fiscal.
   * @param {object} line { unitPriceCents:int, qtyMilli:int, rateKey, discountPct?:int (centésimos, 500=5%) }
   * @returns {netCents, taxCents, grossCents, rate} (todos inteiros)
   */
  function computeLine(line) {
    if (!line || !line.rateKey) throw new Error('[FiscalTaxRules] linha sem rateKey');
    var rate = getRate(line.rateKey);
    if (rate.code === 'ISE' && !line.exemptionReason) {
      // AGT: operação isenta SEM motivo legal não pode ser faturada (fail-closed)
      throw new Error('[FiscalTaxRules] taxa ISE exige exemptionReason (motivo legal da isenção)');
    }
    var gross = Money.mulQty(line.unitPriceCents, line.qtyMilli);
    if (line.discountPct) gross = gross - Money.applyPct(gross, line.discountPct);

    var net, tax;
    if (PRICES_INCLUDE_TAX) {
      if (rate.pct === 0) {
        net = gross;
        tax = 0;
      } else {
        var denom = 10000 + rate.pct * 100; // 14% → 11400
        net = Money.roundHalfUp((gross * 10000) / denom);
        tax = gross - net; // residual exato: net+tax == gross sempre
      }
    } else {
      net = gross;
      tax = rate.pct === 0 ? 0 : Money.applyPct(net, rate.pct * 100);
    }
    return {
      netCents: net,
      taxCents: tax,
      grossCents: gross,
      rate: { type: rate.type, code: rate.code, pct: rate.pct, key: rate.key },
      exemptionReason: rate.code === 'ISE' ? line.exemptionReason || null : null,
    };
  }

  /**
   * Totais de documento a partir de linhas já calculadas.
   * @returns {netCents, taxCents, grossCents, withholdingCents, seloCents}
   */
  function computeTotals(lines, opts) {
    opts = opts || {};
    var net = 0,
      tax = 0,
      gross = 0;
    lines.forEach(function (l) {
      net = Money.add(net, l.netCents);
      tax = Money.add(tax, l.taxCents);
      gross = Money.add(gross, l.grossCents);
    });
    var out = { netCents: net, taxCents: tax, grossCents: gross };
    if (opts.withholdingPct) {
      out.withholdingCents = Money.applyPct(net, opts.withholdingPct);
    }
    if (opts.seloPct) {
      out.seloCents = Money.applyPct(net, opts.seloPct);
    }
    return out;
  }

  /**
   * Conveniência: N linhas cruas → linhas calculadas + totais do documento.
   * @param {Array} raw [{unitPriceCents, qtyMilli, rateKey, discountPct?, exemptionReason?}]
   */
  function buildDocument(rawLines, docOpts) {
    docOpts = docOpts || {};
    var lines = rawLines.map(function (l) {
      return computeLine(l);
    });
    var totals = computeTotals(lines, docOpts);
    return { lines: lines, totals: totals };
  }

  function getRules() {
    return rules;
  }

  var api = {
    configure: configure,
    getRate: getRate,
    computeLine: computeLine,
    computeTotals: computeTotals,
    buildDocument: buildDocument,
    getRules: getRules,
    get rates() {
      return rates;
    },
    get pricesIncludeTax() {
      return PRICES_INCLUDE_TAX;
    },
  };
  root.FiscalTaxRules = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
