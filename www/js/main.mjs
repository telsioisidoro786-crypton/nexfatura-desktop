/**
 * main.mjs — Entry point para Rollup bundle
 * IMPORTANTE: Ordem de imports deve respeitar dependências
 * Cada módulo exporta suas funções/classes e mantém window.X para compatibilidade
 */

// 0. Boot early (error handlers, loading API) — precisa rodar primeiro
import './boot-early.mjs';

// 1. Database (base para tudo)
import './db-guard.js';

// 1b. Criptografia de dados em repouso (depois de security, antes de db para hooks)
import './crypto.js';
import './sync-crypto.js';
import './db.js';

// 1c. Auditoria de acesso (depois de db para usar window.db.auditLog)
import './audit.js';

// 1d. Privacidade LGPD/GDPR (consentimento, esquecimento, anonimização, portabilidade)
import './privacy.js';

// 1e. Backup e sincronização com servidor remoto (opcional)
import './cloud-sync.js';

// 1e-b. v1.18 — Licenciamento e telemetria (NexFatura Control)
import qrcode from 'qrcode-generator'; // v1.27.7 — gerador QR válido (ID do dispositivo)
if (typeof window !== 'undefined') window.QrGenerator = qrcode;
import './secure-store.js'; // v1.27.0 — Keystore/Keychain para tokens
import './activation.js';
import './telemetry.js';
import './sync.js';
import './sequence.js';
import './qr.js';
import './expenses.js';
import './expenses-ui.js';
import './multicaixa.js';
import './batches.js';
import './recurring.js';
import './stock-alerts.js';
import './labels.js';
import './pin-recovery.js';
import './motion-intro.js';
import './charts.js';
import './dashboard.js';
import './report-explainer.js'; // v1.28.1 — explicador local de relatório (só leitura)
import './tour.js';

// 1f. Câmbio (Frankfurter API) — taxas de moeda com cache offline
import './fx.js';

// 1g. Geocoding híbrido (offline cache + online Nominatim)
import './geocoding.js';

// 2. Security (usado por login, auth, settings)
import './security.js';

// 3. Print Queue (usado por printer.js)
import './print-queue.js';

// 4. Printer (depende de PrintQueue)
import './printer.js';

// 5. Crash Reporter (independente, inicializado cedo)
import './crash-reporter.js';

// 6. App (Router, utils globais, depende de db, crash-reporter)
import './app.js';

// 6b. Motor fiscal AGT/SAF-T (AO) — precisa de db + App; dependências raiz
// (FiscalSha256, FiscalMoney, FiscalTaxRules, FiscalValidate, FiscalSequence,
// FiscalHashChain) avaliadas aqui antes do index.
import './fiscal/sha256.js';
import './fiscal/money.js';
import './fiscal/tax-rules.js';
import './fiscal/validate.js';
import './fiscal/sequence.js';
import './fiscal/hashchain.js';
import './fiscal/store.js';
import './fiscal/sync.js';
import './fiscal/saft-ao.js';
import './fiscal/index.js';

// 6c. Proteção da aplicação (anti-extração, anti-debug, integridade do bundle)
// Carrega ANTES do fiscal-ui e de tudo o que toca no DOM, para bloquear cedo.
import './app-protection.js';

// 6d. Detecção de dispositivo rootado (root detection Android nativo)
import './root-detection.js';

// 6d. UI «Documentos Fiscais» (só define FiscalUI; toca em db no refresh)
import './fiscal-ui.js';

// 6d. Proforma (orçamento/fatura pro-forma): lógica + UI
import './proforma.js';
import './proforma-ui.js';

// 7. PDV Core (lógica pura, testável, sem DOM)
import './pdv-core.js';

// 8. PDV UI (depende de App, PdvCore, db, Printer)
import './pdv.js';

// 9. Products (depende de App, db, Printer, JsBarcode)
import './products.js';

// 10. Register (depende de App, db)
import './register.js';

// 11. Customers (depende de App, db)
import './customers.js';

// 12. Purchases (depende de App, db, Printer)
import './purchases.js';

// 13. Offline Map — carregado via script tag no index.html (evita tree-shaking agressivo do Rollup)

// 14. Notificações locais (Cordova plugin + Web API fallback)
import './notifications.js';

// 14b. Impressora térmica ESC/POS via Bluetooth (plugin Cordova dedicado)
import './printer-escpos.js';

// 14c. Leitor de código de barras via Google ML Kit (plugin Cordova)
import './scanner-mlkit.js';

// 15. Deliveries (depende de App, db, OfflineMap, Customers, PdvCore, Notifications)
import './deliveries.js';

// 15. PDF Generator (independente)
import './pdf.js';

// 16. Reports (depende de App, db, PDF, PdvCore)
import './reports.js';

// 17. Settings (depende de App, db, Printer, PrintQueue)
import './settings.js';

