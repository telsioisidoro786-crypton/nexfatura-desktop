/**
 * electron/main.js — NexFatura PDV Desktop
 *
 * - Serve o bundle web do app (www/) por HTTP local (resolve CSP/fetch).
 * - Abre a janela do PDV com a ponte nativa do preload.
 * - System tray, auto-start opcional, notificações e auto-update.
 */
'use strict';

const { app, BrowserWindow, Tray, Menu, nativeImage, ipcMain, shell, dialog, Notification } = require('electron');
const { autoUpdater } = require('electron-updater');
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

// v1.26.3 — verificação Ed25519 no processo principal (Node crypto),
// fallback quando o WebCrypto do renderer não suporta o algoritmo.
ipcMain.handle('nexfatura:verify-ed25519', async (_event, pubB64, corpoB64, sigB64) => {
  try {
    const pub = crypto.createPublicKey({
      key: Buffer.from(pubB64, 'base64'), format: 'der', type: 'spki',
    });
    return crypto.verify(null, Buffer.from(corpoB64, 'utf8'), pub, Buffer.from(sigB64, 'base64url'));
  } catch (_) { return false; }
});

const WWW = path.join(__dirname, '..', 'www');
const PORTA = 8788;
let server = null;
let win = null;
let tray = null;

// ---------------------------------------------------------------------------
// Servidor HTTP local do bundle (o app foi feito para file:// / Cordova;
// servir por HTTP mantém fetch/CSP IDÊNTICOS aos do APK).
// ---------------------------------------------------------------------------
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
};

function iniciarServidor() {
  return new Promise((resolve) => {
    server = http.createServer((req, res) => {
      let caminho = decodeURIComponent(req.url.split('?')[0]);
      if (caminho === '/') caminho = '/index.html';
      const arquivo = path.join(WWW, path.normalize(caminho).replace(/^(\.\.[/\\])+/, ''));
      if (!arquivo.startsWith(WWW)) {
        res.writeHead(403).end('Forbidden');
        return;
      }
      fs.readFile(arquivo, (err, dados) => {
        if (err) {
          res.writeHead(404).end('Not found');
          return;
        }
        res.writeHead(200, {
          'Content-Type': MIME[path.extname(arquivo).toLowerCase()] || 'application/octet-stream',
          'Cache-Control': 'no-store',
        });
        res.end(dados);
      });
    });
    server.listen(PORTA, '127.0.0.1', resolve);
  });
}

// ---------------------------------------------------------------------------
// Janela principal
// ---------------------------------------------------------------------------
function criarJanela() {
  win = new BrowserWindow({
    width: 1180,
    height: 780,
    minWidth: 900,
    minHeight: 600,
    title: 'NexFatura — PDV',
    icon: path.join(__dirname, '..', 'build', 'icon.ico'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      webSecurity: true,
    },
  });

  win.loadURL(`http://127.0.0.1:${PORTA}/`);
  win.on('closed', () => { win = null; });

  // Links externos abrem no browser do sistema, nunca dentro do PDV.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });

  win.webContents.on('did-finish-load', () => {
    win.webContents.executeJavaScript(`
      (function(){
        window.__nexfaturaDesktop = true;
        if (!window.device) window.device = { platform: 'win32', model: 'Desktop', version: '${process.version}', uuid: 'desktop-install' };
        document.title = 'NexFatura — PDV';
      })();
    `).catch(() => {});
  });
}

// ---------------------------------------------------------------------------
// System tray
// ---------------------------------------------------------------------------
function criarTray() {
  try {
    const ico = nativeImage.createFromPath(path.join(__dirname, '..', 'build', 'icon.ico'));
    tray = new Tray(ico.isEmpty() ? nativeImage.createEmpty() : ico);
    tray.setToolTip('NexFatura PDV');
    tray.setContextMenu(Menu.buildFromTemplate([
      { label: 'Abrir NexFatura', click: () => { if (win) win.show(); else criarJanela(); } },
      { label: 'Ver atualizações', click: () => autoUpdater.checkForUpdatesAndNotify() },
      { type: 'separator' },
      { label: 'Auto-iniciar com Windows', type: 'checkbox', checked: app.getLoginItemSettings().openAtLogin,
        click: (item) => app.setLoginItemSettings({ openAtLogin: item.checked }) },
      { type: 'separator' },
      { label: 'Sair', click: () => { app.isQuitting = true; app.quit(); } },
    ]));
    tray.on('double-click', () => { if (win) win.show(); });
  } catch (e) {
    console.warn('Tray indisponível:', e.message);
  }
}

// ---------------------------------------------------------------------------
// IPC — impressora Windows e leitor de código de barras (teclado HID)
// ---------------------------------------------------------------------------
ipcMain.handle('nexfatura:listar-impressoras', async () => {
  // No Windows, a impressão é feita pelo driver do sistema (window.print / SUMATRA PDF).
  // Aqui devolvemos as impressoras disponíveis ao renderer, quando a API existir.
  return [];
});

// Notificações com identidade própria (em vez de "electron.app.NexFatura").
app.setAppUserModelId('NexFatura.PDV');

