/**
 * sync.js — NexFatura v1.18 — Sincronização Celular <-> Desktop
 *
 * A mesma LICENÇA liga os dois dispositivos da mesma empresa.
 * Os dados são sempre CIFRADOS com AES-GCM (CryptoNexFatura, chave já na RAM
 * após o login) antes de saírem do dispositivo — o servidor vê só ciphertext.
 *
 * Dois transportes:
 *   Nuvem: POST /api/sync/push + GET /api/sync/pull (nexfatura-control)
 *   USB:   ficheiro .enc na pasta Download/NexFatura/ (leitura/escrita por
 *          FileReader no APK e pela ponte Desktop no Electron)
 *
 * MERGE (não substitui tudo como o backup):
 *   - Tabelas com chave única (sales.receiptNumber, fiscalDocs.docKey,
 *     products.barcode, etc.): importa só registos que ainda não existem.
 *   - Documentos fiscais NUNCA são alterados (append-only, hooks do motor).
 *   - Outras tabelas: "última alteração ganha" por updatedAt/createdAt.
 */
(function (root) {
  'use strict';

  var Sync = {};
  var PASTA_USB = 'NexFatura';
  var _config = { autoPush: true, autoPullOnStart: true };
  var _ultimoResultado = null;

  function activation() {
    return root.Activation;
  }

  function endpoint() {
    var a = activation();
    return a ? a.endpoint() : 'http://127.0.0.1:8787';
  }

  function licenseId() {
    var a = activation();
    var info = a && a.info ? a.info() : null;
    return info ? info.licenseId : null;
  }

  function installationId() {
    var a = activation();
    return a ? a.installationId() : null;
  }

  function prontos() {
    var a = activation();
    return !!(a && a.isActive() && root.CryptoNexFatura && root.CryptoNexFatura.isReady() && window.exportBackupData);
  }

  /** Snapshot cifrado: JSON do backup v1 dentro de AES-GCM. */
  async function criarSnapshot() {
    var backup = await window.exportBackupData(); // já descriptografado pelos hooks de leitura
    var envelope = await root.CryptoNexFatura.encryptObject({
      app: 'NexFatura',
      syncVersion: 2,
      exportedAt: new Date().toISOString(),
      installationId: installationId(),
      licenseId: licenseId(),
      data: backup.data || backup,
    });
    return {
      texto: JSON.stringify(envelope),
      payloadHash: envelope && envelope.ct ? String(envelope.ct).slice(0, 24) : '',
    };
  }

  /** Verifica integridade e descriptografa um snapshot recebido. */
  async function lerSnapshot(texto) {
    var obj = root.DbGuard && root.DbGuard.safeParse
      ? root.DbGuard.safeParse(texto)
      : JSON.parse(texto);
    if (!obj || !obj.ct || !obj.iv) throw new Error('Snapshot inválido ou não cifrado.');
    var claro = await root.CryptoNexFatura.decryptObject(obj);
    if (!claro || !claro.data) throw new Error('Não foi possível descriptografar o snapshot.');
    if (claro.licenseId && licenseId() && claro.licenseId !== licenseId()) {
      throw new Error('Este snapshot pertence a outra empresa (licença diferente).');
    }
    // v1.26 — versão maior = formato desconhecido; falhar em vez de merge cego.
    if (Number(claro.syncVersion || 1) > 2) {
      throw new Error('Snapshot de versão mais recente — atualize a aplicação antes de sincronizar.');
    }
    return claro;
  }

  // ---------------------------------------------------------------------------
  // MERGE — reaproveita importBackupData mas com插入 por chave, sem clear()
  // ---------------------------------------------------------------------------
  var TABELAS_COM_CHAVE = {
    sales: 'receiptNumber',
    fiscalDocs: 'docKey',
    products: 'barcode',
    categories: 'name',
    users: 'username',
    proformaDocs: 'number',
    // v1.26 — chaves naturais para as tabelas que antes caíam no merge por id
    // (colisão silenciosa entre APK e Desktop).
    stockBatches: 'key',
    expenses: null,
    recurring: null,
    fiscalCounters: 'key',
    fiscalSyncQueue: null, // ++id — colisão possível, mas fila é efémera
    fiscalKeys: 'name',
    proformaCounters: 'key',
    printers: null,
    customers: null,
    suppliers: null,
    deliveries: null,
    purchases: null,
    returns: null,
    payables: null,
    stockMovements: null,
    registerSessions: null,
    registerMovements: null,
    creditTx: null,
    settings: null,
    securityLockouts: null,
  };

  async function aplicarMerge(claro) {
    var db = root.db;
    if (!db) throw new Error('Base de dados indisponível.');
    var dados = claro.data || {};
    var resultado = { inseridos: 0, atualizados: 0, ignorados: 0, tabelas: [] };

    // Tabelas presentes no backup padrão; as fiscais entram só se existirem
    // (e são sempre append-only — nunca atualizamos documentos fiscais).
    var tabelas = Object.keys(dados).filter(function (t) {
      return Array.isArray(dados[t]) && db[t];
    });

    for (var i = 0; i < tabelas.length; i++) {
      var tabela = tabelas[i];
      var linhas = dados[tabela];
      var chave = TABELAS_COM_CHAVE[tabela];
      var existentes = await db[tabela].toArray();
      var mapa = {};
      existentes.forEach(function (r) {
        if (chave && r[chave] != null) mapa[String(r[chave])] = r;
        else if (r.id != null) mapa['id:' + r.id] = r;
      });

      var paraInserir = [];
      var paraAtualizar = [];
      linhas.forEach(function (linha) {
        var k = chave && linha[chave] != null ? String(linha[chave]) : (linha.id != null ? 'id:' + linha.id : null);
        if (!k) return;

        if (tabela === 'fiscalDocs') {
          // NUNCAalterar documento fiscal existente. Só inserir os que faltam.
          if (!mapa[k]) {
            paraInserir.push(linha);
            mapa[k] = linha;
          } else {
            resultado.ignorados++;
          }
          return;
        }

        var atual = mapa[k];
        if (!atual) {
          paraInserir.push(linha);
          mapa[k] = linha;
          return;
        }

        // Outras tabelas: última alteração ganha.
        var tNova = Date.parse(linha.updatedAt || linha.createdAt || 0) || 0;
        var tAtual = Date.parse(atual.updatedAt || atual.createdAt || 0) || 0;
        if (tNova > tAtual) {
          paraAtualizar.push({ id: atual.id, dados: Object.assign({}, atual, linha, { id: atual.id }) });
        } else {
          resultado.ignorados++;
        }
      });

      for (var k2 = 0; k2 < paraAtualizar.length; k2++) {
        try {
          await db[tabela].update(paraAtualizar[k2].id, paraAtualizar[k2].dados);
          resultado.atualizados++;
        } catch (_) { resultado.ignorados++; }
      }

      if (paraInserir.length) {
        try {
          await db[tabela].bulkAdd(paraInserir);
          resultado.inseridos += paraInserir.length;
        } catch (e) {
          // Colisões inesperadas (índice único) — ignorar a linha conflituosa.
          for (var j = 0; j < paraInserir.length; j++) {
            try { await db[tabela].add(paraInserir[j]); resultado.inseridos++; }
            catch (_) { resultado.ignorados++; }
          }
        }
      }
      resultado.tabelas.push(tabela);
    }
    _ultimoResultado = resultado;
    return resultado;
  }

  // ---------------------------------------------------------------------------
  // TRANSPORTE NUVEM
  // ---------------------------------------------------------------------------
  Sync.pushNuvem = async function () {
    if (!prontos()) throw new Error('Ative a licença e faça login antes de sincronizar.');
    var snap = await criarSnapshot();
    var r = await fetchSync(endpoint() + '/api/sync/push', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        installationId: installationId(),
        payload: snap.texto,
        exportedAt: new Date().toISOString(),
        deviceLabel: (root.device && (root.device.model || root.device.platform)) || 'dispositivo',
      }),
    });
    if (!r.ok) throw new Error('Falha ao enviar (servidor ' + r.status + ').');
    var b = await r.json();
    return { ok: true, hash: b.hash };
  };

  /** v1.26.3 — fetch de sync com erro orientativo (Failed to fetch → IP do PC). */
  async function fetchSync(url, opcoes) {
    try {
      return await fetch(url, opcoes);
    } catch (e) {
      throw new Error(
        'Não foi possível ligar ao painel em ' + endpoint() +
        '. Confirme que o PC e o telemóvel estão na mesma rede, que o painel está ligado ' +
        'e que em Definições → Servidor de Controlo está o IP do PC (ex.: http://192.168.1.10:8787), não 127.0.0.1.'
      );
    }
  }

  Sync.pullNuvem = async function () {
    if (!prontos()) throw new Error('Ative a licença e faça login antes de sincronizar.');
    var url = endpoint() + '/api/sync/pull?installationId=' + encodeURIComponent(installationId());
    var r = await fetchSync(url, { cache: 'no-store' });
    if (!r.ok) throw new Error('Falha ao receber (servidor ' + r.status + ').');
    var b = await r.json();
    if (!b.snapshot) return { ok: true, mudancas: 0, mensagem: 'Sem dados de outro dispositivo ainda.' };
    var claro = await lerSnapshot(b.snapshot.payload);
    var res = await aplicarMerge(claro);
    // v1.26 — reportar atualizações e ignorados, não só inseridos.
    return {
      ok: true,
      mudancas: res.inseridos,
      atualizados: res.atualizados || 0,
      ignorados: res.ignorados || 0,
      de: b.snapshot.deviceLabel,
      em: b.snapshot.receivedAt,
    };
  };

  Sync.sincronizar = async function () {
    var push = await Sync.pushNuvem();
    var pull = await Sync.pullNuvem();
    return { push: push, pull: pull };
  };

  // ---------------------------------------------------------------------------
  // TRANSPORTE USB (ficheiro .enc)
  // ---------------------------------------------------------------------------
  Sync.exportarParaUSB = async function (nome) {
    if (!prontos()) throw new Error('Ative a licença e faça login antes de sincronizar.');
    var snap = await criarSnapshot();
    var nomeArquivo = nome || ('nexfatura-sync-' + installationId() + '.enc');

    // Electron: escreve diretamente na pasta Download/NexFatura.
    if (root.Desktop && root.Desktop.gravarFicheiroSync) {
      await root.Desktop.gravarFicheiroSync(nomeArquivo, snap.texto);
      return { ok: true, nome: nomeArquivo, destino: 'Download/' + PASTA_USB + '/' };
    }

    // APK/browser: guarda via blob (o utilizador escolhe a pasta, tipicamente Download).
    var blob = new Blob([snap.texto], { type: 'application/octet-stream' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = nomeArquivo;
    document.body.appendChild(a);
    a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
    return { ok: true, nome: nomeArquivo, destino: 'transferência' };
  };

  Sync.importarDeUSB = function (file) {
    return new Promise(function (resolve, reject) {
      if (!file) return reject(new Error('Ficheiro não selecionado.'));
      var reader = new FileReader();
      reader.onload = async function () {
        try {
          var claro = await lerSnapshot(String(reader.result));
          var res = await aplicarMerge(claro);
          resolve({ ok: true, inseridos: res.inseridos, ignorados: res.ignorados });
        } catch (e) { reject(e); }
      };
      reader.onerror = function () { reject(new Error('Falha ao ler o ficheiro.')); };
      reader.readAsText(file);
    });
  };

  /** Importa diretamente do caminho USB no desktop (via ponte Electron). */
  Sync.importarDeUSBPath = async function (caminho) {
    if (!root.Desktop || !root.Desktop.lerFicheiroSync) throw new Error('Disponível só no desktop.');
    var texto = await root.Desktop.lerFicheiroSync(caminho);
    var claro = await lerSnapshot(texto);
    var res = await aplicarMerge(claro);
    return { ok: true, inseridos: res.inseridos, ignorados: res.ignorados };
  };

  Sync.listarFicheirosUSB = function () {
    if (!root.Desktop || !root.Desktop.listarFicheirosSync) return Promise.resolve([]);
    return root.Desktop.listarFicheirosSync();
  };

  Sync.ultimoResultado = function () { return _ultimoResultado; };
  Sync.configurar = function (opts) {
    Object.assign(_config, opts || {});
    return _config;
  };

  /** Sync automático: push ao arrancar e quando fica online. */
  Sync.init = function () {
    if (!_config.autoPush) return Promise.resolve(false);
    var tentar = function () {
      Sync.sincronizar().catch(function () {});
    };
    if (prontos()) setTimeout(tentar, 6000);
    root.addEventListener && root.addEventListener('online', function () {
      if (prontos()) setTimeout(tentar, 2000);
    });
    return Promise.resolve(true);
  };

  root.Sync = Sync;
  if (typeof module !== 'undefined' && module.exports) module.exports = Sync;
})(typeof window !== 'undefined' ? window : globalThis);
