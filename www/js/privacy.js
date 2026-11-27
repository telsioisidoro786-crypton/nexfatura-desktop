/**
 * privacy.js — NexFatura — LGPD/GDPR (v1.16)
 *
 * Módulo de privacidade e proteção de dados pessoais:
 *  - Consentimento por finalidade (gravar, consultar, retirar)
 *  - Direito ao esquecimento (exclusão de dados pessoais de um utilizador/cliente)
 *  - Anonimização de dados (substitui dados pessoais por valores genéricos)
 *  - Portabilidade (exportação de todos os dados de um utilizador)
 *  - Limpeza automática de dados antigos (retenção configurável)
 *
 * Uso:
 *   Privacy.consent({ userId, purpose: 'marketing', granted: true, policyVersion: '1.0' })
 *   Privacy.forget({ userId })               // direito ao esquecimento
 *   Privacy.anonymize({ userId })            // anonimiza dados mantendo integridade
 *   Privacy.export({ userId })               // portabilidade de dados
 *   Privacy.settings({ retentionDays })      // configura retenção
 *
 * Dados considerados pessoais (LGPD Art. 5º):
 *  - nome, telefone, endereço, NIF, email, localização
 *  - Qualquer dado que identifique ou torne identificável uma pessoa
 */

(function (root) {
  'use strict';

  var Privacy = {};
  var _config = {
    retentionDays: 365 * 3, // retenção padrão: 3 anos
    policyVersion: '1.0',
  };

  // -----------------------------------------------------------------------
  // Helpers
  // -----------------------------------------------------------------------
  function nowIso() {
    return new Date().toISOString();
  }

  function currentUserId() {
    if (root.App && root.App.state && root.App.state.currentUser) {
      return root.App.state.currentUser.id;
    }
    return null;
  }

  function toast(msg, type) {
    if (root.App && typeof root.App.toast === 'function') root.App.toast(msg, type);
  }

  function t(key, fallback) {
    if (root.App && typeof root.App.t === 'function') {
      var v = root.App.t(key);
      if (v && v !== key) return v;
    }
    return fallback || key;
  }

  // -----------------------------------------------------------------------
  // Consentimento
  // -----------------------------------------------------------------------
  /**
   * Registra ou atualiza o consentimento do utilizador para uma finalidade.
   * @param {object} opts { userId, purpose, granted (bool), policyVersion }
   */
  Privacy.consent = function (opts) {
    opts = opts || {};
    var userId = opts.userId || currentUserId();
    if (!userId) {
      return Promise.reject(new Error('Utilizador não identificado.'));
    }
    var purpose = opts.purpose || 'geral';
    var granted = opts.granted !== false; // default true
    var policyVersion = opts.policyVersion || _config.policyVersion;

    if (!root.db || !root.db.privacyConsent) {
      return Promise.reject(new Error('Tabela de consentimento não disponível.'));
    }

    var entry = {
      userId: userId,
      purpose: purpose,
      granted: granted,
      grantedAt: nowIso(),
      withdrawnAt: granted ? null : nowIso(),
      policyVersion: policyVersion,
    };

    return root.db.privacyConsent
      .where({ userId: userId, purpose: purpose })
      .first()
      .then(function (existing) {
        if (existing) {
          return root.db.privacyConsent.update(existing.id, entry);
        } else {
          return root.db.privacyConsent.add(entry);
        }
      })
      .then(function () {
        return { userId: userId, purpose: purpose, granted: granted };
      });
  };

  /**
   * Consulta o consentimento de um utilizador para uma finalidade.
   * @returns {Promise<{granted: bool, grantedAt: string|null, withdrawnAt: string|null}|null>}
   */
  Privacy.getConsent = function (userId, purpose) {
    userId = userId || currentUserId();
    purpose = purpose || 'geral';
    if (!root.db || !root.db.privacyConsent) return Promise.resolve(null);
    return root.db.privacyConsent
      .where({ userId: userId, purpose: purpose })
      .first()
      .then(function (e) {
        if (!e) return null;
        return {
          granted: e.granted,
          grantedAt: e.grantedAt,
          withdrawnAt: e.withdrawnAt,
          policyVersion: e.policyVersion,
        };
      });
  };

  /**
   * Retira o consentimento (direito de oposição, LGPD Art. 5º, inciso IX).
   */
  Privacy.withdrawConsent = function (userId, purpose) {
    userId = userId || currentUserId();
    purpose = purpose || 'geral';
    return Privacy.consent({
      userId: userId,
      purpose: purpose,
      granted: false,
      policyVersion: _config.policyVersion,
    });
  };

  /**
   * Verifica se o utilizador deu consentimento para uma finalidade.
   * @returns {Promise<boolean>}
   */
  Privacy.hasConsent = function (userId, purpose) {
    return Privacy.getConsent(userId, purpose).then(function (c) {
      return c ? c.granted : false;
    });
  };

  // -----------------------------------------------------------------------
  // Direito ao esquecimento (LGPD Art. 18, inciso III)
  // -----------------------------------------------------------------------
  /**
   * Exclui todos os dados pessoais de um utilizador/cliente.
   * - users: desativa (não exclui, para manter integridade de vendas)
   * - customers: exclui o registo
   * - deliveries: exclui registos do cliente
   * - creditTx: exclui registos do cliente
   * - auditLog: exclui registos do utilizador
   * - proformaDocs: exclui proformas do cliente
   * @param {object} opts { userId, customerId }
   */
  Privacy.forget = function (opts) {
    opts = opts || {};
    var userId = opts.userId || currentUserId();
    var customerId = opts.customerId || null;
    if (!userId && !customerId) {
      return Promise.reject(new Error('Informe userId ou customerId.'));
    }
    if (!root.db) {
      return Promise.reject(new Error('Base de dados não disponível.'));
    }

    var ops = [];

    // Desativar utilizador (manter para integridade fiscal)
    if (userId && root.db.users) {
      ops.push(
        root.db.users.update(userId, { active: 0, name: 'Usuário excluído (LGPD)', phone: null }).catch(function () {})
      );
    }

    // Excluir cliente e dados relacionados
    if (customerId && root.db.customers) {
      ops.push(root.db.customers.delete(customerId));
    }
    if (customerId && root.db.deliveries) {
      ops.push(root.db.deliveries.where('customerId').equals(customerId).delete());
    }
    if (customerId && root.db.creditTx) {
      ops.push(root.db.creditTx.where('customerId').equals(customerId).delete());
    }
    if (customerId && root.db.proformaDocs) {
      ops.push(root.db.proformaDocs.where('customerId').equals(customerId).delete());
    }

    // Excluir auditoria do utilizador
    if (userId && root.db.auditLog) {
      ops.push(root.db.auditLog.where('userId').equals(userId).delete());
    }

    // Excluir consentimentos
    if (userId && root.db.privacyConsent) {
      ops.push(root.db.privacyConsent.where('userId').equals(userId).delete());
    }

    return Promise.all(ops)
      .then(function () {
        toast(t('privacy.forgotten', 'Dados pessoais excluídos (direito ao esquecimento).'), 'success');
        return { userId: userId, customerId: customerId };
      })
      .catch(function (err) {
        toast(t('privacy.forget_error', 'Erro ao excluir dados: ') + (err && err.message), 'error');
        throw err;
      });
  };

  // -----------------------------------------------------------------------
  // Anonimização (substitui dados pessoais por valores genéricos)
  // -----------------------------------------------------------------------
  /**
   * Anonimiza dados pessoais mantendo a integridade das transações.
   * - customers: nome → 'Cliente Anônimo', phone → null
   * - suppliers: nome → 'Fornecedor Anônimo', phone → null
   * - deliveries: customerName → 'Anônimo', customerPhone → null, address → null
   * - sales: customerName → 'Anônimo'
   * - purchases: supplierName → 'Anônimo'
   * - proformaDocs: customerName → 'Anônimo'
   * @param {object} opts { userId, customerId, supplierId }
   */
  Privacy.anonymize = function (opts) {
    opts = opts || {};
    var customerId = opts.customerId || null;
    var supplierId = opts.supplierId || null;
    if (!root.db) {
      return Promise.reject(new Error('Base de dados não disponível.'));
    }

    var ops = [];

    if (customerId && root.db.customers) {
      ops.push(
        root.db.customers.update(customerId, {
          name: 'Cliente Anônimo',
          phone: null,
        }).catch(function () {})
      );
    }
    if (customerId && root.db.deliveries) {
      ops.push(
        root.db.deliveries
          .where('customerId')
          .equals(customerId)
          .modify({ customerName: 'Anônimo', customerPhone: null, address: null })
          .catch(function () {})
      );
    }
    if (customerId && root.db.sales) {
      ops.push(
        root.db.sales.where('customerId').equals(customerId).modify({ customerName: 'Anônimo' }).catch(function () {})
      );
    }
    if (customerId && root.db.proformaDocs) {
      ops.push(
        root.db.proformaDocs.where('customerId').equals(customerId).modify({ customerName: 'Anônimo' }).catch(function () {})
      );
    }
    if (supplierId && root.db.suppliers) {
      ops.push(
        root.db.suppliers.update(supplierId, { name: 'Fornecedor Anônimo', phone: null }).catch(function () {})
      );
    }
    if (supplierId && root.db.purchases) {
      ops.push(
        root.db.purchases.where('supplierId').equals(supplierId).modify({ supplierName: 'Anônimo' }).catch(function () {})
      );
    }

    return Promise.all(ops)
      .then(function () {
        toast(t('privacy.anonymized', 'Dados anonimizados com sucesso.'), 'success');
        return { customerId: customerId, supplierId: supplierId };
      })
      .catch(function (err) {
        toast(t('privacy.anonymize_error', 'Erro ao anonimizar: ') + (err && err.message), 'error');
        throw err;
      });
  };

  // -----------------------------------------------------------------------
  // Portabilidade — exportar todos os dados do utilizador
  // -----------------------------------------------------------------------
  /**
   * Exporta todos os dados pessoais de um utilizador em formato JSON.
   * Útil para o direito de acesso e portabilidade (LGPD Art. 18, incisos I e II).
   * @returns {Promise<object>}
   */
  Privacy.export = function (userId) {
    userId = userId || currentUserId();
    if (!userId) {
      return Promise.reject(new Error('Utilizador não identificado.'));
    }
    if (!root.db) {
      return Promise.reject(new Error('Base de dados não disponível.'));
    }

    var data = {
      exportedAt: nowIso(),
      userId: userId,
      policyVersion: _config.policyVersion,
      tables: {},
    };

    var tables = [
      'users',
      'customers',
      'suppliers',
      'sales',
      'purchases',
      'deliveries',
      'creditTx',
      'payables',
      'proformaDocs',
      'auditLog',
      'privacyConsent',
    ];

    var ops = tables.map(function (tableName) {
      if (!root.db[tableName]) return Promise.resolve();
      return root.db[tableName]
        .where('userId')
        .equals(userId)
        .toArray()
        .then(function (rows) {
          if (rows.length) data.tables[tableName] = rows;
        })
        .catch(function () {
          // tabela sem índice userId — ignora
        });
    });

    // Também inclui clientes relacionados ao userId (se houver campo customerId)
    return Promise.all(ops)
      .then(function () {
        // Entregas e vendas por customerId vinculadas ao user
        if (root.db.customers) {
          return root.db.customers
            .where('userId')
            .equals(userId)
            .toArray()
            .then(function (customers) {
              if (customers.length) data.tables.customers = customers;
              var custIds = customers.map(function (c) {
                return c.id;
              });
              var custOps = custIds.map(function (cid) {
                return root.db.deliveries
                  .where('customerId')
                  .equals(cid)
                  .toArray()
                  .then(function (rows) {
                    if (rows.length) {
                      data.tables.deliveries = (data.tables.deliveries || []).concat(rows);
                    }
                  });
              });
              return Promise.all(custOps);
            });
        }
        return Promise.resolve();
      })
      .then(function () {
        toast(t('privacy.exported', 'Dados exportados com sucesso.'), 'success');
        return data;
      })
      .catch(function (err) {
        toast(t('privacy.export_error', 'Erro ao exportar dados: ') + (err && err.message), 'error');
        throw err;
      });
  };

  // -----------------------------------------------------------------------
  // Retenção automática de dados antigos
  // -----------------------------------------------------------------------
  /**
   * Remove dados mais antigos que retentionDays de tabelas de log/trilha.
   * Não remove dados fiscais (imutáveis) nem vendas (necessários para impostos).
   */
  Privacy.cleanupOldData = function () {
    if (!root.db) return Promise.resolve();
    var cutoff = new Date(Date.now() - _config.retentionDays * 24 * 60 * 60 * 1000).toISOString();

    var ops = [];
    if (root.db.auditLog) {
      ops.push(root.db.auditLog.where('createdAt').below(cutoff).delete());
    }
    // stockMovements antigos (não críticos)
    if (root.db.stockMovements) {
      ops.push(root.db.stockMovements.where('createdAt').below(cutoff).delete());
    }

    return Promise.all(ops).then(function (deleted) {
      var total = deleted.reduce(function (a, b) {
        return a + b;
      }, 0);
      if (total > 0) {
        toast(t('privacy.cleanup', '{0} registos antigos removidos (retenção de dados).', [total]), 'info');
      }
      return total;
    });
  };

  // -----------------------------------------------------------------------
  // Configurações
  // -----------------------------------------------------------------------
  Privacy.settings = function (opts) {
    if (opts && opts.retentionDays != null) {
      _config.retentionDays = Number(opts.retentionDays);
    }
    if (opts && opts.policyVersion) {
      _config.policyVersion = String(opts.policyVersion);
    }
    return _config;
  };

  root.Privacy = Privacy;
  if (typeof module !== 'undefined' && module.exports) module.exports = Privacy;
})(typeof window !== 'undefined' ? window : globalThis);