// 18. i18n (independente)
import './i18n.js';

// 19. Auth (depende de App, db, Security, Login)
import './auth.js';

// 20. Login (depende de App, db, Security)
import './login.js';

// Inicialização final - chamar boot() e disparar evento de pronto
import { boot } from './app.js';

// Usar OfflineMap importado para evitar tree-shaking (deliveries.js usa window.OfflineMap)
if (typeof window !== 'undefined') {
  window.OfflineMap = OfflineMap;

  // v1.26.3 — Motion Presentation: arranca imediatamente (cobre o boot),
  // termina quando a app estiver pronta. O splash nativo já foi escondido.
  var introPromise = window.MotionIntro
    ? window.MotionIntro.play()
    : Promise.resolve();

  boot().catch(function (err) {
    console.error('[main] Boot falhou:', err);
  });

  // v1.18 — Exige licença ativa; só depois inicia a telemetria.
  if (window.Activation) {
    window.Activation.init().then(function (ativo) {
      if (ativo) {
        if (window.Telemetry) window.Telemetry.init();
        if (window.Sync) window.Sync.init();
        // v1.20 — reserva antecipada do próximo número fiscal global.
        if (window.FiscalSequence && window.FiscalSequence.prefetch) {
          var cfg = window.FiscalConfig || {};
          window.FiscalSequence.prefetch(
            'FT',
            cfg.series || 'A',
            new Date().getFullYear()
          ).catch(function () {});
        }
      }
    });
  }

  // Inicializa proteção da aplicação (após o boot, quando Cordova está disponível)
  if (window.AppProtection) {
    window.AppProtection.init({
      hashBundle: null, // desabilitado: usa arquivo separado app.bundle.hash
      modoProducao: true,
      verificarIntegridade: true, // verifica hash do bundle contra arquivo separado
      antiInspecao: true,
      antiDebug: true,
      telaSegura: true,
      maxViolacoes: 3,
    }).catch(function () {
      /* falha silenciosa na proteção */
    });
  }

  // Verificação de dispositivo rootado (root detection Android)
  // NOTA: o bloqueio rígido foi desativado. A detecção nativa tem falsos
  // positivos conhecidos (ex.: presença da Play Store em com.android.vending
  // era tratada como "root", além de builds debug serem sinalizadas). Isso
  // impedia a instalação/uso da v1.16 em dispositivos perfeitamente normais.
  // A verificação continua sendo executada e registada na auditoria, mas não
  // trava a aplicação. Para reativar o bloqueio, definir explicitamente:
  //   localStorage.setItem('nexfatura_root_block', '1');
  if (window.RootDetection) {
    window.RootDetection.check().then(function (result) {
      if (!result.rooted) return;

      // Regista sempre o evento (mesmo sem bloquear) para fins de auditoria.
      try {
        if (window.Audit && typeof window.Audit.log === 'function') {
          window.Audit.log({
            action: 'security',
            viewName: 'root-detection',
            table: 'root_detection',
            recordId: null,
            details: { rooted: true, details: result.details, bloqueado: false }
          }).catch(function () { /* falha silenciosa */ });
        }
      } catch (_) { /* falha silenciosa */ }

      // v1.26.2 — bloquear por omissão em dispositivo rootado; apenas um
      // opt-out EXPLÍCITO ('nexfatura_root_allow'='1') permite continuar.
      var bloquear = true;
      try {
        if (window.localStorage && window.localStorage.getItem('nexfatura_root_allow') === '1') {
          bloquear = false;
        }
      } catch (_) {}

      if (!bloquear) return;

      var overlay = document.getElementById('app-root-block');
      if (!overlay) {
        overlay = document.createElement('div');
        overlay.id = 'app-root-block';
        overlay.style.cssText =
          'position:fixed; top:0; left:0; width:100%; height:100%; ' +
          'background:#09090B; color:#ff6b6b; z-index:2147483647; ' +
          'display:flex; align-items:center; justify-content:center; ' +
          'flex-direction:column; text-align:center; padding:20px; font-family:system-ui;';
        document.body.appendChild(overlay);
      }
      overlay.innerHTML =
        '<h2 style="margin:0 0 10px 0;">Dispositivo não seguro</h2>' +
        '<p style="margin:0 0 20px 0; font-size:14px;">' +
        'Este dispositivo está rootado. Por razões de segurança, ' +
        'a aplicação NexFatura não pode ser executada em dispositivos ' +
        'com acesso de root.' +
        '</p>' +
        '<div style="font-size:12px; opacity:0.7;">NexFatura — Proteção de Dados</div>';
      overlay.style.display = 'flex';
    }).catch(function () {
      /* falha silenciosa na verificação de root */
    });
  }

  window.dispatchEvent(new CustomEvent('nexfatura:bundle:ready'));
}

export {};
