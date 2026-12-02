/**
 * multicaixa.js — NexFatura v1.23 — Referências Multicaixa (geração local)
 *
 * Gera uma referência de pagamento angolana (Entidade + Referência + Valor)
 * sem depender da EMIS. A referência é DETERMINÍSTICA a partir do recibo,
 * para que a mesma venda tenha sempre a mesma referência (reimpressão estável).
 *
 * Formato:
 *   Entidade  — 5 dígitos, configurável em Definições (`multicaixaEntity`)
 *   Referência — 9 dígitos (hash determinístico do receiptNumber + total)
 *   Valor     — total da venda em Kz
 *
 * Nota: quando houver integração EMIS real, basta trocar `gerar()` para
 * chamar a API — o resto do sistema (venda, recibo, sync) não muda.
 */
(function (root) {
  'use strict';

  var Multicaixa = {};
  var ENTIDADE_DEFAULT = '12345';

  /** Entidade configurada (ou default). */
  Multicaixa.entidade = async function () {
    try {
      var s = root.getSettings ? await root.getSettings() : null;
      if (s && s.multicaixaEntity) return String(s.multicaixaEntity).trim();
    } catch (_) {}
    return ENTIDADE_DEFAULT;
  };

  /** Hash determinístico simples (FNV-1a) → 9 dígitos. */
  function referencia9(texto) {
    var h = 2166136261;
    for (var i = 0; i < texto.length; i++) {
      h ^= texto.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    // 9 dígitos sem sinal (mod 1.000.000.000), com zero à esquerda.
    var n = Math.abs(h % 1000000000);
    return String(n).padStart(9, '0');
  }

  /**
   * Gera a referência para uma venda.
   * @param {object} sale  — venda com receiptNumber e total
   * @returns {object} { entidade, referencia, valor, linhas[] }
   */
  Multicaixa.gerar = async function (sale) {
    if (!sale || !sale.receiptNumber) throw new Error('Venda sem número de recibo.');
    var entidade = await Multicaixa.entidade();
    var referencia = referencia9(String(sale.receiptNumber) + '|' + Number(sale.total || 0).toFixed(2));
    var valor = Math.round(Number(sale.total || 0) * 100) / 100;
    return {
      entidade: entidade,
      referencia: referencia,
      valor: valor,
      linhas: [
        'Entidade: ' + entidade,
        'Referência: ' + referencia,
        'Valor: ' + valor.toFixed(2) + ' Kz',
      ],
    };
  };

  /** Versão síncrona (usa entidade default) para recibos já gravados. */
  Multicaixa.gerarSync = function (sale) {
    if (!sale || !sale.receiptNumber) return null;
    var entidade = ENTIDADE_DEFAULT;
    var referencia = referencia9(String(sale.receiptNumber) + '|' + Number(sale.total || 0).toFixed(2));
    var valor = Math.round(Number(sale.total || 0) * 100) / 100;
    return {
      entidade: entidade,
      referencia: referencia,
      valor: valor,
      linhas: ['Entidade: ' + entidade, 'Referência: ' + referencia, 'Valor: ' + valor.toFixed(2) + ' Kz'],
    };
  };

  /** Anexa a referência ao objeto da venda (para o recibo/reimpressão). */
  Multicaixa.anexar = async function (sale) {
    if (!Multicaixa.usada(sale) || !sale) return sale;
    try {
      sale.multicaixaRef = await Multicaixa.gerar(sale);
    } catch (_) {}
    return sale;
  };

  /** true quando a venda (ou alguma parcela) foi paga com Multicaixa. */
  Multicaixa.usada = function (sale) {
    if (!sale) return false;
    if (sale.paymentMethod === 'Multicaixa (TPA)') return true;
    return !!(sale.payments && sale.payments.some(function (p) {
      return p.method === 'Multicaixa (TPA)';
    }));
  };

  root.Multicaixa = Multicaixa;
  if (typeof module !== 'undefined' && module.exports) module.exports = Multicaixa;
})(typeof window !== 'undefined' ? window : globalThis);
