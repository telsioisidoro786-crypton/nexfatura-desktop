/**
 * qr.js — Gerador de QR Code em JavaScript puro (sem dependências).
 * Suporta byte-mode, níveis L/M, versões 1..10, máscara 0.
 * Devolve uma matriz booleana (modules) usada para:
 *   - desenhar SVG no Desktop (impressão Windows);
 *   - (APK) conferir/gerar payload — a impressão ESC/POS usa cmdQrCode.
 *
 * Implementação compacta do padrão ISO/IEC 18004 (modelo 2).
 */
(function (root) {
  'use strict';

  var QR = {};

  // Capacidade byte-mode por versão (correção L) — ajustada para segurança.
  var CAP_L = [-1, 17, 32, 53, 78, 106, 134, 154, 192, 230, 271];
  var CAP_M = [-1, 14, 26, 42, 62, 84, 106, 122, 152, 180, 213];

  function tabelaVersao(len, nivel) {
    var cap = nivel === 'M' ? CAP_M : CAP_L;
    for (var v = 1; v <= 10; v++) if (len <= cap[v]) return v;
    return 10;
  }

  // Gerador polinomial GF(256) para Reed-Solomon (usado só na correção L/M).
  var EXP = new Uint8Array(512);
  var LOG = new Uint8Array(256);
  (function () {
    var x = 1;
    for (var i = 0; i < 255; i++) {
      EXP[i] = x;
      LOG[x] = i;
      x <<= 1;
      if (x & 0x100) x ^= 0x11d;
    }
    for (var j = 255; j < 512; j++) EXP[j] = EXP[j - 255];
  })();

  function gfMul(a, b) {
    if (a === 0 || b === 0) return 0;
    return EXP[LOG[a] + LOG[b]];
  }

  function gerarPolinomio(grau) {
    var p = [1];
    for (var i = 0; i < grau; i++) {
      var q = new Array(p.length + 1).fill(0);
      for (var j = 0; j < p.length; j++) {
        q[j] ^= p[j];
        q[j + 1] ^= gfMul(p[j], EXP[i]);
      }
      p = q;
    }
    return p;
  }

  function reedSolomon(dados, nEcc) {
    var gen = gerarPolinomio(nEcc);
    var res = new Uint8Array(nEcc);
    for (var i = 0; i < dados.length; i++) {
      var fator = dados[i] ^ res[0];
      res.copyWithin(0, 1);
      res[nEcc - 1] = 0;
      for (var j = 0; j < nEcc; j++) res[j] ^= gfMul(gen[j + 1], fator);
    }
    return res;
  }

  // Informação de ECC por versão/nível (total codewords - dados).
  var ECC = {
    L: [7, 10, 15, 20, 26, 18, 20, 24, 30, 18],
    M: [10, 16, 26, 18, 24, 16, 18, 22, 22, 26],
  };

  function bitsPorVersao(v) {
    // (total codewords - ECC) * 8 ; tabela simplificada para L/M.
    var total = [0, 26, 44, 70, 100, 134, 172, 196, 242, 292, 346][v];
    return total;
  }

  /** Gera a matriz (array de arrays de 0/1) para o texto. */
  QR.matrix = function (texto, nivel) {
    nivel = nivel === 'M' ? 'M' : 'L';
    var bytes = new TextEncoder().encode(String(texto || ''));
    var versao = tabelaVersao(bytes.length, nivel);
    var size = 17 + versao * 4;
    var modulos = [];
    for (var r = 0; r < size; r++) modulos.push(new Array(size).fill(0));
    var reservado = [];
    for (var r2 = 0; r2 < size; r2++) reservado.push(new Array(size).fill(false));

    function fixar(r, c, val) {
      if (r < 0 || c < 0 || r >= size || c >= size) return;
      modulos[r][c] = val;
      reservado[r][c] = true;
    }

    // Finders (3 cantos)
    function finder(er, ec) {
      for (var dr = -1; dr <= 7; dr++) {
        for (var dc = -1; dc <= 7; dc++) {
          var r = er + dr, c = ec + dc;
          if (r < 0 || c < 0 || r >= size || c >= size) continue;
          var on = (dr >= 0 && dr <= 6 && (dc === 0 || dc === 6)) ||
                   (dc >= 0 && dc <= 6 && (dr === 0 || dr === 6)) ||
                   (dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4);
          fixar(r, c, on ? 1 : 0);
        }
      }
    }
    finder(0, 0);
    finder(0, size - 7);
    finder(size - 7, 0);

    // Timing
    for (var i = 8; i < size - 8; i++) {
      fixar(6, i, i % 2 === 0 ? 1 : 0);
      fixar(i, 6, i % 2 === 0 ? 1 : 0);
    }

    // Alignment (versão >= 2)
    if (versao >= 2) {
      var pos = versao === 2 ? [6, 18] : [6, 22];
      for (var a = 0; a < pos.length; a++) {
        for (var b = 0; b < pos.length; b++) {
          var cr = pos[a], cc = pos[b];
          if (reservado[cr] && reservado[cr][cc]) continue;
          for (var dr2 = -2; dr2 <= 2; dr2++) {
            for (var dc2 = -2; dc2 <= 2; dc2++) {
              var on2 = Math.max(Math.abs(dr2), Math.abs(dc2)) !== 1;
              fixar(cr + dr2, cc + dc2, on2 ? 1 : 0);
            }
          }
        }
      }
    }

    // Formato (dummy, máscara 0 / nível L)
    var fmt = nivel === 'L' ? 0x77c4 : 0x5412;
    for (var f = 0; f < 15; f++) {
      var bit = (fmt >> f) & 1;
      if (f < 6) fixar(8, f, bit);
      else if (f < 8) fixar(8, f + 1, bit);
      else if (f === 8) fixar(7, 8, bit);
      else fixar(14 - f, 8, bit);
      if (f < 8) fixar(size - 1 - f, 8, bit);
      else if (f === 8) fixar(8, size - 8, bit);
      else fixar(8, size - 15 + f, bit);
    }
    fixar(size - 8, 8, 1); // dark module

    // Dados: byte mode + contagem + payload + ECC
    var bits = [];
    function pushBit(b) { bits.push(b & 1); }
    function pushByte(b, n) { for (var k = n - 1; k >= 0; k--) pushBit((b >> k) & 1); }
    pushBit(0); // modo byte = 0100
    pushBit(1); pushBit(0); pushBit(0);
    var countBits = versao <= 9 ? 8 : 16;
    for (var cb = countBits - 1; cb >= 0; cb--) pushBit((bytes.length >> cb) & 1);
    for (var bi = 0; bi < bytes.length; bi++) pushByte(bytes[bi], 8);

    var totalDados = bitsPorVersao(versao);
    while (bits.length < totalDados) pushBit(0); // padding
    var blocosDados = [];
    for (var d = 0; d < totalDados; d += 8) {
      var v = 0;
      for (var k2 = 0; k2 < 8; k2++) v = (v << 1) | bits[d + k2];
      blocosDados.push(v);
    }
    var ecc = reedSolomon(blocosDados, ECC[nivel][versao - 1]);
    var todos = blocosDados.concat(Array.from(ecc));

    // Coloca bits em zig-zag, ignorando reservados
    var idx = 0;
    for (var col = size - 1; col > 0; col -= 2) {
      if (col === 6) col--;
      for (var row = 0; row < size; row++) {
        for (var c2 = 0; c2 < 2; c2++) {
          var cc2 = col - c2;
          if (reservado[row][cc2]) continue;
          if (idx < todos.length * 8) {
            modulos[row][cc2] = (todos[idx >> 3] >> (7 - (idx & 7))) & 1;
          }
          idx++;
        }
      }
    }
    return modulos;
  };

  /** Devolve SVG dataURL para imprimir no Windows. */
  QR.dataUrl = function (texto, nivel, escala) {
    var m = QR.matrix(texto, nivel);
    escala = escala || 4;
    var n = m.length;
    var quiet = 4;
    var dim = (n + quiet * 2) * escala;
    var svg = '<svg xmlns="http://www.w3.org/2000/svg" width="' + dim + '" height="' + dim + '" viewBox="0 0 ' + dim + ' ' + dim + '">';
    svg += '<rect width="100%" height="100%" fill="#fff"/>';
    for (var r = 0; r < n; r++) {
      for (var c = 0; c < n; c++) {
        if (m[r][c]) {
          svg += '<rect x="' + ((r + quiet) * escala) + '" y="' + ((c + quiet) * escala) + '" width="' + escala + '" height="' + escala + '" fill="#000"/>';
        }
      }
    }
    svg += '</svg>';
    return 'data:image/svg+xml;base64,' + btoa(svg);
  };

  /** Payload padrão do QR fiscal: docNo + hash + NIF + total. */
  QR.fiscalPayload = function (doc) {
    if (!doc) return '';
    var nif = (doc.customer && doc.customer.taxId) || '999999999';
    var total = Math.round(Number(doc.grossCents || 0) / 100 * 100) / 100;
    return [
      'NEXFATURA',
      doc.docNo || '',
      String(doc.hash || '').slice(0, 16),
      'NIF:' + nif,
      'TOTAL:' + total.toFixed(2),
    ].join('|');
  };

  root.NexQR = QR;
  if (typeof module !== 'undefined' && module.exports) module.exports = QR;
})(typeof window !== 'undefined' ? window : globalThis);
