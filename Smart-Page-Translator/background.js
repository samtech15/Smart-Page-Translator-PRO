/**
 * Smart Page Translator PRO - Background Service Worker (Manifest V3)
 * يدير قائمة الفأرة اليمنى (Context Menus)، الحقن عند الحاجة بـ chrome.scripting، شاشة الترحيب، والترجمة السريعة.
 */

'use strict';

importScripts('storage.js', 'i18n.js', 'translator.js');

const MAX_CONCURRENT_REQUESTS = 3;
const MAX_RAM_CACHE_ENTRIES = 5000;
const REQUEST_TIMEOUT_MS = 12000;
const MAX_RETRIES = 2;

const ramCache = new Map();
const inFlightTranslations = new Map();
const activeTabControllers = new Map();

let activeRequestsCount = 0;
const requestQueue = [];
let contextMenuRebuildLock = Promise.resolve();

function isRestrictedUrl(url) {
  if (!url) return true;
  return (
    /^(chrome|brave|edge|about|chrome-extension|devtools|view-source|file):/i.test(url) ||
    url.startsWith('https://chrome.google.com/webstore') ||
    url.startsWith('https://chromewebstore.google.com')
  );
}

function setRamCache(key, value) {
  if (ramCache.has(key)) {
    ramCache.delete(key);
  } else if (ramCache.size >= MAX_RAM_CACHE_ENTRIES) {
    const oldestKey = ramCache.keys().next().value;
    if (oldestKey !== undefined) ramCache.delete(oldestKey);
  }
  ramCache.set(key, value);
}

function enqueueTask(taskFn) {
  return new Promise((resolve, reject) => {
    requestQueue.push({ taskFn, resolve, reject });
    drainQueue();
  });
}

function drainQueue() {
  while (activeRequestsCount < MAX_CONCURRENT_REQUESTS && requestQueue.length > 0) {
    const item = requestQueue.shift();
    activeRequestsCount += 1;
    Promise.resolve()
      .then(() => item.taskFn())
      .then(item.resolve, item.reject)
      .finally(() => {
        activeRequestsCount = Math.max(0, activeRequestsCount - 1);
        drainQueue();
      });
  }
}

function sleep(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal && signal.aborted) {
      reject(new DOMException('Aborted', 'AbortError'));
      return;
    }
    const timer = setTimeout(() => {
      if (signal) signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    function onAbort() {
      clearTimeout(timer);
      reject(new DOMException('Aborted', 'AbortError'));
    }
    if (signal) signal.addEventListener('abort', onAbort, { once: true });
  });
}

function getTabController(tabId) {
  const key = typeof tabId === 'number' ? tabId : -1;
  let controller = activeTabControllers.get(key);
  if (!controller || controller.signal.aborted) {
    controller = new AbortController();
    activeTabControllers.set(key, controller);
  }
  return controller;
}

function abortTabRequests(tabId) {
  const key = typeof tabId === 'number' ? tabId : -1;
  const controller = activeTabControllers.get(key);
  if (controller) {
    controller.abort();
    activeTabControllers.delete(key);
  }
}

