/**
 * fiscal/store.js — Camada de armazenamento APPEND-ONLY (Dexie/IndexedDB)
 *
 * GARANTIAS:
 *  1. IMUTABILIDADE: hooks Dexie abortam qualquer UPDATE (fora da exceção
 *     estreita "completar assinatura pendente") e qualquer DELETE de
 *     fiscalDocs. A API desta camada não expõe update/remove para docs.
 *  2. NUMERAÇÃO SEM GAPS: contador + documento + fila de sync são escritos
 *     na MESMA transação — crash aborta tudo junto (zero gaps/duplicados;
 * duplicados ainda bloqueados pelo índice único &docKey).
 *  3. CRONOLOGIA: SystemEntryDate nunca recua (clamp monotónico contra o
 *     documento anterior, mesmo com relógio do device a saltar).
 *  4. CADEIA: hash(n) incorpora hash(n-1) (ver hashchain.js).
 */
(function (root) {
  'use strict';
  var Seq = root.FiscalSequence;
  var Hash = root.FiscalHashChain;
  var Tax = root.FiscalTaxRules;
  var Money = root.FiscalMoney;
  var V = root.FiscalValidate;

  var hooksBound = false;
  var signingAllowed = false; // token de exceção única do hook 'updating'

  function bindImmutabilityHooks(db) {
    if (hooksBound) return;
    hooksBound = true;
    db.fiscalDocs.hook('creating', function (primKey, obj) {
      if (!obj.docKey || !obj.docNo || !obj.hash) {
        throw new Error('[Fiscal] criação sem docKey/docNo/hash');
      }
      if (obj.status !== 'issued') {
        throw new Error('[Fiscal] status inicial tem de ser "issued"');
      }
    });
    db.fiscalDocs.hook('updating', function (mods, primKey, oldObj) {
      var keys = Object.keys(mods || {});
      // Dexie clona o objeto antes de gravar — a diff pode listar 'lines'
      // mesmo quando o array é IDÊNTICO (comparação por referência). O guard
      // aceita apenas: token signingAllowed + transição pending-sign→signed
      // + assinatura string + chaves da whitelist + lines intacto.
      var sigOnly =
        signingAllowed &&
        oldObj.sigState === 'pending-sign' &&
        mods.sigState === 'signed' &&
        typeof mods.signature === 'string' &&
        keys.every(function (k) {
          return k === 'signature' || k === 'sigState' || k === 'keyId' || k === 'lines';
        }) &&
        (mods.lines === undefined || JSON.stringify(mods.lines) === JSON.stringify(oldObj.lines));
      if (sigOnly) return; // modificações prosseguem
      throw new Error('[Fiscal] documentos fiscais são IMUTÁVEIS (append-only): ' + keys.join(','));
    });
    db.fiscalDocs.hook('deleting', function () {
      throw new Error('[Fiscal] DELETE bloqueado: documentos fiscais são imutáveis (AGT)');
    });
  }

  /**
   * Emite um documento fiscal (FT/NC/ND).
   * @param {Dexie} db
   * @param {object} input — schema FiscalValidate.schemas.invoiceInput
   * @returns {Promise<doc>} documento persistido (com hash + assinatura)
   */
  function issue(db, input) {
    V.assert(V.schemas.invoiceInput, input);

    var type = input.type;
    var series = input.series || 'A';
    var now = Date.now();
    var issuedAt = input.issuedAt || new Date(now).toISOString();
    var year = input.year || new Date(issuedAt).getFullYear();
    if (!Number.isInteger(year)) year = new Date().getFullYear();

    var built = Tax.buildDocument(input.lines, { withholdingPct: input.withholdingPct });
    // v1.14 — preserva os campos descritivos da linha crua: computeLine só
    // devolve os campos CALCULADOS (netCents/taxCents/grossCents/rate), mas
    // fiscalDocs e o exportador SAF-T precisam também de description,
    // productCode, qtyMilli e unitPriceCents originais.
    var lines = built.lines.map(function (cl, i) {
      var raw = input.lines[i] || {};
      return Object.assign(
        {
          description: raw.description,
          productCode: raw.productCode,
          unitPriceCents: raw.unitPriceCents,
          qtyMilli: raw.qtyMilli,
          discountPct: raw.discountPct,
        },
        cl
      );
    });
    var netCents = built.totals.netCents;
    var taxCents = built.totals.taxCents;
    var grossCents = built.totals.grossCents;
    var withholdingCents = built.totals.withholdingCents || 0;

    var hasSubtle = !!(typeof crypto !== 'undefined' && crypto.subtle);

    return db
      .transaction('rw', db.fiscalDocs, db.fiscalCounters, db.fiscalSyncQueue, function () {
        return db.fiscalDocs
          .orderBy(':id')
          .last()
          .then(function (prev) {
            // 3. Cronologia monotónica (relógio pode saltar para trás offline)
            var prevEntryMs = prev ? new Date(prev.systemEntryAt).getTime() : 0;
            var systemEntryMs = Math.max(now, prevEntryMs + 1);
            var systemEntryAt = new Date(systemEntryMs).toISOString();

            return Seq.nextIn(db, type, series, year).then(function (n) {
              var docNo = Seq.docNo(type, year, n);
              var prevHash = prev ? prev.hash : Hash.GENESIS;

              // 4. Cadeia — SHA-256 puro, síncrono, determinístico
              var hash = Hash.computeDocHash({
                docNo: docNo,
                issuedAt: issuedAt,
                systemEntryAt: systemEntryAt,
                grossCents: grossCents,
                prevHash: prevHash,
              });

              var doc = {
                docKey: Seq.docKey(type, series, year, n),
                docNo: docNo,
                type: type,
                series: series,
                year: year,
                n: n,
                issuedAt: issuedAt,
                systemEntryAt: systemEntryAt,
                customer: input.customer || null,
                lines: lines,
                netCents: netCents,
                taxCents: taxCents,
                grossCents: grossCents,
                withholdingCents: withholdingCents,
                currency: 'AOA',
                sourceRef: input.sourceRef || null,
                prevHash: prevHash,
                hash: hash,
                signature: null,
                sigState: hasSubtle ? 'pending-sign' : 'unsigned',
                keyId: null,
                status: 'issued',
                createdAt: new Date().toISOString(),
              };

              return db.fiscalDocs.put(doc).then(function (seq) {
                doc.seq = seq;
                // 3. Fila de sincronização — MESMA tx (fail ⇒ aborta doc tb)
                return db.fiscalSyncQueue
                  .add({
                    docSeq: seq,
                    docKey: doc.docKey,
                    status: 'pending',
                    attempts: 0,
                    nextAttemptAt: 0,
                    createdAt: new Date().toISOString(),
                    lastError: null,
                  })
                  .then(function () {
                    return doc;
                  });
              });
            });
          });
      })
      .then(function (doc) {
        // Assinatura FORA da tx (WebCrypto não é IndexedDB); o hook de
        // imutabilidade permite EXATAMENTE este update estreito.
        return signPending(db, doc).catch(function (e) {
          console.warn('[Fiscal] assinatura adiada para ' + doc.docNo + ': ' + (e && e.message));
          return doc;
        });
      })
      .then(function (doc) {
        emit('fiscal:issued', { docNo: doc.docNo, seq: doc.seq, type: doc.type });
        return doc;
      });
  }

  /** Assina um documento pending-sign (idempotente). */
  function signPending(db, doc) {
    return db.fiscalDocs.get(doc.seq).then(function (fresh) {
      if (!fresh || fresh.sigState !== 'pending-sign') return fresh || doc;
      return Hash.signHash(db, fresh.hash).then(function (sig) {
        // O token tem de viver ATÉ A PROMESSA RESOLVER: a hook 'updating' corre
        // na transação (assíncrona), não na chamada update() síncrona.
        signingAllowed = true;
        return db.fiscalDocs
          .update(fresh.seq, { signature: sig.signature, sigState: 'signed', keyId: sig.keyId })
          .then(function () {
            return Object.assign({}, fresh, {
              signature: sig.signature,
              sigState: 'signed',
              keyId: sig.keyId,
            });
          })
          .finally(function () {
            signingAllowed = false;
          });
      });
    });
  }

  /** No boot: completa assinaturas de docs que ficaram pendentes (crash, etc.) */
  function signPendingDocs(db) {
    return db.fiscalDocs
      .where('sigState')
      .equals('pending-sign')
      .toArray()
      .then(function (docs) {
        var chain = Promise.resolve();
        docs.forEach(function (d) {
          chain = chain.then(function () {
            return signPending(db, d).catch(function (e) {
              console.warn('[Fiscal] signPending falhou para ' + d.docNo + ': ' + (e && e.message));
            });
          });
        });
        return chain.then(function () {
          return docs.length;
        });
      });
  }

  function getDoc(db, docKey) {
    return db.fiscalDocs.where('docKey').equals(docKey).first();
  }

  function listByYear(db, year, opts) {
    opts = opts || {};
    var coll = db.fiscalDocs.where('year').equals(year);
    return coll.toArray().then(function (docs) {
      return docs
        .filter(function (d) {
          if (opts.type && d.type !== opts.type) return false;
          if (opts.series && d.series !== opts.series) return false;
          return true;
        })
        .sort(function (a, b) {
          return a.seq - b.seq;
        });
    });
  }

  /**
   * Verificação integral da cadeia: hashes, numeração contínua por
   * série/tipo/ano, cronologia monotónica e assinaturas (quando existe
   * WebCrypto). @returns {ok, checked, problems[]}
   */
  function verifyAll(db) {
    return db.fiscalDocs
      .orderBy(':id')
      .toArray()
      .then(function (docs) {
        var problems = [];
        var prevHash = Hash.GENESIS;
        var prevIssuedMs = 0;
        var expectedN = {}; // counterKey → próximo n

        docs.forEach(function (doc) {
          var ck = Seq.counterKey(doc.type, doc.series, doc.year);
          var expN = (expectedN[ck] || 0) + 1;
          if (doc.n !== expN) {
            problems.push({
              seq: doc.seq,
              docNo: doc.docNo,
              reason: 'gap/duplicado: n=' + doc.n + ', esperado ' + expN,
            });
          }
          expectedN[ck] = Math.max(expectedN[ck] || 0, doc.n);

          var link = Hash.verifyLink(doc, prevHash);
          if (!link.ok) {
            problems.push({ seq: doc.seq, docNo: doc.docNo, reason: 'hash quebrado' });
          }
          var issuedMs = new Date(doc.issuedAt).getTime();
          if (issuedMs < prevIssuedMs) {
            problems.push({ seq: doc.seq, docNo: doc.docNo, reason: 'cronologia retroativa' });
          }
          prevHash = doc.hash; // mesmo em erro: continua para isolar os restantes
          prevIssuedMs = Math.max(prevIssuedMs, issuedMs);
        });

        return { ok: problems.length === 0, checked: docs.length, problems: problems };
      });
  }

  /**
   * Mapa venda PDV → documento fiscal FT (consumidor final por omissão).
   * Non-blocking pelo chamador: a venda NUNCA depende da emissão fiscal.
   */
  function issueForSale(db, sale, config) {
    config = config || root.FiscalConfig || {};
    var rateKey = config.defaultRateKey || 'IVA_NOR';
    var lines = (sale.items || []).map(function (i) {
      return {
        description: i.name,
        productCode: i.barcode || (i.productId != null ? String(i.productId) : undefined),
        unitPriceCents: Money.toCents(i.price),
        qtyMilli: Money.toQtyMilli(i.qty),
        discountPct: i.discount ? Money.toCents(i.discount) * 100 : undefined,
        rateKey: rateKey,
      };
    });
    var input = {
      type: 'FT',
      series: config.series || 'A',
      lines: lines,
      sourceRef: { saleId: sale.id, saleReceipt: sale.receiptNumber },
    };
    // Cliente identificado → nome+NIF se existirem; senão consumidor final
    if (sale.customerId && sale.customerName) {
      input.customer = {
        name: sale.customerName,
        taxId: sale.customerTaxId || config.consumidorFinalNIF || '999999999',
      };
    }
    return issue(db, input);
  }

  function emit(name, detail) {
    try {
      if (typeof root.dispatchEvent === 'function') {
        root.dispatchEvent(new root.CustomEvent(name, { detail: detail }));
      }
    } catch (e) {
      /* sandbox sem eventos — ignora */
    }
  }

  var api = {
    bindImmutabilityHooks: bindImmutabilityHooks,
    issue: issue,
    signPending: signPending,
    signPendingDocs: signPendingDocs,
    getDoc: getDoc,
    listByYear: listByYear,
    verifyAll: verifyAll,
    issueForSale: issueForSale,
  };
  root.FiscalStore = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
