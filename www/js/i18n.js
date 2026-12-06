/**
 * i18n.js — NexFatura — Sistema de internacionalização (v1.11)
 *
 * Tradução via JSON + atributos data-i18n no HTML.
 *
 * Uso no HTML:
 *   <span data-i18n="chave">fallback</span>
 *   <input data-i18n-placeholder="chave.placeholder" placeholder="fallback">
 *   <button data-i18n="chave">fallback</button>
 *
 * Uso no JS:
 *   App.t('chave')              — traduz uma chave
 *   App.tHtml('chave')         — traduz e retorna HTML seguro (para <strong> etc.)
 *   App.translatePage()        — re-traduz todos os data-i18n no DOM
 *   App.setLanguage(lang)      — muda lingua, traduz e guarda em settings
 *   App.getLanguage()          — lingua ativa
 *
 * Chaves de tradução: www/i18n/<lang>.json
 */
(function (window) {
  'use strict';

  var i18n = {};

  // Registo de traduções carregadas: { 'pt-AO': { chave: texto }, ... }
  var _translations = {};
  var _currentLang = 'pt-AO';

  // Escapa HTML para evitar XSS em valores interpolados
  function escapeHtml(str) {
    if (str == null) return '';
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;');
  }

  // Idiomas suportados
  var LANGUAGES = [
    { code: 'pt-AO', label: 'Português (Angola)' },
    { code: 'en', label: 'English' },
    { code: 'fr', label: 'Français' },
    { code: 'es', label: 'Español' },
  ];

  // -----------------------------------------------------------------------
  // Carregamento de traduções (JSON via fetch, com cache)
  // -----------------------------------------------------------------------

  i18n.load = function (lang) {
    if (_translations[lang]) return Promise.resolve(_translations[lang]);
    var url = `i18n/${lang}.json`;
    return fetch(url)
      .then(function (r) {
        if (!r.ok) throw new Error(`Falha a carregar traduções: ${lang}`);
        return r.json();
      })
      .then(function (data) {
        _translations[lang] = data;
        return data;
      })
      .catch(function (err) {
        console.warn(`i18n: não foi possível carregar ${lang}:`, err);
        _translations[lang] = {};
        return {};
      });
  };

  // -----------------------------------------------------------------------
  // API pública
  // -----------------------------------------------------------------------

  /** Traduz uma chave. Se não encontrar, devolve a própria chave. */
  i18n.t = function (key) {
    var dict = _translations[_currentLang] || {};
    return dict[key] || key;
  };

  /** Traduz e substitui placeholders: {0}, {1} e também %1$s (formato printf). */
  i18n.tf = function (key) {
    var text = i18n.t(key);
    var args = Array.prototype.slice.call(arguments, 1);
    args.forEach(function (val, i) {
      var safe = val != null ? escapeHtml(String(val)) : '';
      text = text.replace(new RegExp(`\\{${i}\\}`, 'g'), safe);
      // %1$s → argumento 0; %2$s → argumento 1; etc.
      text = text.replace(new RegExp(`%${i + 1}\\$s`, 'g'), safe);
    });
    return text;
  };

  /** Muda a lingua ativa e recarrega traduções. */
  i18n.setLanguage = function (lang) {
    _currentLang = lang;
    return i18n.load(lang);
  };

  /** Lingua ativa atualmente. */
  i18n.getLanguage = function () {
    return _currentLang;
  };

  /** Lista de idiomas disponíveis. */
  i18n.availableLanguages = function () {
    return LANGUAGES.slice();
  };

  // -----------------------------------------------------------------------
  // Tradução automática do DOM (data-i18n attributes)
  // -----------------------------------------------------------------------

  /**
   * Traduz todos os elementos com data-i18n="chave" no DOM.
   * Suporta:
   *   data-i18n="chave"          → textContent = tradução
   *   data-i18n-html="chave"     → innerHTML = tradução (para HTML seguro)
   *   data-i18n-placeholder="chave" → placeholder
   *   data-i18n-title="chave"    → title
   *   data-i18n-aria="chave"     → aria-label
   *   data-i18n-value="chave"    → value (para inputs/botões)
   */
  i18n.translatePage = function (root) {
    var container = root || document;
    var dict = _translations[_currentLang] || {};

    // 1. textContent (padrão)
    container.querySelectorAll('[data-i18n]').forEach(function (el) {
      var key = el.getAttribute('data-i18n');
      if (key && dict[key]) el.textContent = dict[key];
    });

    // 2. innerHTML (para textos com HTML como <strong>)
    container.querySelectorAll('[data-i18n-html]').forEach(function (el) {
      var key = el.getAttribute('data-i18n-html');
      if (key && dict[key]) el.innerHTML = dict[key];
    });

    // 3. placeholder
    container.querySelectorAll('[data-i18n-placeholder]').forEach(function (el) {
      var key = el.getAttribute('data-i18n-placeholder');
      if (key && dict[key]) el.placeholder = dict[key];
    });

    // 4. title
    container.querySelectorAll('[data-i18n-title]').forEach(function (el) {
      var key = el.getAttribute('data-i18n-title');
      if (key && dict[key]) el.title = dict[key];
    });

    // 5. aria-label
    container.querySelectorAll('[data-i18n-aria]').forEach(function (el) {
      var key = el.getAttribute('data-i18n-aria');
      if (key && dict[key]) el.setAttribute('aria-label', dict[key]);
    });

    // 6. value (para inputs e botões)
    container.querySelectorAll('[data-i18n-value]').forEach(function (el) {
      var key = el.getAttribute('data-i18n-value');
      if (key && dict[key]) el.value = dict[key];
    });
  };

  /**
   * Inicializa o i18n: carrega traduções e traduz o DOM.
   * Deve ser chamado no arranque (após dbReady).
   */
  i18n.init = function (lang) {
    _currentLang = lang || 'pt-AO';
    return i18n.load(_currentLang).then(function () {
      i18n.translatePage();
    });
  };

  // -----------------------------------------------------------------------
  // Exposição global
  // -----------------------------------------------------------------------

  window.i18n = i18n;

  // Convenience no App
  if (window.App) {
    window.App.t = i18n.t;
    window.App.tf = i18n.tf;
    window.App.setLanguage = i18n.setLanguage;
    window.App.getLanguage = i18n.getLanguage;
    window.App.availableLanguages = i18n.availableLanguages;
    window.App.translatePage = i18n.translatePage;
  }
})(window);
