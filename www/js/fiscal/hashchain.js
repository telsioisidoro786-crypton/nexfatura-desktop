/**
 * fiscal/hashchain.js — Cadeia de hashes (AGT) + assinatura digital RSA-PSS
 *
 * FÓRMULA DO HASH (Decreto Presidencial 312/18 / SAF-T AO):
 *   Hash(n) = SHA256( InvoiceDate(AAAAAMMDD)
 *                   + SystemEntryDate(AAAAAMMDDHHMMSS)
 *                   + InvoiceNo
 *                   + GrossTotal("1234.56")
 *                   + Hash(n-1) )
 *   Gênesis: Hash(0) = "0" × 64.
 * Qualquer alteração retroativa a um documento quebra TODA a cadeia a jusante
 * — verificação O(n) em verifyAll().
 *
 * CHAVES: RSA-PSS 2048/SHA-256 via WebCrypto. A chave privada é gerada
 * NON-EXTRACTABLE e guardada como CryptoKey no IndexedDB (o browser nunca a
 * expõe). Se o ambiente não conseguir clonar CryptoKeys (ex.: emuladores de
 * IDB nos testes), cai para JWK exportado com storage:'jwk' — menos seguro,
 * mas funcional; produção Android deve preferir o caminho CryptoKey.
 */
