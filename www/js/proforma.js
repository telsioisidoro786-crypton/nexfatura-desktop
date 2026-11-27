/**
 * proforma.js — Lógica de negócio da fatura pro-forma (v1.14)
 *
 * A pro-forma é um documento COMERCIAL, não fiscal:
 *  - Sem hash chain, sem assinatura RSA-PSS, sem numeração fiscal AGT
 *  - Contador próprio: proformaCounters (tabela proformaCounters)
 *  - Número no formato "PF YYYY/N" (ex.: PF 2026/1)
 *  - Estados: draft | sent | accepted | rejected | expired | converted
 *  - Pode ser convertida numa venda real que dispara a FT via
 *    Fiscal.store.issueForSale
 *
 * O módulo é standalone-loadable: só toca em window.db / window.Fiscal no
 * momento da operação, não no carregamento do módulo.
 */
(function (root) {
  'use strict';

  var Proforma = {};
  var _seqCache = null; // { key, nextN }

  // -----------------------------------------------------------------------
  // Helpers internos
  // -----------------------------------------------------------------------
  function nowIso() {
    return new Date().toISOString();
  }

  function currentYear() {
    return new Date().getFullYear();
  }

  function proformaNumber(year, n) {
    return 'PF ' + year + '/' + String(n);
  }

  /** Garante que o contador existe e devolve { key, nextN }. */
  function loadCounter(db) {
    if (_seqCache) return Promise.resolve(_seqCache);
    return db.proformaCounters
      .where('key')
      .equals('proforma')
      .first()
      .then(function (row) {
        if (!row) {
          return db.proformaCounters.add({ key: 'proforma', nextN: 1 }).then(function () {
            _seqCache = { key: 'proforma', nextN: 1 };
            return _seqCache;
          });
        }
        _seqCache = { key: 'proforma', nextN: Number(row.nextN) || 1 };
        return _seqCache;
      });
  }

  /** Consome o próximo número e incrementa o contador (dentro de tx). */
  function nextNumberInTx(db, tx) {
    return loadCounter(db).then(function (seq) {
      var year = currentYear();
      var n = seq.nextN;
      var number = proformaNumber(year, n);
      return tx.proformaCounters.update(seq.key, { nextN: n + 1 }).then(function () {
        return { number: number, year: year, n: n };
      });
    });
  }

  /** Valida linhas do carrinho (mesmo shape das linhas fiscais). */
  function validateLines(lines) {
    if (!Array.isArray(lines) || lines.length === 0) {
      throw new Error('A pro-forma precisa de pelo menos uma linha.');
    }
    for (var i = 0; i < lines.length; i++) {
      var l = lines[i];
      if (!l.description || String(l.description).trim().length === 0) {
        throw new Error('Linha ' + (i + 1) + ': descrição obrigatória.');
      }
      if (!Number.isFinite(Number(l.unitPriceCents)) || Number(l.unitPriceCents) < 0) {
        throw new Error('Linha ' + (i + 1) + ': preço unitário inválido.');
      }
      if (!Number.isFinite(Number(l.qtyMilli)) || Number(l.qtyMilli) <= 0) {
        throw new Error('Linha ' + (i + 1) + ': quantidade inválida.');
      }
    }
  }

  /** Totais a partir das linhas (mesmo cálculo do motor fiscal, sem IVA). */
  function computeTotals(lines) {
    var net = 0;
    var gross = 0;
    for (var i = 0; i < lines.length; i++) {
      var l = lines[i];
      var lineGross = Number(l.unitPriceCents) * (Number(l.qtyMilli) / 1000);
      if (l.discountPct) {
        lineGross = lineGross - lineGross * (Number(l.discountPct) / 100);
      }
      net += lineGross;
      gross += lineGross;
    }
    return {
      netCents: Math.round(net),
      taxCents: 0,
      grossCents: Math.round(gross),
      withholdingCents: 0,
    };
  }

  // -----------------------------------------------------------------------
  // API pública
  // -----------------------------------------------------------------------

  /**
   * Cria uma pro-forma a partir de linhas (ex.: carrinho do PDV).
   * @param {object} input { customerId?, customerName?, customerTaxId?, lines[], note?, validUntil?, status? }
   * @returns {Promise<{doc: {...}, number: string}>}
   */
  Proforma.create = function (input) {
    input = input || {};
    if (!root.db || !root.db.proformaDocs) {
      return Promise.reject(new Error('Base de dados não disponível.'));
    }
    validateLines(input.lines || []);
    var totals = computeTotals(input.lines);
    var status = input.status || 'draft';
    var validUntil = input.validUntil || null;
    var customer = input.customerId
      ? {
          id: input.customerId,
          name: input.customerName || null,
          taxId: input.customerTaxId || null,
        }
      : null;

    return root.db
      .transaction('rw', root.db.proformaDocs, root.db.proformaCounters, function () {
        return nextNumberInTx(root.db, root.db).then(function (num) {
          var doc = {
            number: num.number,
            year: num.year,
            n: num.n,
            customer: customer,
            lines: input.lines.map(function (l) {
              return {
                description: l.description,
                productCode: l.productCode || null,
                unitPriceCents: Number(l.unitPriceCents),
                qtyMilli: Number(l.qtyMilli),
                discountPct: l.discountPct ? Number(l.discountPct) : 0,
                rateKey: l.rateKey || 'IVA_NOR',
              };
            }),
            netCents: totals.netCents,
            taxCents: totals.taxCents,
            grossCents: totals.grossCents,
            withholdingCents: totals.withholdingCents,
            currency: 'AOA',
            note: input.note || null,
            status: status,
            validUntil: validUntil,
            convertedSaleId: null,
            createdAt: nowIso(),
            updatedAt: nowIso(),
          };
          return root.db.proformaDocs.add(doc).then(function (id) {
            doc.id = id;
            return { doc: doc, number: num.number };
          });
        });
      })
      .catch(function (err) {
        console.error('[Proforma] Erro ao criar:', err);
        throw err;
      });
  };

  /**
   * Lista pro-formas, opcionalmente filtradas por status e/ou ano.
   * @returns {Promise<Array>}
   */
  Proforma.list = function (opts) {
    opts = opts || {};
    if (!root.db || !root.db.proformaDocs) {
      return Promise.resolve([]);
    }
    var coll = root.db.proformaDocs;
    return coll.toArray().then(function (docs) {
      var filtered = docs;
      if (opts.status) {
        filtered = filtered.filter(function (d) {
          return d.status === opts.status;
        });
      }
      if (opts.year) {
        var y = Number(opts.year);
        filtered = filtered.filter(function (d) {
          return d.year === y;
        });
      }
      // Expiradas automáticas: draft/sent com validUntil passado → expired
      var now = new Date();
      filtered = filtered.map(function (d) {
        if (
          (d.status === 'draft' || d.status === 'sent') &&
          d.validUntil &&
          new Date(d.validUntil) < now
        ) {
          return Object.assign({}, d, { status: 'expired' });
        }
        return d;
      });
      filtered.sort(function (a, b) {
        return b.createdAt ? (b.createdAt > a.createdAt ? 1 : -1) : 0;
      });
      return filtered;
    });
  };

  /**
   * Obtém uma pro-forma pelo número.
   */
  Proforma.getByNumber = function (number) {
    if (!root.db || !root.db.proformaDocs) return Promise.resolve(null);
    return root.db.proformaDocs.where('number').equals(number).first();
  };

  /**
   * Obtém uma pro-forma pelo id.
   */
  Proforma.get = function (id) {
    if (!root.db || !root.db.proformaDocs) return Promise.resolve(null);
    return root.db.proformaDocs.get(Number(id));
  };

  /**
   * Atualiza campos de uma pro-forma (apenas se não convertida).
   */
  Proforma.update = function (id, patch) {
    if (!root.db || !root.db.proformaDocs) {
      return Promise.reject(new Error('Base de dados não disponível.'));
    }
    return root.db.proformaDocs.get(Number(id)).then(function (doc) {
      if (!doc) throw new Error('Pro-forma não encontrada.');
      if (doc.status === 'converted') {
        throw new Error('Não é possível alterar uma pro-forma convertida.');
      }
      var allowed = ['customer', 'lines', 'note', 'validUntil', 'status'];
      var update = {};
      Object.keys(patch).forEach(function (k) {
        if (allowed.indexOf(k) !== -1) update[k] = patch[k];
      });
      update.updatedAt = nowIso();
      // Recalcular totais se linhas mudaram
      if (update.lines) {
        validateLines(update.lines);
        var totals = computeTotals(update.lines);
        update.netCents = totals.netCents;
        update.taxCents = totals.taxCents;
        update.grossCents = totals.grossCents;
        update.withholdingCents = totals.withholdingCents;
      }
      return root.db.proformaDocs.update(Number(id), update).then(function () {
        return Object.assign({}, doc, update);
      });
    });
  };

  /**
   * Exclui uma pro-forma (apenas draft/rejected/expired, não convertida).
   */
  Proforma.remove = function (id) {
    if (!root.db || !root.db.proformaDocs) {
      return Promise.reject(new Error('Base de dados não disponível.'));
    }
    return root.db.proformaDocs.get(Number(id)).then(function (doc) {
      if (!doc) throw new Error('Pro-forma não encontrada.');
      if (doc.status === 'converted') {
        throw new Error('Não é possível excluir uma pro-forma convertida.');
      }
      if (doc.status === 'accepted') {
        throw new Error('Não é possível excluir uma pro-forma aceite.');
      }
      return root.db.proformaDocs.delete(Number(id));
    });
  };

  /**
   * Marca como enviada/aceite/rejeitada.
   */
  Proforma.setStatus = function (id, status) {
    var valid = ['draft', 'sent', 'accepted', 'rejected', 'expired'];
    if (valid.indexOf(status) === -1) {
      return Promise.reject(new Error('Estado inválido: ' + status));
    }
    return Proforma.update(id, { status: status });
  };

  /**
   * Converte uma pro-forma numa venda real.
   * Cria a venda (sales), repõe stock via stockMovements, e dispara a FT
   * através de Fiscal.store.issueForSale. A pro-forma fica com status
   * 'converted' e convertedSaleId preenchido.
   *
   * Requer que exista uma sessão de caixa aberta (registerSessionId).
   */
  Proforma.convertToSale = function (id, opts) {
    opts = opts || {};
    if (!root.db || !root.db.proformaDocs) {
      return Promise.reject(new Error('Base de dados não disponível.'));
    }
    var registerSessionId = opts.registerSessionId;
    if (!registerSessionId) {
      return Promise.reject(new Error('Sessão de caixa não informada.'));
    }

    var proformaDoc = null;
    var saleId = null;

    return root.db
      .transaction(
        'rw',
        root.db.proformaDocs,
        root.db.sales,
        root.db.products,
        root.db.stockMovements,
        root.db.registerMovements,
        function () {
          return root.db.proformaDocs
            .get(Number(id))
            .then(function (doc) {
              if (!doc) throw new Error('Pro-forma não encontrada.');
              if (doc.status === 'converted') {
                throw new Error('Pro-forma já convertida.');
              }
              proformaDoc = doc;

              // 1. Criar a venda
              var now = new Date();
              var receiptNumber = root.generateReceiptNumber
                ? root.generateReceiptNumber(Date.now())
                : 'RCV-' +
                  now.getFullYear() +
                  String(now.getMonth() + 1).padStart(2, '0') +
                  String(now.getDate()).padStart(2, '0') +
                  '-' +
                  String(Date.now()).slice(-4);
              var sale = {
                receiptNumber: receiptNumber,
                registerSessionId: registerSessionId,
                createdAt: nowIso(),
                status: 'completed',
                total: proformaDoc.grossCents,
                customerId:
                  proformaDoc.customer && proformaDoc.customer.id ? proformaDoc.customer.id : null,
                customerName:
                  proformaDoc.customer && proformaDoc.customer.name
                    ? proformaDoc.customer.name
                    : null,
                items: (proformaDoc.lines || []).map(function (l) {
                  return {
                    productId: l.productCode || null,
                    barcode: l.productCode || null,
                    name: l.description,
                    price: l.unitPriceCents / 100,
                    qty: l.qtyMilli / 1000,
                    discount: l.discountPct ? l.discountPct / 100 : 0,
                  };
                }),
              };
              return root.db.sales.add(sale).then(function (addedId) {
                saleId = addedId;
                sale.id = addedId;

                // 2. Baixar stock + trilha de movimento
                var stockOps = (proformaDoc.lines || []).map(function (l) {
                  return root.db.products
                    .where('barcode')
                    .equals(l.productCode || l.description)
                    .first()
                    .then(function (product) {
                      if (!product) return; // produto não encontrado: ignora ajuste
                      var newStock = Number(product.stockQuantity) - Number(l.qtyMilli / 1000);
                      if (newStock < 0) newStock = 0;
                      return root.db.products
                        .update(product.id, {
                          stockQuantity: newStock,
                          updatedAt: nowIso(),
                        })
                        .then(function () {
                          return root.db.stockMovements.add({
                            productId: product.id,
                            type: 'sale',
                            delta: -Number(l.qtyMilli / 1000),
                            resultingStock: newStock,
                            refType: 'sale',
                            refId: saleId,
                            userName: opts.userName || null,
                            createdAt: nowIso(),
                          });
                        });
                    });
                });
                return Promise.all(stockOps);
              });
            })
            .then(function () {
              // 3. Disparar FT via motor fiscal (NON-BLOCKING dentro da tx? Não — fora)
              // Como estamos dentro de tx, não podemos chamar Fiscal aqui.
              // O emitimos após o commit da transação.
            });
        }
      )
      .then(function () {
        // Fora da transação: emitir FT e marcar pro-forma como convertida
        if (root.Fiscal && root.Fiscal.store && root.Fiscal.store.issueForSale) {
          var saleForFiscal = {
            id: saleId,
            receiptNumber: null, // será preenchido pelo motor se necessário
            items: (proformaDoc.lines || []).map(function (l) {
              return {
                name: l.description,
                barcode: l.productCode || null,
                productId: l.productCode || null,
                price: l.unitPriceCents / 100,
                qty: l.qtyMilli / 1000,
                discount: l.discountPct ? l.discountPct / 100 : 0,
              };
            }),
            customerId:
              proformaDoc.customer && proformaDoc.customer.id ? proformaDoc.customer.id : null,
            customerName:
              proformaDoc.customer && proformaDoc.customer.name ? proformaDoc.customer.name : null,
            customerTaxId:
              proformaDoc.customer && proformaDoc.customer.taxId
                ? proformaDoc.customer.taxId
                : null,
          };
          return root.Fiscal.store
            .issueForSale(root.db, saleForFiscal, root.FiscalConfig || {})
            .then(function (fiscalDoc) {
              return root.db.proformaDocs
                .update(Number(id), {
                  status: 'converted',
                  convertedSaleId: saleId,
                  updatedAt: nowIso(),
                })
                .then(function () {
                  return {
                    saleId: saleId,
                    fiscalDoc: fiscalDoc,
                    proformaNumber: proformaDoc.number,
                  };
                });
            })
            .catch(function (err) {
              // A venda já está criada; a FT falhou não desfaz a venda.
              console.warn('[Proforma] FT não emitida após conversão:', err && err.message);
              return root.db.proformaDocs
                .update(Number(id), {
                  status: 'converted',
                  convertedSaleId: saleId,
                  updatedAt: nowIso(),
                })
                .then(function () {
                  return {
                    saleId: saleId,
                    fiscalDoc: null,
                    proformaNumber: proformaNumber,
                    fiscalError: err && err.message,
                  };
                });
            });
        }
        return root.db.proformaDocs
          .update(Number(id), {
            status: 'converted',
            convertedSaleId: saleId,
            updatedAt: nowIso(),
          })
          .then(function () {
            return { saleId: saleId, fiscalDoc: null, proformaNumber: proformaDoc.number };
          });
      })
      .catch(function (err) {
        console.error('[Proforma] Erro ao converter:', err);
        throw err;
      });
  };

  /**
   * Estatísticas rápidas para painel (útil para UI).
   */
  Proforma.stats = function () {
    if (!root.db || !root.db.proformaDocs) {
      return Promise.resolve({ total: 0, byStatus: {}, converted: 0 });
    }
    return root.db.proformaDocs.toArray().then(function (docs) {
      var out = { total: docs.length, byStatus: {}, converted: 0 };
      docs.forEach(function (d) {
        out.byStatus[d.status] = (out.byStatus[d.status] || 0) + 1;
        if (d.status === 'converted') out.converted++;
      });
      return out;
    });
  };

  root.Proforma = Proforma;
  if (typeof module !== 'undefined' && module.exports) module.exports = Proforma;
})(typeof window !== 'undefined' ? window : globalThis);