async function translateSingleWithRetry(text, sourceLang, targetLang, tabSignal, settings) {
  const trimmed = typeof text === 'string' ? text.trim() : '';
  if (!trimmed) {
    return { translatedText: text, detectedLang: sourceLang || 'auto' };
  }

  const providerName = (settings && settings.translationProvider) || 'googleUnofficial';
  const style = (settings && settings.translationStyle) || 'natural';
  const cacheKey = `${providerName}::${style}::${sourceLang || 'auto'}::${targetLang}::${text}`;

  if (ramCache.has(cacheKey)) {
    return ramCache.get(cacheKey);
  }

  if (inFlightTranslations.has(cacheKey)) {
    return inFlightTranslations.get(cacheKey);
  }

  const provider =
    SPTTranslator.TranslationProviders[providerName] ||
    SPTTranslator.TranslationProviders.googleUnofficial;

  const promise = enqueueTask(async () => {
    let lastError = null;
    for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
      if (tabSignal && tabSignal.aborted) {
        throw new DOMException('Aborted', 'AbortError');
      }

      const timeoutController = new AbortController();
      const timeoutId = setTimeout(() => timeoutController.abort(), REQUEST_TIMEOUT_MS);
      const combinedController = new AbortController();
      const abortCombined = () => combinedController.abort();

      if (tabSignal) {
        if (tabSignal.aborted) {
          clearTimeout(timeoutId);
          throw new DOMException('Aborted', 'AbortError');
        }
        tabSignal.addEventListener('abort', abortCombined, { once: true });
      }
      timeoutController.signal.addEventListener('abort', abortCombined, { once: true });

      try {
        const result = await provider.translateRaw(
          text,
          sourceLang,
          targetLang,
          combinedController.signal,
          settings
        );
        setRamCache(cacheKey, result);
        return result;
      } catch (err) {
        lastError = err;
        if (err && err.name === 'AbortError' && tabSignal && tabSignal.aborted) {
          throw err;
        }
        const status = err && err.status;
        const retryable = !status || status === 429 || status >= 500 || err.name === 'AbortError';
        if (!retryable || attempt === MAX_RETRIES) {
          throw err;
        }
        const backoffMs = 450 * Math.pow(2, attempt) + Math.floor(Math.random() * 200);
        await sleep(backoffMs, tabSignal);
      } finally {
        clearTimeout(timeoutId);
        if (tabSignal) tabSignal.removeEventListener('abort', abortCombined);
      }
    }
    throw lastError || new Error('TRANSLATION_FAILED');
  }).finally(() => {
    inFlightTranslations.delete(cacheKey);
  });

  inFlightTranslations.set(cacheKey, promise);
  return promise;
}

async function translateBatch(texts, sourceLang, targetLang, tabId, styleOverride) {
  const controller = getTabController(tabId);
  const signal = controller.signal;
  const settings = await SPTStorage.getSettings();
  const effectiveStyle = styleOverride || settings.translationStyle || 'natural';
  const effectiveSettings = { ...settings, translationStyle: effectiveStyle };

  if (!Array.isArray(texts) || texts.length === 0) {
    return { translations: [], detectedLang: null };
  }

  const persistentCache = await SPTStorage.getPersistentCache();
  const providerName = effectiveSettings.translationProvider || 'googleUnofficial';
  const results = new Array(texts.length);
  const missingIndices = [];
  let detectedLang = null;

  for (let i = 0; i < texts.length; i++) {
    const raw = texts[i];
    if (typeof raw !== 'string' || !raw.trim()) {
      results[i] = raw;
      continue;
    }

    const ramKey = `${providerName}::${effectiveStyle}::${sourceLang || 'auto'}::${targetLang}::${raw}`;
    const persistKey = `${effectiveStyle}::${targetLang}::${raw}`;

    if (ramCache.has(ramKey)) {
      const cached = ramCache.get(ramKey);
      results[i] = cached.translatedText;
      if (!detectedLang && cached.detectedLang) detectedLang = cached.detectedLang;
    } else if (persistentCache[persistKey] && typeof persistentCache[persistKey].t === 'string') {
      results[i] = persistentCache[persistKey].t;
    } else {
      missingIndices.push(i);
    }
  }

  if (missingIndices.length === 0) {
    return { translations: results, detectedLang };
  }

  const newlyTranslated = new Map();

  if (missingIndices.length === 1) {
    const idx = missingIndices[0];
    const res = await translateSingleWithRetry(
      texts[idx],
      sourceLang,
      targetLang,
      signal,
      effectiveSettings
    );
    results[idx] = res.translatedText;
    detectedLang = detectedLang || res.detectedLang;
    newlyTranslated.set(`${effectiveStyle}::${targetLang}::${texts[idx]}`, res.translatedText);
    SPTStorage.putPersistentCacheEntries(newlyTranslated).catch(() => {});
    return { translations: results, detectedLang };
  }

  const missingTexts = missingIndices.map((idx) => texts[idx]);
  const joinedPayload = missingTexts.join(SPTTranslator.BATCH_SEPARATOR);

  try {
    const batchRes = await translateSingleWithRetry(
      joinedPayload,
      sourceLang,
      targetLang,
      signal,
      effectiveSettings
    );
    detectedLang = detectedLang || batchRes.detectedLang;
    const parts = batchRes.translatedText.split(/\s*⟪\s*SPT_9F2A\s*⟫\s*/);

    if (parts.length === missingIndices.length) {
      for (let j = 0; j < missingIndices.length; j++) {
        const origIdx = missingIndices[j];
        const origText = texts[origIdx];
        const translatedPart = parts[j];
        results[origIdx] = translatedPart;
        const ramKey = `${providerName}::${effectiveStyle}::${sourceLang || 'auto'}::${targetLang}::${origText}`;
        setRamCache(ramKey, { translatedText: translatedPart, detectedLang });
        newlyTranslated.set(`${effectiveStyle}::${targetLang}::${origText}`, translatedPart);
      }
      SPTStorage.putPersistentCacheEntries(newlyTranslated).catch(() => {});
      return { translations: results, detectedLang };
    }
  } catch (err) {
    if (err && err.name === 'AbortError' && signal.aborted) throw err;
  }

  await Promise.all(
    missingIndices.map(async (origIdx) => {
      const res = await translateSingleWithRetry(
        texts[origIdx],
        sourceLang,
        targetLang,
        signal,
        effectiveSettings
      );
      results[origIdx] = res.translatedText;
      if (!detectedLang && res.detectedLang) detectedLang = res.detectedLang;
      newlyTranslated.set(`${effectiveStyle}::${targetLang}::${texts[origIdx]}`, res.translatedText);
    })
  );

  SPTStorage.putPersistentCacheEntries(newlyTranslated).catch(() => {});
  return { translations: results, detectedLang };
}

