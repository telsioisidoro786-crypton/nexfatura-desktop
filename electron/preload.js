/**
 * electron/preload.js — Ponte segura entre o renderer (bundle do PDV) e o Electron.
 * Expõe window.Desktop com impressão pelo Windows, leitor HID, notificações
 * e controlos da aplicação, sem dar acesso direto a Node no renderer.
 */
'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('Desktop', {
  isDesktop: true,

  /** Imprime o recibo usando o diálogo/driver do Windows. */
  imprimir: function (htmlOuTexto) {
    return new Promise(function (resolve, reject) {
      try {
        const iframe = document.createElement('iframe');
        iframe.style.cssText = 'position:fixed;width:0;height:0;border:0;';
        document.body.appendChild(iframe);
        const doc = iframe.contentWindow.document;
        const texto = String(htmlOuTexto || '');
        // Preserva quebras de linha do recibo térmico.
        const html = /<html|<!DOCTYPE/i.test(texto)
          ? texto
          : '<html><head><meta charset="utf-8"><style>' +
            'body{font:12px ui-monospace,Consolas,monospace;white-space:pre-wrap;padding:10px;}' +
            '</style></head><body>' +
            texto.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;') +
            '</body></html>';
        doc.open();
        doc.write(html);
        doc.close();
        iframe.contentWindow.focus();
        iframe.contentWindow.print();
        setTimeout(function () {
          iframe.remove();
          resolve(true);
        }, 500);
      } catch (e) {
        reject(e);
      }
    });
  },

  notificar: function (titulo, corpo) {
    ipcRenderer.send('nexfatura:notificar', titulo, corpo);
  },

  // v1.21.3 — verificação de atualizações do próprio .exe (GitHub Releases).
  verificarAtualizacoes: function () {
    return ipcRenderer.invoke('nexfatura:check-updates');
  },
  descarregarAtualizacao: function () {
    return ipcRenderer.invoke('nexfatura:download-update');
  },

  // v1.21 — leitor de código de barras USB HID (sincronizado com o sistema)
  onBarcode: function (callback) {
    return ipcRenderer.on('nexfatura:barcode', function (_e, code) {
      callback(String(code || ''));
    });
  },
  listarLeitores: function () {
    return ipcRenderer.invoke('nexfatura:hidtypes');
  },

  // v1.18 — sincronização USB (pasta Download/NexFatura)
  gravarFicheiroSync: function (nome, conteudo) {
    return ipcRenderer.invoke('nexfatura:sync-gravar', nome, conteudo);
  },
  lerFicheiroSync: function (caminho) {
    return ipcRenderer.invoke('nexfatura:sync-ler', caminho);
  },
  listarFicheirosSync: function () {
    return ipcRenderer.invoke('nexfatura:sync-listar');
  },

  abrirPainelControl: function () {
    // O painel administrativo é área separada; por omissão não é mostrado no PDV.
    return false;
  },

  versao: function () {
    return '1.22.0';
  },

  plataforma: function () {
    return 'win32';
  },
});
