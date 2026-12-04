/**
 * Smart Page Translator PRO - Internationalization (i18n) & RTL/LTR Manager
 * يستخدم chrome.i18n.getUILanguage() وملفات _locales الرسمية مع دعم التخصيص اليدوي من المستخدم.
 */

(function (rootScope) {
  'use strict';

  if (rootScope.SPTI18n) return;

  const SUPPORTED_UI_LANGS = ['ar', 'en', 'fr', 'es', 'de', 'it', 'tr', 'pt'];

  const UI_LANGUAGE_OPTIONS = [
    { code: 'auto', nativeLabel: null },
    { code: 'ar', nativeLabel: 'العربية' },
    { code: 'en', nativeLabel: 'English' },
    { code: 'fr', nativeLabel: 'Français' },
    { code: 'es', nativeLabel: 'Español' },
    { code: 'de', nativeLabel: 'Deutsch' },
    { code: 'it', nativeLabel: 'Italiano' },
    { code: 'tr', nativeLabel: 'Türkçe' },
    { code: 'pt', nativeLabel: 'Português' }
  ];

  const messagesCache = Object.create(null);
  let activeLang = 'en';
  let activeDir = 'ltr';

  function normalizeUiLang(raw) {
    if (!raw || typeof raw !== 'string') return null;
    const base = raw.trim().toLowerCase().split(/[-_]/)[0];
    return SUPPORTED_UI_LANGS.includes(base) ? base : null;
  }

  function detectBrowserUiLang() {
    let raw = '';
    try {
      if (typeof chrome !== 'undefined' && chrome.i18n && typeof chrome.i18n.getUILanguage === 'function') {
        raw = chrome.i18n.getUILanguage();
      } else if (typeof navigator !== 'undefined') {
        raw = navigator.language || (Array.isArray(navigator.languages) && navigator.languages[0]) || 'en';
      }
    } catch {
      raw = 'en';
    }
    return normalizeUiLang(raw) || 'en';
  }

  function resolveUiLang(interfaceLanguageSetting) {
    if (interfaceLanguageSetting && interfaceLanguageSetting !== 'auto') {
      const manual = normalizeUiLang(interfaceLanguageSetting);
      if (manual) return manual;
    }
    return detectBrowserUiLang();
  }

  function getDirection(lang) {
    return lang === 'ar' ? 'rtl' : 'ltr';
  }

  function isExtensionContext() {
    if (typeof window === 'undefined') return true;
    return typeof location !== 'undefined' && location.protocol === 'chrome-extension:';
  }

  async function fetchLocaleDirect(lang) {
    if (typeof chrome === 'undefined' || !chrome.runtime || typeof chrome.runtime.getURL !== 'function') {
      return null;
    }
    try {
      const url = chrome.runtime.getURL(`_locales/${lang}/messages.json`);
      const res = await fetch(url);
      if (!res.ok) return null;
      return await res.json();
    } catch {
      return null;
    }
  }

  function fetchLocaleViaRuntime(lang) {
    return new Promise((resolve) => {
      try {
        if (typeof chrome === 'undefined' || !chrome.runtime || typeof chrome.runtime.sendMessage !== 'function') {
          resolve(null);
          return;
        }
        chrome.runtime.sendMessage({ type: 'GET_UI_MESSAGES', lang }, (res) => {
          if (chrome.runtime.lastError || !res || !res.ok || !res.messages) {
            resolve(null);
            return;
          }
          resolve(res.messages);
        });
      } catch {
        resolve(null);
      }
    });
  }

  async function loadMessages(lang) {
    const safeLang = normalizeUiLang(lang) || 'en';
    if (messagesCache[safeLang]) {
      return messagesCache[safeLang];
    }

    let dict = isExtensionContext()
      ? await fetchLocaleDirect(safeLang)
      : await fetchLocaleViaRuntime(safeLang);

    if (!dict && safeLang !== 'en') {
      dict = await loadMessages('en');
    }

    if (dict) {
      messagesCache[safeLang] = dict;
    }
    return dict || {};
  }

  function setPreloadedMessages(lang, dict) {
    const safeLang = normalizeUiLang(lang) || 'en';
    if (dict && typeof dict === 'object') {
      messagesCache[safeLang] = dict;
      activeLang = safeLang;
      activeDir = getDirection(safeLang);
    }
  }

  async function init(interfaceLanguageSetting) {
    const resolved = resolveUiLang(interfaceLanguageSetting);
    activeLang = resolved;
    activeDir = getDirection(resolved);
    await loadMessages(resolved);
    if (resolved !== 'en' && !messagesCache.en) {
      await loadMessages('en');
    }
    return {
      lang: activeLang,
      dir: activeDir,
      messages: messagesCache[activeLang] || {}
    };
  }

  function formatSubstitutions(template, substitutions) {
    if (substitutions === undefined || substitutions === null) return template;
    const list = Array.isArray(substitutions) ? substitutions : [substitutions];
    return String(template).replace(/\$(\d+)/g, (_, idxStr) => {
      const idx = Number(idxStr) - 1;
      return list[idx] !== undefined && list[idx] !== null ? String(list[idx]) : '';
    });
  }

  function t(key, substitutions, explicitLang) {
    const lang = normalizeUiLang(explicitLang) || activeLang || 'en';
    const dict = messagesCache[lang] || {};
    const enDict = messagesCache.en || {};

    let raw = dict[key]?.message ?? enDict[key]?.message;

    if (
      typeof raw !== 'string' &&
      lang === detectBrowserUiLang() &&
      typeof chrome !== 'undefined' &&
      chrome.i18n &&
      typeof chrome.i18n.getMessage === 'function'
    ) {
      try {
        const msg = chrome.i18n.getMessage(
          key,
          Array.isArray(substitutions)
            ? substitutions.map(String)
            : substitutions !== undefined
              ? [String(substitutions)]
              : undefined
        );
        if (msg) return msg;
      } catch {
        // تجاهل
      }
    }

    if (typeof raw !== 'string') return key;
    return formatSubstitutions(raw, substitutions);
  }

  function getLanguageName(langCode, fallbackLabel) {
    if (!langCode || langCode === 'auto') return t('autoDetect');
    const safeKey = `langName_${String(langCode).replace(/-/g, '_')}`;
    const translated = t(safeKey);
    if (translated && translated !== safeKey) return translated;
    return fallbackLabel || String(langCode).toUpperCase();
  }

  function applyDocumentDirection(lang) {
    if (typeof document === 'undefined' || !document.documentElement) return;
    const targetLang = normalizeUiLang(lang) || activeLang || 'en';
    document.documentElement.lang = targetLang;
    document.documentElement.dir = getDirection(targetLang);
  }

  function applyDomTranslations(rootEl) {
    const scope = rootEl || (typeof document !== 'undefined' ? document : null);
    if (!scope) return;

    scope.querySelectorAll('[data-i18n]').forEach((el) => {
      const key = el.getAttribute('data-i18n');
      if (key) el.textContent = t(key);
    });
    scope.querySelectorAll('[data-i18n-title]').forEach((el) => {
      const key = el.getAttribute('data-i18n-title');
      if (key) el.setAttribute('title', t(key));
    });
    scope.querySelectorAll('[data-i18n-placeholder]').forEach((el) => {
      const key = el.getAttribute('data-i18n-placeholder');
      if (key) el.setAttribute('placeholder', t(key));
    });
    scope.querySelectorAll('[data-i18n-aria]').forEach((el) => {
      const key = el.getAttribute('data-i18n-aria');
      if (key) el.setAttribute('aria-label', t(key));
    });
  }

  function populateInterfaceLanguageSelect(selectEl, currentValue) {
    if (!selectEl) return;
    selectEl.innerHTML = '';
    for (const optDef of UI_LANGUAGE_OPTIONS) {
      const opt = document.createElement('option');
      opt.value = optDef.code;
      opt.textContent = optDef.nativeLabel || t('interfaceLangAuto');
      selectEl.appendChild(opt);
    }
    selectEl.value = currentValue || 'auto';
  }

  function getState() {
    return { lang: activeLang, dir: activeDir };
  }

  if (typeof document !== 'undefined') {
    document.addEventListener('DOMContentLoaded', async () => {
      const autoMeta = document.querySelector('meta[name="spt-auto-i18n"]');
      if (!autoMeta) return;
      let pref = 'auto';
      try {
        if (rootScope.SPTStorage) {
          const s = await rootScope.SPTStorage.getSettings();
          pref = s.interfaceLanguage || 'auto';
        }
      } catch {
        pref = 'auto';
      }
      const state = await init(pref);
      applyDocumentDirection(state.lang);
      applyDomTranslations(document);
    });
  }

  rootScope.SPTI18n = {
    SUPPORTED_UI_LANGS,
    UI_LANGUAGE_OPTIONS,
    normalizeUiLang,
    detectBrowserUiLang,
    resolveUiLang,
    getDirection,
    loadMessages,
    setPreloadedMessages,
    init,
    t,
    getLanguageName,
    applyDocumentDirection,
    applyDomTranslations,
    populateInterfaceLanguageSelect,
    getState
  };
})(typeof globalThis !== 'undefined' ? globalThis : self);