async function fetchImageAsDataUrl(url) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`HTTP_${response.status}`);
  const blob = await response.blob();
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => resolve(reader.result);
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
}

async function runCustomOcr(endpoint, apiKey, imageDataUrl) {
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(apiKey ? { apikey: apiKey, Authorization: `Bearer ${apiKey}` } : {})
    },
    body: JSON.stringify({ image: imageDataUrl, base64Image: imageDataUrl })
  });
  if (!response.ok) throw new Error(`OCR_HTTP_${response.status}`);
  const data = await response.json();
  if (typeof data.text === 'string') return data.text;
  if (Array.isArray(data.ParsedResults) && data.ParsedResults[0]?.ParsedText) {
    return data.ParsedResults[0].ParsedText;
  }
  return '';
}

/**
 * إنشاء وتحديث قائمة الفأرة اليمنى (Context Menus) مرة واحدة بدون تكرار
 */
function buildContextMenus() {
  contextMenuRebuildLock = contextMenuRebuildLock.then(async () => {
    if (!chrome.contextMenus) return;
    const settings = await SPTStorage.getSettings();
    await SPTI18n.init(settings.interfaceLanguage || 'auto');

    const prefLangObj =
      SPTStorage.SUPPORTED_LANGUAGES.find((l) => l.code === settings.targetLang) ||
      SPTStorage.SUPPORTED_LANGUAGES[0];
    const prefLangLabel = SPTI18n.getLanguageName(prefLangObj.code, prefLangObj.label);

    await new Promise((resolve) => {
      chrome.contextMenus.removeAll(() => {
        // قائمة عند تحديد نص
        chrome.contextMenus.create({
          id: 'spt-sel-root',
          title: 'Smart Page Translator PRO',
          contexts: ['selection']
        });

        chrome.contextMenus.create({
          id: 'spt-sel-preferred',
          parentId: 'spt-sel-root',
          title: SPTI18n.t('ctxSelPreferred', prefLangLabel),
          contexts: ['selection']
        });

        chrome.contextMenus.create({
          id: 'spt-sel-ar',
          parentId: 'spt-sel-root',
          title: SPTI18n.t('ctxSelAr'),
          contexts: ['selection']
        });

        chrome.contextMenus.create({
          id: 'spt-sel-en',
          parentId: 'spt-sel-root',
          title: SPTI18n.t('ctxSelEn'),
          contexts: ['selection']
        });

        chrome.contextMenus.create({
          id: 'spt-sel-fr',
          parentId: 'spt-sel-root',
          title: SPTI18n.t('ctxSelFr'),
          contexts: ['selection']
        });

        chrome.contextMenus.create({
          id: 'spt-sel-es',
          parentId: 'spt-sel-root',
          title: SPTI18n.t('ctxSelEs'),
          contexts: ['selection']
        });

        chrome.contextMenus.create({
          id: 'spt-sel-choose-lang',
          parentId: 'spt-sel-root',
          title: SPTI18n.t('ctxSelChooseLang'),
          contexts: ['selection']
        });

        for (const lang of SPTStorage.SUPPORTED_LANGUAGES) {
          chrome.contextMenus.create({
            id: `spt-sel-lang:${lang.code}`,
            parentId: 'spt-sel-choose-lang',
            title: `${lang.flag || '🌐'} ${SPTI18n.getLanguageName(lang.code, lang.label)}`,
            contexts: ['selection']
          });
        }

        // قائمة عند الضغط بزر الفأرة الأيمن بدون تحديد نص
        chrome.contextMenus.create({
          id: 'spt-page-root',
          title: 'Smart Page Translator PRO',
          contexts: ['page']
        });

        chrome.contextMenus.create({
          id: 'spt-page-preferred',
          parentId: 'spt-page-root',
          title: SPTI18n.t('ctxPagePreferred', prefLangLabel),
          contexts: ['page']
        });

        chrome.contextMenus.create({
          id: 'spt-page-ar',
          parentId: 'spt-page-root',
          title: SPTI18n.t('ctxPageAr'),
          contexts: ['page']
        });

        chrome.contextMenus.create({
          id: 'spt-page-en',
          parentId: 'spt-page-root',
          title: SPTI18n.t('ctxPageEn'),
          contexts: ['page']
        });

        chrome.contextMenus.create({
          id: 'spt-page-choose-lang',
          parentId: 'spt-page-root',
          title: SPTI18n.t('ctxPageChooseLang'),
          contexts: ['page']
        });

        for (const lang of SPTStorage.SUPPORTED_LANGUAGES) {
          chrome.contextMenus.create({
            id: `spt-page-lang:${lang.code}`,
            parentId: 'spt-page-choose-lang',
            title: `${lang.flag || '🌐'} ${SPTI18n.getLanguageName(lang.code, lang.label)}`,
            contexts: ['page']
          });
        }

        chrome.contextMenus.create({
          id: 'spt-page-toggle-widget',
          parentId: 'spt-page-root',
          title: SPTI18n.t('ctxPageToggleWidget'),
          contexts: ['page']
        });

        chrome.contextMenus.create({
          id: 'spt-page-restore',
          parentId: 'spt-page-root',
          title: SPTI18n.t('ctxPageRestore'),
          contexts: ['page']
        });

        resolve();
      });
    });
  });
  return contextMenuRebuildLock;
}

