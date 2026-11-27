/**
 * print-queue.js — NexFatura v1.7 "Impressão à prova de loja"
 *
 * Fila FIFO pura para serializar trabalhos de impressão. Motivo de existir:
 * impressões concorrentes (recibo + etiquetas, dois toques rápidos)
 * entrelaçavam bytes no mesmo socket Bluetooth → lixo impresso.
 *
 *   PrintQueue.enqueue(jobFn)  → Promise com o resultado do job
 *   PrintQueue.pending()       → nº de jobs à espera/em execução
 *
 * Garantias:
 *  - Um job corre SEMPRE sozinho: o seguinte só arranca após o anterior
 *    resolver ou rejeitar.
 *  - Falha é ISOLADA: um job rejeitado não contamina a cadeia interna —
 *    os seguintes correm na mesma; só a Promise devolvida ao chamador
 *    desse job rejeita.
 *  - Zero dependências, sem DOM — testável em node:test (suite do projeto).
 */
(function (window) {
  'use strict';

  var chain = Promise.resolve(); // cadeia interna, nunca fica rejeitada
  var pendingCount = 0;

  function enqueue(jobFn) {
    if (typeof jobFn !== 'function') {
      return Promise.reject(new Error('PrintQueue.enqueue espera uma função.'));
    }
    pendingCount += 1;

    var result = chain
      .then(function () {
        return jobFn();
      })
      .then(
        function (value) {
          pendingCount -= 1;
          return value;
        },
        function (err) {
          pendingCount -= 1;
          throw err;
        }
      );

    // A cadeia interna engole a rejeição (mantém-se "resolved") mas só DEPOIS
    // de este job terminar — a serialização fica garantida mesmo com falhas.
    chain = result.then(
      function () {},
      function () {}
    );

    return result;
  }

  function pending() {
    return pendingCount;
  }

  /** Uso interno/testes: repõe o estado da fila. */
  function _reset() {
    chain = Promise.resolve();
    pendingCount = 0;
  }

  // Compatibilidade: manter global window.PrintQueue
  if (typeof window !== 'undefined') {
    window.PrintQueue = { enqueue: enqueue, pending: pending, _reset: _reset };
  }
})(window);
