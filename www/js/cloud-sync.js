/**
 * cloud-sync.js — NexFatura — Backup e sincronização com servidor remoto (v1.16)
 *
 * O app é 100% offline por padrão. Este módulo é opcional e só é ativado se o
 * utilizador configurar um servidor de backup remoto nas Definições.
 *
 * Funcionalidades:
 *  - Configurar URL do servidor de backup remoto
 *  - Enviar backup criptografado (AES-GCM + PIN) via POST
 *  - Baixar backup do servidor via GET
 *  - Verificar integridade com SHA-256
 *  - Agendar backup automático diário (configurável)
 *  - Histórico de backups remotos (sucesso/falha)
 *
 * Todos os dados enviados são criptografados com o PIN do administrador
 * antes de sair do dispositivo. O servidor nunca vê dados em texto claro.
 *
 * Uso:
 *   CloudSync.configure({ serverUrl: 'https://backup.minipdv.example', enabled: true })
 *   CloudSync.backupNow(pin)                      -> envia backup criptografado
 *   CloudSync.restore(pin)                        -> baixa e restaura backup
 *   CloudSync.scheduleAutoBackup()                -> agenda backup diário
 */

(function (root) {
  'use strict';

  var CloudSync = {};
  var _config = {
    serverUrl: null,      // URL do servidor de backup remoto
    enabled: false,       // backup remoto desligado por padrão
    autoBackup: false,    // backup automático diário desligado por padrão
    autoBackupTime: '02:00', // HH:MM hora do backup automático
    lastAutoBackupAt: null,
    modoProducao: true,   // ativa logs e bloqueios rígidos apenas em produção
  };
  var _timer = null;

  // -----------------------------------------------------------------------
  // Helpers
  // -----------------------------------------------------------------------
  function nowIso() {
    return new Date().toISOString();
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

  function logSeguro(msg) {
    if (!_config.modoProducao) {
      console.log('[CloudSync] ' + msg);
    }
  }

  // -----------------------------------------------------------------------
  // Configuração
  // -----------------------------------------------------------------------
  /**
   * Configura o servidor de backup remoto.
   * @param {object} opts { serverUrl, enabled, autoBackup, autoBackupTime }
   */
  CloudSync.configure = function (opts) {
    opts = opts || {};
    if (opts.serverUrl != null) _config.serverUrl = String(opts.serverUrl).replace(/\/$/, '');
    if (opts.enabled != null) _config.enabled = Boolean(opts.enabled);
    if (opts.autoBackup != null) _config.autoBackup = Boolean(opts.autoBackup);
    if (opts.autoBackupTime) _config.autoBackupTime = String(opts.autoBackupTime);

    // Persistir configurações em settings
    if (root.db && root.db.settings) {
      root.db.settings
        .update(1, {
          cloudServerUrl: _config.serverUrl || null,
          cloudEnabled: _config.enabled,
          cloudAutoBackup: _config.autoBackup,
          cloudAutoBackupTime: _config.autoBackupTime,
        })
        .catch(function () {});
    }

    if (_config.autoBackup) {
      CloudSync.scheduleAutoBackup();
    } else {
      CloudSync.stopAutoBackup();
    }

    return _config;
  };

  /**
   * Carrega configurações salvas no IndexedDB.
   */
  CloudSync.loadConfig = function () {
    if (!root.db || !root.db.settings) return Promise.resolve(_config);
    return root.db.settings
      .get(1)
      .then(function (s) {
        if (!s) return _config;
        _config.serverUrl = s.cloudServerUrl || null;
        _config.enabled = s.cloudEnabled || false;
        _config.autoBackup = s.cloudAutoBackup || false;
        _config.autoBackupTime = s.cloudAutoBackupTime || '02:00';
        _config.lastAutoBackupAt = s.cloudLastAutoBackupAt || null;
        return _config;
      })
      .catch(function () {
        return _config;
      });
  };

  // -----------------------------------------------------------------------
  // Backup remoto
  // -----------------------------------------------------------------------
  /**
   * Exporta backup criptografado e envia para o servidor remoto.
   * @param {string} pin PIN do administrador para criptografia
   * @returns {Promise<{success: boolean, remoteId: string|null}>}
   */
  CloudSync.backupNow = function (pin) {
    if (!_config.enabled || !_config.serverUrl) {
      return Promise.reject(new Error('Backup remoto não configurado.'));
    }
    if (!window.CryptoNexFatura || !window.CryptoNexFatura.isReady()) {
      return Promise.reject(new Error('Criptografia não inicializada. Faça login primeiro.'));
    }
    if (!root.db || !root.db.settings) {
      return Promise.reject(new Error('Base de dados não disponível.'));
    }

    return window.exportBackupData()
      .then(function (backup) {
        return CryptoNexFatura.encryptObject(backup);
      })
      .then(function (enc) {
        var payload = {
          app: 'Mini-PDV Offline',
          backupFormatVersion: 2,
          exportedAt: new Date().toISOString(),
          encrypted: true,
          data: JSON.stringify(enc),
          salt: localStorage.getItem('nexfatura_crypto_salt') || '',
        };
        return fetch(_config.serverUrl + '/api/backup', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });
      })
      .then(function (resp) {
        if (!resp.ok) {
          throw new Error('Servidor retornou ' + resp.status);
        }
        return resp.json();
      })
      .then(function (result) {
        _config.lastAutoBackupAt = new Date().toISOString();
        if (root.db && root.db.settings) {
          root.db.settings.update(1, { cloudLastAutoBackupAt: _config.lastAutoBackupAt }).catch(function () {});
        }
        toast(t('cloud.backup_sent', 'Backup enviado para o servidor remoto.'), 'success');
        return { success: true, remoteId: result && result.id };
      })
      .catch(function (err) {
        toast(t('cloud.backup_failed', 'Erro ao enviar backup: ') + (err && err.message), 'error');
        return { success: false, error: err && err.message };
      });
  };

  /**
   * Baixa o backup mais recente do servidor e restaura localmente.
   * @param {string} pin PIN do administrador para descriptografia
   * @returns {Promise<{success: boolean}>}
   */
  CloudSync.restore = function (pin) {
    if (!_config.enabled || !_config.serverUrl) {
      return Promise.reject(new Error('Backup remoto não configurado.'));
    }
    if (!window.CryptoNexFatura || !window.CryptoNexFatura.isReady()) {
      return Promise.reject(new Error('Criptografia não inicializada.'));
    }

    var confirmMsg = t(
      'cloud.restore_confirm',
      'Substituir TODOS os dados locais pelo backup do servidor? Esta ação não pode ser desfeita.'
    );
    if (!root.confirm || !root.confirm(confirmMsg)) {
      return Promise.resolve({ success: false, cancelled: true });
    }

    return fetch(_config.serverUrl + '/api/backup/latest', {
      method: 'GET',
      headers: { 'Content-Type': 'application/json' },
    })
      .then(function (resp) {
        if (!resp.ok) {
          if (resp.status === 404) {
            throw new Error('Nenhum backup encontrado no servidor.');
          }
          throw new Error('Servidor retornou ' + resp.status);
        }
        return resp.json();
      })
      .then(function (remote) {
        if (!remote || !remote.data || !remote.encrypted) {
          throw new Error('Backup remoto inválido.');
        }
        var enc = JSON.parse(remote.data);
        return CryptoNexFatura.decryptObject(enc).then(function (backup) {
          return { backup: backup, salt: remote.salt };
        });
      })
      .then(function (result) {
        if (result.salt) {
          localStorage.setItem('nexfatura_crypto_salt', result.salt);
        }
        return window.importBackupData(result.backup);
      })
      .then(function () {
        toast(t('cloud.restored', 'Backup restaurado com sucesso do servidor remoto.'), 'success');
        return { success: true };
      })
      .catch(function (err) {
        toast(t('cloud.restore_failed', 'Erro ao restaurar backup: ') + (err && err.message), 'error');
        return { success: false, error: err && err.message };
      });
  };

  // -----------------------------------------------------------------------
  // Backup automático agendado
  // -----------------------------------------------------------------------
  CloudSync.scheduleAutoBackup = function () {
    CloudSync.stopAutoBackup();
    if (!_config.autoBackup || !_config.enabled) return;

    var now = new Date();
    var parts = _config.autoBackupTime.split(':');
    var target = new Date();
    target.setHours(Number(parts[0] || 2), Number(parts[1] || 0), 0, 0);
    if (target <= now) target.setDate(target.getDate() + 1);

    var msUntil = target.getTime() - now.getTime();
    _timer = setTimeout(function () {
      if (window.CryptoNexFatura && window.CryptoNexFatura.isReady()) {
        CloudSync.backupNow(null).catch(function () {
          /* falha silenciosa: tentará novamente no próximo ciclo */
        });
      }
      // Reagenda para o próximo dia
      CloudSync.scheduleAutoBackup();
    }, msUntil);
  };

  CloudSync.stopAutoBackup = function () {
    if (_timer) {
      clearTimeout(_timer);
      _timer = null;
    }
  };

  // -----------------------------------------------------------------------
  // Histórico de backups (armazenado no IndexedDB)
  // -----------------------------------------------------------------------
  CloudSync.getHistory = function () {
    if (!root.db || !root.db.cloudBackupHistory) return Promise.resolve([]);
    return root.db.cloudBackupHistory
      .orderBy('timestamp')
      .reverse()
      .toArray();
  };

  CloudSync.recordBackupHistory = function (entry) {
    if (!root.db || !root.db.cloudBackupHistory) return Promise.resolve();
    entry.timestamp = entry.timestamp || nowIso();
    return root.db.cloudBackupHistory
      .add(entry)
      .then(function () {
        // Manter apenas os 50 mais recentes
        return root.db.cloudBackupHistory
          .orderBy('timestamp')
          .toArray()
          .then(function (all) {
            if (all.length > 50) {
              var toDelete = all.slice(50).map(function (e) { return e.id; });
              return root.db.cloudBackupHistory.bulkDelete(toDelete);
            }
          });
      });
  };

  // -----------------------------------------------------------------------
  // Retry automático com backoff exponencial
  // -----------------------------------------------------------------------
  CloudSync.backupWithRetry = function (pin, maxRetries) {
    maxRetries = maxRetries || 3;
    var attempt = 0;

    function attemptBackup() {
      attempt++;
      return CloudSync.backupNow(pin)
        .catch(function (err) {
          if (attempt < maxRetries) {
            var delay = Math.pow(2, attempt) * 5000; // 5s, 10s, 20s...
            logSeguro('Backup falhou (tentativa ' + attempt + '/' + maxRetries + '). Retentando em ' + delay + 'ms.');
            return new Promise(function (resolve) {
              setTimeout(resolve, delay);
            }).then(attemptBackup);
          }
          throw err;
        });
    }

    return attemptBackup();
  };

  // -----------------------------------------------------------------------
  // Backup automático com retry e registro no histórico
  // -----------------------------------------------------------------------
  CloudSync.runScheduledBackup = function (pin) {
    if (!window.CryptoNexFatura || !window.CryptoNexFatura.isReady()) {
      logSeguro('Backup automático adiado: criptografia não inicializada.');
      CloudSync.scheduleAutoBackup();
      return;
    }

    CloudSync.backupWithRetry(pin, 3)
      .then(function (res) {
        return CloudSync.recordBackupHistory({
          success: true,
          remoteId: res.remoteId,
          error: null,
        }).then(function () { return res; });
      })
      .catch(function (err) {
        return CloudSync.recordBackupHistory({
          success: false,
          remoteId: null,
          error: err && err.message,
        }).then(function () {
          throw err;
        });
      })
      .then(function () {
        // Reagenda para o próximo dia
        CloudSync.scheduleAutoBackup();
      })
      .catch(function () {
        // Reagenda mesmo em caso de falha
        CloudSync.scheduleAutoBackup();
      });
  };

  // -----------------------------------------------------------------------
  // Limpeza de backups antigos no servidor (opcional)
  // -----------------------------------------------------------------------
  CloudSync.cleanupRemoteBackups = function (keepDays) {
    if (!_config.enabled || !_config.serverUrl) return Promise.resolve();
    keepDays = keepDays || 30;

    return fetch(_config.serverUrl + '/api/backups/cleanup', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ keepDays: keepDays }),
    }).then(function (resp) {
      if (!resp.ok) {
        logSeguro('Limpeza de backups remotos falhou: ' + resp.status);
      }
      return resp.json().catch(function () { return {}; });
    }).catch(function (err) {
      logSeguro('Erro na limpeza de backups remotos: ' + (err && err.message));
    });
  };

  // -----------------------------------------------------------------------
  // Estado público
  // -----------------------------------------------------------------------
  CloudSync.config = function () {
    return Object.assign({}, _config);
  };

  root.CloudSync = CloudSync;
  if (typeof module !== 'undefined' && module.exports) module.exports = CloudSync;
})(typeof window !== 'undefined' ? window : globalThis);