async function ensureContentScriptsAndSend(tab, payload) {
  if (!tab || typeof tab.id !== 'number' || isRestrictedUrl(tab.url)) {
    return false;
  }

  try {
    await chrome.tabs.sendMessage(tab.id, payload);
    return true;
  } catch {
    // في حال لم تكن السكربتات محقونة في تبويب مفتوح مسبقاً، نحقنها رسمياً عبر chrome.scripting
    try {
      await chrome.scripting.insertCSS({
        target: { tabId: tab.id },
        files: ['content.css']
      });
      await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        files: ['storage.js', 'i18n.js', 'translator.js', 'image-ocr.js', 'content.js']
      });
      await chrome.tabs.sendMessage(tab.id, payload);
      return true;
    } catch {
      return false;
    }
  }
}

chrome.runtime.onInstalled.addListener(async (details) => {
  try {
    const current = await SPTStorage.getSettings();
    await SPTStorage.saveSettings(current);
    await buildContextMenus();

    if (details && details.reason === 'install') {
      chrome.tabs.create({ url: chrome.runtime.getURL('welcome.html') });
    }
  } catch (err) {
    console.warn('[Smart Page Translator PRO] onInstalled warning:', err);
  }
});

chrome.storage.onChanged.addListener((changes, areaName) => {
  if (areaName === 'local' && changes[SPTStorage.STORAGE_KEYS.SETTINGS]) {
    const oldVal = changes[SPTStorage.STORAGE_KEYS.SETTINGS].oldValue || {};
    const newVal = changes[SPTStorage.STORAGE_KEYS.SETTINGS].newValue || {};
    if (
      oldVal.targetLang !== newVal.targetLang ||
      oldVal.interfaceLanguage !== newVal.interfaceLanguage
    ) {
      buildContextMenus();
    }
  }
});

