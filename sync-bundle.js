#!/usr/bin/env node
/**
 * sync-bundle.js — Copia o www/ do app-cordova para o desktop e aplica
 * as adaptações necessárias (cordova-shim, CSP localhost).
 *
 * Uso: node sync-bundle.js
 */
'use strict';

const fs = require('fs');
const path = require('path');

const origem = path.join(__dirname, '..', 'app-cordova', 'www');
const destino = path.join(__dirname, 'www');

function copiar(src, dst) {
  const stat = fs.statSync(src);
  if (stat.isDirectory()) {
    fs.mkdirSync(dst, { recursive: true });
    for (const f of fs.readdirSync(src)) copiar(path.join(src, f), path.join(dst, f));
  } else {
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.copyFileSync(src, dst);
  }
}

copiar(origem, destino);

// Reaplica o shim e a CSP (o ficheiro copiado vem do APK).
const idx = path.join(destino, 'index.html');
let html = fs.readFileSync(idx, 'utf8');
html = html.replace('<script src="cordova.js"></script>', '<script src="cordova-shim.js"></script>');
html = html.replace(
  "connect-src 'self' ",
  "connect-src 'self' http://127.0.0.1:8788 http://127.0.0.1:8787 "
);
fs.writeFileSync(idx, html, 'utf8');

// O shim não vem do app-cordova; garantir que está presente.
const shim = path.join(__dirname, 'cordova-shim.js');
if (fs.existsSync(shim)) fs.copyFileSync(shim, path.join(destino, 'cordova-shim.js'));

console.log('Bundle sincronizado para ' + destino);
