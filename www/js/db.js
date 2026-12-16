/**
 * db.js — Mini-PDV Offline
 * Dexie (IndexedDB) database definition, schema versioning and initial seed data.
 * Exposed globally as `window.db`.
 */
(function (window) {
  'use strict';

  // Dexie é global (carregado via script tag js/vendor/dexie.min.js)
  if (typeof Dexie === 'undefined') {
    console.error('Dexie library not loaded. Check js/vendor/dexie.min.js');
    return;
  }

  // ---------------------------------------------------------------------
  // Schema
  // ---------------------------------------------------------------------
  var db = new Dexie('MiniPDVDB');

  db.version(1).stores({
    products: '++id, &barcode, name, category, stockQuantity',
    categories: '++id, &name',
    sales: '++id, &receiptNumber, registerSessionId, createdAt, status',
    registerSessions: '++id, status, openedAt',
    registerMovements: '++id, sessionId, type, createdAt',
  });

  // v2 — Definições: dados da empresa (nome/logótipo no recibo) e impressoras
  // emparelhadas (Bluetooth / USB). Ficheiros pré-existentes de v1 mantêm-se
  // intactos; apenas as duas novas tabelas são adicionadas.
  db.version(2).stores({
    settings: '++id',
    printers: '++id, type, isDefault',
  });

  // v3 — Utilizadores com PIN (perfis admin/caixista), Clientes e a respetiva
  // conta-corrente ("fiado"): creditTx guarda débitos (vendas fiado), pagamentos
  // e ajustes. Tabelas puramente aditivas; nada existente é alterado.
  db.version(3).stores({
    users: '++id, &username, role, active',
    customers: '++id, name, phone',
    creditTx: '++id, customerId, saleId, type, createdAt',
  });

  // v4 — Compras a fornecedores (entrada de mercadoria), Fornecedores e
  // Devoluções de vendas (totais ou parciais). Tabelas puramente aditivas;
  // nada existente é alterado.
  db.version(4).stores({
    suppliers: '++id, name, phone',
    purchases: '++id, supplierId, createdAt',
    returns: '++id, saleId, createdAt',
  });

  // v5 — Entregas (domicílio): encomendas registadas manualmente ou ligadas a
  // uma venda, com ciclo de estados pendente → em rota → entregue/falhada.
  // Campos lat/lng ficam reservados para a etapa de GPS. Tabela puramente
  // aditiva; nada existente é alterado.
  db.version(5).stores({
    deliveries: '++id, customerId, saleId, status, createdAt',
  });

  // v1.9 (Sprint 6/F1) — contas a pagar: a dívida "a prazo" deixa de ser
  // cosmética e passa a ter registo próprio, liquidável com saída no caixa.
  db.version(6).stores({
    payables: '++id, purchaseId, supplierId, status, createdAt',
  });

  // v1.10 (Sprint 7/F2) — trilha de inventário: CADA mutação de stock deixa
  // rasto (venda/compra/devolução/estorno/ajuste/edição/entrada inicial).
  // `resultingStock` é o saldo APÓS o movimento — permite mostrar histórico
  // coerente sem backfill mentiroso: a trilha começa honesta na instalação.
  db.version(7).stores({
    stockMovements: '++id, productId, type, createdAt',
  });

  // v1.11 — lockout de segurança persistente em IndexedDB (backup do localStorage)
  db.version(8).stores({
    securityLockouts: 'id',
  });

  // v1.12 — Roles estruturados: admin, lojista, caixista + branchId para multi-loja
  // Adiciona índices para role e branchId; mantém compatibilidade com dados existentes
  db.version(9).stores({
    users: '++id, &username, role, active, branchId',
  });

  // v1.13 — Motor fiscal AGT/SAF-T (AO): documentos FISCAIS imutáveis
  // (append-only: hooks em fiscal/store.js abortam update/delete), contadores
  // por série/tipo/ano, fila de sincronização outbox e par de chaves RSA.
  // Tabelas puramente aditivas — nada existente é alterado.
  db.version(10).stores({
    fiscalDocs: '++seq, &docKey, type, series, year, issuedAt, status, sigState',
    fiscalCounters: '&key',
    fiscalSyncQueue: '++id, docSeq, status, nextAttemptAt',
    fiscalKeys: '++id, &name',
  });

  // v1.14 — Proforma (orçamento/fatura pro-forma): documento comercial NÃO
  // fiscal — sem hash chain, sem assinatura, sem numeração fiscal. Tem
  // contador próprio (proformaCounters) e pode ser convertido numa venda
  // real que dispara a emissão da FT via Fiscal.store.issueForSale.
  db.version(11).stores({
    proformaDocs: '++id, &number, customerId, status, createdAt, validUntil, convertedSaleId',
    proformaCounters: '&key',
  });

  // v1.15 — Auditoria de acesso (quem acessou o quê, quando e que ação)
  // Tabela puramente de registro, imutável após escrita.
  db.version(12).stores({
    auditLog: '++id, userId, username, userRole, action, viewName, table, recordId, createdAt',
  });

  // v1.16 — LGPD/GDPR: consentimento de processamento de dados pessoais
  // Armazena o consentimento do utilizador para cada finalidade, com data e
  // versão da política. Permite retirar consentimento (direito de oposição).
  db.version(13).stores({
    privacyConsent: '++id, userId, purpose, granted, grantedAt, withdrawnAt, policyVersion',
  });

  // v1.17 — Câmbio (Frankfurter) + Geocoding híbrido (offline/online)
  // fxRates: cache de taxas de câmbio (moeda base → alvo, taxa, data da cotação)
  // geocodeCache: cache de resultados de geocoding (chave → lat/lon/endereço)
  db.version(14).stores({
    fxRates: '++id, &pair, base, target, rate, fetchedAt',
    geocodeCache: '++id, &key, lat, lon, displayName, fetchedAt',
  });

  // v1.22 — Despesas operacionais (renda, salários, água, luz, internet…).
  // Complementa as compras (entradas de stock): permite calcular lucro real.
  db.version(15).stores({
    expenses: '++id, category, createdAt, amount, paymentMethod, userId',
  });

  // v1.24 — Lotes e validades (entradas de stock com rastreio).
  db.version(16).stores({
    stockBatches: '++id, productId, &key, batch, expiry, qty, purchaseId, createdAt',
  });

  // v1.24 — Faturação recorrente (contratos simples).
  db.version(17).stores({
    recurring: '++id, customerId, nextIssueAt, active, createdAt',
  });

  // v1.14 — Blindagem de escrita (db-guard.js): hooks creating/updating em
  // TODAS as tabelas recusam proto-chaves (__proto__/constructor/prototype),
  // NaN/Infinity e strings acima do teto (64 KB; settings/printers 3 MB para
  // o logótipo base64). A BD é a última linha de defesa: mesmo um chamador
  // malicioso não consegue gravar dados malformados. Tabelas fiscal* e
  // proforma* ficam de fora — têm regime próprio. Tabelas fiscal* têm
  // imutabilidade + validação fail-closed; proforma* é mutável até converter.
  if (window.DbGuard) window.DbGuard.bindDbGuards(db);

  // ---------------------------------------------------------------------
  // v1.15 — Criptografia de dados em repouso (dados sensíveis)
  //
  // Campos marcados como sensíveis são criptografados automaticamente antes
  // de gravar (creating/updating) e descriptografados ao ler (reading).
  // Usa App.escapeHtml-safe JSON + AES-GCM-256 via CryptoNexFatura.
  //
  // AVISO: campos criptografados NÃO podem ser usados em índices/filtros do
  // Dexie (não são pesquisáveis). Use apenas para campos de exibição.
  // ---------------------------------------------------------------------
  var SENSITIVE_FIELDS = {
    customers: ['name', 'phone'],
    suppliers: ['name', 'phone'],
    deliveries: ['customerName', 'customerPhone', 'address'],
    sales: ['customerName'],
    purchases: ['supplierName'],
    proformaDocs: ['customerName'],
    settings: ['companyName', 'companyNIF', 'companyAddress', 'companyPhone'],
    auditLog: ['details'],
  };

  function isCryptoReady() {
    return window.CryptoNexFatura && window.CryptoNexFatura.isReady();
  }

  async function encryptSensitiveFields(tableName, record) {
    if (!isCryptoReady()) return record;
    var fields = SENSITIVE_FIELDS[tableName];
    if (!fields) return record;
    var modified = false;
    var result = Object.assign({}, record);
    for (var i = 0; i < fields.length; i++) {
      var field = fields[i];
      if (result[field] != null && result[field] !== '' && typeof result[field] === 'string') {
        // Só criptografa se ainda não estiver criptografado (deteta por prefixo)
        var val = result[field];
        if (typeof val === 'string' && val.startsWith('{') && val.includes('"ct"')) {
          continue; // já criptografado
        }
        var enc = await CryptoNexFatura.encryptObject({ v: val });
        result[field] = JSON.stringify(enc);
        modified = true;
      }
    }
    return modified ? result : record;
  }

  async function decryptSensitiveFields(tableName, record) {
    if (!isCryptoReady()) return record;
    var fields = SENSITIVE_FIELDS[tableName];
    if (!fields) return record;
    var result = Object.assign({}, record);
    for (var i = 0; i < fields.length; i++) {
      var field = fields[i];
      if (result[field] != null && result[field] !== '') {
        var val = result[field];
        if (typeof val === 'string' && val.startsWith('{') && val.includes('"ct"')) {
          try {
            var parsed = JSON.parse(val);
            var dec = await CryptoNexFatura.decryptObject(parsed);
            result[field] = dec && dec.v !== undefined ? dec.v : val;
          } catch (e) {
            // Se falhar a descriptografia, deixa o valor original
            console.warn('[Crypto] Falha ao descriptografar ' + tableName + '.' + field, e);
          }
        }
      }
    }
    return result;
  }

  // Aplica hooks nas tabelas sensíveis
  Object.keys(SENSITIVE_FIELDS).forEach(function (tableName) {
    if (!db[tableName] || typeof db[tableName].hook !== 'function') return;
    // v1.25.1 — hooks SÍNCRONOS. O Dexie não suporta hooks async: uma Promise
    // devolvida aqui é gravada como valor e o IDB.add falha com DataCloneError.
    var sync = window.SyncCrypto;
    db[tableName].hook('creating', function (primKey, obj) {
      if (!sync || !obj || typeof obj !== 'object') return;
      (SENSITIVE_FIELDS[tableName] || []).forEach(function (f) {
        if (obj[f] != null && typeof obj[f] === 'string') obj[f] = sync.encrypt(obj[f]);
      });
      // Não devolver valor: o Dexie usa o próprio objeto (mutado) e a sua chave.
    });
    db[tableName].hook('updating', function (mods, primKey, oldObj) {
      if (!sync || !mods || typeof mods !== 'object') return;
      (SENSITIVE_FIELDS[tableName] || []).forEach(function (f) {
        if (mods[f] != null && typeof mods[f] === 'string') mods[f] = sync.encrypt(mods[f]);
      });
    });
    db[tableName].hook('reading', function (obj) {
      if (!sync || !obj || typeof obj !== 'object') return obj;
      (SENSITIVE_FIELDS[tableName] || []).forEach(function (f) {
        if (obj[f] != null && typeof obj[f] === 'string') obj[f] = sync.decrypt(obj[f]);
      });
      return obj;
    });

    // v1.15 — Auditoria automática de create/update/delete em tabelas sensíveis
    db[tableName].hook('creating', function (primKey, obj) {
      if (window.Audit && typeof window.Audit.log === 'function') {
        window.Audit.log({
          action: 'create',
          table: tableName,
          recordId: primKey,
          details: obj,
        }).catch(function () {
          /* falha silenciosa na auditoria */
        });
      }
    });
    db[tableName].hook('updating', function (mods, primKey, oldObj) {
      if (window.Audit && typeof window.Audit.log === 'function') {
        window.Audit.log({
          action: 'update',
          table: tableName,
          recordId: primKey,
          details: mods,
        }).catch(function () {
          /* falha silenciosa na auditoria */
        });
      }
    });
    db[tableName].hook('deleting', function (primKey, oldObj) {
      if (window.Audit && typeof window.Audit.log === 'function') {
        window.Audit.log({
          action: 'delete',
          table: tableName,
          recordId: primKey,
          details: oldObj,
        }).catch(function () {
          /* falha silenciosa na auditoria */
        });
      }
    });
  });

  // ---------------------------------------------------------------------
  // Helpers
  // ---------------------------------------------------------------------

  /** Generates a sequential-looking receipt number, e.g. "MPD-20260815-0007" */
  function generateReceiptNumber(seq) {
    var now = new Date();
    var y = now.getFullYear();
    var m = String(now.getMonth() + 1).padStart(2, '0');
    var d = String(now.getDate()).padStart(2, '0');
    return `MPD-${y}${m}${d}-${String(seq).padStart(4, '0')}`;
  }

  /** Generates a simple numeric barcode (EAN-13-like, not check-digit verified). */
  function generateBarcode() {
    var ts = Date.now().toString().slice(-10);
    var rand = Math.floor(Math.random() * 900 + 100);
    return `2${ts}${rand}`; // starts with 2 = internal use prefix, common retail convention
  }

  /**
   * v1.5 — Variante assíncrona que devolve um código ainda não existente na
   * base (o índice &barcode é único). Tenta até 5 vezes; se todas colidirem
   * (praticamente impossível), devolve o último — a verificação no save do
   * products.js continua como rede de segurança final.
   */
  async function generateUniqueBarcode() {
    var attemptsLeft = 5;
    async function attempt(lastCode) {
      if (attemptsLeft-- <= 0) return lastCode;
      var code = generateBarcode();
      var hit = await db.products.where('barcode').equals(code).first();
      return hit ? attempt(code) : code;
    }
    return attempt(null);
  }

  /**
   * Hash determinístico (dupla ronda FNV/djb2 com salto fixo) para guardar PINs
   * localmente sem os armazenar em texto claro. Não é criptografia forte — é
   * uma proteção de conveniência num dispositivo offline. Síncrono de propósito
   * para funcionar em qualquer contexto (WebView, file://, browser).
   */
  function hashPin(pin) {
    var salted = `nexfatura$pin$${String(pin)}`;
    var a = 5381,
      b = 52711;
    for (var i = 0; i < salted.length; i++) {
      var c = salted.charCodeAt(i);
      a = (((a << 5) + a) ^ c) >>> 0; // djb2 xor
      b = ((b ^ c) * 16777619) >>> 0; // FNV-1a 32-bit
    }
    return `00000000${a.toString(16)}`.slice(-8) + `00000000${b.toString(16)}`.slice(-8);
  }

  /** PIN por omissão do utilizador administrador criado automaticamente. */
  var DEFAULT_ADMIN_PIN = '1234';

  // ---------------------------------------------------------------------
  // Initial seed (only runs once, when the products table is empty)
  // ---------------------------------------------------------------------
  var DEFAULT_CATEGORIES = ['Frutas', 'Bebidas', 'Mercearia', 'Padaria', 'Limpeza'];

  var DEFAULT_PRODUCTS = [
    {
      name: 'Banana (dúzia)',
      category: 'Frutas',
      price: 800,
      stockQuantity: 40,
      minStockThreshold: 10,
    },
    { name: 'Maçã (kg)', category: 'Frutas', price: 1200, stockQuantity: 25, minStockThreshold: 8 },
    {
      name: 'Laranja (kg)',
      category: 'Frutas',
      price: 900,
      stockQuantity: 30,
      minStockThreshold: 8,
    },
    {
      name: 'Água Mineral 1.5L',
      category: 'Bebidas',
      price: 500,
      stockQuantity: 60,
      minStockThreshold: 15,
    },
    {
      name: 'Coca-Cola 500ml',
      category: 'Bebidas',
      price: 650,
      stockQuantity: 48,
      minStockThreshold: 12,
    },
    {
      name: 'Sumo Pastoso 1L',
      category: 'Bebidas',
      price: 1100,
      stockQuantity: 20,
      minStockThreshold: 6,
    },
    {
      name: 'Arroz 5kg',
      category: 'Mercearia',
      price: 4500,
      stockQuantity: 15,
      minStockThreshold: 5,
    },
    {
      name: 'Óleo Alimentar 1L',
      category: 'Mercearia',
      price: 2200,
      stockQuantity: 18,
      minStockThreshold: 5,
    },
    {
      name: 'Açúcar 1kg',
      category: 'Mercearia',
      price: 950,
      stockQuantity: 22,
      minStockThreshold: 6,
    },
    {
      name: 'Pão (unidade)',
      category: 'Padaria',
      price: 100,
      stockQuantity: 80,
      minStockThreshold: 20,
    },
    {
      name: 'Bolo de Milho (fatia)',
      category: 'Padaria',
      price: 350,
      stockQuantity: 12,
      minStockThreshold: 4,
    },
    {
      name: 'Detergente 500ml',
      category: 'Limpeza',
      price: 1300,
      stockQuantity: 14,
      minStockThreshold: 4,
    },
  ];

  var DEFAULT_SETTINGS = {
    id: 1,
    companyName: 'Mini-PDV',
    companyLogo: null, // dataURL (PNG), definido em Definições
    companyNIF: '',
    companyAddress: '',
    companyPhone: '',
    receiptFooter: 'Obrigado pela preferência! Guarde este talão.',
    paperWidth: '58', // '58' (32 colunas) ou '80' (48 colunas)
    paymentExpressNumber: '',
    paymentIBAN: '',
    paymentBankName: '',
    paymentAccountHolder: '',
    defaultPrinterId: null,
    autoBackupEnabled: false, // v3 — backup automático diário
    lastAutoBackupAt: null, // v3 — data ISO do último backup automático
    receiptCounter: 0, // v7 — último nº sequencial usado nos recibos
    themeMode: 'system', // v1.11 — 'light', 'dark' ou 'system'
    language: 'pt-AO', // v1.11 — lingua da interface ('pt-AO', 'en')
    branchId: null, // v1.12 — identificador da loja/filial
    lowStockDefault: 5, // v1.14 — limiar global de stock baixo (0 = alertas off);
    //   produto com minStockThreshold 0/undefined usa este padrão.
    autoBackupEncrypted: false, // v1.15 — backup automático criptografado com PIN
    // v1.26.3 — só o HASH PBKDF2 da chave de recuperação viaja no sync/backup.
    // A chave em si fica cifrada (enc2:) no localStorage do dispositivo.
    recoveryKeyHash: null,
    // v1.27.1 — lockout progressivo espelhado (resiste a limpeza de storage).
    recoveryFails: 0,
    recoveryBlockedUntil: 0,
  };

  var DEFAULT_ADMIN_USER = {
    username: 'Administrador',
    pinHash: hashPin('1234'), // PIN inicial: 1234 — troca forçada no 1º login (isDefaultPinHash)
    role: 'admin',
    active: 1, // 1/0 em vez de boolean: o IndexedDB não indexa valores booleanos
    createdAt: new Date().toISOString(),
  };

  db.on('populate', function () {
    // Runs automatically the very first time the database is created.
    // (For a brand-new install this already includes the v2 stores below,
    // since Dexie creates fresh databases directly at the latest schema.)
    DEFAULT_CATEGORIES.forEach(function (name) {
      db.categories.add({ name });
    });
    DEFAULT_PRODUCTS.forEach(function (p) {
      db.products.add({
        barcode: generateBarcode(),
        name: p.name,
        category: p.category,
        price: p.price,
        stockQuantity: p.stockQuantity,
        minStockThreshold: p.minStockThreshold,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      });
    });
    db.settings.add(DEFAULT_SETTINGS);
    db.users.add(DEFAULT_ADMIN_USER);
  });

  /**
   * v1.6 — Regras de arranque/migração extraídas para poderem ser testadas
   * fora do browser (suite node:test com tabelas falsas em memória).
   * Cada função recebe um objeto "db-like" (Dexie real ou o fake dos testes)
   * e é IDEMPOTENTE: pode correr N vezes sem duplicar nem sobrescrever dados.
   */
  var DbUpgrades = {
    /** Instalações antigas (v1→v2): garante a linha de definições id=1. */
    async ensureSettingsRow(db) {
      var count = await db.settings.count();
      if (count === 0) return db.settings.add(DEFAULT_SETTINGS);
    },
    /** Upgrade v2 → v3: instalações antigas não têm utilizadores — cria o admin. */
    async ensureAdminUser(db) {
      var count = await db.users.count();
      if (count === 0) return db.users.add(DEFAULT_ADMIN_USER);
    },
    /** v4 — produtos muito antigos podem não ter limiar de stock mínimo. */
    async backfillMinStock(db) {
      return db.products
        .filter(function (p) {
          return p.minStockThreshold === undefined;
        })
        .modify({ minStockThreshold: 0 });
    },
    /** Preenche APENAS os campos de definições em falta — nunca toca no que
     *  o utilizador já configurou (NIF, logótipo, papel, etc.). */
    async patchMissingSettings(db, defaults) {
      defaults = defaults || DEFAULT_SETTINGS;
      var s = await db.settings.get(1);
      if (!s) return;
      var patch = {};
      Object.keys(defaults).forEach(function (key) {
        if (key === 'id') return;
        if (s[key] === undefined) patch[key] = defaults[key];
      });
      if (Object.keys(patch).length > 0) return db.settings.update(1, patch);
    },
    /** Garante categorias padrão se a tabela estiver vazia. */
    async ensureCategories(db) {
      var count = await db.categories.count();
      if (count === 0) {
        DEFAULT_CATEGORIES.forEach(function (name) {
          db.categories.add({ name });
        });
      }
    },
    /** Garante produtos padrão se a tabela estiver vazia. */
    async ensureProducts(db) {
      var count = await db.products.count();
      if (count === 0) {
        // First ensure categories exist
        await DbUpgrades.ensureCategories(db);
        DEFAULT_PRODUCTS.forEach(function (p) {
          db.products.add({
            barcode: generateBarcode(),
            name: p.name,
            category: p.category,
            price: p.price,
            stockQuantity: p.stockQuantity,
            minStockThreshold: p.minStockThreshold,
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
          });
        });
      }
    },

    /** v1.12 — Migração para roles estruturados (admin, lojista, caixista) */
    async migrateRolesStructured(db) {
      // Atualiza usuários legados: 'admin'/'administrador' → 'admin', resto → 'caixista'
      // Lojista é um novo papel que deve ser atribuído explicitamente
      var users = await db.users.toArray();
      for (var i = 0; i < users.length; i++) {
        var u = users[i];
        var currentRole = String(u.role || '')
          .toLowerCase()
          .trim();
        var newRole;
        if (currentRole === 'admin' || currentRole === 'administrador') {
          newRole = 'admin';
        } else if (
          currentRole === 'lojista' ||
          currentRole === 'gestor' ||
          currentRole === 'gerente'
        ) {
          newRole = 'lojista';
        } else {
          newRole = 'caixista';
        }
        if (u.role !== newRole || u.branchId === undefined) {
          await db.users.update(u.id, { role: newRole, branchId: u.branchId || null });
        }
      }
    },

    /** v1.14 — Garante que existe um contador de pro-forma inicial. */
    async ensureProformaCounters(db) {
      var existing = await db.proformaCounters.where('key').equals('proforma').first();
      if (!existing) {
        await db.proformaCounters.add({ key: 'proforma', nextN: 1 });
      }
    },
  };

  /** Fusão pura (síncrona) de uma linha de definições com os valores por omissão. */
  function mergeWithDefaults(s, defaults) {
    defaults = defaults || DEFAULT_SETTINGS;
    var merged = {};
    Object.keys(DEFAULT_SETTINGS).forEach(function (key) {
      merged[key] = s && s[key] !== undefined ? s[key] : DEFAULT_SETTINGS[key];
    });
    if (s && s.id !== undefined) merged.id = s.id;
    return merged;
  }

  /** Devolve as definições atuais (linha única, id=1), sempre resolvido,
   *  com valores por omissão preenchidos para qualquer campo em falta. */
  async function getSettings() {
    var s = await db.settings.get(1);
    return mergeWithDefaults(s);
  }

  // ---------------------------------------------------------------------
  // Backup / Restauro (exportação e importação completa da base de dados)
  // ---------------------------------------------------------------------
  // v1.10 — stockMovements ENTROU na lista (regra: tabela nova → backup no
  // mesmo commit do schema; import já tolera backups antigos sem a tabela).
  var BACKUP_TABLES = [
    'products',
    'categories',
    'sales',
    'registerSessions',
    'registerMovements',
    'settings',
    'printers',
    'users',
    'customers',
    'creditTx',
    'suppliers',
    'purchases',
    'payables',
    'returns',
    'deliveries',
    'stockMovements',
    'securityLockouts',
    // v1.26 — tabelas v1.22/v1.24 que ficaram fora do backup/sync.
    'expenses',
    'stockBatches',
    'recurring',
    // Documentos e suporte (sincronizados separadamente mas incluídos no
    // backup para restauro completo; merge append-only no sync.js).
    'fiscalDocs',
    'fiscalCounters',
    'fiscalSyncQueue',
    'fiscalKeys',
    'proformaDocs',
    'proformaCounters',
    'auditLog',
    'privacyConsent',
  ];

  /** Recolhe todas as tabelas e devolve um objeto pronto a ser convertido em JSON. */
  async function exportBackupData() {
    var results = await Promise.all(
      BACKUP_TABLES.map(function (t) {
        return db[t].toArray();
      })
    );
    var data = {};
    BACKUP_TABLES.forEach(function (t, i) {
      data[t] = results[i];
    });
    return {
      app: 'Mini-PDV Offline',
      backupFormatVersion: 1,
      exportedAt: new Date().toISOString(),
      data: data,
    };
  }

  /** v1.11 — Calcula SHA-256 do conteudo de um backup para verificacao de integridade. */
  async function computeBackupChecksum(backupData) {
    var json = JSON.stringify(backupData);
    var encoder = new TextEncoder();
    var data = encoder.encode(json);
    var hashBuffer = await crypto.subtle.digest('SHA-256', data);
    var hashArray = Array.from(new Uint8Array(hashBuffer));
    return hashArray
      .map(function (b) {
        return b.toString(16).padStart(2, '0');
      })
      .join('');
  }

  // ---------------------------------------------------------------------
  // Backup Criptografado (v1.12) — AES-GCM com chave derivada do PIN (PBKDF2)
  // ---------------------------------------------------------------------
  var BACKUP_ENCRYPT_ITERATIONS = 100000; // PBKDF2 iterations for backup key (diferente do login)
  var BACKUP_SALT_BYTES = 16;
  var BACKUP_IV_BYTES = 12; // GCM recommended 96-bit IV

  /** Deriva chave de criptografia AES-256-GCM a partir do PIN. */
  async function deriveBackupKey(pin, salt) {
    var enc = new TextEncoder();
    var keyMaterial = enc.encode(String(pin));
    var baseKey = await crypto.subtle.importKey('raw', keyMaterial, 'PBKDF2', false, [
      'deriveBits',
    ]);
    var bits = await crypto.subtle.deriveBits(
      { name: 'PBKDF2', hash: 'SHA-256', salt: salt, iterations: BACKUP_ENCRYPT_ITERATIONS },
      baseKey,
      256
    );
    return crypto.subtle.importKey('raw', bits, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
  }

  /** Exporta backup CRIPTOGRAFADO com AES-GCM. */
  async function exportEncryptedBackup(pin) {
    if (!pin || !pin.trim()) {
      throw new Error('PIN é obrigatório para backup criptografado.');
    }
    var backup = await exportBackupData();
    // Calcular checksum do plaintext ANTES de criptografar
    var plaintextChecksum = await computeBackupChecksum(backup);
    var json = JSON.stringify(backup);
    var encoder = new TextEncoder();
    var plaintext = encoder.encode(json);

    // Gerar salt e IV aleatórios
    var salt = new Uint8Array(BACKUP_SALT_BYTES);
    var iv = new Uint8Array(BACKUP_IV_BYTES);
    crypto.getRandomValues(salt);
    crypto.getRandomValues(iv);

    var key = await deriveBackupKey(pin, salt);
    var ciphertextBuffer = await crypto.subtle.encrypt({ name: 'AES-GCM', iv: iv }, key, plaintext);

    function toB64(buf) {
      var bytes = new Uint8Array(buf);
      var s = '';
      for (var i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
      return btoa(s);
    }
    return {
      app: 'Mini-PDV Offline',
      backupFormatVersion: 2,
      exportedAt: new Date().toISOString(),
      encrypted: true,
      salt: toB64(salt),
      iv: toB64(iv),
      ciphertext: toB64(ciphertextBuffer),
      plaintextChecksum: plaintextChecksum,
    };
  }

  /** Importa backup (detecta v1 plano ou v2 criptografado automaticamente). */
  async function importBackupData(backup, pin) {
    if (!backup || typeof backup !== 'object' || (!backup.data && !backup.encrypted)) {
      throw new Error('Ficheiro de backup inválido ou corrompido.');
    }

    // --- Formato v2 CRIPTOGRAFADO ---
    if (backup.encrypted === true && backup.backupFormatVersion >= 2) {
      if (!pin || !pin.trim()) {
        throw new Error(
          'Este backup está criptografado. Forneça o PIN do administrador para importar.'
        );
      }
      function fromB64(b64) {
        var s = atob(b64);
        var out = new Uint8Array(s.length);
        for (var i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
        return out;
      }
      var salt = fromB64(backup.salt);
      var iv = fromB64(backup.iv);
      var ciphertext = fromB64(backup.ciphertext);

      var key = await deriveBackupKey(pin, salt);
      var plaintextBuffer = await crypto.subtle
        .decrypt({ name: 'AES-GCM', iv: iv }, key, ciphertext)
        .catch(function () {
          throw new Error('Falha ao descriptografar: PIN incorreto ou backup corrompido.');
        });

      var decoder = new TextDecoder();
      var json = decoder.decode(plaintextBuffer);
      var parsed;
      try {
        if (window.DbGuard) {
          var sp = window.DbGuard.safeParse(json);
          if (!sp.ok) throw new Error(sp.error);
          parsed = sp.value;
        } else {
          parsed = JSON.parse(json);
        }
      } catch (e) {
        throw new Error('Falha ao descriptografar: PIN incorreto ou backup corrompido.');
      }
      // Verificar checksum do plaintext
      if (backup.plaintextChecksum) {
        var computed = await computeBackupChecksum(parsed);
        if (computed !== backup.plaintextChecksum) {
          throw new Error('Backup corrompido: checksum não confere após descriptografia.');
        }
      }
      return importPlainBackup(parsed);
    }

    // --- Formato v1 PLANO (compatibilidade) ---
    return importPlainBackup(backup);
  }

  /** Lógica comum de importação para backup plano (v1 ou v2 descriptografado). */
  async function importPlainBackup(backup) {
    var tablesToRestore = BACKUP_TABLES.filter(function (t) {
      return Array.isArray(backup.data[t]);
    });
    if (tablesToRestore.length === 0) {
      throw new Error('O ficheiro não contém dados reconhecíveis do Mini-PDV.');
    }
    // v1.14 — Blindagem do import (fail-closed): um ficheiro de backup é um
    // input EXTERNO. Antes de tocar na BD, cada linha é validada contra
    // proto-chaves (__proto__/constructor/prototype), NaN/Infinity e strings
    // acima do teto (DoS de quota/freeze). Qualquer violação aborta o import
    // inteiro — nunca se importa "o que der" (dados meio-importados corrompem).
    if (window.DbGuard) {
      try {
        tablesToRestore.forEach(function (t) {
          window.DbGuard.sanitizeRows(backup.data[t], { table: t });
        });
      } catch (guardErr) {
        throw new Error(
          'Ficheiro de backup recusado por segurança: ' + (guardErr && guardErr.message)
        );
      }
    }
    // Verificar checksum se presente (v1 com checksum ou v2 descriptografado)
    if (backup.checksum) {
      var computed = await computeBackupChecksum({
        app: backup.app,
        backupFormatVersion: backup.backupFormatVersion,
        exportedAt: backup.exportedAt,
        data: backup.data,
      });
      if (computed !== backup.checksum) {
        throw new Error(
          'O ficheiro de backup está corrompido (checksum não confere). Utilize outro backup.'
        );
      }
    }
    return db.transaction(
      'rw',
      tablesToRestore.map(function (t) {
        return db[t];
      }),
      function () {
        return tablesToRestore.reduce(function (chain, t) {
          return chain.then(function () {
            return db[t].clear().then(function () {
              return db[t].bulkAdd(backup.data[t]);
            });
          });
        }, Promise.resolve());
      }
    );
  }

  /** v1.11 — Cria backup completo com checksum para uso em pre-import e exportacao melhorada. */
  async function exportBackupWithChecksum() {
    var backup = await exportBackupData();
    var checksum = await computeBackupChecksum(backup);
    backup.checksum = checksum;
    return backup;
  }

  // ---------------------------------------------------------------------
  // Database ready promise — resolves when DB is opened and migrations done
  // ---------------------------------------------------------------------
  // Diagnóstico de eventos de BD que antes passavam em silêncio:
  //  • blocked: outra aba/janela segura a BD numa versão antiga e o upgrade
  //    fica à espera — o utilizador não vê nada.
  //  • close: a ligação morreu (ex.: outra tab apagou/recriou a BD) — as
  //    leituras seguintes falham com «pdv.load_error» sem causa visível.
  db.on('blocked', function () {
    console.warn(
      '[db] Upgrade bloqueado: outra aba/janela está a usar uma versão antiga da base de dados. Feche as outras abas do NexFatura e recarregue.'
    );
  });
  db.on('close', function () {
    console.warn('[db] Ligação à base de dados fechada (outra tab apagou ou recriou a BD).');
  });

  window.dbReady = db
    .open()
    .then(function () {
      console.log('[db] Banco de dados aberto com sucesso');
      // Run upgrades to ensure default data exists (idempotent)
      return DbUpgrades.ensureSettingsRow(db)
        .then(function () {
          return DbUpgrades.ensureAdminUser(db);
        })
        .then(function () {
          return DbUpgrades.backfillMinStock(db);
        })
        .then(function () {
          return DbUpgrades.patchMissingSettings(db);
        })
        .then(function () {
          return DbUpgrades.ensureCategories(db);
        })
        .then(function () {
          return DbUpgrades.ensureProducts(db);
        })
        .then(function () {
          return DbUpgrades.migrateRolesStructured(db);
        })
        .then(function () {
          return DbUpgrades.ensureProformaCounters(db);
        });
    })
    .catch(function (err) {
      console.error('[db] Falha ao abrir base de dados:', err);
      throw err;
    });

  // ---------------------------------------------------------------------
  // Compatibilidade: manter globals window.X
  // ---------------------------------------------------------------------
  window.db = db;
  window.generateReceiptNumber = generateReceiptNumber;
  window.generateBarcode = generateBarcode;
  window.generateUniqueBarcode = generateUniqueBarcode;
  window.hashPin = hashPin;
  window.DEFAULT_ADMIN_PIN = DEFAULT_ADMIN_PIN;
  window.DEFAULT_SETTINGS = DEFAULT_SETTINGS;
  window.DbUpgrades = DbUpgrades;
  window.mergeWithDefaults = mergeWithDefaults;
  window.getSettings = getSettings;
  window.exportBackupData = exportBackupData;
  window.computeBackupChecksum = computeBackupChecksum;
  window.exportEncryptedBackup = exportEncryptedBackup;
  window.importBackupData = importBackupData;
  window.exportBackupWithChecksum = exportBackupWithChecksum;
})(window);