if (chrome.contextMenus && chrome.contextMenus.onClicked) {
  chrome.contextMenus.onClicked.addListener(async (info, tab) => {
    if (!tab || isRestrictedUrl(tab.url)) return;

    const menuId = String(info.menuItemId || '');
    const effectiveSettings = await SPTStorage.getEffectiveSettings(tab.url);

    // أوامر ترجمة النص المحدد
    if (menuId.startsWith('spt-sel-')) {
      const selectedText = (info.selectionText || '').trim();
      if (!selectedText) return;

      let targetLang = effectiveSettings.targetLang || 'ar';
      if (menuId === 'spt-sel-ar') targetLang = 'ar';
      else if (menuId === 'spt-sel-en') targetLang = 'en';
      else if (menuId === 'spt-sel-fr') targetLang = 'fr';
      else if (menuId === 'spt-sel-es') targetLang = 'es';
      else if (menuId.startsWith('spt-sel-lang:')) {
        targetLang = menuId.split(':')[1] || targetLang;
      }

      await ensureContentScriptsAndSend(tab, {
        type: 'CONTEXT_TRANSLATE_SELECTION',
        text: selectedText,
        targetLang
      });
      return;
    }

    // أوامر ترجمة الصفحة من قائمة السياق
    if (menuId === 'spt-page-toggle-widget') {
      const nextHidden = !effectiveSettings.widgetHidden;
      await SPTStorage.setWidgetVisibility(nextHidden, tab.url);
      if (!nextHidden && !effectiveSettings.enabled) {
        await SPTStorage.saveSettings({ enabled: true });
      }
      await ensureContentScriptsAndSend(tab, {
        type: nextHidden ? 'HIDE_FLOATING_WIDGET' : 'SHOW_FLOATING_WIDGET'
      });
      return;
    }

    if (menuId === 'spt-page-restore') {
      await ensureContentScriptsAndSend(tab, { type: 'CONTEXT_RESTORE_PAGE' });
      return;
    }

    if (menuId.startsWith('spt-page-')) {
      let targetLang = effectiveSettings.targetLang || 'ar';
      if (menuId === 'spt-page-ar') targetLang = 'ar';
      else if (menuId === 'spt-page-en') targetLang = 'en';
      else if (menuId.startsWith('spt-page-lang:')) {
        targetLang = menuId.split(':')[1] || targetLang;
      }

      await ensureContentScriptsAndSend(tab, {
        type: 'TRIGGER_TRANSLATE',
        targetLang,
        mode: effectiveSettings.mode
      });
    }
  });
}

