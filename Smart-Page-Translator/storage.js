/**
 * Smart Page Translator PRO - Storage & Per-Site Persistence Manager
 * يدير الإعدادات العامة، إعدادات كل موقع مستقل، الأسلوب الشخصي، الذاكرة المؤقتة، وجلسات الصفحات.
 */

(function (rootScope) {
  'use strict';

  if (rootScope.SPTStorage) return;

  const SUPPORTED_LANGUAGES = [
    { code: 'ar', label: 'العربية', flag: '🇸🇦', dir: 'rtl', ttsLang: 'ar-SA' },
    { code: 'en', label: 'الإنجليزية', flag: '🇬🇧', dir: 'ltr', ttsLang: 'en-US' },
    { code: 'fr', label: 'الفرنسية', flag: '🇫🇷', dir: 'ltr', ttsLang: 'fr-FR' },
    { code: 'es', label: 'الإسبانية', flag: '🇪🇸', dir: 'ltr', ttsLang: 'es-ES' },
    { code: 'de', label: 'الألمانية', flag: '🇩🇪', dir: 'ltr', ttsLang: 'de-DE' },
    { code: 'it', label: 'الإيطالية', flag: '🇮🇹', dir: 'ltr', ttsLang: 'it-IT' },
    { code: 'tr', label: 'التركية', flag: '🇹🇷', dir: 'ltr', ttsLang: 'tr-TR' },
    { code: 'zh-CN', label: 'الصينية المبسطة', flag: '🇨🇳', dir: 'ltr', ttsLang: 'zh-CN' },
    { code: 'ja', label: 'اليابانية', flag: '🇯🇵', dir: 'ltr', ttsLang: 'ja-JP' },
    { code: 'ko', label: 'الكورية', flag: '🇰🇷', dir: 'ltr', ttsLang: 'ko-KR' },
    { code: 'ru', label: 'الروسية', flag: '🇷🇺', dir: 'ltr', ttsLang: 'ru-RU' },
    { code: 'pt', label: 'البرتغالية', flag: '🇵🇹', dir: 'ltr', ttsLang: 'pt-PT' },
    { code: 'nl', label: 'الهولندية', flag: '🇳🇱', dir: 'ltr', ttsLang: 'nl-NL' },
    { code: 'hi', label: 'الهندية', flag: '🇮🇳', dir: 'ltr', ttsLang: 'hi-IN' },
    { code: 'id', label: 'الإندونيسية', flag: '🇮🇩', dir: 'ltr', ttsLang: 'id-ID' }
  ];

  const DEFAULT_SETTINGS = Object.freeze({
    enabled: true,
    interfaceLanguage: 'auto', // 'auto' | 'ar' | 'en' | 'fr' | 'es' | 'de' | 'it' | 'tr' | 'pt'
    targetLang: 'ar',
    mode: 'replace', // 'original' | 'replace' | 'bilingual' | 'overlay'
    lastTranslatedMode: 'replace',
    translationStyle: 'natural', // 'formal' | 'simple' | 'natural'
    showOriginalInPopover: true,
    autoTranslate: false,
    autoRestoreSession: true,
    hoverTranslate: false,
    translateUIControls: true,
    widgetHidden: false,
    widgetMinimized: false,
    widgetSize: 'md', // 'sm' | 'md' | 'lg'
    widgetOpacity: 0.96,
    widgetPosition: null,
    translationProvider: 'googleUnofficial',
    customTranslateEndpoint: '',
    ocrProvider: 'auto',
    customOcrEndpoint: '',
    customOcrApiKey: ''
  });

  const STORAGE_KEYS = Object.freeze({
    SETTINGS: 'spt_settings',
    SITE_OVERRIDES: 'spt_site_overrides',
    CACHE: 'spt_translation_cache',
    SESSIONS: 'spt_page_sessions'
  });

  const MAX_CACHE_ENTRIES = 1500;
  const MAX_PAGE_SESSIONS = 25;
  const MAX_SITE_OVERRIDES = 100;
  const MAX_ENTRIES_PER_SESSION = 350;
  const SESSION_TTL_MS = 14 * 24 * 60 * 60 * 1000;

  function getPageKey(rawUrl) {
    try {
      const parsed = new URL(rawUrl || (typeof location !== 'undefined' ? location.href : ''));
      return `${parsed.origin}${parsed.pathname}${parsed.search}`;
    } catch {
      return String(rawUrl || 'unknown');
    }
  }

  function getHostKey(rawUrl) {
    try {
      const parsed = new URL(rawUrl || (typeof location !== 'undefined' ? location.href : ''));
      return parsed.hostname || 'unknown';
    } catch {
      return 'unknown';
    }
  }

  function hasChromeStorage() {
    return typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local;
  }

  async function storageGet(keys) {
    if (!hasChromeStorage()) return {};
    return chrome.storage.local.get(keys);
  }

  async function storageSet(obj) {
    if (!hasChromeStorage()) return;
    return chrome.storage.local.set(obj);
  }

  async function getSettings() {
    const data = await storageGet([STORAGE_KEYS.SETTINGS]);
    return { ...DEFAULT_SETTINGS, ...(data[STORAGE_KEYS.SETTINGS] || {}) };
  }

  async function getAllSiteOverrides() {
    const data = await storageGet([STORAGE_KEYS.SITE_OVERRIDES]);
    const raw = data[STORAGE_KEYS.SITE_OVERRIDES];
    return raw && typeof raw === 'object' ? raw : {};
  }

  async function getSiteOverride(urlOrHost) {
    const host = urlOrHost && urlOrHost.includes('://') ? getHostKey(urlOrHost) : urlOrHost;
    if (!host || host === 'unknown') return null;
    const all = await getAllSiteOverrides();
    return all[host] || null;
  }

  async function getEffectiveSettings(url) {
    const base = await getSettings();
    const override = url ? await getSiteOverride(url) : null;
    if (!override) {
      return { ...base, hasSiteOverride: false, siteHost: getHostKey(url) };
    }
    return {
      ...base,
      ...override,
      hasSiteOverride: true,
      siteHost: getHostKey(url)
    };
  }

  async function saveSettings(partial) {
    const current = await getSettings();
    const next = { ...current, ...partial };
    await storageSet({ [STORAGE_KEYS.SETTINGS]: next });
    return next;
  }

  async function saveSiteOverride(urlOrHost, partial) {
    const host = urlOrHost && urlOrHost.includes('://') ? getHostKey(urlOrHost) : urlOrHost;
    if (!host || host === 'unknown') return null;

    const all = await getAllSiteOverrides();
    all[host] = {
      ...(all[host] || {}),
      ...partial,
      updatedAt: Date.now()
    };

    const hosts = Object.keys(all);
    if (hosts.length > MAX_SITE_OVERRIDES) {
      hosts.sort((a, b) => (all[a]?.updatedAt || 0) - (all[b]?.updatedAt || 0));
      for (let i = 0; i < hosts.length - MAX_SITE_OVERRIDES; i++) {
        delete all[hosts[i]];
      }
    }

    await storageSet({ [STORAGE_KEYS.SITE_OVERRIDES]: all });
    return all[host];
  }

  async function clearSiteOverride(urlOrHost) {
    const host = urlOrHost && urlOrHost.includes('://') ? getHostKey(urlOrHost) : urlOrHost;
    if (!host || host === 'unknown') return;
    const all = await getAllSiteOverrides();
    if (all[host]) {
      delete all[host];
      await storageSet({ [STORAGE_KEYS.SITE_OVERRIDES]: all });
    }
  }

  async function setWidgetVisibility(hidden, url) {
    const isHidden = Boolean(hidden);
    const patch = isHidden
      ? { widgetHidden: true }
      : { widgetHidden: false, widgetMinimized: false };

    const nextGlobal = await saveSettings(patch);
    const all = await getAllSiteOverrides();
    let overridesChanged = false;

    const host = url && url.includes('://') ? getHostKey(url) : url;
    if (host && all[host]) {
      all[host] = { ...all[host], ...patch, updatedAt: Date.now() };
      overridesChanged = true;
    }

    if (!isHidden) {
      for (const h of Object.keys(all)) {
        if (all[h] && all[h].widgetHidden) {
          all[h] = { ...all[h], widgetHidden: false, widgetMinimized: false };
          overridesChanged = true;
        }
      }
    }

    if (overridesChanged) {
      await storageSet({ [STORAGE_KEYS.SITE_OVERRIDES]: all });
    }
    return url ? getEffectiveSettings(url) : nextGlobal;
  }

  async function resetSettings() {
    const next = { ...DEFAULT_SETTINGS };
    await storageSet({
      [STORAGE_KEYS.SETTINGS]: next,
      [STORAGE_KEYS.SITE_OVERRIDES]: {}
    });
    return next;
  }

  async function getPersistentCache() {
    const data = await storageGet([STORAGE_KEYS.CACHE]);
    const cache = data[STORAGE_KEYS.CACHE];
    return cache && typeof cache === 'object' ? cache : {};
  }

  async function putPersistentCacheEntries(entriesMap) {
    if (!entriesMap || entriesMap.size === 0) return;
    const existing = await getPersistentCache();
    const now = Date.now();

    for (const [key, value] of entriesMap.entries()) {
      if (!key || typeof value !== 'string') continue;
      existing[key] = { t: value, ts: now };
    }

    const keys = Object.keys(existing);
    if (keys.length > MAX_CACHE_ENTRIES) {
      keys.sort((a, b) => (existing[a]?.ts || 0) - (existing[b]?.ts || 0));
      const toRemove = keys.length - MAX_CACHE_ENTRIES;
      for (let i = 0; i < toRemove; i++) {
        delete existing[keys[i]];
      }
    }

    await storageSet({ [STORAGE_KEYS.CACHE]: existing });
  }

  async function getAllSessions() {
    const data = await storageGet([STORAGE_KEYS.SESSIONS]);
    const raw = data[STORAGE_KEYS.SESSIONS];
    const sessions = raw && typeof raw === 'object' ? raw : {};
    const now = Date.now();
    let mutated = false;

    for (const [key, session] of Object.entries(sessions)) {
      if (!session || !session.updatedAt || now - session.updatedAt > SESSION_TTL_MS) {
        delete sessions[key];
        mutated = true;
      }
    }

    if (mutated) {
      await storageSet({ [STORAGE_KEYS.SESSIONS]: sessions });
    }
    return sessions;
  }

  async function getPageSession(url) {
    const pageKey = getPageKey(url);
    const sessions = await getAllSessions();
    return sessions[pageKey] || null;
  }

  async function savePageSession(url, sessionPayload) {
    const pageKey = getPageKey(url);
    const sessions = await getAllSessions();

    const trimmedEntries = {};
    const rawEntries = sessionPayload.entries || {};
    const entryKeys = Object.keys(rawEntries).slice(0, MAX_ENTRIES_PER_SESSION);
    for (const k of entryKeys) {
      trimmedEntries[k] = rawEntries[k];
    }

    sessions[pageKey] = {
      urlKey: pageKey,
      targetLang: sessionPayload.targetLang || 'ar',
      mode: sessionPayload.mode || 'replace',
      translationStyle: sessionPayload.translationStyle || 'natural',
      detectedLang: sessionPayload.detectedLang || null,
      status: sessionPayload.status || 'completed',
      completedCount: Number(sessionPayload.completedCount || entryKeys.length),
      totalCount: Number(sessionPayload.totalCount || entryKeys.length),
      entries: trimmedEntries,
      imageTranslations: sessionPayload.imageTranslations || {},
      updatedAt: Date.now()
    };

    const sessionKeys = Object.keys(sessions);
    if (sessionKeys.length > MAX_PAGE_SESSIONS) {
      sessionKeys.sort((a, b) => (sessions[a]?.updatedAt || 0) - (sessions[b]?.updatedAt || 0));
      const excess = sessionKeys.length - MAX_PAGE_SESSIONS;
      for (let i = 0; i < excess; i++) {
        delete sessions[sessionKeys[i]];
      }
    }

    await storageSet({ [STORAGE_KEYS.SESSIONS]: sessions });
    return sessions[pageKey];
  }

  async function clearPageSession(url) {
    const pageKey = getPageKey(url);
    const sessions = await getAllSessions();
    if (sessions[pageKey]) {
      delete sessions[pageKey];
      await storageSet({ [STORAGE_KEYS.SESSIONS]: sessions });
    }
  }

  async function clearTranslationHistoryAndCache() {
    await storageSet({
      [STORAGE_KEYS.CACHE]: {},
      [STORAGE_KEYS.SESSIONS]: {}
    });
  }

  async function getStorageStats() {
    const cache = await getPersistentCache();
    const sessions = await getAllSessions();
    const overrides = await getAllSiteOverrides();
    let bytesInUse = 0;

    if (hasChromeStorage() && typeof chrome.storage.local.getBytesInUse === 'function') {
      try {
        bytesInUse = await chrome.storage.local.getBytesInUse(null);
      } catch {
        bytesInUse = 0;
      }
    }

    return {
      cacheCount: Object.keys(cache).length,
      sessionCount: Object.keys(sessions).length,
      siteCount: Object.keys(overrides).length,
      bytesInUse
    };
  }

  rootScope.SPTStorage = {
    SUPPORTED_LANGUAGES,
    DEFAULT_SETTINGS,
    STORAGE_KEYS,
    getPageKey,
    getHostKey,
    getSettings,
    getAllSiteOverrides,
    getSiteOverride,
    getEffectiveSettings,
    saveSettings,
    saveSiteOverride,
    clearSiteOverride,
    setWidgetVisibility,
    resetSettings,
    getPersistentCache,
    putPersistentCacheEntries,
    getPageSession,
    savePageSession,
    clearPageSession,
    clearTranslationHistoryAndCache,
    getStorageStats
  };
})(typeof globalThis !== 'undefined' ? globalThis : self);