(function (root) {
  'use strict';
  var Sha = root.FiscalSha256;
  var GENESIS = new Array(65).join('0'); // 64 zeros

  function subtle() {
    var c = typeof crypto !== 'undefined' ? crypto : null;
    return c && c.subtle ? c.subtle : null;
  }

  // ------------------------------------------------------------------ datas
  function pad(n, w) {
    return String(n).padStart(w || 2, '0');
  }
  /** ISO string | Date → "20260314" */
  function datePart(d) {
    var dt = d instanceof Date ? d : new Date(d);
    return String(dt.getFullYear()) + pad(dt.getMonth() + 1) + pad(dt.getDate());
  }
  /** ISO string | Date → "20260314153045" */
  function systemPart(d) {
    var dt = d instanceof Date ? d : new Date(d);
    return datePart(dt) + pad(dt.getHours()) + pad(dt.getMinutes()) + pad(dt.getSeconds());
  }

  /**
   * Hash encadeado de um documento.
   * @param {object} p { docNo, issuedAt, systemEntryAt, grossCents, prevHash }
   */
  function computeDocHash(p) {
    if (!p || !p.docNo || typeof p.grossCents !== 'number') {
      throw new Error('[FiscalHashChain] computeDocHash: campos em falta');
    }
    var gross = (Math.abs(p.grossCents) / 100).toFixed(2);
    var prev = p.prevHash || GENESIS;
    return Sha.sha256Hex(
      datePart(p.issuedAt) + systemPart(p.systemEntryAt) + p.docNo + gross + prev
    );
  }

  /** Recalcula o hash esperado do doc e compara com o armazenado. */
  function verifyLink(doc, prevHash) {
    if (!doc || !doc.hash) return { ok: false, reason: 'documento sem hash' };
    var expected = computeDocHash({
      docNo: doc.docNo,
      issuedAt: doc.issuedAt,
      systemEntryAt: doc.systemEntryAt,
      grossCents: doc.grossCents,
      prevHash: prevHash,
    });
    return { ok: expected === doc.hash, expected: expected, stored: doc.hash };
  }

  // ------------------------------------------------------------------ chaves
  function generatePair(exportable) {
    var s = subtle();
    if (!s) return Promise.reject(new Error('[FiscalHashChain] WebCrypto.subtle indisponível'));
    return s.generateKey(
      {
        name: 'RSA-PSS',
        modulusLength: 2048,
        publicExponent: new Uint8Array([1, 0, 1]),
        hash: 'SHA-256',
      },
      exportable === true,
      ['sign', 'verify']
    );
  }

  function b64(arrayBuffer) {
    var bytes = new Uint8Array(arrayBuffer);
    var bin = '';
    for (var i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    if (typeof btoa !== 'undefined') return btoa(bin);
    return Buffer.from(bytes).toString('base64');
  }

  function unb64(str) {
    var bin =
      typeof atob !== 'undefined' ? atob(str) : Buffer.from(str, 'base64').toString('binary');
    var out = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  /** "a1b2c3" → bytes (o hash da cadeia circula em HEX, não em base64). */
  function hexToBytes(hex) {
    var out = new Uint8Array(hex.length / 2);
    for (var i = 0; i < out.length; i++) out[i] = parseInt(hex.substr(i * 2, 2), 16);
    return out;
  }

  /**
   * Garante um par de chaves no db (idempotente).
   * 1.ª escolha: CryptoKey non-extractable (o browser nunca expõe a privada).
   * MAS alguns IndexedDB (fake-indexeddb nos testes, WebViews antigas) corrompem
   * a CryptoKey na clonagem estruturada — o defeito só se manifesta NO SIGN.
   * Por isso a rota cryptokey é VALIDADA com test-sign+verify; falhou ⇒ regenera
   * exportável e guarda JWK (menos seguro, mas funcional).
   * @returns {Promise<{keyId:number, storage:'cryptokey'|'jwk', record}>}
   */
  function ensureKeyPair(db) {
    return db.fiscalKeys
      .where('name')
      .equals('default')
      .first()
      .then(function (existing) {
        if (existing) return { keyId: existing.id, storage: existing.storage, record: existing };
        if (!subtle()) {
          throw new Error(
            '[FiscalHashChain] sem WebCrypto: assinatura desativada (hash-chain ativa)'
          );
        }
        var s = subtle();
        var addedId = null;
        return generatePair(false)
          .then(function (pair) {
            return db.fiscalKeys
              .add({
                name: 'default',
                storage: 'cryptokey',
                algorithm: 'RSA-PSS',
                modulusBits: 2048,
                privateKey: pair.privateKey,
                publicKey: pair.publicKey,
                createdAt: new Date().toISOString(),
              })
              .then(function (keyId) {
                addedId = keyId;
                // Validação END-TO-END do par ANTES de o considerar utilizável
                return s
                  .sign({ name: 'RSA-PSS', saltLength: 32 }, pair.privateKey, hexToBytes(GENESIS))
                  .then(function (sig) {
                    return s.verify(
                      { name: 'RSA-PSS', saltLength: 32 },
                      pair.publicKey,
                      sig,
                      hexToBytes(GENESIS)
                    );
                  })
                  .then(function (ok) {
                    if (!ok) throw new Error('[FiscalHashChain] par cryptokey falhou na validação');
                    return { keyId: keyId, storage: 'cryptokey', record: null };
                  });
              });
          })
          .catch(function () {
            // Fallback JWK: apaga o registo quebrado (se houve add) e regenera
            // exportável — nos testes é este caminho que corre (fake-indexeddb).
            var cleanup =
              addedId != null
                ? db.fiscalKeys.delete(addedId).catch(function () {})
                : Promise.resolve();
            return cleanup.then(function () {
              return generatePair(true).then(function (pair2) {
                return Promise.all([
                  s.exportKey('jwk', pair2.privateKey),
                  s.exportKey('jwk', pair2.publicKey),
                ]).then(function (jwks) {
                  return db.fiscalKeys
                    .add({
                      name: 'default',
                      storage: 'jwk',
                      algorithm: 'RSA-PSS',
                      modulusBits: 2048,
                      privateJwk: jwks[0],
                      publicJwk: jwks[1],
                      createdAt: new Date().toISOString(),
                    })
                    .then(function (keyId) {
                      return { keyId: keyId, storage: 'jwk', record: null };
                    });
                });
              });
            });
          });
      });
  }

  var cachedPrivate = null; // CryptoKey importada (modo jwk)

  function importPrivate(record) {
    if (cachedPrivate) return Promise.resolve(cachedPrivate);
    var s = subtle();
    return s
      .importKey('jwk', record.privateJwk, { name: 'RSA-PSS', hash: 'SHA-256' }, false, ['sign'])
      .then(function (k) {
        cachedPrivate = k;
        return k;
      });
  }

  /**
   * Assina um hash com RSA-PSS(SHA-256).
   * @returns {Promise<{signature:string, keyId:number, algorithm:string}>}
   */
  function signHash(db, hashHex) {
    return ensureKeyPair(db).then(function (kp) {
      return db.fiscalKeys.get(kp.keyId).then(function (record) {
        var s = subtle();
        var signPromise =
          record.storage === 'cryptokey'
            ? s.sign({ name: 'RSA-PSS', saltLength: 32 }, record.privateKey, hexToBytes(hashHex))
            : importPrivate(record).then(function (key) {
                return s.sign({ name: 'RSA-PSS', saltLength: 32 }, key, hexToBytes(hashHex));
              });
        return signPromise.then(function (sig) {
          return {
            signature: b64(sig),
            keyId: kp.keyId,
            algorithm: 'RSA-PSS/SHA-256',
            storage: record.storage,
          };
        });
      });
    });
  }

  /** Verifica assinatura contra a chave pública guardada. */
  function verifySignature(db, hashHex, signatureB64, keyId) {
    return db.fiscalKeys
      .get(keyId)
      .then(function (record) {
        if (!record) throw new Error('chave ' + keyId + ' inexistente');
        var s = subtle();
        var pub = record.storage === 'cryptokey' ? record.publicKey : record.publicJwk;
        var algo =
          record.storage === 'cryptokey' ? undefined : { name: 'RSA-PSS', hash: 'SHA-256' };
        return s.verify(
          algo || { name: 'RSA-PSS', saltLength: 32 },
          pub,
          unb64(signatureB64),
          hexToBytes(hashHex)
        );
      })
      .catch(function () {
        return false;
      });
  }

  var api = {
    GENESIS: GENESIS,
    computeDocHash: computeDocHash,
    verifyLink: verifyLink,
    ensureKeyPair: ensureKeyPair,
    signHash: signHash,
    verifySignature: verifySignature,
    datePart: datePart,
    systemPart: systemPart,
  };
  root.FiscalHashChain = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
