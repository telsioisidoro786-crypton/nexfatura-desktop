#!/usr/bin/env node
/**
 * prebuild-smoke.mjs — Teste LOCAL antes de gerar o instalador.
 *
 * Sobe um servidor HTTP do www/ numa porta temporária (8789), verifica:
 *  1. index.html responde 200
 *  2. bundle JS responde 200
 *  3. cordova-shim.js presente
 *  4. módulos críticos presentes no bundle (Activation, Sync, Sequence, NexQR, Multicaixa)
 *  5. sem erros óbvios: "Cannot find module" no código Electron
 *
 * Uso: node prebuild-smoke.mjs && npm run dist
 */
'use strict';

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const WWW = path.join(__dirname, 'www');
const PORTA = 8789;
const MIME = { '.html': 'text/html', '.js': 'application/javascript', '.json': 'application/json', '.css': 'text/css' };

function verificarFicheiros() {
  const obrigatorios = [
    'index.html',
    'cordova-shim.js',
    'dist/app.bundle.js',
    'js/activation.js',
    'js/sync.js',
    'js/sequence.js',
    'js/qr.js',
    'js/expenses.js',
    'js/multicaixa.js',
    'js/batches.js',
    'js/recurring.js',
    'js/stock-alerts.js',
    'js/labels.js',
  ];
  const faltando = obrigatorios.filter((f) => !fs.existsSync(path.join(WWW, f)));
  if (faltando.length) throw new Error('Ficheiros em falta no bundle: ' + faltando.join(', '));
  console.log('[smoke] ficheiros obrigatórios presentes');
}

function verificarElectron() {
  const main = fs.readFileSync(path.join(__dirname, 'electron', 'main.js'), 'utf8');
  const requires = [...main.matchAll(/require\(['"]([^'"]+)['"]\)/g)].map((m) => m[1]);
  const nativos = ['electron', 'http', 'fs', 'path', 'crypto', 'electron-updater'];
  const externos = requires.filter((r) => !nativos.includes(r) && !r.startsWith('.'));
  if (externos.length) throw new Error('Requires externos não declarados: ' + externos.join(', '));
  console.log('[smoke] requires do Electron OK');
}

function verificarBundle() {
  const bundle = fs.readFileSync(path.join(WWW, 'dist', 'app.bundle.js'), 'utf8');
  const marcas = ['Activation', 'Telemetry', 'Sync', 'Sequence', 'NexQR', 'Multicaixa', 'Expenses'];
  const faltando = marcas.filter((m) => !bundle.includes(m));
  if (faltando.length) throw new Error('Marcas ausentes no bundle: ' + faltando.join(', '));
  if (bundle.includes('Cannot find module')) throw new Error('Bundle contém mensagem de erro de módulo');
  console.log('[smoke] bundle contém todos os módulos');
}

async function main() {
  verificarFicheiros();
  verificarElectron();
  verificarBundle();

  const server = http.createServer((req, res) => {
    let f = decodeURIComponent(req.url.split('?')[0]);
    if (f === '/') f = '/index.html';
    const arquivo = path.join(WWW, path.normalize(f).replace(/^(\.\.[/\\])+/, ''));
    fs.readFile(arquivo, (err, dados) => {
      if (err) return res.writeHead(404).end('Not found');
      res.writeHead(200, { 'Content-Type': MIME[path.extname(arquivo)] || 'application/octet-stream' });
      res.end(dados);
    });
  });

  await new Promise((resolve) => server.listen(PORTA, '127.0.0.1', resolve));

  try {
    for (const rota of ['/', '/cordova-shim.js', '/dist/app.bundle.js']) {
      const r = await fetch(`http://127.0.0.1:${PORTA}${rota}`);
      if (!r.ok) throw new Error(`HTTP ${r.status} em ${rota}`);
      console.log(`[smoke] ${rota} => ${r.status}`);
    }
    console.log('[smoke] ✅ TUDO OK — pode fazer a build');
  } finally {
    server.close();
  }
}

main().catch((e) => {
  console.error('[smoke] ❌ FALHOU:', e.message);
  process.exit(1);
});
