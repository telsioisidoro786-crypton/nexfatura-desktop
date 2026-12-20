/**
 * fiscal/saft-ao.js — Exportador SAF-T (AO) — Standard Audit File for Tax
 *
 * Estrutura conforme SAF-T (AO) versão 1.01 (AGT / OECD):
 *   AuditFile
 *     ├─ Header (empresa, NIF, exercício, moeda AOA, identificação do software)
 *     ├─ MasterFiles (Customer, Product, TaxTable)
 *     ├─ SourceDocuments / SalesInvoices (NumberOfEntries, totais, Invoice×)
 *     └─ GeneralLedgerEntries (partidas dobradas por documento)
 *
 * O builder é PURA (string in/out) — testável sem DOM nem Dexie. A função
 * exportPeriod() lê o Dexie local e monta o ficheiro; downloadXml() só no
 * browser (Blob + App.saveOrShareFile ou âncora).
 */
(function (root) {
  'use strict';
  var Sha = root.FiscalSha256;

  // ------------------------------------------------------------------ XML utils
  function esc(v) {
    return String(v === null || v === undefined ? '' : v)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  /** centavos → "1234.56" (formato decimal SAF-T) */
  function amt(cents) {
    return (cents / 100).toFixed(2);
  }

  function tag(name, value, indent) {
    return (indent || '') + '<' + name + '>' + esc(value) + '</' + name + '>\n';
  }

  function isoDate(d) {
    return String(d).slice(0, 10);
  }

  function isoDateTime(d) {
    return String(d).replace('T', ' ').slice(0, 19);
  }

  // ------------------------------------------------------------------ Header
  function buildHeader(company, period, software) {
    var x = '  <Header>\n';
    x += tag('AuditFileVersion', '1.01_01', '    ');
    x += tag('CompanyID', company.nif, '    ');
    x += tag('TaxRegistrationNumber', company.nif, '    ');
    x += tag('TaxAccountingBasis', 'F', '    ');
    x += tag('CompanyName', company.name, '    ');
    x += '    <CompanyAddress>\n';
    x += tag('AddressDetail', company.address || '—', '      ');
    x += tag('City', company.city || 'Luanda', '      ');
    x += tag('Country', 'AO', '      ');
    x += '    </CompanyAddress>\n';
    x += tag('FiscalYear', period.fiscalYear, '    ');
    x += tag('StartDate', period.startDate, '    ');
    x += tag('EndDate', period.endDate, '    ');
    x += tag('CurrencyCode', 'AOA', '    ');
    x += tag('DateCreated', isoDateTime(period.createdDate || new Date().toISOString()), '    ');
    x += tag('TaxEntity', 'Global', '    ');
    x += tag('ProductCompanyTaxID', software.companyNif || company.nif, '    ');
    x += tag('SoftwareValidationNumber', software.validationNumber || '', '    ');
    x += tag('ProductID', software.productID, '    ');
    x += tag('ProductVersion', software.productVersion, '    ');
    x += '  </Header>\n';
    return x;
  }

  // ------------------------------------------------------------------ MasterFiles
  function buildCustomer(c, defaultNIF) {
    var taxId = c.taxId || defaultNIF || '999999999';
    var x = '    <Customer>\n';
    x += tag('CustomerID', c.id, '      ');
    // v1.28.2 — AccountID e SelfBillingIndicator according to SAF-T AO 1.01_01.
    x += tag('AccountID', c.accountId || 'Desconhecido', '      ');
    x += tag('CustomerTaxID', taxId, '      ');
    x += tag('CompanyName', c.name, '      ');
    x += '      <BillingAddress>\n';
    x += tag('AddressDetail', c.address || 'Consumidor final', '        ');
    x += tag('City', c.city || 'Luanda', '        ');
    x += tag('Country', 'AO', '        ');
    x += '      </BillingAddress>\n';
    x += tag('SelfBillingIndicator', c.selfBilling ? '1' : '0', '      ');
    x += '    </Customer>\n';
    return x;
  }

  function buildProduct(p) {
    var x = '    <Product>\n';
    x += tag('ProductType', p.type || 'P', '      '); // P=bens, S=serviço
    x += tag('ProductCode', p.code, '      ');
    x += tag('ProductDescription', p.description, '      ');
    // v1.28.2 — ProductNumberCode substitui o antigo UoM (que vai na Line).
    x += tag('ProductNumberCode', p.numberCode || p.code, '      ');
    x += '    </Product>\n';
    return x;
  }

  function buildTaxTable(taxRates) {
    var x = '    <TaxTable>\n';
    Object.keys(taxRates).forEach(function (k) {
      var r = taxRates[k];
      x += '      <TaxTableEntry>\n';
      x += tag('TaxType', r.type, '        ');
      x += tag('TaxCountryRegion', r.countryRegion || 'AO', '        ');
      x += tag('TaxCode', r.code, '        ');
      if (r.description) x += tag('Description', r.description, '        ');
      x += tag('TaxPercentage', r.pct, '        ');
      x += '      </TaxTableEntry>\n';
    });
    x += '    </TaxTable>\n';
    return x;
  }

  function buildMasterFiles(params) {
    var x = '  <MasterFiles>\n';
    (params.customers || []).forEach(function (c) {
      x += buildCustomer(c, params.defaultNIF);
    });
    (params.products || []).forEach(function (p) {
      x += buildProduct(p);
    });
    x += buildTaxTable(params.taxRates);
    x += '  </MasterFiles>\n';
    return x;
  }

  // ------------------------------------------------------------------ SalesInvoices
  function buildLine(line, index, isDebit) {
    var x = '      <Line>\n';
    x += tag('LineNumber', index + 1, '        ');
    if (line.productCode) x += tag('ProductCode', line.productCode, '        ');
    x += tag('ProductDescription', line.description, '        ');
    x += tag('Quantity', (line.qtyMilli / 1000).toFixed(3), '        ');
    // v1.28.2 — UnitOfMeasure e Description na linha (SAF-T AO 1.01_01).
    x += tag('UnitOfMeasure', line.uom || 'UN', '        ');
    x += tag('UnitPrice', amt(line.unitPriceCents), '        ');
    x += tag(isDebit ? 'DebitAmount' : 'CreditAmount', amt(line.netCents), '        ');
    x += tag('TaxPointDate', isoDate(line.taxPointDate || line.issuedAt), '        ');
    x += tag('Description', line.description, '        ');
    x += '        <Tax>\n';
    x += tag('TaxType', line.rate.type, '          ');
    x += tag('TaxCountryRegion', line.rate.countryRegion || 'AO', '          ');
    x += tag('TaxCode', line.rate.code, '          ');
    x += tag('TaxPercentage', line.rate.pct, '          ');
    x += '        </Tax>\n';
    x += tag('SettlementAmount', line.discountCents ? amt(line.discountCents) : '0.00', '        ');
    if (line.exemptionReason) x += tag('ExemptionReason', line.exemptionReason, '        ');
    x += '      </Line>\n';
    return x;
  }

  function buildInvoice(doc) {
    var isDebit = doc.type === 'NC'; // nota de crédito abate: DebitAmount
    var sr = doc.specialRegimes || {};
    var x = '      <Invoice>\n';
    x += tag('InvoiceNo', doc.docNo, '        ');
    // v1.28.2 — sequência conforme SAF-T AO 1.01_01 (DocumentStatus antes do Hash).
    x += '        <DocumentStatus>\n';
    x += tag('InvoiceStatus', doc.status === 'issued' ? 'N' : 'A', '          ');
    x += tag('InvoiceStatusDate', isoDateTime(doc.systemEntryAt), '          ');
    x += tag('SourceID', doc.documentSourceId || 'POS', '          ');
    x += tag('SourceBilling', doc.sourceBilling || 'P', '          ');
    x += '        </DocumentStatus>\n';
    x += tag('Hash', doc.hash, '        ');
    x += tag('HashControl', doc.hashControl || '1', '        ');
    x += tag(
      'Period',
      String(doc.year) + String(String(doc.issuedAt).slice(5, 7)).padStart(2, '0'),
      '        '
    );
    x += tag('InvoiceDate', isoDate(doc.issuedAt), '        ');
    x += tag('InvoiceType', doc.type, '        ');
    x += '        <SpecialRegimes>\n';
    x += tag('SelfBillingIndicator', sr.selfBilling ? '1' : '0', '          ');
    x += tag('CashVATSchemeIndicator', sr.cashVat ? '1' : '0', '          ');
    x += tag('ThirdPartiesBillingIndicator', sr.thirdParties ? '1' : '0', '          ');
    x += '        </SpecialRegimes>\n';
    x += tag('SourceID', doc.sourceId || 'POS', '        ');
    x += tag('SystemEntryDate', isoDateTime(doc.systemEntryAt), '        ');
    x += tag('CustomerID', doc.customer ? doc.customer.id || 'CF' : 'CF', '        ');
    (doc.lines || []).forEach(function (l, i) {
      x += buildLine(
        {
          productCode: l.productCode,
          description: l.description,
          qtyMilli: l.qtyMilli,
          unitPriceCents: l.unitPriceCents,
          netCents: l.netCents,
          rate: l.rate,
          uom: l.uom || l.unitOfMeasure,
          discountCents: l.discountCents,
          exemptionReason: l.exemptionReason,
          issuedAt: doc.issuedAt,
        },
        i,
        isDebit
      );
    });
    x += '        <DocumentTotals>\n';
    x += tag('TaxPayable', amt(doc.taxCents), '          ');
    x += tag('NetTotal', amt(doc.netCents), '          ');
    x += tag('GrossTotal', amt(doc.grossCents), '          ');
    if (doc.withholdingCents) {
      x += '          <WithholdingTax>\n';
      x += tag('WithholdingTaxAmount', amt(doc.withholdingCents), '            ');
      x += tag('WithholdingTaxRate', '6.5', '            ');
      x += '          </WithholdingTax>\n';
    }
    x += '        </DocumentTotals>\n';
    x += '      </Invoice>\n';
    return x;
  }

  function buildSalesInvoices(docs) {
    var totalDebit = 0; // NC abatem (debito)
    var totalCredit = 0; // FT/ND somam
    docs.forEach(function (d) {
      if (d.type === 'NC') totalDebit += d.grossCents;
      else totalCredit += d.grossCents;
    });
    var x = '    <SalesInvoices>\n';
    x += tag('NumberOfEntries', docs.length, '      ');
    x += tag('TotalDebit', amt(totalDebit), '      ');
    x += tag('TotalCredit', amt(totalCredit), '      ');
    docs.forEach(function (d) {
      x += buildInvoice(d);
    });
    x += '    </SalesInvoices>\n';
    return x;
  }

  // ------------------------------------------------------------------ GL entries
  /** Partidas dobradas por documento: débito cliente/crédito vendas + IVA. */
  function buildGlEntry(doc, index) {
    var isDebit = doc.type === 'NC';
    var x = '      <GeneralLedgerEntry>\n';
    x += tag('RecordID', 'GL' + String(index + 1).padStart(6, '0'), '        ');
    x += tag('Period', String(doc.year) + String(doc.issuedAt).slice(5, 7), '        ');
    x += tag('TransactionDate', isoDate(doc.issuedAt), '        ');
    x += tag('GLJournalID', 'POS', '        ');
    x += tag('Description', 'Doc ' + doc.docNo, '        ');
    x += tag('DocListSource', 'SAF-T(MO)', '        ');
    x += tag('SourceType', 'S', '        ');
    x += '        <Lines>\n';
    x += '          <Line>\n';
    x += tag('RecordID', 'GL' + String(index + 1).padStart(6, '0') + '-1', '            ');
    x += tag('AccountID', isDebit ? '431' : '212', '            '); // NC: abate clientes | FT: clientes
    x += tag(isDebit ? 'CreditAmount' : 'DebitAmount', amt(doc.grossCents), '            ');
    x += '          </Line>\n';
    x += '          <Line>\n';
    x += tag('RecordID', 'GL' + String(index + 1).padStart(6, '0') + '-2', '            ');
    x += tag('AccountID', '711', '            '); // vendas
    x += tag(isDebit ? 'DebitAmount' : 'CreditAmount', amt(doc.netCents), '            ');
    x += '          </Line>\n';
    if (doc.taxCents > 0) {
      x += '          <Line>\n';
      x += tag('RecordID', 'GL' + String(index + 1).padStart(6, '0') + '-3', '            ');
      x += tag('AccountID', '2433', '            '); // IVA liquidado
      x += tag(isDebit ? 'DebitAmount' : 'CreditAmount', amt(doc.taxCents), '            ');
      x += '          </Line>\n';
    }
    x += '        </Lines>\n';
    x += '      </GeneralLedgerEntry>\n';
    return x;
  }

  function buildGlEntries(docs) {
    var x = '  <GeneralLedgerEntries>\n';
    x += tag('NumberOfEntries', docs.length, '    ');
    var totalDebit = 0;
    var totalCredit = 0;
    docs.forEach(function (d) {
      if (d.type === 'NC') totalDebit += d.grossCents;
      else totalCredit += d.grossCents;
    });
    x += tag('TotalDebit', amt(totalDebit), '    ');
    x += tag('TotalCredit', amt(totalCredit), '    ');
    docs.forEach(function (d, i) {
      x += buildGlEntry(d, i);
    });
    x += '  </GeneralLedgerEntries>\n';
    return x;
  }

  /**
   * v1.28.2 — validação estrutural fail-closed antes de exportar.
   * Não substitui o XSD oficial da AGT, mas impede a exportação de um XML
   * com os desvios já identificados face ao formato 1.01_01.
   */
  function validarEstrutura(xml) {
    var erros = [];
    function bloco(tagNome) {
      var re = new RegExp('<' + tagNome + '\\b[\\s\\S]*?</' + tagNome + '>', 'g');
      return xml.match(re) || [];
    }
    function exige(texto, campo) {
      if (!texto.includes('<' + campo + '>')) erros.push('falta ' + campo);
    }

    if (!xml.includes('<AuditFile xmlns="urn:OECD:StandardAuditFile-Tax:AO_1.01_01">')) {
      erros.push('namespace AuditFile incorreto');
    }

    var header = bloco('Header')[0] || '';
    [
      'AuditFileVersion', 'CompanyID', 'TaxRegistrationNumber', 'TaxAccountingBasis',
      'CompanyName', 'CompanyAddress', 'FiscalYear', 'StartDate', 'EndDate',
      'CurrencyCode', 'DateCreated', 'TaxEntity', 'ProductCompanyTaxID',
      'SoftwareValidationNumber', 'ProductID', 'ProductVersion',
    ].forEach(function (campo) { exige(header, campo); });

    bloco('Customer').forEach(function (c) {
      exige(c, 'AccountID'); exige(c, 'CustomerTaxID'); exige(c, 'SelfBillingIndicator');
      if (c.includes('<CustomerType>')) erros.push('CustomerType não pertence ao esquema');
    });
    bloco('Product').forEach(function (p) {
      exige(p, 'ProductNumberCode');
      if (p.includes('<UoM>')) erros.push('UoM no Product deve ser ProductNumberCode');
    });
    var tabela = bloco('TaxTable')[0] || '';
    if (tabela.includes('<Tax>')) erros.push('TaxTable usa <Tax> em vez de <TaxTableEntry>');
    if (tabela && !tabela.includes('<TaxTableEntry>')) erros.push('TaxTable sem TaxTableEntry');

    bloco('Invoice').forEach(function (f, i) {
      if ((f.match(/<DocumentStatus>/g) || []).length !== 1) {
        erros.push('fatura ' + (i + 1) + ': DocumentStatus deve existir uma vez');
      }
      // InvoiceStatus fora de DocumentStatus (duplicado) — procurar antes do bloco.
      var antes = f.slice(0, f.indexOf('<DocumentStatus>'));
      if (antes.includes('<InvoiceStatus>')) {
        erros.push('fatura ' + (i + 1) + ': InvoiceStatus duplicado fora de DocumentStatus');
      }
      ['Hash', 'HashControl', 'Period', 'InvoiceDate', 'InvoiceType',
       'SpecialRegimes', 'SourceID', 'SystemEntryDate', 'CustomerID', 'DocumentTotals']
        .forEach(function (campo) { exige(f, campo); });
      (f.match(/<Line>[\s\S]*?<\/Line>/g) || []).forEach(function (l) {
        exige(l, 'LineNumber'); exige(l, 'Quantity'); exige(l, 'UnitPrice');
        exige(l, 'UnitOfMeasure'); exige(l, 'Description'); exige(l, 'Tax');
      });
    });

    return { ok: erros.length === 0, errors: erros };
  }

  // ------------------------------------------------------------------ AuditFile
  /**
   * @param {object} params {
   *   company: {name, nif, address?, city?, province?, businessName?},
   *   period: {fiscalYear, startDate:'2026-01-01', endDate:'2026-12-31', createdDate?},
   *   customers: [{id, name, taxId?, consumidorFinal?}],
   *   products: [{code, description, type?, uom?}],
   *   docs: documentos fiscais (FiscalStore.listByYear),
   *   taxRates: FiscalTaxRules.rates,
   *   software: {productID, productVersion, validationNumber?, companyNif?}
   * }
   * @returns {string} XML completo
   */
  function buildAuditFile(params) {
    if (!params || !params.company || !params.company.nif) {
      throw new Error('[FiscalSaft] company.nif obrigatório no Header');
    }
    if (!params.period || !params.period.fiscalYear) {
      throw new Error('[FiscalSaft] period.fiscalYear obrigatório');
    }
    var docs = params.docs || [];
    var xml = '<?xml version="1.0" encoding="UTF-8"?>\n';
    xml += '<AuditFile xmlns="urn:OECD:StandardAuditFile-Tax:AO_1.01_01">\n';
    xml += buildHeader(params.company, params.period, params.software || defaultSoftware());
    xml += buildMasterFiles({
      customers: params.customers,
      products: params.products,
      taxRates: params.taxRates,
      defaultNIF: '999999999',
    });
    xml += '  <SourceDocuments>\n';
    xml += buildSalesInvoices(docs);
    xml += '  </SourceDocuments>\n';
    xml += buildGlEntries(docs);
    xml += '</AuditFile>\n';
    // v1.28.2 — fail-closed: nunca exportar um XML com desvios conhecidos.
    var validacao = validarEstrutura(xml);
    if (!validacao.ok) {
      throw new Error('[FiscalSaft] XML inválido: ' + validacao.errors.join('; '));
    }
    return xml;
  }

  function defaultSoftware() {
    return {
      productID: 'NexFatura::MiniPDV',
      productVersion:
        (root.FiscalConfig &&
          root.FiscalConfig.software &&
          root.FiscalConfig.software.productVersion) ||
        '1.0.0',
      validationNumber:
        (root.FiscalConfig &&
          root.FiscalConfig.software &&
          root.FiscalConfig.software.validationNumber) ||
        '',
    };
  }

  /**
   * Lê o Dexie local e monta o SAF-T do exercício.
   * @returns {Promise<{xml, filename, docCount}>}
   */
  function exportPeriod(db, opts) {
    opts = opts || {};
    var year = opts.fiscalYear || new Date().getFullYear();
    var defaultNIF = (root.FiscalConfig && root.FiscalConfig.consumidorFinalNIF) || '999999999';
    return Promise.all([
      window_getSettings(db),
      db.customers.toArray(),
      db.products.toArray(),
      root.FiscalStore.listByYear(db, year),
    ]).then(function (res) {
      var settings = res[0] || {};
      var customers = res[1];
      var products = res[2];
      var docs = res[3];
      var company = {
        name: settings.companyName || 'Empresa sem nome',
        nif: opts.companyNif || settings.companyNIF || '',
        address: settings.companyAddress,
        businessName: settings.companyName,
      };
      if (!company.nif) {
        throw new Error('[FiscalSaft] NIF da empresa não configurado (Settings → Empresa)');
      }
      var xml = buildAuditFile({
        company: company,
        period: {
          fiscalYear: year,
          startDate: year + '-01-01',
          endDate: year + '-12-31',
        },
        customers: customers.map(function (c, i) {
          return { id: c.id != null ? c.id : i + 1, name: c.name, phone: c.phone };
        }),
        products: products.map(function (p, i) {
          return {
            code: p.barcode || 'P' + (p.id != null ? p.id : i + 1),
            description: p.name,
            type: 'P',
            uom: 'UN',
          };
        }),
        docs: docs,
        taxRates: root.FiscalTaxRules.rates,
        software: {
          productID: 'NexFatura::MiniPDV',
          productVersion: '1.13.0',
          validationNumber: opts.validationNumber || '',
          companyNif: company.nif,
        },
      });
      return {
        xml: xml,
        docCount: docs.length,
        filename: 'SAFT_AO_' + company.nif + '_' + year + '.xml',
        hash: Sha.sha256Hex(xml),
      };
    });
  }

  function window_getSettings(db) {
    if (typeof root.getSettings === 'function') return root.getSettings();
    if (db && db.settings) return db.settings.get(1);
    return Promise.resolve(null);
  }

  /** Browser-only: guarda/partilha o XML (Cordova aware). */
  function downloadXml(xml, filename) {
    if (typeof root.App === 'object' && typeof root.App.saveOrShareFile === 'function') {
      return root.App.saveOrShareFile(xml, filename, 'application/xml');
    }
    if (typeof Blob === 'undefined') {
      throw new Error('[FiscalSaft] download indisponível fora do browser');
    }
    var blob = new Blob([xml], { type: 'application/xml' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(function () {
      URL.revokeObjectURL(url);
    }, 1000);
    return Promise.resolve();
  }

  var api = {
    buildAuditFile: buildAuditFile,
    exportPeriod: exportPeriod,
    downloadXml: downloadXml,
    validarEstrutura: validarEstrutura,
    esc: esc,
    amt: amt,
  };
  root.FiscalSaft = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