chrome.tabs.onRemoved.addListener((tabId) => {
  abortTabRequests(tabId);
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message || typeof message.type !== 'string') return false;

  const tabId = sender && sender.tab ? sender.tab.id : -1;

  if (message.type === 'GET_UI_MESSAGES') {
    (async () => {
      const settings = await SPTStorage.getSettings();
      const targetLang = message.lang
        ? SPTI18n.normalizeUiLang(message.lang) || 'en'
        : SPTI18n.resolveUiLang(settings.interfaceLanguage || 'auto');
      const messages = await SPTI18n.loadMessages(targetLang);
      sendResponse({
        ok: true,
        lang: targetLang,
        dir: SPTI18n.getDirection(targetLang),
        messages
      });
    })().catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }

  if (message.type === 'GET_EFFECTIVE_SETTINGS') {
    const pageUrl = message.url || (sender && sender.tab ? sender.tab.url : '');
    SPTStorage.getEffectiveSettings(pageUrl)
      .then(async (settings) => {
        const uiState = await SPTI18n.init(settings.interfaceLanguage || 'auto');
        sendResponse({
          ok: true,
          settings,
          uiLang: uiState.lang,
          uiDir: uiState.dir,
          uiMessages: uiState.messages
        });
      })
      .catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }

  if (message.type === 'TRANSLATE_BATCH') {
    translateBatch(
      message.texts,
      message.sourceLang || 'auto',
      message.targetLang || 'ar',
      tabId,
      message.translationStyle
    )
      .then((result) => sendResponse({ ok: true, ...result }))
      .catch(async (err) => {
        const aborted = err && err.name === 'AbortError';
        try {
          const s = await SPTStorage.getSettings();
          await SPTI18n.init(s.interfaceLanguage || 'auto');
        } catch {
          // تجاهل
        }
        sendResponse({
          ok: false,
          aborted,
          error: aborted
            ? SPTI18n.t('statusTranslationStopped')
            : (err && err.message) || SPTI18n.t('statusConnectionError')
        });
      });
    return true;
  }

  if (message.type === 'CANCEL_TRANSLATION') {
    abortTabRequests(tabId);
    sendResponse({ ok: true });
    return false;
  }

  if (message.type === 'REBUILD_CONTEXT_MENUS') {
    buildContextMenus()
      .then(() => sendResponse({ ok: true }))
      .catch(() => sendResponse({ ok: false }));
    return true;
  }

  if (message.type === 'FETCH_IMAGE_DATA_URL') {
    fetchImageAsDataUrl(message.url)
      .then((dataUrl) => sendResponse({ ok: true, dataUrl }))
      .catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }

  if (message.type === 'RUN_CUSTOM_OCR') {
    runCustomOcr(message.endpoint, message.apiKey, message.imageDataUrl)
      .then((text) => sendResponse({ ok: true, text }))
      .catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }

  if (message.type === 'CLEAR_CACHE') {
    ramCache.clear();
    SPTStorage.clearTranslationHistoryAndCache()
      .then(() => sendResponse({ ok: true }))
      .catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }

  if (message.type === 'OPEN_POPUP') {
    if (chrome.action && typeof chrome.action.openPopup === 'function') {
      chrome.action
        .openPopup()
        .then(() => sendResponse({ ok: true }))
        .catch(() => sendResponse({ ok: false }));
      return true;
    }
    sendResponse({ ok: false });
    return false;
  }

  if (message.type === 'OPEN_EXTENSION_PAGE') {
    const page = ['options.html', 'about.html', 'welcome.html'].includes(message.page)
      ? message.page
      : 'options.html';
    chrome.tabs.create({ url: chrome.runtime.getURL(page) });
    sendResponse({ ok: true });
    return false;
  }

  if (message.type === 'SET_WIDGET_VISIBILITY') {
    (async () => {
      const hidden = Boolean(message.hidden);
      await SPTStorage.setWidgetVisibility(hidden, message.url || '');
      if (!hidden) {
        const cur = await SPTStorage.getSettings();
        if (!cur.enabled) await SPTStorage.saveSettings({ enabled: true });
      }

      let targetTab = null;
      if (typeof message.tabId === 'number') {
        try {
          targetTab = await chrome.tabs.get(message.tabId);
        } catch {
          targetTab = null;
        }
      }
      if (!targetTab) {
        const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
        targetTab = tabs && tabs[0] ? tabs[0] : null;
      }

      if (targetTab && !isRestrictedUrl(targetTab.url)) {
        await ensureContentScriptsAndSend(targetTab, {
          type: hidden ? 'HIDE_FLOATING_WIDGET' : 'SHOW_FLOATING_WIDGET'
        });
      }
      sendResponse({ ok: true, hidden });
    })().catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }

  return false;
});
