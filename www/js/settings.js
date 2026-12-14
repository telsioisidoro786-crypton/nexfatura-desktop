/**
 * settings.js — Mini-PDV Offline
 * Definições: dados da empresa (nome + logótipo, usados no recibo) e
 * gestão de impressoras térmicas (emparelhamento Bluetooth / USB).
 */
(function (window) {
  'use strict';

  var Settings = {};
  var els = {};
  var currentSettings = null;
  var allPrinters = [];
  var pendingLogoDataUrl = undefined; // undefined = sem alteração; null = remover

  Settings.init = function () {
    cacheEls();
    bindEvents();
    // Retornar promise do refresh para que boot() possa aguardar
    return refresh().catch(function (err) {
      console.error('[Settings] Erro no init/refresh:', err);
      App.toast(App.t('settings.load_error'), 'error');
    });
  };

  Settings.onShow = function () {
    console.log('[Settings] onShow() chamado');
    refresh().catch(function (err) {
      console.error('[Settings] ERRO no onShow():', err);
    });
  };

  function cacheEls() {
    els.form = document.getElementById('settings-company-form');
    els.nameInput = document.getElementById('settings-company-name');
    els.nifInput = document.getElementById('settings-company-nif');
    els.addressInput = document.getElementById('settings-company-address');
    els.phoneInput = document.getElementById('settings-company-phone');
    els.controlUrlInput = document.getElementById('settings-control-url');
    els.multicaixaEntityInput = document.getElementById('settings-multicaixa-entity');
    els.footerInput = document.getElementById('settings-receipt-footer');
    els.logoInput = document.getElementById('settings-logo-input');
    els.logoPreviewWrap = document.getElementById('settings-logo-preview-wrap');
    els.logoPreview = document.getElementById('settings-logo-preview');
    els.logoRemoveBtn = document.getElementById('settings-logo-remove-btn');
    els.logoPlaceholder = document.getElementById('settings-logo-placeholder');

    els.expressInput = document.getElementById('settings-payment-express');
    els.ibanInput = document.getElementById('settings-payment-iban');
    els.bankNameInput = document.getElementById('settings-payment-bank-name');
    els.accountHolderInput = document.getElementById('settings-payment-account-holder');

    els.paperWidthRadios = document.querySelectorAll('input[name="settings-paper-width"]');

    els.saveBtn = document.getElementById('settings-save-btn');

    els.printersList = document.getElementById('settings-printers-list');
    els.printersEmpty = document.getElementById('settings-printers-empty');
    els.addPrinterBtn = document.getElementById('settings-add-printer-btn');

    els.exportBackupBtn = document.getElementById('settings-export-backup-btn');
    els.importBackupBtn = document.getElementById('settings-import-backup-btn');
    els.importBackupInput = document.getElementById('settings-import-backup-input');
    els.updateCheckBtn = document.getElementById('settings-check-updates-btn');
    els.autoUpdateToggle = document.getElementById('settings-auto-update-toggle');

    // v1.7 — diagnóstico
    els.errorLogStatus = document.getElementById('settings-errorlog-status');
    els.exportErrorLogBtn = document.getElementById('settings-export-errorlog-btn');
    els.clearErrorLogBtn = document.getElementById('settings-clear-errorlog-btn');

    // v3 — backup automático diário
    els.autoBackupToggle = document.getElementById('settings-auto-backup-toggle');
    els.lowStockDefaultInput = document.getElementById('settings-low-stock-default');
    els.autoBackupStatus = document.getElementById('settings-auto-backup-status');
    els.resetPinBtn = document.getElementById('settings-reset-pin-btn');
    els.recoveryKeyBtn = document.getElementById('settings-recovery-key-btn');
    els.backupShareStatus = document.getElementById('settings-backup-share-status'); // v1.4.1

    // v1.11 — toggle de tema
    els.themeModeRadios = document.querySelectorAll('input[name="settings-theme-mode"]');

    // v1.11 — toggle de idioma
    els.languageRadios = document.querySelectorAll('input[name="settings-language"]');

    // v1.12 — branch/store selector
    els.branchSelect = document.getElementById('settings-branch-select');

    // v1.11 — kiosk mode
    els.kioskToggle = document.getElementById('settings-kiosk-toggle');
    els.kioskStatus = document.getElementById('settings-kiosk-status');

    els.addModal = document.getElementById('printer-add-modal');
    els.addModalCloseBtn = document.getElementById('printer-add-modal-close-btn');
    els.chooseStep = document.getElementById('printer-add-choose-step');
    els.chooseBluetoothBtn = document.getElementById('printer-add-choose-bluetooth');
    els.chooseUsbBtn = document.getElementById('printer-add-choose-usb');
    els.chooseEscposBtn = document.getElementById('printer-add-choose-escpos');
    els.scanningStep = document.getElementById('printer-add-scanning-step');
    els.devicesStep = document.getElementById('printer-add-devices-step');
    els.devicesList = document.getElementById('printer-add-devices-list');
    els.nameStep = document.getElementById('printer-add-name-step');
    els.nameInput2 = document.getElementById('printer-add-name-input');
    els.nameConfirmBtn = document.getElementById('printer-add-name-confirm-btn');
  }

  function bindEvents() {
    if (els.form) els.form.addEventListener('submit', onSaveCompany);
    if (els.logoInput) els.logoInput.addEventListener('change', onLogoSelected);
    if (els.logoRemoveBtn)
      els.logoRemoveBtn.addEventListener('click', function () {
        pendingLogoDataUrl = null;
        renderLogoPreview(null);
      });

    if (els.addPrinterBtn) els.addPrinterBtn.addEventListener('click', openAddPrinterModal);
    if (els.addModalCloseBtn) els.addModalCloseBtn.addEventListener('click', closeAddPrinterModal);
    if (els.addModal)
      els.addModal.addEventListener('click', function (e) {
        if (e.target === els.addModal) closeAddPrinterModal();
      });
    if (els.chooseBluetoothBtn)
      els.chooseBluetoothBtn.addEventListener('click', function () {
        startScan('bluetooth');
      });
    if (els.chooseUsbBtn)
      els.chooseUsbBtn.addEventListener('click', function () {
        startScan('usb');
      });
    if (els.chooseEscposBtn)
      els.chooseEscposBtn.addEventListener('click', function () {
        startScan('escpos');
      });
    if (els.nameConfirmBtn) els.nameConfirmBtn.addEventListener('click', confirmAddPrinter);

    if (els.exportBackupBtn) els.exportBackupBtn.addEventListener('click', onExportBackup);
    if (els.importBackupBtn)
      els.importBackupBtn.addEventListener('click', function () {
        els.importBackupInput.click();
      });
    if (els.importBackupInput)
      els.importBackupInput.addEventListener('change', onImportBackupFileSelected);

    // v1.18 — sincronização de empresa (mesma licença) entre APK e desktop.
    els.syncNowBtn = document.getElementById('settings-sync-now-btn');
    els.syncStatus = document.getElementById('settings-sync-status');
    els.syncExportUsb = document.getElementById('settings-sync-export-usb-btn');
    els.syncImportUsb = document.getElementById('settings-sync-import-usb-btn');
    els.syncUsbInput = document.getElementById('settings-sync-usb-input');
    if (els.syncNowBtn) els.syncNowBtn.addEventListener('click', onSyncNow);
    if (els.syncExportUsb) els.syncExportUsb.addEventListener('click', onSyncExportUsb);
    if (els.syncImportUsb)
      els.syncImportUsb.addEventListener('click', function () {
        els.syncUsbInput.click();
      });
    if (els.syncUsbInput)
      els.syncUsbInput.addEventListener('change', onSyncImportUsb);

    if (els.updateCheckBtn)
      els.updateCheckBtn.addEventListener('click', function () {
        // v1.21.3 — no desktop a atualização é do próprio .exe (GitHub Releases),
        // não o OTA de APK. No telemóvel continua a ser App.checkForUpdates().
        if (window.Desktop && typeof window.Desktop.verificarAtualizacoes === 'function') {
          window.Desktop.verificarAtualizacoes()
            .then(function (r) {
              if (!r || !r.ok) {
                App.toast('Não foi possível verificar atualizações: ' + (r && r.erro ? r.erro : 'erro desconhecido'), 'error');
                return;
              }
              if (r.atualizacao) {
                App.toast('Nova versão disponível (' + r.versao + '). Vai ser descarregada.', 'info');
                if (window.Desktop && window.Desktop.descarregarAtualizacao) {
                  window.Desktop.descarregarAtualizacao().catch(function (e) {
                    App.toast('Falha ao descarregar: ' + (e && e.message ? e.message : 'erro'), 'error');
                  });
                }
              } else {
                App.toast('Está na versão mais recente.', 'success');
              }
            })
            .catch(function (e) {
              App.toast('Não foi possível verificar atualizações: ' + (e && e.message ? e.message : e), 'error');
            });
          return;
        }
        App.checkForUpdates(true).catch(function () {});
      });
    if (els.autoUpdateToggle)
      els.autoUpdateToggle.addEventListener('change', function () {
        App.setAutoUpdateCheck(els.autoUpdateToggle.checked);
        App.toast(
          App.t(
            els.autoUpdateToggle.checked
              ? 'settings.updates.auto.enabled'
              : 'settings.updates.auto.disabled'
          ),
          'info'
        );
      });

    // v1.11 — PIN Recovery (só admin)
    if (els.resetPinBtn) els.resetPinBtn.addEventListener('click', showPinRecoveryModal);
    if (els.recoveryKeyBtn) els.recoveryKeyBtn.addEventListener('click', showRecoveryKeyModal);

    // v1.7 — diagnóstico: exportar/limpar log de erros
    if (els.exportErrorLogBtn) {
      els.exportErrorLogBtn.addEventListener('click', onExportErrorLog);
    }
    if (els.clearErrorLogBtn) {
      els.clearErrorLogBtn.addEventListener('click', function () {
        App.confirm(App.t('settings.diagnostics.clear.confirm'), {
          dangerous: true,
          confirmText: 'Limpar',
        }).then(function (ok) {
          if (!ok) return;
          App.clearErrorLog();
          renderErrorLogStatus();
          App.toast(App.t('settings.diagnostics.cleared'), 'info');
        });
      });
    }

    // v3 — backup automático diário
    if (els.autoBackupToggle) {
      els.autoBackupToggle.addEventListener('change', function () {
        window.db.settings
          .update(1, { autoBackupEnabled: els.autoBackupToggle.checked })
          .then(function () {
            App.toast(
              App.t(els.autoBackupToggle.checked ? 'backup.auto.enabled' : 'backup.auto.disabled'),
              'info'
            );
          })
          .catch(function (err) {
            console.error(err);
          });
      });
    }

    // v1.11 — toggle de tema (light/dark/system)
    els.themeModeRadios.forEach(function (radio) {
      radio.addEventListener('change', function () {
        var mode = radio.value;
        window.db.settings
          .update(1, { themeMode: mode })
          .then(function () {
            Settings.applyTheme(mode);
            App.toast(
              App.tf(
                'settings.theme.changed',
                mode === 'light'
                  ? App.t('settings.theme.light')
                  : mode === 'dark'
                    ? App.t('settings.theme.dark')
                    : App.t('settings.theme.system')
              ),
              'info'
            );
          })
          .catch(function (err) {
            console.error(err);
          });
      });
    });

    // v1.11 — toggle de idioma (pt-AO / en)
    els.languageRadios.forEach(function (radio) {
      radio.addEventListener('change', function () {
        var lang = radio.value;
        window.db.settings
          .update(1, { language: lang })
          .then(function () {
            if (window.i18n) {
              window.i18n.setLanguage(lang);
            }
            App.toast(App.t('settings.language.changed'), 'info');
            setTimeout(function () {
              window.location.reload();
            }, 800);
          })
          .catch(function (err) {
            console.error(err);
          });
      });
    });

    // v1.12 — branch/store selector
    if (els.branchSelect) {
      els.branchSelect.addEventListener('change', function () {
        var branchId = els.branchSelect.value;
        window.db.settings
          .update(1, { branchId: branchId === '' ? null : branchId })
          .then(function () {
            App.toast(
              App.t('settings.branch_changed').replace('{0}', branchId || 'padrão'),
              'success'
            );
          })
          .catch(function (err) {
            console.error(err);
            App.toast(App.t('settings.branch_error'), 'error');
          });
      });
    }

    // v1.11 — kiosk mode
    if (els.kioskToggle) {
      els.kioskToggle.addEventListener('change', function () {
        window.db.settings
          .update(1, { kioskMode: els.kioskToggle.checked })
          .then(function () {
            var enabled = els.kioskToggle.checked;
            if (enabled) {
              App.toast(App.t('settings.kiosk_enabled'), 'success');
              activateKioskMode();
            } else {
              App.toast(App.t('settings.kiosk_disabled'), 'success');
              deactivateKioskMode();
            }
          })
          .catch(function (err) {
            console.error(err);
            App.toast(App.t('settings.kiosk_error'), 'error');
            // revert toggle
            els.kioskToggle.checked = !els.kioskToggle.checked;
          });
      });
    }
  }

  // -----------------------------------------------------------------------
  // Dados da Empresa
  // -----------------------------------------------------------------------
  function refresh() {
    return Promise.all([window.getSettings(), window.db.printers.toArray()]).then(
      function (results) {
        currentSettings = results[0];
        allPrinters = results[1];
        pendingLogoDataUrl = undefined;

        els.nameInput.value = currentSettings.companyName || '';
        els.nifInput.value = currentSettings.companyNIF || '';
        els.addressInput.value = currentSettings.companyAddress || '';
        els.phoneInput.value = currentSettings.companyPhone || '';
        if (els.controlUrlInput && window.Activation) {
          els.controlUrlInput.value = window.Activation.endpoint();
        }
        if (els.multicaixaEntityInput) {
          els.multicaixaEntityInput.value = currentSettings.multicaixaEntity || '12345';
        }
        els.footerInput.value = currentSettings.receiptFooter || '';
        renderLogoPreview(currentSettings.companyLogo || null);

        els.expressInput.value = currentSettings.paymentExpressNumber || '';
        els.ibanInput.value = currentSettings.paymentIBAN || '';
        els.bankNameInput.value = currentSettings.paymentBankName || '';
        els.accountHolderInput.value = currentSettings.paymentAccountHolder || '';

        var paperWidth = currentSettings.paperWidth || '58';
        els.paperWidthRadios.forEach(function (r) {
          r.checked = r.value === paperWidth;
        });
        els.autoUpdateToggle.checked = App.getAutoUpdateCheck();
        var versionEl = document.getElementById('settings-current-version');
        if (versionEl) versionEl.textContent = App.updateConfig.version;

        // v3 — estado do backup automático
        if (els.autoBackupToggle) {
          els.autoBackupToggle.checked = !!currentSettings.autoBackupEnabled;
          renderAutoBackupStatus(currentSettings.lastAutoBackupAt);
          renderBackupShareStatus(currentSettings.lastBackupSharedAt); // v1.4.1
        }

        // v1.14 — limiar padrão de stock baixo (0 = alertas desligados)
        if (els.lowStockDefaultInput) {
          els.lowStockDefaultInput.value =
            currentSettings.lowStockDefault != null ? String(currentSettings.lowStockDefault) : '5';
        }

        // v1.11 — estado do toggle de tema
        var themeMode = currentSettings.themeMode || 'system';
        els.themeModeRadios.forEach(function (r) {
          r.checked = r.value === themeMode;
        });

        // v1.11 — estado do toggle de idioma
        var language = currentSettings.language || 'pt-AO';
        els.languageRadios.forEach(function (r) {
          r.checked = r.value === language;
        });

        renderErrorLogStatus(); // v1.7

        // v1.12 — branch/store selector
        if (els.branchSelect) {
          var currentBranch = currentSettings.branchId || '';
          var safeBranch = App.escapeHtml(currentBranch);
          els.branchSelect.innerHTML =
            `` +
            `<option value=""${safeBranch === '' ? ' selected' : ''}>Loja padrão</option>` +
            `<option value="loja1"${safeBranch === 'loja1' ? ' selected' : ''}>Loja 1</option>` +
            `<option value="loja2"${safeBranch === 'loja2' ? ' selected' : ''}>Loja 2</option>` +
            `<option value="central"${
              safeBranch === 'central' ? ' selected' : ''
            }>Central</option>`;
        }

        renderPrintersList();
      }
    );
  }

  /** v3 — mostra quando correu o último backup automático. */
  function renderAutoBackupStatus(lastAt) {
    if (!els.autoBackupStatus) return;
    els.autoBackupStatus.style.color = '';
    if (!lastAt) {
      els.autoBackupStatus.textContent = 'Ainda não foi efetuado nenhum backup automático.';
    } else {
      var next = new Date(new Date(lastAt).getTime() + 24 * 60 * 60 * 1000);
      els.autoBackupStatus.textContent = `Último: ${App.formatDateTime(
        lastAt
      )} · Próximo: ${App.formatDateTime(next.toISOString())}`;
    }
  }

  /**
   * v1.4.1 — Estado do último backup enviado para FORA do telefone
   * (partilha por WhatsApp/e-mail/etc. via «Exportar Backup»).
   * O backup automático fica só no aparelho; se este se perder,
   * apenas os ficheiros partilhados servem de recuperação.
   * Aviso em vermelho quando nunca foi enviado ou já passaram 7+ dias.
   */
  var BACKUP_SHARE_WARN_MS = 7 * 24 * 60 * 60 * 1000;

  function renderBackupShareStatus(sharedAt) {
    if (!els.backupShareStatus) return;
    if (!sharedAt) {
      els.backupShareStatus.textContent =
        'Aviso: ainda não enviou nenhum backup para fora do telefone.';
      els.backupShareStatus.style.color = 'var(--color-danger)';
      return;
    }
    var days = Math.floor((Date.now() - new Date(sharedAt).getTime()) / (24 * 60 * 60 * 1000));
    if (days >= 7) {
      els.backupShareStatus.textContent = `Aviso: há ${days} dias que não envia um backup para fora do telefone.`;
      els.backupShareStatus.style.color = 'var(--color-danger)';
    } else {
      els.backupShareStatus.textContent = `Último envio para fora do telefone: ${App.formatDateTime(sharedAt)}.`;
      els.backupShareStatus.style.color = '';
    }
  }

  /**
   * v3 — Backup automático diário. Chamado pelo app.js alguns segundos após
   * o arranque. Grava um JSON completo da base de dados em
   * <armazenamento-da-app>/backups/ sem abrir a folha de partilha.
   * Devolve Promise<boolean> — true se gravou, false se não era necessário.
   * v1.11 — Após gravar, remove backups automáticos com mais de 7 dias.
   */
  Settings.runAutoBackupIfNeeded = function () {
    return window.getSettings().then(function (s) {
      if (!s.autoBackupEnabled) return false;
      var last = s.lastAutoBackupAt ? new Date(s.lastAutoBackupAt).getTime() : 0;
      if (Date.now() - last < 24 * 60 * 60 * 1000) return false;

      var doExport = function () {
        if (s.autoBackupEncrypted && window.CryptoNexFatura && window.CryptoNexFatura.isReady()) {
          // Backup automático CRIPTOGRAFADO com AES-GCM + PIN
          return window
            .exportBackupData()
            .then(function (backup) {
              return CryptoNexFatura.encryptObject(backup);
            })
            .then(function (enc) {
              return {
                app: 'Mini-PDV Offline',
                backupFormatVersion: 2,
                exportedAt: new Date().toISOString(),
                encrypted: true,
                data: JSON.stringify(enc),
                salt: localStorage.getItem('nexfatura_crypto_salt') || '',
              };
            })
            .then(function (encBackup) {
              var json = JSON.stringify(encBackup, null, 2);
              var filename = `nexfatura-auto-enc-${App.localDateStamp()}.json`;
              return App.saveFileSilent('backups', filename, json, 'application/json');
            });
        } else {
          // Backup automático normal (sem criptografia)
          return window
            .exportBackupWithChecksum()
            .then(function (backup) {
              var json = JSON.stringify(backup);
              var filename = `nexfatura-auto-${App.localDateStamp()}.json`;
              return App.saveFileSilent('backups', filename, json, 'application/json');
            });
        }
      };

      return doExport()
        .then(function () {
          var atIso = new Date().toISOString();
          return window.db.settings
            .update(1, { lastAutoBackupAt: atIso })
            .then(function () {
              if (s.autoBackupEncrypted) {
                App.toast(App.t('backup.auto.encrypted_executed'), 'info');
              } else {
                App.toast(App.t('backup.auto.executed'), 'info');
              }
              renderAutoBackupStatus(atIso);
              // v1.11 — Rotacao: limpar backups automaticos com mais de 7 dias
              return Settings.cleanupOldAutoBackups();
            })
            .then(function () {
              return true;
            });
        })
        .catch(function (err) {
          // v7 — falha REAL de escrita (armazenamento cheio, permissões…):
          // NÃO atualiza o carimbo — volta a tentar no próximo arranque — e
          // avisa em vez de fingir que gravou («Último: hoje» mentia).
          console.error('Backup automático falhou:', err);
          if (els.autoBackupStatus) {
            els.autoBackupStatus.textContent = `Falhou o backup automático (${
              err && err.message ? err.message : 'erro'
            }). Será tentado novamente no próximo arranque.`;
            els.autoBackupStatus.style.color = 'var(--color-danger)';
          }
          App.toast(App.t('backup.auto.failed'), 'error');
          throw err; // propaga para o registo no arranque (app.js)
        });
    });
  };

  /** v1.11 — Remove backups automaticos com mais de 7 dias para poupar armazenamento. */
  Settings.cleanupOldAutoBackups = function () {
    // so funciona no Cordova (precisa de File API)
    if (!window.cordova || !window.resolveLocalFileSystemURL) return Promise.resolve();
    return new Promise(function (resolve) {
      window.resolveLocalFileSystemURL(
        `${cordova.file.externalDataDirectory}backups/`,
        function (dirEntry) {
          var reader = dirEntry.createReader();
          var sevenDaysAgo = Date.now() - 7 * 24 * 60 * 60 * 1000;
          reader.readEntries(
            function (entries) {
              var toDelete = entries.filter(function (e) {
                // So apagar ficheiros auto (nexfatura-auto-YYYY-MM-DD.json)
                if (!e.name || !e.name.startsWith('nexfatura-auto-')) return false;
                // Extrair data do nome: nexfatura-auto-YYYY-MM-DD.json
                var match = e.name.match(/nexfatura-auto-(\d{4})-(\d{2})-(\d{2})\.json/);
                if (!match) return false;
                var fileDate = new Date(
                  parseInt(match[1]),
                  parseInt(match[2]) - 1,
                  parseInt(match[3])
                );
                return fileDate.getTime() < sevenDaysAgo;
              });
              if (toDelete.length === 0) {
                resolve();
                return;
              }
              var deleted = 0;
              toDelete.forEach(function (f) {
                f.remove(
                  function () {
                    deleted++;
                    if (deleted >= toDelete.length) resolve();
                  },
                  function () {
                    deleted++;
                    if (deleted >= toDelete.length) resolve();
                  }
                );
              });
            },
            function () {
              resolve();
            }
          );
        },
        function () {
          resolve();
        } // pasta nao existe, ok
      );
    });
  };

  function renderLogoPreview(dataUrl) {
    if (dataUrl) {
      els.logoPreview.src = dataUrl;
      els.logoPreviewWrap.classList.remove('hidden');
      els.logoPlaceholder.classList.add('hidden');
    } else {
      els.logoPreviewWrap.classList.add('hidden');
      els.logoPlaceholder.classList.remove('hidden');
    }
  }

  function onLogoSelected(e) {
    var file = e.target.files && e.target.files[0];
    e.target.value = '';
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      App.toast(App.t('settings.logo.invalid_file'), 'error');
      return;
    }

    var reader = new FileReader();
    reader.onload = function () {
      var img = new Image();
      img.onload = function () {
        // Redimensiona para no máx. 300x300 (mantendo proporção) para manter
        // a base de dados local leve.
        var maxSize = 300;
        var scale = Math.min(1, maxSize / Math.max(img.width, img.height));
        var w = Math.round(img.width * scale);
        var h = Math.round(img.height * scale);
        var canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        var ctx = canvas.getContext('2d');
        ctx.fillStyle = '#fff';
        ctx.fillRect(0, 0, w, h);
        ctx.drawImage(img, 0, 0, w, h);
        pendingLogoDataUrl = canvas.toDataURL('image/png');
        renderLogoPreview(pendingLogoDataUrl);
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  }

  function onSaveCompany(e) {
    e.preventDefault();
    var paperWidth = '58';
    els.paperWidthRadios.forEach(function (r) {
      if (r.checked) paperWidth = r.value;
    });

    var payload = {
      companyName: els.nameInput.value.trim() || 'Mini-PDV',
      companyNIF: els.nifInput.value.trim(),
      companyAddress: els.addressInput.value.trim(),
      companyPhone: els.phoneInput.value.trim(),
      controlUrl: els.controlUrlInput ? els.controlUrlInput.value.trim() : '',
      multicaixaEntity: els.multicaixaEntityInput
        ? els.multicaixaEntityInput.value.replace(/\D/g, '').slice(0, 5) || '12345'
        : '12345',
      receiptFooter:
        els.footerInput.value.trim() || 'Obrigado pela preferência! Guarde este talão.',
      paymentExpressNumber: els.expressInput.value.trim(),
      paymentIBAN: els.ibanInput.value.trim(),
      paymentBankName: els.bankNameInput.value.trim(),
      paymentAccountHolder: els.accountHolderInput.value.trim(),
      paperWidth: paperWidth,
      lowStockDefault: els.lowStockDefaultInput
        ? Math.max(0, parseInt(els.lowStockDefaultInput.value, 10) || 0)
        : currentSettings && currentSettings.lowStockDefault != null
          ? currentSettings.lowStockDefault
          : 5,
    };
    if (pendingLogoDataUrl !== undefined) {
      payload.companyLogo = pendingLogoDataUrl; // pode ser uma dataURL nova ou null (remover)
    }
    // v1.18 — endereço do servidor de licenças/telemetria.
    if (payload.controlUrl && window.Activation) {
      window.Activation.setEndpoint(payload.controlUrl);
    }
    delete payload.controlUrl; // não é campo da BD; fica no localStorage
    window.db.settings
      .update(1, payload)
      .then(function () {
        App.toast(App.t('settings.saved'), 'success');
        pendingLogoDataUrl = undefined;
        refresh();
      })
      .catch(function (err) {
        console.error(err);
        App.toast(App.t('settings.error'), 'error');
      });
  }

  // -----------------------------------------------------------------------
  // v1.7 — Diagnóstico: log de erros persistente
  // -----------------------------------------------------------------------
  function renderErrorLogStatus() {
    if (!els.errorLogStatus) return;
    var entries = App.getErrorLog();
    if (entries.length === 0) {
      els.errorLogStatus.textContent =
        'Sem erros registados. O registo guarda os últimos problemas para apoio técnico.';
      return;
    }
    var total = entries.reduce(function (sum, e) {
      return sum + (e.count || 1);
    }, 0);
    var lastAt = entries[entries.length - 1] && entries[entries.length - 1].at;
    els.errorLogStatus.textContent = `${entries.length} ocorrência(s) no registo (${
      total
    } evento(s)). Última: ${lastAt ? App.formatDateTime(lastAt) : '?'}.`;
  }

  function onExportErrorLog() {
    var entries = App.getErrorLog();
    if (entries.length === 0) {
      App.toast(App.t('settings.diagnostics.no_errors'), 'info');
      return;
    }
    var report = entries
      .map(function (e) {
        var head = `[${e.at}] ${e.kind || '?'}${e.count > 1 ? ` x${e.count}` : ''} · v${
          e.version || '?'
        } · vista: ${e.view || '?'} · utilizador: ${e.user || '-'}`;
        var detail = e.detail
          ? `\n${String(e.detail)
              .split('\n')
              .map(function (l) {
                return `    ${l}`;
              })
              .join('\n')}`
          : '';
        return `${head}\n  ${e.message}${detail}`;
      })
      .join('\n\n');
    var filename = `nexfatura-erros-${App.localDateStamp()}.txt`;
    App.saveOrShareFile(filename, report, 'text/plain', 'Registo de erros NexFatura')
      .then(function () {
        App.toast(App.t('settings.diagnostics.exported'), 'success');
      })
      .catch(function (err) {
        console.error(err);
        App.toast(App.t('settings.diagnostics.export_error'), 'error');
      });
  }

  // -----------------------------------------------------------------------
  // Impressoras
  // -----------------------------------------------------------------------
  function renderPrintersList() {
    els.printersList.innerHTML = '';
    els.printersEmpty.classList.toggle('hidden', allPrinters.length !== 0);

    allPrinters.forEach(function (p) {
      var row = document.createElement('div');
      row.className = 'printer-row';
      var typeLabel = p.type === 'bluetooth' ? 'Bluetooth' : 'USB';
      row.innerHTML =
        `<div class="printer-row-main">` +
        `<div class="printer-row-name">${escapeHtml(
          p.name
        )}${p.isDefault ? ' <span class="tag-default">Padrão</span>' : ''}</div>` +
        `<div class="printer-row-meta"><span class="tag-conn tag-conn-${p.type}">${typeLabel}</span></div>` +
        `</div>` +
        `<div class="printer-row-actions">` +
        `<button type="button" class="btn btn-outline btn-sm" data-action="test">Testar</button>${
          p.isDefault
            ? ''
            : '<button type="button" class="btn btn-ghost btn-sm" data-action="default">Padrão</button>'
        }<button type="button" class="qty-remove" data-action="remove" aria-label="Remover"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg></button>` +
        `</div>`;

      row.querySelector('[data-action="test"]').addEventListener('click', function () {
        testPrint(p);
      });
      var defaultBtn = row.querySelector('[data-action="default"]');
      if (defaultBtn)
        defaultBtn.addEventListener('click', function () {
          setDefaultPrinter(p);
        });
      row.querySelector('[data-action="remove"]').addEventListener('click', function () {
        removePrinter(p);
      });

      els.printersList.appendChild(row);
    });
  }

  var escapeHtml = window.App.escapeHtml; // centralizado em app.js

  function testPrint(printer) {
    App.toast(App.t('settings.printer.testing'), 'info');
    var sample =
      `====================\n` +
      `   TESTE DE IMPRESSÃO\n` +
      `====================\n${currentSettings.companyName || 'Mini-PDV'}\n` +
      `Impressora: ${printer.name}\n${new Date().toLocaleString('pt-PT')}\n` +
      `====================\n`;
    window.Printer.print(printer, sample, {
      logoDataUrl: currentSettings.companyLogo,
      paperWidth: currentSettings.paperWidth,
    })
      .then(function () {
        App.toast(App.t('settings.printer.sent'), 'success');
      })
      .catch(function (err) {
        console.error(err);
        App.toast(App.tf('settings.printer.fail', describePrinterError(err)), 'error');
      });
  }

  function setDefaultPrinter(printer) {
    var updates = allPrinters.map(function (p) {
      return window.db.printers.update(p.id, { isDefault: p.id === printer.id });
    });
    Promise.all(updates)
      .then(function () {
        return window.db.settings.update(1, { defaultPrinterId: printer.id });
      })
      .then(function () {
        App.toast(App.t('settings.printer.default_set'), 'success');
        refresh();
      });
  }

  function removePrinter(printer) {
    App.confirm(App.tf('settings.printer.remove.confirm', printer.name), {
      dangerous: true,
      confirmText: 'Remover',
    })
      .then(function (ok) {
        if (!ok) return;
        return window.db.printers.delete(printer.id).then(function () {
          if (currentSettings.defaultPrinterId === printer.id) {
            return window.db.settings.update(1, { defaultPrinterId: null });
          }
        });
      })
      .then(function () {
        refresh();
      })
      .catch(function (err) {
        console.error(err);
        App.toast(App.t('settings.printer.remove_error'), 'error');
      });
  }

  function describePrinterError(err) {
    // v1.7 — delega no tradutor completo do Printer (watchdogs de
    // ligação/escrita e falha pós-retry), mantendo o fallback local.
    if (window.Printer && window.Printer.describeError) return window.Printer.describeError(err);
    var msg = (err && err.message) || String(err);
    if (msg.indexOf('BT_PERM_DENIED') !== -1)
      return 'Permissão de Bluetooth negada. Autorize "Dispositivos próximos" para a aplicação nas definições do Android.';
    if (msg.indexOf('NO_BLUETOOTH_API') !== -1) return 'Bluetooth indisponível neste dispositivo.';
    if (msg.indexOf('NO_USB_API') !== -1)
      return 'Impressão USB direta não suportada no aplicativo. Use uma impressora Bluetooth ou "Impressão do sistema".';
    return msg;
  }

  // -----------------------------------------------------------------------
  // Modal: adicionar impressora
  // -----------------------------------------------------------------------
  var pendingDevice = null;

  function openAddPrinterModal() {
    showStep('choose');
    els.addModal.classList.remove('hidden');
    requestAnimationFrame(function () {
      els.addModal.classList.add('modal-visible');
    });
  }

  function closeAddPrinterModal() {
    els.addModal.classList.remove('modal-visible');
    setTimeout(function () {
      els.addModal.classList.add('hidden');
    }, 200);
    pendingDevice = null;
  }

  function showStep(step) {
    els.chooseStep.classList.toggle('hidden', step !== 'choose');
    els.scanningStep.classList.toggle('hidden', step !== 'scanning');
    els.devicesStep.classList.toggle('hidden', step !== 'devices');
    els.nameStep.classList.toggle('hidden', step !== 'name');
  }

  function startScan(type) {
    showStep('scanning');
    // v1.16.1 — impressoras térmicas ESC/POS são descobertas via plugin
    // BTPrinter (conexão por nome), não pelo socket SPP genérico.
    var scanFn;
    if (type === 'escpos') {
      if (!window.EscposPrinter || !window.EscposPrinter.isAvailable()) {
        App.toast('Plugin de impressora térmica não disponível neste dispositivo.', 'error');
        showStep('choose');
        return;
      }
      scanFn = window.EscposPrinter.list;
    } else {
      scanFn = type === 'bluetooth' ? window.Printer.scanBluetooth : window.Printer.scanUsb;
    }
    scanFn()
      .then(function (devices) {
        if (!devices || devices.length === 0) {
          App.toast(
            type === 'bluetooth'
              ? App.t('settings.printer.no_bluetooth')
              : App.t('settings.printer.no_usb'),
            'error'
          );
          showStep('choose');
          return;
        }
        renderDevicesList(devices, type);
        showStep('devices');
      })
      .catch(function (err) {
        console.error(err);
        App.toast(describePrinterError(err), 'error');
        showStep('choose');
      });
  }

  function renderDevicesList(devices, type) {
    els.devicesList.innerHTML = '';
    devices.forEach(function (d) {
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'device-pick-row';
      btn.innerHTML = `<span>${escapeHtml(d.name)}</span><span class="device-pick-arrow">›</span>`;
      btn.addEventListener('click', function () {
        pendingDevice = d;
        pendingDevice.type = type;
        els.nameInput2.value = d.name;
        showStep('name');
      });
      els.devicesList.appendChild(btn);
    });
  }

  function confirmAddPrinter() {
    if (!pendingDevice) return;
    var name = els.nameInput2.value.trim() || pendingDevice.name;
    window.db.printers
      .add({
        name: name,
        type: pendingDevice.type,
        identifier: pendingDevice.identifier,
        transport: pendingDevice.transport || null,
        isDefault: allPrinters.length === 0, // primeira impressora torna-se padrão automaticamente
        addedAt: new Date().toISOString(),
      })
      .then(function (id) {
        if (allPrinters.length === 0) {
          return window.db.settings.update(1, { defaultPrinterId: id });
        }
      })
      .then(function () {
        App.toast(App.t('settings.printer.added'), 'success');
        closeAddPrinterModal();
        refresh();
      })
      .catch(function (err) {
        console.error(err);
        App.toast(App.t('settings.printer.save_error'), 'error');
      });
  }

  // -----------------------------------------------------------------------
  // Cópia de Segurança (Backup / Restauro)
  // A gravação/partilha do ficheiro é feita pelo helper partilhado
  // App.saveOrShareFile (ver app.js), que trata da diferença entre correr
  // num browser normal e correr dentro do .apk empacotado com Cordova.
  // -----------------------------------------------------------------------
  function onExportBackup() {
    // Modal para escolher tipo de backup: normal ou criptografado
    var overlay = document.createElement('div');
    overlay.className = 'modal-overlay';
    overlay.innerHTML =
      '<div class="modal-box">' +
      '<div class="modal-box-header"><h2 data-i18n="backup.export.title">Exportar Backup</h2>' +
      '<button type="button" class="icon-btn" data-action="close" aria-label="Fechar">' +
      '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>' +
      '</button></div>' +
      '<p class="card-subtitle" data-i18n="backup.export.desc">Escolha o tipo de backup. O criptografado requer o PIN do administrador para importar.</p>' +
      '<div class="button-pair" style="flex-direction:column;gap:8px;">' +
      '<button type="button" class="btn btn-primary btn-block" data-action="normal">' +
      '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="margin-right:8px;"><path d="M21 15v4a2 2 0 01-2 2H5a2 2 0 01-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>' +
      '<span data-i18n="backup.export.normal">Backup Normal (sem criptografia)</span></button>' +
      '<button type="button" class="btn btn-outline btn-block" data-action="encrypted">' +
      '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="margin-right:8px;"><rect x="3" y="11" width="18" height="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg>' +
      '<span data-i18n="backup.export.encrypted">Backup Criptografado (AES-GCM + PIN)</span></button>' +
      '</div></div>';
    document.body.appendChild(overlay);
    requestAnimationFrame(function () {
      overlay.classList.add('modal-visible');
    });
    if (window.i18n) window.i18n.translatePage();

    function closeModal() {
      overlay.classList.remove('modal-visible');
      setTimeout(function () {
        overlay.remove();
      }, 200);
    }
    overlay.querySelector('[data-action="close"]').addEventListener('click', closeModal);
    overlay.addEventListener('click', function (e) {
      if (e.target === overlay) closeModal();
    });

    overlay.querySelector('[data-action="normal"]').addEventListener('click', function () {
      closeModal();
      doExportBackup(false);
    });
    overlay.querySelector('[data-action="encrypted"]').addEventListener('click', function () {
      closeModal();
      doExportBackup(true);
    });
  }

  /** Exporta backup (normal ou criptografado).
   * @param {boolean} encrypted - Se true, pede PIN e criptografa com AES-GCM
   */
  function doExportBackup(encrypted) {
    if (encrypted) {
      // Pedir PIN do administrador
      App.prompt(App.t('backup.export.pin_prompt'), {
        inputType: 'password',
        inputMode: 'numeric',
        placeholder: 'PIN do administrador',
      })
        .then(function (pin) {
          if (!pin || !pin.trim()) {
            App.toast(App.t('backup.export.pin_required'), 'error');
            return;
          }
          performEncryptedExport(pin.trim());
        })
        .catch(function () {
          /* cancelado */
        });
    } else {
      performNormalExport();
    }
  }

  function performNormalExport() {
    els.exportBackupBtn.disabled = true;
    window
      .exportBackupWithChecksum()
      .then(function (backup) {
        var json = JSON.stringify(backup, null, 2);
        var filename = `minipdv-backup-${App.localDateStamp()}.json`;
        return App.saveOrShareFile(
          filename,
          json,
          'application/json',
          'Backup do Mini-PDV Offline'
        );
      })
      .then(function () {
        var sharedAt = new Date().toISOString();
        return window.db.settings.update(1, { lastBackupSharedAt: sharedAt }).then(function () {
          renderBackupShareStatus(sharedAt);
          App.toast(App.t('backup.success'), 'success');
        });
      })
      .catch(function (err) {
        console.error(err);
        App.toast(
          App.tf('backup.error', err && err.message ? err.message : 'erro desconhecido'),
          'error'
        );
      })
      .finally(function () {
        els.exportBackupBtn.disabled = false;
      });
  }

  function performEncryptedExport(pin) {
    els.exportBackupBtn.disabled = true;
    App.toast(App.t('backup.export.encrypting'), 'info');
    window
      .exportEncryptedBackup(pin)
      .then(function (backup) {
        var json = JSON.stringify(backup, null, 2);
        var filename = `minipdv-backup-encrypted-${App.localDateStamp()}.json`;
        return App.saveOrShareFile(
          filename,
          json,
          'application/json',
          'Backup Criptografado do Mini-PDV'
        );
      })
      .then(function () {
        var sharedAt = new Date().toISOString();
        return window.db.settings.update(1, { lastBackupSharedAt: sharedAt }).then(function () {
          renderBackupShareStatus(sharedAt);
          App.toast(App.t('backup.export.encrypted_success'), 'success');
        });
      })
      .catch(function (err) {
        console.error(err);
        App.toast(
          App.tf('backup.error', err && err.message ? err.message : 'erro desconhecido'),
          'error'
        );
      })
      .finally(function () {
        els.exportBackupBtn.disabled = false;
      });
  }

  /** v1.11 — Lista de tabelas substituídas no import (para o utilizador saber o que perde). */
  var IMPORT_TABLES_LABEL =
    'produtos, categorias, vendas, sessões de caixa, movimentos de caixa, definições, impressoras, utilizadores, clientes, crédito/fiado, fornecedores, compras, pagamentos, devoluções, entregas e movimentos de stock';

  function onImportBackupFileSelected(e) {
    var file = e.target.files && e.target.files[0];
    e.target.value = '';
    if (!file) return;

    App.confirm(App.t('backup.import.confirm'), {
      dangerous: true,
      confirmText: 'Importar e Substituir',
    }).then(function (ok) {
      if (!ok) return;
      // v1.11 — Criar backup automatico pre-import como seguranca
      App.toast(App.t('backup.import.creating_safety'), 'info');
      return window
        .exportBackupWithChecksum()
        .then(function (preBackup) {
          var preJson = JSON.stringify(preBackup, null, 2);
          var preFilename = `minipdv-pre-import-${App.localDateStamp()}.json`;
          return App.saveFileSilent('backups', preFilename, preJson, 'application/json');
        })
        .then(function () {
          App.toast(App.t('backup.import.safety_created'), 'info');
          readAndImportFile(file);
        })
        .catch(function (err) {
          // Se o backup pre-import falhar, perguntar se quer continuar mesmo assim
          console.warn('Backup pre-import falhou:', err);
          return App.confirm(App.t('backup.import.no_safety_confirm'), {
            dangerous: true,
            confirmText: 'Continuar sem Backup',
          }).then(function (proceedAnyway) {
            if (!proceedAnyway) return;
            readAndImportFile(file);
          });
        });
    });
  }

  /** Lê o ficheiro e importa (detecta v1/v2 e pede PIN se criptografado). */
  function readAndImportFile(file) {
    var reader = new FileReader();
    reader.onload = function () {
      var backup;
      try {
        if (window.DbGuard) {
          var sp = window.DbGuard.safeParse(reader.result);
          if (!sp.ok) throw new Error(sp.error);
          backup = sp.value;
        } else {
          backup = JSON.parse(reader.result);
        }
      } catch (err) {
        App.toast(App.t('backup.import.invalid_json'), 'error');
        return;
      }
      // Detectar se é backup criptografado (v2)
      if (backup.encrypted === true && backup.backupFormatVersion >= 2) {
        App.prompt(App.t('backup.import.pin_prompt'), {
          inputType: 'password',
          inputMode: 'numeric',
          placeholder: 'PIN do administrador',
        })
          .then(function (pin) {
            if (!pin || !pin.trim()) {
              App.toast(App.t('backup.import.pin_required'), 'error');
              return;
            }
            doImportWithPin(backup, pin.trim());
          })
          .catch(function () {
            /* cancelado */
          });
      } else {
        doImportWithPin(backup, null); // backup v1 plano
      }
    };
    reader.onerror = function () {
      App.toast(App.t('backup.import.read_error'), 'error');
    };
    reader.readAsText(file);
  }

  function doImportWithPin(backup, pin) {
    window
      .importBackupData(backup, pin)
      .then(function () {
        App.toast(App.t('backup.import.success'), 'success');
        setTimeout(function () {
          window.location.reload();
        }, 1200);
      })
      .catch(function (err) {
        console.error(err);
        App.toast(App.tf('backup.import.error', err.message), 'error');
      });
  }

  // -----------------------------------------------------------------------
  // v1.26 — Chave de recuperação NXF (visível só para admin autenticado)
  // -----------------------------------------------------------------------
  function showRecoveryKeyModal() {
    if (!window.PinRecovery) return;
    window.PinRecovery.get().then(function (chave) {
      var overlay = document.createElement('div');
      overlay.className = 'modal-overlay';
      overlay.innerHTML =
        '<div class="modal-box">' +
        '<div class="modal-box-header"><h2>Chave de recuperação</h2>' +
        '<button type="button" class="icon-btn" data-action="close" aria-label="Fechar">' +
        '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>' +
        '</button></div>' +
        '<p class="card-subtitle">Guarde esta chave num local seguro. Ela permite redefinir o PIN do administrador a partir do ecrã de login, mesmo sem sessão iniciada.</p>' +
        '<div class="recovery-key-box" id="recovery-key-val">' + escapeHtml(chave) + '</div>' +
        '<p class="card-subtitle">Quem tiver esta chave e acesso ao aparelho pode redefinir o PIN. Não a partilhe.</p>' +
        '<div class="modal-form-footer">' +
        '<button type="button" class="btn btn-outline btn-block" data-action="renovar">Gerar nova chave</button>' +
        '<button type="button" class="btn btn-primary btn-block" data-action="copiar">Copiar chave</button>' +
        '</div></div>';
      document.body.appendChild(overlay);
      requestAnimationFrame(function () { overlay.classList.add('modal-visible'); });

      var val = overlay.querySelector('#recovery-key-val');
      function fechar() {
        overlay.classList.remove('modal-visible');
        setTimeout(function () { overlay.remove(); }, 200);
      }
      overlay.querySelector('[data-action="close"]').addEventListener('click', fechar);
      overlay.addEventListener('click', function (e) { if (e.target === overlay) fechar(); });
      overlay.querySelector('[data-action="copiar"]').addEventListener('click', function () {
        try {
          navigator.clipboard.writeText(chave);
          App.toast('Chave copiada', 'success');
        } catch (_) {
          App.toast('Não foi possível copiar — anote a chave', 'info');
        }
      });
      overlay.querySelector('[data-action="renovar"]').addEventListener('click', function () {
        window.PinRecovery.renovar().then(function (nova) {
          chave = nova;
          val.textContent = nova;
          App.toast('Nova chave gerada. A anterior deixou de funcionar.', 'success');
        });
      });
    });
  }

  // -----------------------------------------------------------------------
  // PIN Recovery (Só admin) — Usado por auth.js e login.js
  // -----------------------------------------------------------------------
  function showPinRecoveryModal() {
    if (!window.App || !window.App.state || !window.App.state.currentUser) return;
    // v1.12 — Usa Login.isRole para verificar papel
    if (window.Login && !window.Login.isRole('admin')) {
      App.toast(App.t('settings.admin.only'), 'error');
      return;
    }

    var currentUser = window.App.state.currentUser;
    var overlay = document.createElement('div');
    overlay.className = 'modal-overlay';
    overlay.innerHTML =
      `<div class="modal-box modal-box-tall">` +
      `<div class="modal-box-header"><h2>Recuperação de PIN</h2>` +
      `<button type="button" class="icon-btn" data-action="close" aria-label="Fechar"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg></button></div>` +
      `<p class="card-subtitle">O PIN de fábrica é "1234". Para segurança, ` +
      `apenas administradores podem redefinir o PIN.</p>` +
      `<p class="card-subtitle">Redefinindo PIN de: <strong>${escapeHtml(currentUser.username)}</strong></p>` +
      `<label class="field-label">Novo PIN (4 a 12 dígitos)</label>` +
      `<input id="pin-recovery-new" type="password" inputmode="numeric" autocomplete="off" maxlength="12" class="input-field">` +
      `<label class="field-label">Confirmar PIN</label>` +
      `<input id="pin-recovery-confirm" type="password" inputmode="numeric" autocomplete="off" maxlength="12" class="input-field">` +
      `<p class="card-subtitle" id="pin-recovery-hint"></p>` +
      `<div class="modal-form-footer">` +
      `<button type="button" class="btn btn-primary btn-block" data-action="confirm">Definir Novo PIN</button>` +
      `<button type="button" class="btn btn-ghost btn-block" data-action="cancel">Cancelar</button>` +
      `</div></div>`;
    document.body.appendChild(overlay);
    requestAnimationFrame(function () {
      overlay.classList.add('modal-visible');
    });

    var hint = overlay.querySelector('#pin-recovery-hint');
    var newInput = overlay.querySelector('#pin-recovery-new');
    var confirmInput = overlay.querySelector('#pin-recovery-confirm');

    function validate() {
      var newPin = newInput.value.trim();
      var confirm = confirmInput.value.trim();
      if (newPin.length < 4) {
        hint.textContent = 'PIN muito curto (mínimo 4 dígitos)';
        return false;
      }
      if (newPin.length > 12) {
        hint.textContent = 'PIN muito longo (máximo 12 dígitos)';
        return false;
      }
      if (newPin !== confirm) {
        hint.textContent = 'PINs não coincidem';
        return false;
      }
      if (newPin === window.DEFAULT_ADMIN_PIN) {
        hint.textContent = 'Não pode usar o PIN padrão';
        return false;
      }
      hint.textContent = '';
      return true;
    }

    newInput.addEventListener('input', function () {
      if (validate()) hint.textContent = '';
    });
    confirmInput.addEventListener('input', function () {
      if (validate()) hint.textContent = '';
    });

    overlay.querySelector('[data-action="confirm"]').addEventListener('click', function () {
      if (!validate()) return;
      window.Security.hashPin(newInput.value)
        .then(function (hash) {
          window.db.users
            .update(currentUser.id, { pinHash: hash })
            .then(function () {
              App.toast(App.t('settings.pin_reset_success'), 'success');
            })
            .catch(function (err) {
              console.error(err);
              App.toast(App.t('settings.pin_reset_error'), 'error');
            });
        })
        .catch(function (err) {
          console.error(err);
          App.toast(App.t('settings.pin_hash_error'), 'error');
        });
      overlay.classList.remove('modal-visible');
      setTimeout(function () {
        overlay.remove();
      }, 200);
    });

    overlay.querySelector('[data-action="cancel"]').addEventListener('click', function () {
      overlay.classList.remove('modal-visible');
      setTimeout(function () {
        overlay.remove();
      }, 200);
    });

    overlay.addEventListener('click', function (e) {
      if (e.target === overlay) overlay.classList.remove('modal-visible');
    });
  }

  // -----------------------------------------------------------------------
  // v1.11 — Tema (light / dark / system)
  // -----------------------------------------------------------------------

  /** Aplica o tema ao DOM. 'system' usa matchMedia para detetar a preferência do SO. */
  Settings.applyTheme = function (mode) {
    var html = document.documentElement;
    if (mode === 'light') {
      html.setAttribute('data-theme', 'light');
    } else if (mode === 'dark') {
      html.setAttribute('data-theme', 'dark');
    } else {
      // system — remover atributo e deixar o media query atuar
      html.removeAttribute('data-theme');
    }
  };

  /** Lê o tema guardado e aplica no arranque (sem flash). Chamado pelo app.js antes do render. */
  Settings.applySavedTheme = function () {
    return window
      .getSettings()
      .then(function (s) {
        Settings.applyTheme(s.themeMode || 'system');
      })
      .catch(function () {
        // settings ainda não existe, usar system (default)
        Settings.applyTheme('system');
      });
  };

  // -------------------------------------------------------------------------
  // v1.18 — Sincronização Celular + Desktop (mesma licença)
  // -------------------------------------------------------------------------
  function statusSync(texto, tipo) {
    if (els.syncStatus) {
      els.syncStatus.textContent = texto;
      els.syncStatus.style.color = tipo === 'erro' ? 'var(--danger, #ef4444)' : 'var(--success, #22c55e)';
    }
    if (tipo) App.toast(texto, tipo === 'erro' ? 'error' : 'success');
  }

  function onSyncNow() {
    if (!window.Sync) return statusSync('Módulo de sincronização indisponível.', 'erro');

    // v1.26.3 — no APK, 127.0.0.1 é o próprio telemóvel, nunca o PC.
    // Orientar o utilizador a configurar o IP do PC antes de tentar.
    var endpoint = window.Activation && typeof window.Activation.endpoint === 'function'
      ? window.Activation.endpoint() : '';
    if (/^https?:\/\/127\.0\.0\.1(?:\D|$)/i.test(endpoint) && window.cordova) {
      statusSync('Configure primeiro o IP do PC em "Servidor de Controlo" (ex.: http://192.168.1.10:8787). 127.0.0.1 é o próprio telemóvel.', 'erro');
      try {
        if (els.controlUrlInput) {
          els.controlUrlInput.value = '';
          els.controlUrlInput.placeholder = 'http://IP_DO_PC:8787';
          els.controlUrlInput.focus();
        }
      } catch (_) {}
      return;
    }

    statusSync('A sincronizar…');
    window.Sync.sincronizar()
      .then(function (r) {
        var p = r.pull && r.pull.mudancas ? r.pull.mudancas : 0;
        statusSync(
          'Sincronizado. ' + p + ' registo(s) importado(s)' +
            (r.pull && r.pull.de ? ' de ' + r.pull.de : '') + '.',
          'ok'
        );
      })
      .catch(function (e) {
        statusSync((e && e.message) || 'Falha ao sincronizar.', 'erro');
      });
  }

  function onSyncExportUsb() {
    if (!window.Sync) return statusSync('Módulo de sincronização indisponível.', 'erro');
    statusSync('A preparar ficheiro cifrado…');
    window.Sync.exportarParaUSB()
      .then(function (r) {
        statusSync('Ficheiro ' + r.nome + ' guardado (' + r.destino + ').', 'ok');
      })
      .catch(function (e) {
        statusSync((e && e.message) || 'Falha ao exportar.', 'erro');
      });
  }

  function onSyncImportUsb(e) {
    var file = e.target.files && e.target.files[0];
    e.target.value = '';
    if (!file || !window.Sync) return;
    statusSync('A importar ficheiro cifrado…');
    window.Sync.importarDeUSB(file)
      .then(function (r) {
        statusSync('Importado: ' + r.inseridos + ' novo(s), ' + r.ignorados + ' já existente(s).', 'ok');
      })
      .catch(function (err) {
        statusSync((err && err.message) || 'Falha ao importar o ficheiro.', 'erro');
      });
  }

  // Expor para auth.js / login.js
  Settings.showPinRecoveryModal = showPinRecoveryModal;
  Settings.showRecoveryKeyModal = showRecoveryKeyModal;

  window.Settings = Settings;
})(window);

/**
 * v1.11 — Kiosk Mode
 * Bloqueia a navegação fora do PDV e trava o dispositivo em modo caixa.
 * Só pode ser ativado/desativado por utilizador com papel 'admin'.
 */
var kioskPreventExitHandler = null;
var kioskClickHandler = null;
var kioskOrigPushState = null;

function activateKioskMode() {
  if (!window.App || !window.App.state) return;
  // Marcar kiosk ativo no estado global
  window.App.state.kioskMode = true;
  // Bloquear o botão "Back" do browser/dispositivo
  kioskPreventExitHandler = function (e) {
    e.preventDefault();
    e.returnValue = '';
    return '';
  };
  window.addEventListener('beforeunload', kioskPreventExitHandler, { once: true });
  // Impedir navegação fora do #pdv rota via pushState
  kioskOrigPushState = History.prototype.pushState;
  History.prototype.pushState = function (a, b, c) {
    if (window.location.pathname !== '/#pdv' && (c === undefined || !c.includes('#pdv'))) {
      console.warn('[Kiosk] Navigation blocked:', c);
      return;
    }
    return kioskOrigPushState.call(this, a, b, c);
  };
  // Bloquear API de abertura de nova janela/aba
  kioskClickHandler = function (e) {
    var links = e.target.closest('a[target="_blank"]');
    if (links) {
      e.preventDefault();
      e.stopPropagation();
      App.toast(App.t('settings.kiosk_no_new_window'), 'info');
    }
  };
  window.addEventListener('click', kioskClickHandler);
  App.toast(App.t('settings.kiosk_active'), 'success');
}

function deactivateKioskMode() {
  if (!window.App || !window.App.state) return;
  window.App.state.kioskMode = false;
  try {
    History.prototype.pushState = kioskOrigPushState;
  } catch (e) {}
  if (kioskPreventExitHandler) window.removeEventListener('beforeunload', kioskPreventExitHandler);
  if (kioskClickHandler) window.removeEventListener('click', kioskClickHandler);
  kioskPreventExitHandler = null;
  kioskClickHandler = null;
  kioskOrigPushState = null;
  App.toast(App.t('settings.kiosk_inactive'), 'success');
}