ipcMain.on('nexfatura:notificar', (_event, titulo, corpo) => {
  if (!Notification.isSupported()) return;
  var icone = path.join(__dirname, '..', 'build', 'icon.ico');
  var n = new Notification({
    title: titulo || 'NexFatura',
    body: corpo || '',
    icon: fs.existsSync(icone) ? icone : undefined,
    appId: 'NexFatura.PDV',
    silent: false,
  });
  n.show();
});

/** v1.21.3 — descarregar e instalar a atualização当用户 confirma. */
ipcMain.handle('nexfatura:download-update', async () => {
  try {
    // Garante que há uma verificação recente antes de descarregar.
    if (!autoUpdater.updateInfoAndProvider || !autoUpdater.updateInfoAndProvider.updateInfo) {
      await autoUpdater.checkForUpdates();
    }
    if (!autoUpdater.updateInfoAndProvider || !autoUpdater.updateInfoAndProvider.updateInfo) {
      return { ok: false, erro: 'Não há uma atualização disponível para descarregar.' };
    }
    await autoUpdater.downloadUpdate();
    autoUpdater.quitAndInstall(false, true);
    return { ok: true };
  } catch (e) {
    return { ok: false, erro: (e && e.message) || String(e) };
  }
});

/** v1.21.3 — verificação manual de atualizações (botão nas Definições). */
ipcMain.handle('nexfatura:check-updates', async () => {
  try {
    const resultado = await autoUpdater.checkForUpdates();
    if (!resultado || !resultado.updateInfo) return { ok: true, atualizacao: false };
    const atual = app.getVersion();
    const nova = resultado.updateInfo.version;
    return { ok: true, atualizacao: nova !== atual, versao: nova };
  } catch (e) {
    return { ok: false, erro: (e && e.message) || String(e) };
  }
});

// ---------------------------------------------------------------------------
// v1.18 — Sincronização USB:ficheiros .enc em Download/NexFatura
// ---------------------------------------------------------------------------
const PASTA_SYNC = path.join(app.getPath('downloads'), 'NexFatura');

function garantirPastaSync() {
  if (!fs.existsSync(PASTA_SYNC)) fs.mkdirSync(PASTA_SYNC, { recursive: true });
  return PASTA_SYNC;
}

ipcMain.handle('nexfatura:sync-gravar', async (_event, nome, conteudo) => {
  garantirPastaSync();
  const seguro = path.basename(String(nome || 'sync.enc'));
  if (!seguro.endsWith('.enc')) throw new Error('Nome de ficheiro inválido.');
  const destino = path.join(PASTA_SYNC, seguro);
  fs.writeFileSync(destino, String(conteudo || ''), 'utf8');
  return { ok: true, caminho: destino };
});

ipcMain.handle('nexfatura:sync-ler', async (_event, caminho) => {
  const alvo = path.isAbsolute(String(caminho || ''))
    ? path.normalize(String(caminho))
    : path.join(garantirPastaSync(), path.basename(String(caminho || '')));
  if (!fs.existsSync(alvo)) throw new Error('Ficheiro não encontrado.');
  return fs.readFileSync(alvo, 'utf8');
});

ipcMain.handle('nexfatura:sync-listar', async () => {
  garantirPastaSync();
  return fs.readdirSync(PASTA_SYNC)
    .filter((f) => f.toLowerCase().endsWith('.enc'))
    .map((f) => ({ nome: f, caminho: path.join(PASTA_SYNC, f) }));
});

// ---------------------------------------------------------------------------
// v1.21 — Leitor de código de barras USB HID via WebHID (sem binários nativos).
// A permissão é concedida no renderer; aqui apenas autorizamos o pedido.
// ---------------------------------------------------------------------------
app.on('web-contents-created', (_event, contents) => {
  contents.session.setPermissionRequestHandler(function (wc, permission, callback) {
    if (permission === 'hid') return callback(true);
    callback(false);
  });
});

ipcMain.handle('nexfatura:hidtypes', async () => {
  // O renderer enumera com navigator.hid.getDevices(); mantemos a API compatível.
  return [];
});

// ---------------------------------------------------------------------------
// Ciclo de vida
// ---------------------------------------------------------------------------
app.whenReady().then(async () => {
  try {
    await iniciarServidor();
    console.log('[NexFatura] servidor local na porta ' + PORTA);
  } catch (e) {
    console.error('[NexFatura] falha no servidor local:', e);
  }
  criarJanela();
  criarTray();
  console.log('[NexFatura] janela criada');

  if (!process.argv.includes('--dev')) {
    autoUpdater.checkForUpdatesAndNotify();
    setInterval(() => autoUpdater.checkForUpdatesAndNotify(), 60 * 60 * 1000);
  }
});

app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) criarJanela();
});

app.on('before-quit', () => {
  app.isQuitting = true;
});

app.on('window-all-closed', () => {
  // No Windows, o tray mantém a aplicação viva.
  if (process.platform !== 'win32' || app.isQuitting) {
    if (server) server.close();
    app.quit();
  }
});
