/**
 * pdv-core.js — NexFatura v1.6 «Fluxos fechados»
 *
 * Lógica PURA extraída do PDV e dos clientes para poder ser testada
 * fora do browser (suite node:test, sem DOM nem Dexie):
 *
 *   PdvCore.itemsToText(items)            → "2x Arroz 5kg, 1x Óleo 1L"
 *   PdvCore.computeTotals(opts)           → { saleDiscount, discount, total, clampedPercent }
 *   PdvCore.buildDeliveryFromSale(...)    → registo pronto para db.deliveries.add()
 *   PdvCore.buildReminderMessage(...)     → texto do lembrete de cobrança (WhatsApp)
 *   PdvCore.phoneForWhatsApp(raw)         → número internacional para wa.me
 *
 * Regras de dinheiro (idênticas às que viviam inline no pdv.js):
 *   - desconto da venda em Kz ou %
 *   - % nunca passa de 100 (clamp explícito devolve clampedPercent para a UI avisar)
 *   - desconto total (linhas + venda) nunca excede o subtotal nem é negativo
 *   - valores arredondados a 2 casas (centavos) em cada passo
 */
(function (window) {
  'use strict';

  function round2(n) {
    return Math.round(n * 100) / 100;
  }

  /** "2x Arroz 5kg, 1x Óleo 1L" a partir das linhas do carrinho. */
  function itemsToText(items) {
    return (items || [])
      .map(function (i) {
        return `${i.qty}x ${i.name}`;
      })
      .join(', ');
  }

  /**
   * @param {number} subtotal      soma das linhas SEM descontos
   * @param {number} lineDiscounts desconto já aplicado por linha
   * @param {number} rawInput      valor digitado (Kz ou %, já parseado)
   * @param {string} type          'amount' | 'percent'
   */
  function computeTotals(subtotal, lineDiscounts, rawInput, type) {
    subtotal = Number(subtotal) || 0;
    lineDiscounts = Number(lineDiscounts) || 0;
    rawInput = Number(rawInput) || 0;

    var clampedPercent = null;
    var saleDiscount = rawInput;
    if (type === 'percent') {
      if (rawInput < 0) rawInput = 0;
      if (rawInput > 100) {
        clampedPercent = rawInput; // a UI avisa e reescreve o campo
        rawInput = 100;
      }
      saleDiscount = round2(subtotal * (rawInput / 100));
    } else if (saleDiscount < 0) {
      saleDiscount = 0;
    }

    var discount = round2(lineDiscounts) + saleDiscount;
    if (discount > subtotal) discount = subtotal;
    if (discount < 0) discount = 0;

    return {
      saleDiscount: saleDiscount,
      discount: discount,
      total: round2(subtotal - discount),
      clampedPercent: clampedPercent,
    };
  }

  /**
   * Constrói o registo de entrega ligado a uma venda acabada de guardar.
   * `form` vem do modal de checkout: { name, phone, address, fee, notes, scheduledFor, refLat?, refLng? }
   */
  function buildDeliveryFromSale(sale, form, userName, nowIso) {
    form = form || {};
    return {
      customerId: sale.customerId || null,
      customerName: form.name,
      customerPhone: form.phone,
      address: form.address,
      itemsText: itemsToText(sale.items),
      fee: Number(form.fee) || 0,
      notes: form.notes || '',
      scheduledFor: form.scheduledFor || '',
      refLat: typeof form.refLat === 'number' ? form.refLat : null,
      refLng: typeof form.refLng === 'number' ? form.refLng : null,
      saleId: sale.id,
      status: 'pending',
      failReason: '',
      lat: null,
      lng: null,
      createdBy: userName || null,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
  }

  /**
   * Lembrete de cobrança fiado. Tom cordial — é a loja a falar com o cliente.
   * balance positivo = cliente deve; nunca menciona crédito a favor.
   */
  function buildReminderMessage(customerName, balance, companyName) {
    var lines = [];
    lines.push(`Olá ${customerName || ''}!`);
    // Clamp defensivo: quem tem crédito a favor nunca deve receber mensagem
    // de «saldo em aberto» negativo (a UI só mostra o botão com saldo > 0).
    var due = Math.max(0, Number(balance) || 0);
    lines.push(
      `Passando para lembrar que existe um saldo em aberto de ${due.toFixed(2)} Kz na sua conta.`
    );
    lines.push('Quando lhe for conveniente, passe pela loja ou combine connosco o pagamento.');
    lines.push('Obrigado!');
    return lines.join('\n');
  }

  /** Normaliza telefone angolano para formato internacional do wa.me. */
  function phoneForWhatsApp(rawPhone) {
    var digits = String(rawPhone || '').replace(/\D/g, '');
    if (!digits) return '';
    // Remove zeros à esquerda de números locais mal escritos (ex.: 0923… / 00244…)
    while (digits.length > 9 && digits.charAt(0) === '0') {
      digits = digits.slice(1);
    }
    // Já indicou o código de país (ex.: 244923000000 ou +244…)
    if (digits.length > 9) return digits;
    // Número local angolano de 9 dígitos (ex.: 923000000)
    if (digits.length === 9 && digits.charAt(0) === '9') return `244${digits}`;
    return digits; // outro formato/país — usa como estiver
  }

  window.PdvCore = {
    round2: round2,
    itemsToText: itemsToText,
    computeTotals: computeTotals,
    buildDeliveryFromSale: buildDeliveryFromSale,
    buildReminderMessage: buildReminderMessage,
    phoneForWhatsApp: phoneForWhatsApp,
  };
})(typeof window !== 'undefined' ? window : globalThis);
