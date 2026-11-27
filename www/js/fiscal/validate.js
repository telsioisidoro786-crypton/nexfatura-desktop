/**
 * fiscal/validate.js — Schemas de validação (sem dependências)
 *
 * Validação mínima mas rigorosa: o motor fiscal recusa SEMPRE dados mal
 * formados (fail-closed) — um documento fiscal inválido não pode existir.
 * NIF angolano: 9 dígitos; "999999999" é o NIF do consumidor final (AGT).
 */
(function (root) {
  'use strict';

  var DOC_TYPES = ['FT', 'NC', 'ND'];

  /** NIF AO: 9 dígitos. Consumidor final: 999999999. */
  function isValidNIF(nif) {
    return typeof nif === 'string' && /^\d{9}$/.test(nif);
  }

  function typeOf(v) {
    if (v === null) return 'null';
    if (Array.isArray(v)) return 'array';
    return typeof v;
  }

  /**
   * @param {object} schema { campo: {type, required, min, max, enum, pattern, custom} }
   * @param {object} obj dados
   * @param {string} [prefix] caminho p/ erros aninhados
   * @returns {Array<{path, msg}>} vazio se válido
   */
  function validate(schema, obj, prefix) {
    var errors = [];
    prefix = prefix || '';
    if (obj === null || typeof obj !== 'object') {
      return [{ path: prefix || 'root', msg: 'esperado objeto, recebeu ' + typeOf(obj) }];
    }
    Object.keys(schema).forEach(function (field) {
      var rule = schema[field];
      var value = obj[field];
      var path = prefix + field;
      var missing = value === undefined || value === null || value === '';
      if (missing) {
        if (rule.required) errors.push({ path: path, msg: 'obrigatório' });
        return;
      }
      if (
        rule.type === 'int' &&
        (!Number.isInteger(value) || (rule.min !== undefined && value < rule.min))
      ) {
        errors.push({ path: path, msg: 'inteiro ≥ ' + (rule.min !== undefined ? rule.min : '0') });
        return;
      }
      if (rule.type === 'string' && typeof value !== 'string') {
        errors.push({ path: path, msg: 'esperado string, recebeu ' + typeOf(value) });
        return;
      }
      if (rule.type === 'array') {
        if (!Array.isArray(value)) {
          errors.push({ path: path, msg: 'esperado array' });
          return;
        }
        if (rule.minItems !== undefined && value.length < rule.minItems) {
          errors.push({ path: path, msg: 'mínimo ' + rule.minItems + ' item(ns)' });
        }
        if (rule.items) {
          value.forEach(function (item, i) {
            errors = errors.concat(validate(rule.items, item, path + '[' + i + '].'));
          });
        }
        return;
      }
      if (rule.enum && rule.enum.indexOf(value) === -1) {
        errors.push({ path: path, msg: 'fora de ' + JSON.stringify(rule.enum) });
        return;
      }
      if (rule.pattern && !rule.pattern.test(String(value))) {
        errors.push({ path: path, msg: 'não corresponde a ' + String(rule.pattern) });
        return;
      }
      if (rule.max !== undefined && String(value).length > rule.max) {
        errors.push({ path: path, msg: 'comprimento máximo ' + rule.max });
        return;
      }
      if (rule.custom) {
        var err = rule.custom(value);
        if (err) errors.push({ path: path, msg: err });
      }
    });
    return errors;
  }

  function assert(schema, obj, prefix) {
    var errors = validate(schema, obj, prefix);
    if (errors.length) {
      var e = new Error(
        '[Fiscal] documento inválido: ' +
          errors
            .map(function (er) {
              return er.path + ' (' + er.msg + ')';
            })
            .join('; ')
      );
      e.name = 'FiscalValidationError';
      e.errors = errors;
      throw e;
    }
    return true;
  }

  var customerSchema = {
    name: { type: 'string', required: true, max: 200 },
    taxId: {
      type: 'string',
      required: true,
      custom: function (v) {
        return isValidNIF(v) ? null : 'NIF inválido (9 dígitos)';
      },
    },
  };

  var lineSchema = {
    description: { type: 'string', required: true, max: 200 },
    productCode: { type: 'string', max: 60 },
    unitPriceCents: { type: 'int', required: true, min: 0 },
    qtyMilli: { type: 'int', required: true, min: 1 },
    rateKey: {
      type: 'string',
      required: true,
      enum: Object.keys({
        IVA_NOR: 1,
        IVA_RED: 1,
        IVA_ISE: 1,
        OUT: 1,
      }),
    },
    discountPct: { type: 'int', min: 0 },
    exemptionReason: { type: 'string', max: 120 },
  };

  var invoiceInputSchema = {
    type: { type: 'string', required: true, enum: DOC_TYPES },
    series: { type: 'string', pattern: /^[A-Z0-9]{1,8}$/ },
    year: { type: 'int', min: 2000 },
    customer: {
      type: 'object',
      items: {
        name: { type: 'string', required: true, max: 200 },
        taxId: {
          type: 'string',
          custom: function (v) {
            return isValidNIF(v) ? null : 'NIF inválido (9 dígitos)';
          },
        },
      },
    },
    lines: { type: 'array', required: true, minItems: 1, items: lineSchema },
    issuedAt: { type: 'string', max: 40 },
    withholdingPct: { type: 'int', min: 0 },
    sourceRef: {
      type: 'object',
      items: { saleId: { type: 'int', min: 0 }, saleReceipt: { type: 'string', max: 60 } },
    },
  };

  var api = {
    validate: validate,
    assert: assert,
    isValidNIF: isValidNIF,
    DOC_TYPES: DOC_TYPES,
    schemas: {
      customer: customerSchema,
      line: lineSchema,
      invoiceInput: invoiceInputSchema,
    },
  };
  root.FiscalValidate = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
