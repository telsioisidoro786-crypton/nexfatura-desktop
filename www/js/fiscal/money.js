/**
 * fiscal/money.js — Aritmética monetária em CÊNTIMOS INTEIROS (Kwanza, AOA)
 *
 * REGRA: NENHUM valor monetário circula em float entre operações do motor
 * fiscal. Ponto de entrada converte para centavos (inteiros); todas as
 * operações (soma, multiplicação por quantidade, impostos) acontecem em
 * inteiros; o arredondamento é sempre half-up SYMÉTRICO (0,005 → 0,01 e
 * −0,005 → −0,01), como exige a prática fiscal para notas de crédito.
 *
 * Quantidades: 3 casas decimais fixas ("mili-unidades") — kg, L, m precisam
 * de mais de 2 casas; 3 cobre o uso comercial (0,250 kg).
 *
 * API:
 *   FiscalMoney.toCents(value)          → int (aceita number ou "1.250,50")
 *   FiscalMoney.fromCents(c)            → number (só para UI/JSON)
 *   FiscalMoney.mulQty(unitCents, qtyMilli) → int (arred. half-up)
 *   FiscalMoney.roundHalfUp(x)          → int
 *   FiscalMoney.add(a, b) / sub(a, b)   → int
 *   FiscalMoney.format(cents)           → "1.250,50"
 *   FiscalMoney.formatKz(cents)         → "1.250,50 Kz"
 *   FiscalMoney.formatQty(qtyMilli)     → "0,850"
 */
(function (root) {
  'use strict';

  /**
   * Converte string pt-AO ("1.250,50", "0,85", "4500") em centavos SEM passar
   * por float-parse do valor final (parte fracionária manipulada como texto).
   */
  function parsePtStringToCents(str) {
    var s = String(str).trim();
    if (!s) return 0;
    var negative = /^\(.*\)$/.test(s) || s.charAt(0) === '-';
    s = s.replace(/[()-]/g, '').replace(/[^\d.,]/g, '');
    if (!s) return 0;
    var hasComma = s.indexOf(',') !== -1;
    var hasDot = s.indexOf('.') !== -1;
    var normalized;
    if (hasComma && hasDot) {
      // pt-AO: '.' milhares, ',' decimal → "1.250,50"
      normalized = s.replace(/\./g, '').replace(',', '.');
    } else if (hasComma) {
      normalized = s.replace(',', '.');
    } else if (hasDot) {
      var parts = s.split('.');
      // "1.250" → milhares; "1250.50" → decimal
      normalized =
        parts.length === 2 &&
        parts[0].length <= 3 &&
        parts[1].length === 3 &&
        /^\d{1,3}$/.test(parts[0])
          ? parts.join('')
          : s;
    } else {
      normalized = s;
    }
    var pieces = normalized.split('.');
    var intPart = pieces[0] || '0';
    var fracPart = (pieces[1] || '').slice(0, 2);
    while (fracPart.length < 2) fracPart += '0';
    var cents = parseInt(intPart, 10) * 100 + parseInt(fracPart, 10);
    return negative ? -cents : cents;
  }

  function toCents(value) {
    if (typeof value === 'string') return parsePtStringToCents(value);
    if (typeof value !== 'number' || !isFinite(value)) return 0;
    // Floats conhecidos têm ≤ 2 casas (preços vêm do POS assim); Math.round
    // corrige o resíduo binário (0.29*100 → 28.999… → 29).
    return Math.round(value * 100);
  }

  function fromCents(cents) {
    return cents / 100;
  }

  /** Arredondamento half-up simétrico (away-from-zero). */
  function roundHalfUp(x) {
    return x >= 0 ? Math.round(x) : -Math.round(-x);
  }

  /** unitCents (int) × qtyMilli (int, 3 casas) → centavos, half-up. */
  function mulQty(unitCents, qtyMilli) {
    if (!Number.isInteger(unitCents) || !Number.isInteger(qtyMilli)) {
      throw new Error('[FiscalMoney] mulQty exige inteiros (centavos × mili-unidades)');
    }
    return roundHalfUp((unitCents * qtyMilli) / 1000);
  }

  /** Percentagem em centésimos (14% → 1400) sobre base em centavos. */
  function applyPct(baseCents, pctCentis) {
    if (!Number.isInteger(baseCents) || !Number.isInteger(pctCentis)) {
      throw new Error('[FiscalMoney] applyPct exige inteiros');
    }
    return roundHalfUp((baseCents * pctCentis) / 10000);
  }

  function assertInt(name, v) {
    if (!Number.isInteger(v))
      throw new Error('[FiscalMoney] ' + name + ' tem de ser inteiro, recebeu ' + String(v));
    return v;
  }

  function add(a, b) {
    return assertInt('a', a) + assertInt('b', b);
  }

  function sub(a, b) {
    return assertInt('a', a) - assertInt('b', b);
  }

  /** 125050 → "1.250,50" */
  function format(cents) {
    var n = cents | (0 === cents) ? cents : Math.round(Number(cents) || 0);
    var sign = n < 0 ? '-' : '';
    var abs = Math.abs(n);
    var intPart = String(Math.floor(abs / 100));
    var frac = String(abs % 100).padStart(2, '0');
    var grouped = intPart.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
    return sign + grouped + ',' + frac;
  }

  function formatKz(cents) {
    return format(cents) + ' Kz';
  }

  /** 850 mili-unidades → "0,850"; 3500 → "3,500" */
  function formatQty(qtyMilli) {
    var sign = qtyMilli < 0 ? '-' : '';
    var abs = Math.abs(qtyMilli | 0);
    return sign + String(Math.floor(abs / 1000)) + ',' + String(abs % 1000).padStart(3, '0');
  }

  /** "0,85" / "2" → 850 / 2000 (mili-unidades) */
  function toQtyMilli(qty) {
    if (typeof qty === 'number') return Math.round(qty * 1000);
    var s = String(qty)
      .trim()
      .replace(/[^\d.,-]/g, '');
    if (!s) return 0;
    var negative = s.charAt(0) === '-';
    s = s.replace(/-/g, '');
    var normalized = s.indexOf(',') !== -1 ? s.replace(/\./g, '').replace(',', '.') : s;
    var pieces = normalized.split('.');
    var intPart = parseInt(pieces[0] || '0', 10);
    var frac = (pieces[1] || '').slice(0, 3);
    while (frac.length < 3) frac += '0';
    var milli = intPart * 1000 + parseInt(frac, 10);
    return negative ? -milli : milli;
  }

  var api = {
    toCents: toCents,
    fromCents: fromCents,
    roundHalfUp: roundHalfUp,
    mulQty: mulQty,
    applyPct: applyPct,
    add: add,
    sub: sub,
    format: format,
    formatKz: formatKz,
    formatQty: formatQty,
    toQtyMilli: toQtyMilli,
    parsePtStringToCents: parsePtStringToCents,
  };
  root.FiscalMoney = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
