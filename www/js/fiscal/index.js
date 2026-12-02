/**
 * fiscal/index.js — Montagem do motor fiscal AGT/SAF-T AO → window.Fiscal
 *
 * IMPORTAÇÃO (main.mjs): colocar APÓS './db.js' e './app.js' (precisa de
 * window.db, App e dos módulos raiz FiscalSha256/FiscalMoney/FiscalTaxRules/
 * FiscalValidate/FiscalSequence/FiscalHashChain já avaliados).
 *
 * Boot: bindImmutabilityHooks + signPendingDocs + gatilhos de sync.
 * Tudo dentro de try/catch — o app NUNCA deixa de arrancar por causa do
 * módulo fiscal (o POS funciona; a conformidade reporta-se própria).
 */
(function (root) {
  'use strict';

  var DEFAULT_CONFIG = {
    series: 'A', // série única por omissão (multi-loja: uma por branch)
    defaultRateKey: 'IVA_NOR',
    consumidorFinalNIF: '999999999',
    sync: { endpoint: null, token: null }, // null = offline puro (fila cresce)
    software: {
      productID: 'NexFatura::MiniPDV',
      productVersion: '1.25.0', // sincronizado com config.xml / package.json
      validationNumber: '',
    },
  };

  root.FiscalConfig = Object.assign({}, DEFAULT_CONFIG, {
    software: Object.assign({}, DEFAULT_CONFIG.software),
    sync: Object.assign({}, DEFAULT_CONFIG.sync),
  });

  /** Sobrescreve config (endpoint, série, taxas, software). */
  function configure(opts) {
    var c = root.FiscalConfig;
    if (!opts) return c;
    ['series', 'defaultRateKey', 'consumidorFinalNIF'].forEach(function (k) {
      if (opts[k] !== undefined) c[k] = opts[k];
    });
    if (opts.sync) Object.assign(c.sync, opts.sync);
    if (opts.software) Object.assign(c.software, opts.software);
    if (root.FiscalTaxRules && opts.taxRates)
      root.FiscalTaxRules.configure({ rates: opts.taxRates });
    return c;
  }

  function init(db) {
    var S = root.FiscalStore;
    var Y = root.FiscalSync;
    if (!db || !S || !Y) return null;
    S.bindImmutabilityHooks(db);
    var auto = Y.bindAuto(db, root.FiscalConfig.sync);
    // Completa assinaturas que ficaram pendentes de arranques anteriores
    if (db.dbReady && typeof db.dbReady.then === 'function') {
      db.dbReady
        .then(function () {
          return S.signPendingDocs(db).catch(function () {});
        })
        .catch(function () {});
    }
    return { unbindAuto: auto && auto.unbind };
  }

  var api = {
    configure: configure,
    init: init,
    sha256: root.FiscalSha256,
    money: root.FiscalMoney,
    taxRules: root.FiscalTaxRules,
    validate: root.FiscalValidate,
    sequence: root.FiscalSequence,
    hashChain: root.FiscalHashChain,
    store: root.FiscalStore,
    sync: root.FiscalSync,
    saft: root.FiscalSaft,
  };

  root.Fiscal = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
