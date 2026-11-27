/**
 * fiscal/sha256.js — SHA-256 puro (sem dependências)
 *
 * PORQUÊ: o WebCrypto (crypto.subtle) só existe em secure contexts. Em
 * Cordova Android file:// normalmente é trustworthy, mas WebView antigas e
 * alguns WebViews customizados não garantem. A cadeia de hashes do AGT tem
 * de ser determinística em QUALQUER contexto — por isso a implementação é
 * local (o resultado é bit-a-bit igual ao do WebCrypto; testado contra os
 * vetores oficiais do FIPS 180-4).
 *
 * API:
 *   FiscalSha256.sha256Hex(input)        → "ba7816bf…"  (input: string|Uint8Array)
 *   FiscalSha256.sha256Bytes(input)      → Uint8Array(32)
 *   FiscalSha256.hmacSha256Hex(keyStr, msgStr) → HMAC-SHA256 (p/ uso futuro)
 */
(function (root) {
  'use strict';

  // K: constantes de ronda do FIPS 180-4 (64 × 32-bit, primeiros 32 bits das
  // partes fracionárias das raízes cúbicas dos primeiros 64 primos)
  var K = new Uint32Array([
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
  ]);

  function rotr(x, n) {
    return ((x >>> n) | (x << (32 - n))) >>> 0;
  }

  function toBytes(input) {
    if (typeof input === 'string') {
      if (typeof TextEncoder !== 'undefined') return new TextEncoder().encode(input);
      // Fallback UTF-8 manual (WebViews sem TextEncoder)
      var out = [];
      for (var i = 0; i < input.length; i++) {
        var c = input.charCodeAt(i);
        if (c < 0x80) out.push(c);
        else if (c < 0x800) out.push(0xc0 | (c >> 6), 0x80 | (c & 0x3f));
        else if (c >= 0xd800 && c <= 0xdbff && i + 1 < input.length) {
          var lo = input.charCodeAt(++i);
          var cp = ((c - 0xd800) << 10) + (lo - 0xdc00) + 0x10000;
          out.push(
            0xf0 | (cp >> 18),
            0x80 | ((cp >> 12) & 0x3f),
            0x80 | ((cp >> 6) & 0x3f),
            0x80 | (cp & 0x3f)
          );
        } else out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 0x3f), 0x80 | (c & 0x3f));
      }
      return new Uint8Array(out);
    }
    if (input instanceof Uint8Array) return input;
    if (input instanceof ArrayBuffer) return new Uint8Array(input);
    // Duck-typing entre realms (vm/iframe): instanceof falha cruzando realms,
    // Object.prototype.toString é fiável em qualquer realm
    var tag = Object.prototype.toString.call(input);
    if (tag === '[object Uint8Array]' || tag === '[object Uint8ClampedArray]') return input;
    if (tag === '[object ArrayBuffer]') return new Uint8Array(input);
    throw new Error('[FiscalSha256] input inválido: esperado string|Uint8Array|ArrayBuffer');
  }

  function sha256Bytes(input) {
    var msg = toBytes(input);
    var H = [
      0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab,
      0x5be0cd19,
    ];

    // Padding: msg + 0x80 + zeros + comprimento em bits (64-bit big-endian)
    var len = msg.length;
    var totalLen = Math.ceil((len + 9) / 64) * 64;
    var buf = new Uint8Array(totalLen);
    buf.set(msg);
    buf[len] = 0x80;
    var dv = new DataView(buf.buffer);
    var bitLen = len * 8;
    dv.setUint32(totalLen - 8, Math.floor(bitLen / 4294967296));
    dv.setUint32(totalLen - 4, bitLen >>> 0);

    var w = new Uint32Array(64);
    for (var off = 0; off < totalLen; off += 64) {
      var i;
      for (i = 0; i < 16; i++) w[i] = dv.getUint32(off + i * 4);
      for (i = 16; i < 64; i++) {
        var s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
        var s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
        w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
      }
      var a = H[0],
        b = H[1],
        c = H[2],
        d = H[3],
        e = H[4],
        f = H[5],
        g = H[6],
        h = H[7];
      for (i = 0; i < 64; i++) {
        var S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
        var ch = (e & f) ^ (~e & g);
        var t1 = (h + S1 + ch + K[i] + w[i]) >>> 0;
        var S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
        var maj = (a & b) ^ (a & c) ^ (b & c);
        var t2 = (S0 + maj) >>> 0;
        h = g;
        g = f;
        f = e;
        e = (d + t1) >>> 0;
        d = c;
        c = b;
        b = a;
        a = (t1 + t2) >>> 0;
      }
      H[0] = (H[0] + a) >>> 0;
      H[1] = (H[1] + b) >>> 0;
      H[2] = (H[2] + c) >>> 0;
      H[3] = (H[3] + d) >>> 0;
      H[4] = (H[4] + e) >>> 0;
      H[5] = (H[5] + f) >>> 0;
      H[6] = (H[6] + g) >>> 0;
      H[7] = (H[7] + h) >>> 0;
    }

    var out = new Uint8Array(32);
    var odv = new DataView(out.buffer);
    for (i = 0; i < 8; i++) odv.setUint32(i * 4, H[i]);
    return out;
  }

  function sha256Hex(input) {
    var bytes = sha256Bytes(input);
    var hex = '';
    for (var i = 0; i < bytes.length; i++) hex += (bytes[i] + 0x100).toString(16).slice(1);
    return hex;
  }

  // HMAC-SHA256 (RFC 2104) — disponível para uso futuro (ex.: ACK do servidor)
  function hmacSha256Hex(keyStr, msgStr) {
    var key = toBytes(keyStr);
    if (key.length > 64) key = sha256Bytes(key);
    var ipad = new Uint8Array(64);
    var opad = new Uint8Array(64);
    ipad.set(key);
    opad.set(key);
    for (var i = 0; i < 64; i++) {
      ipad[i] ^= 0x36;
      opad[i] ^= 0x5c;
    }
    var inner = sha256Bytes(concatBytes(ipad, toBytes(msgStr)));
    return sha256Hex(concatBytes(opad, inner));
  }

  function concatBytes(a, b) {
    var out = new Uint8Array(a.length + b.length);
    out.set(a);
    out.set(b, a.length);
    return out;
  }

  var api = { sha256Hex: sha256Hex, sha256Bytes: sha256Bytes, hmacSha256Hex: hmacSha256Hex };
  root.FiscalSha256 = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
