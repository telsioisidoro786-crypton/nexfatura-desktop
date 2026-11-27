/**
 * pdf.js — NexFatura (Mini-PDV Offline)
 * Gerador de PDF minimalista, escrito de raiz (sem bibliotecas externas).
 * Suporta acentuação portuguesa através da codificação WinAnsi (cp1252),
 * paginação automática em A4 e rodapé numerado em todas as páginas.
 *
 * API:
 *   var doc = window.Pdf.create({ company, meta, title, subtitle,
 *                                 generatedLine, footer });
 *   doc.heading('Resumo');
 *   doc.keyValueGrid([['Rótulo', 'Valor'], ...]);
 *   doc.table({ cols: [{label, w, align}], rows: [[...]] });  // w = peso relativo
 *   doc.note('linha pequena cinzenta');
 *   var blob = doc.build();  // → Promise<Blob> application/pdf
 */
(function (window) {
  'use strict';

  var PAGE_W = 595.28;
  var PAGE_H = 841.89;
  var MARGIN = 40;
  var USABLE_W = PAGE_W - MARGIN * 2;
  var FOOTER_Y = 30;

  // Cores institucionais (cinzas escuros/neutros, independentes do tema).
  var COLOR_TEXT = '0.13 0.16 0.22';
  var COLOR_MUTED = '0.42 0.45 0.50';
  var COLOR_LINE = '0.87 0.89 0.91';
  var COLOR_HEAD_FILL = '0.93 0.95 0.97';

  // ------------------------------------------------------------------
  // Codificação WinAnsi (cp1252) — acentos PT num só byte.
  // ------------------------------------------------------------------
  var CP1252_HIGH = {
    0x20ac: 0x80,
    0x201a: 0x82,
    0x0192: 0x83,
    0x201e: 0x84,
    0x2026: 0x85,
    0x2020: 0x86,
    0x2021: 0x87,
    0x02c6: 0x88,
    0x2030: 0x89,
    0x0160: 0x8a,
    0x2039: 0x8b,
    0x0152: 0x8c,
    0x017d: 0x8e,
    0x2018: 0x91,
    0x2019: 0x92,
    0x201c: 0x93,
    0x201d: 0x94,
    0x2022: 0x95,
    0x2013: 0x96,
    0x2014: 0x97,
    0x02dc: 0x98,
    0x2122: 0x99,
    0x0161: 0x9a,
    0x203a: 0x9b,
    0x0153: 0x9c,
    0x017e: 0x9e,
    0x0178: 0x9f,
  };

  function encodeWinAnsi(str) {
    var out = new Uint8Array(str.length * 2);
    var n = 0;
    for (var i = 0; i < str.length; i++) {
      var c = str.charCodeAt(i);
      if (c === 10 || c === 13) {
        out[n++] = c;
        continue;
      } // quebras de linha estruturais
      if (c >= 32 && c <= 126) {
        out[n++] = c;
        continue;
      }
      if (c === 0xa0) {
        out[n++] = 0x20;
        continue;
      } // espaço invisível
      if (c === 0x2212) {
        out[n++] = 0x2d;
        continue;
      } // sinal menos tipográfico
      if (c >= 160 && c <= 255) {
        out[n++] = c;
        continue;
      } // latim-1 direto
      if (CP1252_HIGH[c] !== undefined) {
        out[n++] = CP1252_HIGH[c];
        continue;
      }
      out[n++] = 0x3f; // '?'
    }
    return out.subarray(0, n);
  }

  function escapePdfString(s) {
    return String(s)
      .replace(/[\r\n\t]+/g, ' ')
      .replace(/\\/g, '\\\\')
      .replace(/\(/g, '\\(')
      .replace(/\)/g, '\\)');
  }

  function pad(n, len) {
    return String(n).padStart(len, '0');
  }

  // ------------------------------------------------------------------
  // Larguras Helvetica (unidades /1000) para medir/truncar/alinhamento.
  // ------------------------------------------------------------------
  var W_TABLE = (function () {
    var t = new Array(256);
    var seq = [
      [32, 278],
      [33, 278],
      [34, 355],
      [35, 556],
      [36, 556],
      [37, 889],
      [38, 667],
      [39, 191],
      [40, 333],
      [41, 333],
      [42, 389],
      [43, 584],
      [44, 278],
      [45, 333],
      [46, 278],
      [47, 278],
      [48, 556],
      [49, 556],
      [50, 556],
      [51, 556],
      [52, 556],
      [53, 556],
      [54, 556],
      [55, 556],
      [56, 556],
      [57, 556],
      [58, 278],
      [59, 278],
      [60, 584],
      [61, 584],
      [62, 584],
      [63, 556],
      [64, 1015],
      [65, 667],
      [66, 667],
      [67, 722],
      [68, 722],
      [69, 667],
      [70, 611],
      [71, 778],
      [72, 722],
      [73, 278],
      [74, 500],
      [75, 667],
      [76, 556],
      [77, 833],
      [78, 722],
      [79, 778],
      [80, 667],
      [81, 778],
      [82, 722],
      [83, 667],
      [84, 611],
      [85, 722],
      [86, 667],
      [87, 944],
      [88, 667],
      [89, 667],
      [90, 611],
      [91, 278],
      [92, 278],
      [93, 278],
      [94, 469],
      [95, 556],
      [96, 333],
      [97, 556],
      [98, 556],
      [99, 500],
      [100, 556],
      [101, 556],
      [102, 278],
      [103, 556],
      [104, 556],
      [105, 222],
      [106, 222],
      [107, 500],
      [108, 222],
      [109, 833],
      [110, 556],
      [111, 556],
      [112, 556],
      [113, 556],
      [114, 333],
      [115, 500],
      [116, 278],
      [117, 556],
      [118, 500],
      [119, 722],
      [120, 500],
      [121, 500],
      [122, 500],
      [123, 334],
      [124, 260],
      [125, 334],
      [126, 584],
    ];
    seq.forEach(function (pair) {
      t[pair[0]] = pair[1];
    });
    return t;
  })();

  // Larguras por letra base para acentuadas comuns.
  var ACCENT_BASE = {
    0xc0: 667,
    0xc1: 667,
    0xc2: 667,
    0xc3: 667,
    0xc4: 667,
    0xc5: 667,
    0xc7: 722,
    0xc8: 667,
    0xc9: 667,
    0xca: 667,
    0xcc: 278,
    0xcd: 278,
    0xce: 278,
    0xd2: 778,
    0xd3: 778,
    0xd4: 778,
    0xd5: 778,
    0xd6: 778,
    0xd9: 722,
    0xda: 722,
    0xdb: 722,
    0xdc: 722,
    0xe0: 556,
    0xe1: 556,
    0xe2: 556,
    0xe3: 556,
    0xe4: 556,
    0xe5: 556,
    0xe7: 500,
    0xe8: 556,
    0xe9: 556,
    0xea: 556,
    0xec: 222,
    0xed: 222,
    0xee: 222,
    0xf2: 556,
    0xf3: 556,
    0xf4: 556,
    0xf5: 556,
    0xf6: 556,
    0xf9: 556,
    0xfa: 556,
    0xfb: 556,
    0xfc: 556,
  };

  function measureText(text, size) {
    text = String(text);
    var w = 0;
    for (var i = 0; i < text.length; i++) {
      var c = text.charCodeAt(i);
      var cw = c < 256 && W_TABLE[c] ? W_TABLE[c] : ACCENT_BASE[c] || 500;
      w += cw;
    }
    return (w / 1000) * size;
  }

  /** Corta o texto (com reticências) para caber em maxWidth pontos. */
  function fitText(text, maxWidth, size) {
    text = String(text);
    if (measureText(text, size) <= maxWidth) return text;
    var ell = '\u2026';
    while (text.length > 1 && measureText(text + ell, size) > maxWidth) {
      text = text.slice(0, -1);
    }
    return text + ell;
  }

  // ------------------------------------------------------------------
  // Construtor do documento.
  // ------------------------------------------------------------------
  function create(opts) {
    opts = opts || {};
    var pages = [[]];
    var ops = pages[0];
    var y = PAGE_H - MARGIN;

    function newPage() {
      ops = [];
      pages.push(ops);
      y = PAGE_H - MARGIN;
    }

    function ensure(space) {
      if (y - space <= MARGIN + FOOTER_Y + 14) newPage();
    }

    function drawText(x, yy, text, size, bold, color, align, boxWidth) {
      var font = bold ? '/F2' : '/F1';
      text = String(text);
      if (align === 'right') {
        x = x + (boxWidth || 0) - measureText(text, size);
      } else if (align === 'center') {
        x = x + ((boxWidth || 0) - measureText(text, size)) / 2;
      }
      ops.push(
        'BT ' +
          font +
          ' ' +
          size +
          ' Tf ' +
          color +
          ' ' +
          x.toFixed(2) +
          ' ' +
          yy.toFixed(2) +
          ' Td (' +
          escapePdfString(text) +
          ') Tj ET'
      );
    }

    function hLine(yy, color, width) {
      ops.push(
        color +
          ' RG ' +
          (width || 0.6) +
          ' w ' +
          MARGIN +
          ' ' +
          yy.toFixed(2) +
          ' m ' +
          (PAGE_W - MARGIN) +
          ' ' +
          yy.toFixed(2) +
          ' l S'
      );
    }

    // ---- Cabeçalho (só primeira página) ----
    y -= 16;
    drawText(MARGIN, y, opts.company || 'NexFatura', 15, true, COLOR_TEXT);
    var metaLines = String(opts.meta || '')
      .split('\n')
      .filter(function (l) {
        return l.trim();
      });
    metaLines.forEach(function (line) {
      y -= 11.5;
      drawText(MARGIN, y, line, 8.5, false, COLOR_MUTED);
    });
    y -= 10;
    hLine(y, COLOR_LINE, 1);
    y -= 20;
    drawText(MARGIN, y, opts.title || 'Relatório', 13, true, COLOR_TEXT);
    y -= 13.5;
    drawText(
      MARGIN,
      y,
      [opts.subtitle, opts.generatedLine].filter(Boolean).join('    ·    '),
      9,
      false,
      COLOR_MUTED
    );
    y -= 12;
    hLine(y, COLOR_LINE, 0.8);

    var api = {};

    api.space = function (h) {
      y -= h || 10;
    };

    api.note = function (text) {
      ensure(14);
      y -= 13;
      drawText(MARGIN, y, text, 8.5, false, COLOR_MUTED);
    };

    api.heading = function (text) {
      ensure(34);
      y -= 24;
      drawText(MARGIN, y, text, 11, true, COLOR_TEXT);
      y -= 5;
      hLine(y, COLOR_LINE, 0.8);
    };

    /** Grelha 2 colunas: [['Rótulo', 'Valor'], ...] */
    api.keyValueGrid = function (pairs) {
      var colW = USABLE_W / 2;
      pairs.forEach(function (pair, idx) {
        if (idx % 2 === 0) ensure(30);
        var cx = MARGIN + (idx % 2) * colW;
        if (idx % 2 === 0) y -= 26;
        drawText(cx, y - 8, pair[0], 8.5, false, COLOR_MUTED);
        drawText(cx, y - 19, pair[1], 11, true, COLOR_TEXT);
      });
      y -= 6;
    };

    /**
     * Tabela com cabeçalho repetido a cada página.
     * cols: [{label, w (peso relativo), align ('left'|'right')}]
     */
    api.table = function (spec) {
      var cols = spec.cols || [];
      var rows = spec.rows || [];
      if (!cols.length || !rows.length) return;

      var totalWeight = cols.reduce(function (sum, c) {
        return sum + (c.w || 1);
      }, 0);
      var xs = [];
      var acc = MARGIN;
      cols.forEach(function (c) {
        xs.push(acc);
        acc += ((c.w || 1) / totalWeight) * USABLE_W;
      });

      var ROW_H = 17;
      var HEAD_H = 19;

      function drawHeaderRow() {
        ensure(HEAD_H + ROW_H);
        ops.push(
          COLOR_HEAD_FILL +
            ' rg ' +
            MARGIN +
            ' ' +
            (y - HEAD_H).toFixed(2) +
            ' ' +
            USABLE_W.toFixed(2) +
            ' ' +
            HEAD_H.toFixed(2) +
            ' re f'
        );
        cols.forEach(function (c, i) {
          drawText(
            xs[i] + 4,
            y - 13,
            c.label,
            9,
            true,
            COLOR_TEXT,
            c.align,
            ((c.w || 1) / totalWeight) * USABLE_W - 8
          );
        });
        y -= HEAD_H;
        hLine(y, COLOR_LINE, 0.6);
      }

      drawHeaderRow();
      rows.forEach(function (row, rIdx) {
        if (rIdx % 2 === 1) {
          // sombreado alternado suave
          ensure(ROW_H);
          ops.push(
            '0.965 0.97 0.975 rg ' +
              MARGIN +
              ' ' +
              (y - ROW_H).toFixed(2) +
              ' ' +
              USABLE_W.toFixed(2) +
              ' ' +
              ROW_H.toFixed(2) +
              ' re f'
          );
        }
        ensure(ROW_H);
        y -= ROW_H;
        cols.forEach(function (c, i) {
          drawText(
            xs[i] + 4,
            y + 4.5,
            fitText(row[i], ((c.w || 1) / totalWeight) * USABLE_W - 8, 9),
            9,
            false,
            COLOR_TEXT,
            c.align,
            ((c.w || 1) / totalWeight) * USABLE_W - 8
          );
        });
        hLine(y, COLOR_LINE, 0.35);
      });
      y -= 6;
    };

    /** Constrói o PDF final. Devolve Promise<Blob>. */
    api.build = function () {
      var totalPages = pages.length;

      // Rodapés (todas as páginas).
      pages.forEach(function (pageOps, pIdx) {
        pageOps.push(
          COLOR_LINE +
            ' RG 0.6 w ' +
            MARGIN +
            ' ' +
            (FOOTER_Y + 10) +
            ' m ' +
            (PAGE_W - MARGIN) +
            ' ' +
            (FOOTER_Y + 10) +
            ' l S'
        );
        var footFont = '/F1 8 Tf ' + COLOR_MUTED + ' rg ';
        var left = opts.footer || 'NexFatura';
        pageOps.push(
          'BT ' + footFont + MARGIN + ' ' + FOOTER_Y + ' Td (' + escapePdfString(left) + ') Tj ET'
        );
        var right = 'Página ' + (pIdx + 1) + ' de ' + totalPages;
        var rx = PAGE_W - MARGIN - measureText(right, 8);
        pageOps.push(
          'BT ' +
            footFont +
            rx.toFixed(2) +
            ' ' +
            FOOTER_Y +
            ' Td (' +
            escapePdfString(right) +
            ') Tj ET'
        );
      });

      // ---- Montagem dos objetos ----
      var chunks = []; // Uint8Arrays pela ordem final
      var offsets = []; // offset do objeto i+1
      var length = 0;

      function pushObj(id, bodyStr) {
        offsets[id] = length;
        var head = encodeWinAnsi(id + ' 0 obj\n');
        var body = encodeWinAnsi(bodyStr);
        chunks.push(head);
        length += head.length;
        chunks.push(body);
        length += body.length;
        var tail = encodeWinAnsi('\nendobj\n');
        chunks.push(tail);
        length += tail.length;
      }

      chunks.push(encodeWinAnsi('%PDF-1.4\n%\u00E2\u00E3\u00CF\u00D3\n'));
      length = chunks[0].length;

      var pageCount = pages.length;
      var kidsIds = [];
      var streamObjs = [];

      pushObj(1, '<< /Type /Catalog /Pages 2 0 R >>');

      var infoDate = new Date();
      var dstr =
        'D:' +
        infoDate.getFullYear() +
        pad(infoDate.getMonth() + 1, 2) +
        pad(infoDate.getDate(), 2) +
        pad(infoDate.getHours(), 2) +
        pad(infoDate.getMinutes(), 2) +
        pad(infoDate.getSeconds(), 2);
      var infoId = 5 + pageCount * 2;
      pushObj(
        2,
        '<< /Type /Pages /Count ' +
          pageCount +
          ' /Kids [' +
          pages
            .map(function (_, i) {
              return 5 + i * 2 + ' 0 R';
            })
            .join(' ') +
          ' ] >>'
      );
      pushObj(
        3,
        '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>'
      );
      pushObj(
        4,
        '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>'
      );

      pages.forEach(function (pageOpsArr, i) {
        var pageId = 5 + i * 2;
        var contentId = pageId + 1;
        var contentBody = pageOpsArr.join('\n');
        var contentBytes = encodeWinAnsi(contentBody);
        pushObj(
          pageId,
          '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ' +
            PAGE_W +
            ' ' +
            PAGE_H +
            '] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ' +
            contentId +
            ' 0 R >>'
        );
        streamObjs.push({
          id: contentId,
          bytes: contentBytes,
          head: '<< /Length ' + contentBytes.length + ' >>\nstream\n',
          tail: '\nendstream',
        });
      });

      pushObj(
        infoId,
        '<< /Title (' +
          escapePdfString(opts.title || 'Relatório') +
          ') /Producer (NexFatura Mini-PDV Offline) /Creator (NexFatura) /CreationDate (' +
          dstr +
          ') >>'
      );

      // Streams escritos manualmente (binário puro).
      streamObjs.forEach(function (so) {
        offsets[so.id] = length;
        var headBytes = encodeWinAnsi(so.id + ' 0 obj\n' + so.head);
        var tailBytes = encodeWinAnsi(so.tail + '\nendobj\n');
        chunks.push(headBytes);
        length += headBytes.length;
        chunks.push(so.bytes);
        length += so.bytes.length;
        chunks.push(tailBytes);
        length += tailBytes.length;
      });

      var maxObj = Math.max(infoId, 5 + (pageCount - 1) * 2 + 1);
      var xrefOffset = length;
      var xref = 'xref\n0 ' + (maxObj + 1) + '\n';
      xref += '0000000000 65535 f \n';
      for (var oid = 1; oid <= maxObj; oid++) {
        if (offsets[oid] === undefined) {
          xref += '0000000000 65535 f \n';
        } else {
          xref += pad(offsets[oid], 10) + ' 00000 n \n';
        }
      }
      xref +=
        'trailer\n<< /Size ' +
        (maxObj + 1) +
        ' /Root 1 0 R /Info ' +
        infoId +
        ' 0 R >>\n' +
        'startxref\n' +
        xrefOffset +
        '\n%%EOF';

      chunks.push(encodeWinAnsi(xref));

      var total = 0;
      chunks.forEach(function (ch) {
        total += ch.length;
      });
      var bytes = new Uint8Array(total);
      var pos = 0;
      chunks.forEach(function (ch) {
        bytes.set(ch, pos);
        pos += ch.length;
      });

      return new Blob([bytes], { type: 'application/pdf' });
    };

    return api;
  }

  window.Pdf = {
    create: create,
  };
})(window);
