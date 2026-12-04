/**
 * Smart Page Translator PRO - Content Script (Manifest V3)
 * يدعم قائمة الفأرة اليمنى، النافذة الأنيقة للنص المحدد مع SpeechSynthesis، التخصيص لكل موقع، وأسلوب الترجمة.
 */

(function () {
  'use strict';

  if (window.__SMART_PAGE_TRANSLATOR_PRO__) {
    return;
  }
  window.__SMART_PAGE_TRANSLATOR_PRO__ = true;

  const Storage = window.SPTStorage;
  const Translator = window.SPTTranslator;
  const ImageOCR = window.SPTImageOCR;
  const I18n = window.SPTI18n;

  const SUPPORTED_LANGUAGES = Storage.SUPPORTED_LANGUAGES;
  const LANG_META_MAP = Object.fromEntries(SUPPORTED_LANGUAGES.map((l) => [l.code, l]));
  const RTL_LANGS = new Set(['ar', 'he', 'fa', 'ur']);

  function t(key, substitutions) {
    return I18n && typeof I18n.t === 'function' ? I18n.t(key, substitutions) : key;
  }

  function getUiDir() {
    return I18n && typeof I18n.getState === 'function' ? I18n.getState().dir : 'ltr';
  }

  function getUiLang() {
    return I18n && typeof I18n.getState === 'function' ? I18n.getState().lang : 'en';
  }

  const IGNORED_TAGS = new Set([
    'SCRIPT', 'STYLE', 'NOSCRIPT', 'TEXTAREA', 'INPUT', 'SELECT', 'OPTION',
    'CODE', 'PRE', 'KBD', 'SAMP', 'SVG', 'CANVAS', 'MATH', 'VIDEO',
    'AUDIO', 'IFRAME', 'OBJECT', 'EMBED', 'TEMPLATE'
  ]);

  const BLOCK_TAGS = new Set([
    'P', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'LI', 'TD', 'TH', 'CAPTION',
    'BLOCKQUOTE', 'FIGCAPTION', 'DT', 'DD', 'DIV', 'ARTICLE', 'SECTION',
    'MAIN', 'ASIDE', 'HEADER', 'FOOTER', 'BUTTON', 'A'
  ]);

  const MAX_BATCH_CHARS = 1350;
  const MAX_BATCH_ITEMS = 12;
  const MAX_CONCURRENT_BATCHES = 3;

  let settings = { ...Storage.DEFAULT_SETTINGS };
  let siteOverrideActive = false;
  let isPanelOpen = false;
  let isTranslating = false;
  let isPausedMidway = false;
  let hasActiveTranslations = false;
  let detectedSourceLang = null;
  let currentSessionId = 0;
  let savedSessionForPage = null;

  const originalTextMap = new Map(); // دائم: يحتفظ بالنص الأصلي لكل TextNode قبل أي ترجمة
  const translatedCoreMap = new Map();
  const translationsByVariantMap = new Map(); // TextNode -> Map<'style::lang', translatedCore>
  const bilingualNodeMap = new Map();
  const overlayAnchorMap = new Map();
  const modifiedDirElements = new Set();
  const localCache = new Map();
  let processedNodes = new WeakSet();

  let priorityQueue = [];
  let backgroundQueue = [];
  let queuedNodeSet = new WeakSet();
  let totalQueuedItems = 0;
  let completedItems = 0;
  let activeWorkerCount = 0;
  let panelPosition = null;

  let mutationObserver = null;
  let intersectionObserver = null;
  let mutationDebounceTimer = null;
  let saveSessionTimer = null;
  const pendingMutationRoots = new Set();
  let isInternalDomWrite = false;

  let hostEl = null;
  let shadowRoot = null;
  let ui = {};
  let floatingTooltipEl = null;
  let overlayCardEl = null;
  let hoverTimer = null;
  let lastHoverElement = null;

  const scheduleIdle =
    typeof window.requestIdleCallback === 'function'
      ? (cb) => window.requestIdleCallback(cb, { timeout: 350 })
      : (cb) => window.setTimeout(() => cb({ didTimeout: true, timeRemaining: () => 12 }), 16);

  function getLangDirection(langCode) {
    return RTL_LANGS.has(langCode) ? 'rtl' : 'ltr';
  }

  function getLangLabel(langCode) {
    if (!langCode || langCode === 'auto') return t('autoDetect');
    const fallback = LANG_META_MAP[langCode]?.label || langCode.toUpperCase();
    return I18n && typeof I18n.getLanguageName === 'function'
      ? I18n.getLanguageName(langCode, fallback)
      : fallback;
  }

  function getTtsLangCode(langCode) {
    return LANG_META_MAP[langCode]?.ttsLang || langCode || 'en-US';
  }

  function persistSettingUpdate(partial) {
    settings = { ...settings, ...partial };
    if (partial.mode && partial.mode !== 'original') {
      settings.lastTranslatedMode = partial.mode;
    }
    if (siteOverrideActive) {
      return Storage.saveSiteOverride(location.href, partial);
    }
    return Storage.saveSettings(partial);
  }

  function shouldSkipElement(el) {
    if (!el || el.nodeType !== Node.ELEMENT_NODE) return true;
    if (el.id === 'smart-page-translator-host') return true;
    if (IGNORED_TAGS.has(el.tagName)) return true;
    if (
      el.classList &&
      (el.classList.contains('notranslate') ||
        el.classList.contains('spt-bilingual-line') ||
        el.classList.contains('spt-bilingual-inline') ||
        el.classList.contains('spt-floating-tooltip') ||
        el.classList.contains('spt-overlay-layer-card') ||
        el.classList.contains('spt-image-modal') ||
        el.classList.contains('spt-img-caption'))
    ) {
      return true;
    }
    const translateAttr = el.getAttribute('translate');
    if (translateAttr && translateAttr.toLowerCase() === 'no') return true;
    if (el.isContentEditable) return true;

    if (!settings.translateUIControls) {
      if (el.tagName === 'BUTTON') return true;
      const role = (el.getAttribute('role') || '').toLowerCase();
      if (['button', 'menuitem', 'tab', 'menubar', 'menu', 'toolbar'].includes(role)) {
        return true;
      }
      if (el.tagName === 'A' && el.closest('nav') && (el.textContent || '').trim().length < 40) {
        return true;
      }
    }
    return false;
  }

  function isMeaningfulText(raw) {
    if (!raw) return false;
    const trimmed = raw.trim();
    if (trimmed.length < 2) return false;
    if (/^[\d\s.,:%+\-/*=<>()[\]{}|\\~`!@#$^&?_"'؛،؟—–•·…]+$/.test(trimmed)) return false;
    if (/^(https?:\/\/|www\.|mailto:|tel:)\S+$/i.test(trimmed)) return false;
    if (!/[\p{L}]/u.test(trimmed)) return false;
    return true;
  }

  function isElementVisible(el) {
    if (!el || !el.isConnected) return false;
    const style = window.getComputedStyle(el);
    if (!style || style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') {
      return false;
    }
    const rect = el.getBoundingClientRect();
    return rect.width > 0 || rect.height > 0;
  }

  function isNearViewport(el) {
    if (!el || !el.isConnected) return false;
    const rect = el.getBoundingClientRect();
    const vh = window.innerHeight || document.documentElement.clientHeight || 800;
    return rect.bottom >= -150 && rect.top <= vh * 1.35;
  }

  function splitTextParts(raw) {
    const match = raw.match(/^(\s*)([\s\S]*?)(\s*)$/);
    return {
      leading: match ? match[1] : '',
      core: match ? match[2] : raw,
      trailing: match ? match[3] : ''
    };
  }

  function collectEligibleTextNodes(rootElement) {
    const nodes = [];
    if (!rootElement || shouldSkipElement(rootElement)) return nodes;

    const walker = document.createTreeWalker(rootElement, NodeFilter.SHOW_TEXT, {
      acceptNode(node) {
        if (!node || !node.parentElement) return NodeFilter.FILTER_REJECT;
        if (processedNodes.has(node) || queuedNodeSet.has(node)) {
          return NodeFilter.FILTER_REJECT;
        }
        // لا نترجم أبداً عقدة سبق استبدالها بنص مترجم ما لم نكن نملك أصلها محفوظاً بالفعل
        if (translatedCoreMap.has(node) && !originalTextMap.has(node)) {
          return NodeFilter.FILTER_REJECT;
        }
        let cur = node.parentElement;
        while (cur && cur !== document.body && cur !== document.documentElement) {
          if (shouldSkipElement(cur)) return NodeFilter.FILTER_REJECT;
          cur = cur.parentElement;
        }
        if (!isMeaningfulText(node.nodeValue)) return NodeFilter.FILTER_SKIP;
        if (!isElementVisible(node.parentElement)) return NodeFilter.FILTER_SKIP;
        return NodeFilter.FILTER_ACCEPT;
      }
    });

    let current;
    while ((current = walker.nextNode())) {
      nodes.push(current);
    }
    return nodes;
  }

  function getNearestBlockContainer(el) {
    let cur = el;
    while (cur && cur !== document.body) {
      if (BLOCK_TAGS.has(cur.tagName)) return cur;
      cur = cur.parentElement;
    }
    return el;
  }

  function removeOverlayArtifactsForNode(textNode) {
    const existingBilingual = bilingualNodeMap.get(textNode);
    if (existingBilingual && existingBilingual.isConnected) {
      existingBilingual.remove();
    }
    bilingualNodeMap.delete(textNode);
  }

  function applyTranslationToNode(textNode, translatedCore, targetLang) {
    if (!textNode || !textNode.isConnected) return;

    const originalRaw = originalTextMap.has(textNode)
      ? originalTextMap.get(textNode)
      : textNode.nodeValue;

    if (!originalTextMap.has(textNode)) {
      originalTextMap.set(textNode, originalRaw);
    }

    const { leading, core: origCore, trailing } = splitTextParts(originalRaw);
    const activeStyle = settings.translationStyle || 'natural';
    let variants = translationsByVariantMap.get(textNode);
    if (!variants) {
      variants = new Map();
      translationsByVariantMap.set(textNode, variants);
    }
    variants.set(`${activeStyle}::${targetLang}`, translatedCore);

    translatedCoreMap.set(textNode, { translatedCore, targetLang, style: activeStyle, leading, trailing, origCore });
    processedNodes.add(textNode);
    hasActiveTranslations = true;

    isInternalDomWrite = true;
    try {
      const targetDir = getLangDirection(targetLang);

      if (settings.mode === 'original') {
        removeOverlayArtifactsForNode(textNode);
        if (textNode.nodeValue !== originalRaw) {
          textNode.nodeValue = originalRaw;
        }
        if (textNode.parentElement) {
          const blockEl = getNearestBlockContainer(textNode.parentElement);
          if (blockEl && blockEl.hasAttribute('data-spt-dir')) {
            blockEl.removeAttribute('data-spt-dir');
            modifiedDirElements.delete(blockEl);
          }
        }
      } else if (settings.mode === 'bilingual') {
        if (textNode.nodeValue !== originalRaw) {
          textNode.nodeValue = originalRaw;
        }

        const parentEl = textNode.parentElement;
        const isButtonOrLink =
          parentEl && ['BUTTON', 'A', 'SPAN', 'STRONG', 'EM', 'B', 'I', 'SMALL', 'LABEL'].includes(parentEl.tagName);

        let bilingualEl = bilingualNodeMap.get(textNode);
        if (!bilingualEl || !bilingualEl.isConnected) {
          bilingualEl = document.createElement('span');
          bilingualEl.className = isButtonOrLink ? 'spt-bilingual-inline' : 'spt-bilingual-line';
          bilingualEl.setAttribute('data-spt-translated', '1');
          bilingualEl.setAttribute('translate', 'no');
          if (textNode.parentNode) {
            textNode.parentNode.insertBefore(bilingualEl, textNode.nextSibling);
          }
          bilingualNodeMap.set(textNode, bilingualEl);
        }

        bilingualEl.setAttribute('dir', targetDir);
        bilingualEl.setAttribute('lang', targetLang);
        bilingualEl.textContent = translatedCore;
      } else if (settings.mode === 'overlay') {
        removeOverlayArtifactsForNode(textNode);
        if (textNode.nodeValue !== originalRaw) {
          textNode.nodeValue = originalRaw;
        }
        if (textNode.parentElement) {
          const anchorEl = getNearestBlockContainer(textNode.parentElement);
          if (anchorEl && anchorEl !== document.body) {
            anchorEl.classList.add('spt-overlay-highlight');
            const existing = overlayAnchorMap.get(anchorEl) || { items: [], targetLang };
            if (!existing.items.some((x) => x.orig === origCore)) {
              existing.items.push({ orig: origCore, trans: translatedCore });
            }
            existing.targetLang = targetLang;
            overlayAnchorMap.set(anchorEl, existing);
            bindOverlayHoverAnchor(anchorEl);
          }
        }
      } else {
        removeOverlayArtifactsForNode(textNode);
        textNode.nodeValue = `${leading}${translatedCore}${trailing}`;

        if (textNode.parentElement) {
          const blockEl = getNearestBlockContainer(textNode.parentElement);
          if (blockEl && blockEl !== document.body && !['BUTTON', 'A'].includes(blockEl.tagName)) {
            const currentDir = window.getComputedStyle(blockEl).direction;
            if (currentDir !== targetDir && !blockEl.hasAttribute('data-spt-dir')) {
              blockEl.setAttribute('data-spt-dir', targetDir);
              modifiedDirElements.add(blockEl);
            }
          }
        }
      }
    } finally {
      isInternalDomWrite = false;
    }

    scheduleSessionSave();
  }

  function bindOverlayHoverAnchor(anchorEl) {
    if (anchorEl.dataset.sptOverlayBound === '1') return;
    anchorEl.dataset.sptOverlayBound = '1';
    anchorEl.addEventListener('mouseenter', () => {
      if (settings.mode !== 'overlay') return;
      const meta = overlayAnchorMap.get(anchorEl);
      if (!meta || meta.items.length === 0) return;
      showOverlayLayerCard(anchorEl, meta);
    });
  }

  function showOverlayLayerCard(anchorEl, meta) {
    if (!overlayCardEl) {
      overlayCardEl = document.createElement('div');
      overlayCardEl.className = 'spt-overlay-layer-card';
      overlayCardEl.setAttribute('translate', 'no');
      document.body.appendChild(overlayCardEl);
    }

    const dir = getLangDirection(meta.targetLang);
    overlayCardEl.setAttribute('dir', dir);
    overlayCardEl.innerHTML = '';

    const head = document.createElement('div');
    head.className = 'spt-tooltip-head';
    head.setAttribute('dir', getUiDir());
    const titleSpan = document.createElement('span');
    titleSpan.textContent = t('overlayCardTitle', getLangLabel(meta.targetLang));
    head.appendChild(titleSpan);
    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'spt-tooltip-close';
    closeBtn.title = t('closeLabel');
    closeBtn.textContent = '×';
    closeBtn.addEventListener('click', () => hideOverlayLayerCard());
    head.appendChild(closeBtn);
    overlayCardEl.appendChild(head);

    const body = document.createElement('div');
    body.textContent = meta.items.map((x) => x.trans).join(' ');
    overlayCardEl.appendChild(body);

    const rect = anchorEl.getBoundingClientRect();
    overlayCardEl.classList.remove('spt-hidden');
    const cardRect = overlayCardEl.getBoundingClientRect();
    const top =
      rect.top - cardRect.height - 8 < 10
        ? Math.min(rect.bottom + 8, window.innerHeight - cardRect.height - 10)
        : Math.max(10, rect.top - cardRect.height - 8);
    const left = Math.max(10, Math.min(rect.left, window.innerWidth - cardRect.width - 10));

    overlayCardEl.style.top = `${top}px`;
    overlayCardEl.style.left = `${left}px`;
  }

  function hideOverlayLayerCard() {
    if (overlayCardEl) overlayCardEl.classList.add('spt-hidden');
  }

  function clearOverlayHighlights() {
    hideOverlayLayerCard();
    for (const anchorEl of overlayAnchorMap.keys()) {
      if (anchorEl && anchorEl.isConnected) {
        anchorEl.classList.remove('spt-overlay-highlight');
      }
    }
    overlayAnchorMap.clear();
  }

  function switchAppliedMode(newMode) {
    const updatePayload =
      newMode === 'original'
        ? { mode: 'original' }
        : { mode: newMode, lastTranslatedMode: newMode };
    persistSettingUpdate(updatePayload);

    if (translatedCoreMap.size === 0 && originalTextMap.size === 0) {
      updateWidgetUI({});
      return;
    }

    isInternalDomWrite = true;
    try {
      if (newMode !== 'replace') {
        for (const el of modifiedDirElements) {
          if (el && el.isConnected) el.removeAttribute('data-spt-dir');
        }
        modifiedDirElements.clear();
      }
      if (newMode !== 'overlay') clearOverlayHighlights();
      if (newMode !== 'bilingual') {
        for (const el of bilingualNodeMap.values()) {
          if (el && el.isConnected) el.remove();
        }
        bilingualNodeMap.clear();
      }

      if (newMode === 'original') {
        for (const [textNode, originalRaw] of originalTextMap.entries()) {
          if (textNode && textNode.isConnected && textNode.nodeValue !== originalRaw) {
            textNode.nodeValue = originalRaw;
          }
        }
      } else {
        const activeStyle = settings.translationStyle || 'natural';
        const variantKey = `${activeStyle}::${settings.targetLang}`;
        for (const [textNode, meta] of translatedCoreMap.entries()) {
          if (textNode && textNode.isConnected) {
            const variants = translationsByVariantMap.get(textNode);
            const variantText = variants && variants.get(variantKey);
            const useText = typeof variantText === 'string' ? variantText : meta.translatedCore;
            const useLang = typeof variantText === 'string' ? settings.targetLang : meta.targetLang;
            applyTranslationToNode(textNode, useText, useLang);
          }
        }
      }
    } finally {
      isInternalDomWrite = false;
    }

    updateWidgetUI(
      newMode === 'original'
        ? { statusText: t('statusModeOriginal') }
        : newMode === 'bilingual'
          ? { statusText: t('statusModeBilingual') }
          : {}
    );
  }

  function toggleOriginalTranslation() {
    if (!hasActiveTranslations && translatedCoreMap.size === 0) {
      startPageTranslation(settings.targetLang, false);
      return;
    }
    if (settings.mode === 'original') {
      const targetMode =
        settings.lastTranslatedMode && settings.lastTranslatedMode !== 'original'
          ? settings.lastTranslatedMode
          : 'replace';
      switchAppliedMode(targetMode);
    } else {
      switchAppliedMode('original');
    }
  }

  function scheduleSessionSave(immediateStatus) {
    if (!hasActiveTranslations) return;
    clearTimeout(saveSessionTimer);
    const delay = immediateStatus ? 10 : 900;
    saveSessionTimer = setTimeout(() => {
      const entries = {};
      for (const [, meta] of translatedCoreMap.entries()) {
        if (meta.origCore && meta.translatedCore) {
          entries[meta.origCore] = meta.translatedCore;
        }
      }
      Storage.savePageSession(location.href, {
        targetLang: settings.targetLang,
        mode: settings.mode,
        translationStyle: settings.translationStyle,
        detectedLang: detectedSourceLang,
        status: immediateStatus || (isTranslating ? 'paused' : 'completed'),
        completedCount: completedItems || Object.keys(entries).length,
        totalCount: totalQueuedItems || Object.keys(entries).length,
        entries
      })
        .then((saved) => {
          savedSessionForPage = saved;
          updateWidgetUI({});
        })
        .catch(() => {});
    }, delay);
  }

  function restoreOriginalPage(clearSavedSession = false) {
    stopTranslationProcess(false);
    stopDynamicObservers();

    isInternalDomWrite = true;
    try {
      for (const [textNode, originalRaw] of originalTextMap.entries()) {
        if (textNode && textNode.isConnected) {
          textNode.nodeValue = originalRaw;
        }
      }
      for (const el of bilingualNodeMap.values()) {
        if (el && el.isConnected) el.remove();
      }
      for (const el of modifiedDirElements) {
        if (el && el.isConnected) el.removeAttribute('data-spt-dir');
      }
      clearOverlayHighlights();
      ImageOCR.restoreAllImages();
    } finally {
      isInternalDomWrite = false;
    }

    originalTextMap.clear();
    translatedCoreMap.clear();
    translationsByVariantMap.clear();
    bilingualNodeMap.clear();
    modifiedDirElements.clear();
    processedNodes = new WeakSet();
    queuedNodeSet = new WeakSet();
    priorityQueue = [];
    backgroundQueue = [];
    totalQueuedItems = 0;
    completedItems = 0;
    hasActiveTranslations = false;
    isPausedMidway = false;
    detectedSourceLang = null;

    if (clearSavedSession) {
      Storage.clearPageSession(location.href).then(() => {
        savedSessionForPage = null;
        updateWidgetUI({});
      });
    }

    updateWidgetUI({
      statusText: t('statusOriginalRestored'),
      progress: 0,
      isError: false
    });
  }

  function restoreFromSavedSession(session) {
    if (!session || !session.entries) return 0;

    settings.targetLang = session.targetLang || settings.targetLang;
    if (session.mode && session.mode !== 'original') {
      settings.mode = session.mode;
      settings.lastTranslatedMode = session.mode;
    }
    settings.translationStyle = session.translationStyle || settings.translationStyle;
    detectedSourceLang = session.detectedLang || detectedSourceLang;

    const nodes = collectEligibleTextNodes(document.body);
    let restoredCount = 0;

    for (const node of nodes) {
      const raw = originalTextMap.has(node) ? originalTextMap.get(node) : node.nodeValue || '';
      const { core } = splitTextParts(raw);
      if (core && typeof session.entries[core] === 'string') {
        const translated = session.entries[core];
        localCache.set(`${settings.translationStyle}::${settings.targetLang}::${core}`, translated);
        applyTranslationToNode(node, translated, settings.targetLang);
        restoredCount += 1;
      }
    }

    if (restoredCount > 0) {
      hasActiveTranslations = true;
      startDynamicObservers();
      updateWidgetUI({
        statusText: t('statusSessionRestored', restoredCount),
        progress: session.status === 'paused' ? 50 : 100,
        isError: false
      });
    }
    return restoredCount;
  }

  function ensureIntersectionObserver() {
    if (intersectionObserver || typeof IntersectionObserver !== 'function') return;

    intersectionObserver = new IntersectionObserver(
      (entries) => {
        if (!isTranslating) return;
        let promoted = false;
        for (const entry of entries) {
          if (entry.isIntersecting) {
            const el = entry.target;
            intersectionObserver.unobserve(el);
            const remaining = [];
            for (const item of backgroundQueue) {
              if (item.parentEl === el) {
                priorityQueue.unshift(item);
                promoted = true;
              } else {
                remaining.push(item);
              }
            }
            backgroundQueue = remaining;
          }
        }
        if (promoted) pumpTranslationWorkers(currentSessionId);
      },
      { rootMargin: '200px 0px' }
    );
  }

  function enqueueNodesForTranslation(nodes, targetLang) {
    let added = 0;
    ensureIntersectionObserver();
    const style = settings.translationStyle || 'natural';
    const variantKey = `${style}::${targetLang}`;

    for (const node of nodes) {
      if (!node || !node.isConnected || processedNodes.has(node) || queuedNodeSet.has(node)) continue;
      const raw = originalTextMap.has(node) ? originalTextMap.get(node) : node.nodeValue;
      if (!originalTextMap.has(node)) {
        originalTextMap.set(node, raw);
      }
      const { core } = splitTextParts(raw);
      if (!isMeaningfulText(core)) continue;

      const variants = translationsByVariantMap.get(node);
      if (variants && variants.has(variantKey)) {
        applyTranslationToNode(node, variants.get(variantKey), targetLang);
        continue;
      }

      if (localCache.has(variantKey + '::' + core)) {
        applyTranslationToNode(node, localCache.get(variantKey + '::' + core), targetLang);
        continue;
      }

      queuedNodeSet.add(node);
      const item = { node, parentEl: node.parentElement, core, targetLang, style };

      if (isNearViewport(node.parentElement)) {
        priorityQueue.push(item);
      } else {
        backgroundQueue.push(item);
        if (intersectionObserver && node.parentElement) {
          intersectionObserver.observe(node.parentElement);
        }
      }
      added += 1;
    }

    totalQueuedItems += added;
    return added;
  }

  function takeNextBatch() {
    const sourceQueue = priorityQueue.length > 0 ? priorityQueue : backgroundQueue;
    if (sourceQueue.length === 0) return null;

    const batch = [];
    let charCount = 0;

    while (sourceQueue.length > 0 && batch.length < MAX_BATCH_ITEMS) {
      const next = sourceQueue[0];
      if (!next.node || !next.node.isConnected) {
        sourceQueue.shift();
        completedItems += 1;
        continue;
      }
      if (batch.length > 0 && charCount + next.core.length > MAX_BATCH_CHARS) break;
      batch.push(sourceQueue.shift());
      charCount += next.core.length;
    }

    return batch.length > 0 ? batch : null;
  }

  async function translateBatchItems(batch, sessionId) {
    if (sessionId !== currentSessionId || !isTranslating) return;

    const targetLang = batch[0].targetLang;
    const style = batch[0].style || settings.translationStyle || 'natural';
    const simpleItems = [];
    const longItems = [];

    for (const item of batch) {
      if (item.core.length > Translator.MAX_CHUNK_CHARS) longItems.push(item);
      else simpleItems.push(item);
    }

    if (simpleItems.length > 0) {
      const response = await Translator.sendRuntimeTranslate(
        simpleItems.map((i) => i.core),
        'auto',
        targetLang,
        style
      );

      if (sessionId !== currentSessionId || !isTranslating) return;
      if (!response || !response.ok) {
        if (!response || !response.aborted) {
          throw new Error((response && response.error) || t('statusConnectionError'));
        }
        return;
      }

      if (response.detectedLang && !detectedSourceLang) detectedSourceLang = response.detectedLang;

      const translations = response.translations || [];
      simpleItems.forEach((item, idx) => {
        const translated = typeof translations[idx] === 'string' ? translations[idx] : item.core;
        localCache.set(`${style}::${targetLang}::${item.core}`, translated);
        applyTranslationToNode(item.node, translated, targetLang);
        completedItems += 1;
      });
    }

    for (const longItem of longItems) {
      if (sessionId !== currentSessionId || !isTranslating) return;
      const chunks = Translator.splitLongText(longItem.core, Translator.MAX_CHUNK_CHARS);
      const response = await Translator.sendRuntimeTranslate(chunks, 'auto', targetLang, style);

      if (sessionId !== currentSessionId || !isTranslating) return;
      if (!response || !response.ok) {
        if (!response || !response.aborted) {
          throw new Error((response && response.error) || t('statusLongTextError'));
        }
        return;
      }

      if (response.detectedLang && !detectedSourceLang) detectedSourceLang = response.detectedLang;

      const joinedTranslation = (response.translations || chunks).join(' ');
      localCache.set(`${style}::${targetLang}::${longItem.core}`, joinedTranslation);
      applyTranslationToNode(longItem.node, joinedTranslation, targetLang);
      completedItems += 1;
    }
  }

  function pumpTranslationWorkers(sessionId) {
    if (sessionId !== currentSessionId || !isTranslating) return;

    while (
      activeWorkerCount < MAX_CONCURRENT_BATCHES &&
      (priorityQueue.length > 0 || backgroundQueue.length > 0)
    ) {
      const batch = takeNextBatch();
      if (!batch) break;

      activeWorkerCount += 1;
      translateBatchItems(batch, sessionId)
        .then(() => {
          if (sessionId !== currentSessionId) return;
          const pct =
            totalQueuedItems > 0
              ? Math.min(100, Math.round((completedItems / totalQueuedItems) * 100))
              : 100;
          updateWidgetUI({
            statusText: t('statusTranslatingProgress', [completedItems, totalQueuedItems]),
            progress: pct,
            isError: false
          });
        })
        .catch((err) => {
          if (sessionId !== currentSessionId) return;
          stopTranslationProcess(false);
          updateWidgetUI({
            statusText: err && err.message ? err.message : t('statusTempErrorRetry'),
            progress: 0,
            isError: true
          });
        })
        .finally(() => {
          activeWorkerCount = Math.max(0, activeWorkerCount - 1);
          if (sessionId !== currentSessionId || !isTranslating) return;

          if (priorityQueue.length > 0 || backgroundQueue.length > 0) {
            scheduleIdle(() => pumpTranslationWorkers(sessionId));
          } else if (activeWorkerCount === 0) {
            isTranslating = false;
            isPausedMidway = false;
            scheduleSessionSave('completed');
            updateWidgetUI({
              statusText: hasActiveTranslations ? t('statusTranslationComplete') : t('statusNoNewTexts'),
              progress: 100,
              isError: false
            });
          }
        });
    }
  }

  function startDynamicObservers() {
    if (mutationObserver || !document.body) return;

    mutationObserver = new MutationObserver((mutations) => {
      if (isInternalDomWrite || !settings.enabled || !hasActiveTranslations) return;

      for (const mutation of mutations) {
        if (mutation.type !== 'childList' || mutation.addedNodes.length === 0) continue;
        for (const added of mutation.addedNodes) {
          if (added.nodeType === Node.ELEMENT_NODE) {
            if (
              added.id === 'smart-page-translator-host' ||
              added.hasAttribute('data-spt-translated') ||
              added.classList?.contains('spt-floating-tooltip') ||
              added.classList?.contains('spt-overlay-layer-card') ||
              added.classList?.contains('spt-img-wrap')
            ) {
              continue;
            }
            pendingMutationRoots.add(added);
          } else if (added.nodeType === Node.TEXT_NODE && added.parentElement) {
            if (!added.parentElement.closest('#smart-page-translator-host')) {
              pendingMutationRoots.add(added.parentElement);
            }
          }
        }
      }

      if (pendingMutationRoots.size === 0) return;

      clearTimeout(mutationDebounceTimer);
      mutationDebounceTimer = setTimeout(() => {
        const roots = Array.from(pendingMutationRoots);
        pendingMutationRoots.clear();

        let newNodes = [];
        for (const root of roots) {
          if (root && root.isConnected) {
            newNodes = newNodes.concat(collectEligibleTextNodes(root));
          }
        }

        if (newNodes.length > 0) {
          const addedCount = enqueueNodesForTranslation(newNodes, settings.targetLang);
          if (addedCount > 0) {
            isTranslating = true;
            pumpTranslationWorkers(currentSessionId);
          }
        }
      }, 280);
    });

    mutationObserver.observe(document.body, { childList: true, subtree: true });
  }

  function stopDynamicObservers() {
    if (mutationObserver) {
      mutationObserver.disconnect();
      mutationObserver = null;
    }
    if (intersectionObserver) {
      intersectionObserver.disconnect();
      intersectionObserver = null;
    }
    clearTimeout(mutationDebounceTimer);
    pendingMutationRoots.clear();
  }

  function stopTranslationProcess(showStoppedMessage = true) {
    const hadRemaining = priorityQueue.length > 0 || backgroundQueue.length > 0 || isTranslating;
    currentSessionId += 1;
    isTranslating = false;
    priorityQueue = [];
    backgroundQueue = [];
    activeWorkerCount = 0;
    Translator.cancelRuntimeTranslation();

    if (hadRemaining && hasActiveTranslations) {
      isPausedMidway = true;
      scheduleSessionSave('paused');
    }

    if (showStoppedMessage) {
      updateWidgetUI({
        statusText: hasActiveTranslations ? t('statusPausedMidway') : t('statusTranslationStopped'),
        progress: hasActiveTranslations
          ? Math.max(10, Math.round((completedItems / Math.max(1, totalQueuedItems)) * 100))
          : 0,
        isError: false
      });
    }
  }

  function startPageTranslation(overrideLang, resumeOnly = false) {
    if (!settings.enabled) {
      updateWidgetUI({ statusText: t('statusExtDisabledInSettings'), progress: 0, isError: true });
      return;
    }

    const targetLang = overrideLang || settings.targetLang || 'ar';
    const nextMode =
      settings.mode === 'original'
        ? settings.lastTranslatedMode && settings.lastTranslatedMode !== 'original'
          ? settings.lastTranslatedMode
          : 'replace'
        : settings.mode;

    persistSettingUpdate({ targetLang, mode: nextMode });

    currentSessionId += 1;
    const sessionId = currentSessionId;
    isTranslating = true;
    isPausedMidway = false;
    priorityQueue = [];
    backgroundQueue = [];

    if (!resumeOnly) {
      totalQueuedItems = 0;
      completedItems = 0;
      // عند تغيير اللغة أو الأسلوب: نُعيد فحص العقد مع الحفاظ الكامل على originalTextMap
      // حتى تتم الترجمة دائماً انطلاقاً من النص الأصلي دون تكرار ترجمة النص المترجم.
      processedNodes = new WeakSet();
      queuedNodeSet = new WeakSet();
    }

    updateWidgetUI({
      statusText: resumeOnly ? t('statusResumingTranslation') : t('statusScanningPage'),
      progress: resumeOnly
        ? Math.max(15, Math.round((completedItems / Math.max(1, totalQueuedItems)) * 100))
        : 8,
      isError: false
    });

    scheduleIdle(async () => {
      if (sessionId !== currentSessionId || !isTranslating) return;

      if (
        !resumeOnly &&
        !hasActiveTranslations &&
        savedSessionForPage &&
        savedSessionForPage.targetLang === targetLang &&
        (savedSessionForPage.translationStyle || 'natural') === (settings.translationStyle || 'natural')
      ) {
        restoreFromSavedSession(savedSessionForPage);
      }

      // دمج العقد المحفوظة مسبقاً في originalTextMap مع أي عقد جديدة في الصفحة بدون تكرار
      const seenSet = new Set();
      const allNodes = [];
      for (const existingNode of originalTextMap.keys()) {
        if (existingNode && existingNode.isConnected && !seenSet.has(existingNode)) {
          seenSet.add(existingNode);
          allNodes.push(existingNode);
        }
      }
      for (const freshNode of collectEligibleTextNodes(document.body)) {
        if (!seenSet.has(freshNode)) {
          seenSet.add(freshNode);
          allNodes.push(freshNode);
        }
      }

      const queuedCount = enqueueNodesForTranslation(allNodes, targetLang);

      if (queuedCount === 0) {
        isTranslating = false;
        isPausedMidway = false;
        updateWidgetUI({
          statusText: hasActiveTranslations ? t('statusAllTextsTranslated') : t('statusNoEligibleTexts'),
          progress: 100,
          isError: false
        });
        startDynamicObservers();
        return;
      }

      updateWidgetUI({
        statusText: t('statusTranslatingProgress', [0, queuedCount]),
        progress: 12,
        isError: false
      });

      startDynamicObservers();
      pumpTranslationWorkers(sessionId);
    });
  }

  async function translateSinglePhrase(text, targetLang) {
    const style = settings.translationStyle || 'natural';
    const cacheKey = `${style}::${targetLang}::${text}`;
    if (localCache.has(cacheKey)) {
      return localCache.get(cacheKey);
    }
    const res = await Translator.sendRuntimeTranslate([text], 'auto', targetLang, style);
    if (!res || !res.ok) {
      throw new Error((res && res.error) || t('statusConnectionError'));
    }
    if (res.detectedLang && !detectedSourceLang) {
      detectedSourceLang = res.detectedLang;
    }
    const translated = (res.translations && res.translations[0]) || text;
    localCache.set(cacheKey, translated);
    return translated;
  }

  function speakText(text, langCode) {
    if (typeof window.speechSynthesis === 'undefined' || !text) return;
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = getTtsLangCode(langCode);
    window.speechSynthesis.speak(utterance);
  }

  /**
   * نافذة الترجمة الأنيقة للنص المحدد (من قائمة الفأرة اليمنى أو الزر العائم)
   */
  function showSelectionPopover({ origText, translatedText, rect, targetLang, onReplaceSelection, isErrorState }) {
    if (!floatingTooltipEl) {
      floatingTooltipEl = document.createElement('div');
      floatingTooltipEl.className = 'spt-floating-tooltip';
      floatingTooltipEl.setAttribute('translate', 'no');
      document.body.appendChild(floatingTooltipEl);
    }

    let currentLang = targetLang || settings.targetLang || 'ar';
    let currentTranslation = translatedText || '';

    const renderPopoverContent = () => {
      const dir = getLangDirection(currentLang);
      floatingTooltipEl.innerHTML = '';
      floatingTooltipEl.setAttribute('dir', getUiDir());

      const head = document.createElement('div');
      head.className = 'spt-tooltip-head';

      const titleSpan = document.createElement('span');
      titleSpan.textContent = isErrorState ? t('popoverTitleError') : t('popoverTitle');

      const headControls = document.createElement('div');
      headControls.className = 'spt-tooltip-head-controls';

      const langSelect = document.createElement('select');
      langSelect.className = 'spt-tooltip-lang-select';
      langSelect.setAttribute('aria-label', t('popoverTargetLangAria'));
      for (const lang of SUPPORTED_LANGUAGES) {
        const opt = document.createElement('option');
        opt.value = lang.code;
        opt.textContent = `${lang.flag || ''} ${getLangLabel(lang.code)}`;
        if (lang.code === currentLang) opt.selected = true;
        langSelect.appendChild(opt);
      }

      langSelect.addEventListener('change', async () => {
        currentLang = langSelect.value;
        persistSettingUpdate({ targetLang: currentLang });
        transDiv.textContent = t('statusTranslating');
        try {
          currentTranslation = await translateSinglePhrase(origText, currentLang);
          transDiv.setAttribute('dir', getLangDirection(currentLang));
          transDiv.textContent = currentTranslation;
        } catch (err) {
          transDiv.textContent = (err && err.message) || t('statusConnectionError');
        }
      });

      const closeBtn = document.createElement('button');
      closeBtn.type = 'button';
      closeBtn.className = 'spt-tooltip-close';
      closeBtn.title = t('closeLabel');
      closeBtn.textContent = '×';
      closeBtn.addEventListener('click', () => {
        if (typeof window.speechSynthesis !== 'undefined') {
          window.speechSynthesis.cancel();
        }
        floatingTooltipEl.classList.add('spt-hidden');
      });

      headControls.appendChild(langSelect);
      headControls.appendChild(closeBtn);
      head.appendChild(titleSpan);
      head.appendChild(headControls);
      floatingTooltipEl.appendChild(head);

      if (origText && settings.showOriginalInPopover !== false) {
        const origDiv = document.createElement('div');
        origDiv.className = 'spt-tooltip-orig';
        origDiv.setAttribute('dir', 'auto');
        origDiv.textContent = origText;
        floatingTooltipEl.appendChild(origDiv);
      }

      const transDiv = document.createElement('div');
      transDiv.className = 'spt-tooltip-trans';
      transDiv.setAttribute('dir', dir);
      transDiv.textContent = currentTranslation;
      floatingTooltipEl.appendChild(transDiv);

      const actions = document.createElement('div');
      actions.className = 'spt-tooltip-actions';

      const copyTransBtn = document.createElement('button');
      copyTransBtn.type = 'button';
      copyTransBtn.className = 'spt-tooltip-btn';
      copyTransBtn.textContent = t('copyTranslation');
      copyTransBtn.addEventListener('click', async () => {
        await navigator.clipboard.writeText(currentTranslation);
        copyTransBtn.textContent = t('copiedDone');
        setTimeout(() => { copyTransBtn.textContent = t('copyTranslation'); }, 1500);
      });
      actions.appendChild(copyTransBtn);

      if (origText) {
        const copyOrigBtn = document.createElement('button');
        copyOrigBtn.type = 'button';
        copyOrigBtn.className = 'spt-tooltip-btn';
        copyOrigBtn.textContent = t('copyOriginal');
        copyOrigBtn.addEventListener('click', async () => {
          await navigator.clipboard.writeText(origText);
          copyOrigBtn.textContent = t('copiedDone');
          setTimeout(() => { copyOrigBtn.textContent = t('copyOriginal'); }, 1500);
        });
        actions.appendChild(copyOrigBtn);
      }

      if (typeof window.speechSynthesis !== 'undefined') {
        const listenBtn = document.createElement('button');
        listenBtn.type = 'button';
        listenBtn.className = 'spt-tooltip-btn';
        listenBtn.textContent = t('listenBtn');
        listenBtn.addEventListener('click', () => {
          speakText(currentTranslation, currentLang);
        });
        actions.appendChild(listenBtn);
      }

      if (typeof onReplaceSelection === 'function') {
        const replaceBtn = document.createElement('button');
        replaceBtn.type = 'button';
        replaceBtn.className = 'spt-tooltip-btn';
        replaceBtn.textContent = t('replaceBtn');
        replaceBtn.addEventListener('click', () => {
          onReplaceSelection(currentTranslation);
          floatingTooltipEl.classList.add('spt-hidden');
        });
        actions.appendChild(replaceBtn);
      }

      floatingTooltipEl.appendChild(actions);
    };

    renderPopoverContent();
    floatingTooltipEl.classList.remove('spt-hidden');

    const box = floatingTooltipEl.getBoundingClientRect();
    const safeTop = Math.max(12, Math.min((rect?.bottom || 120) + 10, window.innerHeight - box.height - 12));
    const safeLeft = Math.max(12, Math.min(rect?.left || 24, window.innerWidth - box.width - 12));
    floatingTooltipEl.style.top = `${safeTop}px`;
    floatingTooltipEl.style.left = `${safeLeft}px`;
  }

  async function translateSelectionFromContextOrButton(explicitText, explicitTargetLang) {
    const selection = window.getSelection();
    const selectedText = (explicitText || (selection ? selection.toString() : '')).trim();
    const targetLang = explicitTargetLang || settings.targetLang || 'ar';

    if (!selectedText) {
      updateWidgetUI({
        statusText: t('statusSelectTextFirst'),
        isError: true
      });
      return;
    }

    const range = selection && selection.rangeCount > 0 ? selection.getRangeAt(0).cloneRange() : null;
    const rect = range ? range.getBoundingClientRect() : { left: 28, bottom: 100 };

    showSelectionPopover({
      origText: selectedText,
      translatedText: t('statusTranslating'),
      rect,
      targetLang
    });

    try {
      const translated = await translateSinglePhrase(selectedText, targetLang);
      showSelectionPopover({
        origText: selectedText,
        translatedText: translated,
        rect,
        targetLang,
        onReplaceSelection: range
          ? (newVal) => {
              range.deleteContents();
              range.insertNode(document.createTextNode(newVal));
            }
          : null
      });
      updateWidgetUI({ statusText: t('statusSelectionDone'), isError: false });
    } catch (err) {
      showSelectionPopover({
        origText: selectedText,
        translatedText: (err && err.message) || t('statusConnectionError'),
        rect,
        targetLang,
        isErrorState: true
      });
      updateWidgetUI({ statusText: t('statusSelectionError'), isError: true });
    }
  }

  async function handleTranslateImages() {
    updateWidgetUI({ statusText: t('statusImgScanning'), progress: 15, isError: false });
    try {
      const res = await ImageOCR.scanAndTranslateImages({
        targetLang: settings.targetLang,
        mode: settings.mode,
        settings,
        translateTextFn: (txt) => translateSinglePhrase(txt, settings.targetLang),
        onProgress: (done, total) => {
          const pct = total > 0 ? Math.round((done / total) * 100) : 100;
          updateWidgetUI({
            statusText: t('statusImgProgress', [done, total]),
            progress: pct,
            isError: false
          });
        }
      });

      updateWidgetUI({
        statusText:
          res.total === 0
            ? t('statusImgNone')
            : res.translatedCount > 0
              ? t('statusImgDoneCount', [res.translatedCount, res.total])
              : t('statusImgReadyClick', res.total),
        progress: 100,
        isError: false
      });
    } catch (err) {
      updateWidgetUI({ statusText: (err && err.message) || t('statusImgError'), progress: 0, isError: true });
    }
  }

  function setupHoverTranslation() {
    document.addEventListener('mouseover', (e) => {
      if (!settings.enabled || !settings.hoverTranslate) return;
      const target = e.target;
      if (!target || shouldSkipElement(target)) return;
      const block = getNearestBlockContainer(target);
      if (!block || block === document.body || block === lastHoverElement) return;
      if (block.closest('#smart-page-translator-host') || block.closest('.spt-floating-tooltip')) return;

      const text = (block.innerText || '').trim();
      if (!isMeaningfulText(text) || text.length > 600) return;

      clearTimeout(hoverTimer);
      lastHoverElement = block;
      hoverTimer = setTimeout(async () => {
        if (!settings.hoverTranslate || lastHoverElement !== block) return;
        try {
          const translated = await translateSinglePhrase(text, settings.targetLang);
          if (lastHoverElement === block) {
            showSelectionPopover({
              origText: settings.showOriginalInPopover ? text : '',
              translatedText: translated,
              rect: block.getBoundingClientRect(),
              targetLang: settings.targetLang
            });
          }
        } catch {
          // تجاهل أخطاء التمرير العابرة
        }
      }, 380);
    });
  }

  function buildFloatingWidget() {
    if (document.getElementById('smart-page-translator-host')) return;
    if (!document.body) return;

    hostEl = document.createElement('div');
    hostEl.id = 'smart-page-translator-host';
    hostEl.setAttribute('translate', 'no');
    shadowRoot = hostEl.attachShadow({ mode: 'open' });

    const style = document.createElement('style');
    style.textContent = `
      :host {
        all: initial;
        position: fixed;
        inset: 0;
        width: 0;
        height: 0;
        overflow: visible;
        pointer-events: none;
        z-index: 2147483646;
        font-family: system-ui, -apple-system, 'Segoe UI', Tahoma, Arial, sans-serif;
      }
      * { box-sizing: border-box; }
      .spt-root {
        --bg: #ffffff;
        --bg-soft: #f1f5f9;
        --text: #0f172a;
        --text-muted: #475569;
        --border: #e2e8f0;
        --accent: #1a73e8;
        --accent-hover: #1557b0;
        --danger: #dc2626;
        --shadow: 0 12px 32px rgba(15, 23, 42, 0.18), 0 2px 6px rgba(15, 23, 42, 0.08);
        direction: ltr;
        text-align: start;
        color: var(--text);
        pointer-events: none;
      }
      .spt-root[dir='rtl'] { direction: rtl; text-align: start; }
      .spt-root[dir='ltr'] { direction: ltr; text-align: start; }
      @media (prefers-color-scheme: dark) {
        .spt-root {
          --bg: #1e293b;
          --bg-soft: #334155;
          --text: #f8fafc;
          --text-muted: #94a3b8;
          --border: #334155;
          --accent: #60a5fa;
          --accent-hover: #3b82f6;
          --danger: #f87171;
          --shadow: 0 14px 36px rgba(0, 0, 0, 0.45), 0 2px 8px rgba(0, 0, 0, 0.25);
        }
      }
      .spt-hidden { display: none !important; }
      .spt-fab {
        position: fixed;
        z-index: 2147483646;
        bottom: 24px;
        right: 24px;
        pointer-events: auto;
        display: flex;
        align-items: center;
        gap: 8px;
        border-radius: 999px;
        border: 1px solid var(--border);
        background: var(--bg);
        color: var(--text);
        box-shadow: var(--shadow);
        cursor: grab;
        user-select: none;
        opacity: 1;
        visibility: visible;
        transform: translateY(0) scale(1);
        transition:
          transform 180ms cubic-bezier(0.16, 1, 0.3, 1),
          border-color 160ms ease,
          opacity 190ms ease,
          visibility 190ms ease,
          box-shadow 180ms ease;
      }
      .spt-fab.size-sm { height: 38px; padding: 0 9px; font-size: 12px; }
      .spt-fab.size-md { height: 46px; padding: 0 12px; font-size: 13px; }
      .spt-fab.size-lg { height: 54px; padding: 0 16px; font-size: 14px; }
      .spt-fab:hover, .spt-fab.is-open { transform: translateY(-2px); border-color: var(--accent); }
      .spt-fab:active { cursor: grabbing; }
      .spt-fab.is-dragging,
      .spt-panel.is-dragging {
        transition: none !important;
        cursor: grabbing !important;
      }
      .spt-fab.spt-is-hidden {
        opacity: 0 !important;
        visibility: hidden !important;
        pointer-events: none !important;
        transform: translateY(10px) scale(0.86) !important;
      }
      .spt-fab.is-mini .spt-fab-label,
      .spt-fab.is-mini .spt-fab-hide-btn { display: none; }
      .spt-fab.is-mini { padding: 0 8px; }
      .spt-fab-icon {
        width: 26px;
        height: 26px;
        display: grid;
        place-items: center;
        border-radius: 50%;
        background: linear-gradient(135deg, #1a73e8 0%, #6d28d9 100%);
        color: #ffffff;
        flex-shrink: 0;
      }
      .spt-fab-label { font-weight: 600; white-space: nowrap; }
      .spt-fab-hide-btn {
        width: 20px;
        height: 20px;
        border-radius: 50%;
        border: none;
        background: transparent;
        color: var(--text-muted);
        display: grid;
        place-items: center;
        font-size: 14px;
        line-height: 1;
        padding: 0;
        cursor: pointer;
        opacity: 0.72;
        transition: background-color 140ms ease, color 140ms ease, opacity 140ms ease;
      }
      .spt-fab-hide-btn:hover {
        opacity: 1;
        background: rgba(220, 38, 38, 0.12);
        color: var(--danger);
      }
      .spt-panel {
        position: fixed;
        z-index: 2147483647;
        width: 356px;
        max-width: calc(100vw - 24px);
        max-height: calc(100vh - 28px);
        overflow-y: auto;
        background: var(--bg);
        border: 1px solid var(--border);
        border-radius: 15px;
        box-shadow: var(--shadow);
        opacity: 0;
        visibility: hidden;
        pointer-events: none;
        transform: translateY(10px) scale(0.96);
        transition:
          opacity 200ms ease,
          transform 200ms cubic-bezier(0.16, 1, 0.3, 1),
          visibility 200ms ease;
      }
      .spt-panel.is-open {
        opacity: 1;
        visibility: visible;
        pointer-events: auto;
        transform: translateY(0) scale(1);
      }
      .spt-panel-header {
        display: flex;
        align-items: center;
        justify-content: space-between;
        padding: 12px 14px;
        border-bottom: 1px solid var(--border);
        cursor: grab;
        user-select: none;
      }
      .spt-panel-title { display: flex; align-items: center; gap: 8px; font-size: 13px; font-weight: 700; }
      .spt-panel-actions { display: flex; align-items: center; gap: 4px; }
      .spt-icon-btn {
        border: none;
        background: transparent;
        color: var(--text-muted);
        width: 28px;
        height: 28px;
        border-radius: 7px;
        cursor: pointer;
        display: grid;
        place-items: center;
        font-size: 14px;
        transition: background-color 140ms ease, color 140ms ease;
      }
      .spt-icon-btn:hover { background: var(--bg-soft); color: var(--text); }
      .spt-icon-btn.spt-icon-danger:hover {
        background: rgba(220, 38, 38, 0.12);
        color: var(--danger);
      }
      .spt-panel-body { padding: 14px; display: flex; flex-direction: column; gap: 10px; }
      .spt-meta-line { display: flex; align-items: center; justify-content: space-between; font-size: 11px; color: var(--text-muted); gap: 8px; }
      .spt-select {
        width: 100%;
        height: 36px;
        padding: 0 10px;
        border-radius: 8px;
        border: 1px solid var(--border);
        background: var(--bg-soft);
        color: var(--text);
        font-family: inherit;
        font-size: 12.5px;
        outline: none;
      }
      .spt-segmented-3 {
        display: grid;
        grid-template-columns: repeat(3, 1fr);
        gap: 4px;
        padding: 3px;
        border-radius: 9px;
        background: var(--bg-soft);
      }
      .spt-segmented-4 {
        display: grid;
        grid-template-columns: repeat(4, 1fr);
        gap: 3px;
        padding: 3px;
        border-radius: 9px;
        background: var(--bg-soft);
      }
      .spt-seg-btn {
        border: none;
        background: transparent;
        color: var(--text-muted);
        font-family: inherit;
        font-size: 11px;
        font-weight: 600;
        padding: 6px 3px;
        border-radius: 6px;
        cursor: pointer;
        white-space: nowrap;
      }
      .spt-seg-btn.active {
        background: var(--bg);
        color: var(--accent);
        box-shadow: 0 1px 2px rgba(0, 0, 0, 0.08);
      }
      .spt-progress-track { width: 100%; height: 5px; border-radius: 999px; background: var(--bg-soft); overflow: hidden; }
      .spt-progress-fill { height: 100%; width: 0%; background: var(--accent); transition: width 180ms ease; }
      .spt-status-row {
        display: flex;
        align-items: center;
        justify-content: space-between;
        font-size: 11px;
        color: var(--text-muted);
        font-variant-numeric: tabular-nums;
      }
      .spt-status-row.error { color: var(--danger); }
      .spt-btn-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 7px; }
      .spt-btn-primary, .spt-btn-secondary, .spt-btn-danger, .spt-btn-accent-soft {
        height: 35px;
        border-radius: 8px;
        font-family: inherit;
        font-size: 12px;
        font-weight: 600;
        cursor: pointer;
        border: none;
        padding: 0 8px;
        white-space: nowrap;
      }
      .spt-btn-primary { background: var(--accent); color: #ffffff; grid-column: span 2; }
      .spt-btn-primary:hover { background: var(--accent-hover); }
      .spt-btn-danger { background: var(--danger); color: #ffffff; grid-column: span 2; }
      .spt-btn-accent-soft { background: var(--bg-soft); color: var(--accent); border: 1px solid var(--border); grid-column: span 2; }
      .spt-btn-accent-soft:hover { border-color: var(--accent); }
      .spt-btn-secondary { background: var(--bg-soft); color: var(--text); border: 1px solid var(--border); }
      .spt-btn-secondary:disabled { opacity: 0.45; cursor: not-allowed; }
      .spt-toggles { display: flex; flex-direction: column; gap: 7px; padding-top: 8px; border-top: 1px solid var(--border); font-size: 11.5px; }
      .spt-toggle-line { display: flex; align-items: center; justify-content: space-between; cursor: pointer; }
      .spt-appearance { display: flex; align-items: center; justify-content: space-between; gap: 8px; font-size: 11px; color: var(--text-muted); }
      .spt-range { width: 110px; accent-color: var(--accent); }
      .spt-hide-perm { color: var(--danger); font-size: 11px; background: transparent; border: none; cursor: pointer; text-align: center; padding: 3px; font-family: inherit; font-weight: 600; }
      .spt-dev-foot {
        padding-top: 8px;
        border-top: 1px solid var(--border);
        display: flex;
        align-items: center;
        justify-content: space-between;
        font-size: 11px;
      }
      .spt-dev-badge {
        background: linear-gradient(135deg, #2563eb 0%, #7c3aed 100%);
        -webkit-background-clip: text;
        background-clip: text;
        color: transparent;
        font-weight: 700;
        letter-spacing: 0.02em;
        cursor: pointer;
        border: none;
        padding: 0;
        font-family: Georgia, 'Times New Roman', serif;
        transition: filter 180ms ease;
      }
      .spt-dev-badge:hover {
        filter: drop-shadow(0 0 6px rgba(124, 58, 237, 0.45));
      }
    `;

    const root = document.createElement('div');
    root.className = 'spt-root';
    root.setAttribute('dir', getUiDir());
    root.setAttribute('lang', getUiLang());

    const translateSvg = `
      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <path d="m5 8 6 6" />
        <path d="m4 14 6-6 2-3" />
        <path d="M2 5h12" />
        <path d="M7 2h1" />
        <path d="m22 22-5-10-5 10" />
        <path d="M14 18h6" />
      </svg>
    `;

    const eyeOffSvg = `
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <path d="M9.88 9.88a3 3 0 1 0 4.24 4.24" />
        <path d="M10.73 5.08A10.43 10.43 0 0 1 12 5c7 0 10 7 10 7a13.16 13.16 0 0 1-1.67 2.68" />
        <path d="M6.61 6.61A13.526 13.526 0 0 0 2 12s3 7 10 7a9.74 9.74 0 0 0 5.39-1.61" />
        <line x1="2" x2="22" y1="2" y2="22" />
      </svg>
    `;

    root.innerHTML = `
      <div class="spt-fab size-md" id="spt-fab" role="button" tabindex="0" data-i18n-title="fabTitle" data-i18n-aria="fabTitle">
        <span class="spt-fab-icon">${translateSvg}</span>
        <span class="spt-fab-label" data-i18n="fabLabel"></span>
        <button type="button" class="spt-fab-hide-btn" id="spt-fab-quick-hide" data-i18n-title="btnHideQuickTitle" data-i18n-aria="btnHideQuickTitle">×</button>
      </div>

      <section class="spt-panel" id="spt-panel" data-i18n-aria="panelAriaLabel" aria-hidden="true">
        <header class="spt-panel-header" id="spt-drag-handle">
          <div class="spt-panel-title">
            <span class="spt-fab-icon">${translateSvg}</span>
            <span>Smart Translator PRO</span>
          </div>
          <div class="spt-panel-actions">
            <button type="button" class="spt-icon-btn" id="spt-btn-mini" data-i18n-title="btnMiniTitle" data-i18n-aria="btnMiniTitle">◫</button>
            <button type="button" class="spt-icon-btn spt-icon-danger" id="spt-btn-hide-header" data-i18n-title="btnHideQuickTitle" data-i18n-aria="btnHideQuickTitle">${eyeOffSvg}</button>
            <button type="button" class="spt-icon-btn" id="spt-btn-close" data-i18n-title="btnCloseTitle" data-i18n-aria="btnCloseTitle">×</button>
          </div>
        </header>

        <div class="spt-panel-body">
          <div class="spt-meta-line">
            <span><span data-i18n="sourceLabelPrefix"></span> <strong id="spt-source-label"></strong></span>
            <span id="spt-site-host" dir="ltr"></span>
          </div>
          <select id="spt-target-select" class="spt-select" data-i18n-aria="targetLangLabel"></select>

          <div class="spt-segmented-4" role="radiogroup" data-i18n-aria="modeLabel">
            <button type="button" class="spt-seg-btn" id="spt-mode-original" data-i18n="modeOriginal"></button>
            <button type="button" class="spt-seg-btn" id="spt-mode-replace" data-i18n="modeReplace"></button>
            <button type="button" class="spt-seg-btn" id="spt-mode-bilingual" data-i18n="modeBilingual"></button>
            <button type="button" class="spt-seg-btn" id="spt-mode-overlay" data-i18n="modeOverlay"></button>
          </div>

          <div class="spt-segmented-3" role="radiogroup" data-i18n-aria="styleLabel">
            <button type="button" class="spt-seg-btn" id="spt-style-natural" data-i18n="styleNatural"></button>
            <button type="button" class="spt-seg-btn" id="spt-style-formal" data-i18n="styleFormal"></button>
            <button type="button" class="spt-seg-btn" id="spt-style-simple" data-i18n="styleSimple"></button>
          </div>

          <div>
            <div class="spt-progress-track"><div class="spt-progress-fill" id="spt-progress-fill"></div></div>
            <div class="spt-status-row" id="spt-status-row">
              <span id="spt-status-text"></span>
              <span id="spt-progress-pct">0%</span>
            </div>
          </div>

          <div class="spt-btn-grid">
            <button type="button" class="spt-btn-primary" id="spt-btn-translate" data-i18n="btnTranslateFull"></button>
            <button type="button" class="spt-btn-danger spt-hidden" id="spt-btn-stop" data-i18n="btnStopTranslate"></button>
            <button type="button" class="spt-btn-accent-soft" id="spt-btn-toggle-orig"></button>
            <button type="button" class="spt-btn-accent-soft spt-hidden" id="spt-btn-resume" data-i18n="btnResumeMidway"></button>
            <button type="button" class="spt-btn-accent-soft spt-hidden" id="spt-btn-restore-session" data-i18n="btnRestoreLastSession"></button>
            <button type="button" class="spt-btn-secondary" id="spt-btn-selection" data-i18n="btnSelection"></button>
            <button type="button" class="spt-btn-secondary" id="spt-btn-images" data-i18n="btnImages"></button>
            <button type="button" class="spt-btn-secondary" id="spt-btn-restore" data-i18n="btnRestorePage" disabled></button>
            <button type="button" class="spt-btn-secondary" id="spt-btn-open-options" data-i18n="btnSettingsPage"></button>
          </div>

          <div class="spt-toggles">
            <label class="spt-toggle-line">
              <span data-i18n="chkSiteOverride"></span>
              <input type="checkbox" id="spt-site-override-check" />
            </label>
            <label class="spt-toggle-line">
              <span data-i18n="chkHoverTranslate"></span>
              <input type="checkbox" id="spt-hover-check" />
            </label>
            <label class="spt-toggle-line">
              <span data-i18n="chkUiControls"></span>
              <input type="checkbox" id="spt-ui-check" />
            </label>
            <div class="spt-appearance">
              <span data-i18n="lblIconOpacity"></span>
              <input type="range" min="0.45" max="1" step="0.05" id="spt-opacity-range" class="spt-range" />
            </div>
            <button type="button" class="spt-hide-perm" id="spt-btn-hide-perm" data-i18n="btnHidePerm"></button>
          </div>

          <div class="spt-dev-foot">
            <span style="color: var(--text-muted)" data-i18n="proVersionShort"></span>
            <button type="button" class="spt-dev-badge" id="spt-btn-about" data-i18n-title="btnAboutTitle">
              ✦ 𝑺𝒂𝒎𝑨𝑩𝑫𝑬𝑵𝑵𝑶𝑼𝑹 ✦
            </button>
          </div>
        </div>
      </section>
    `;

    shadowRoot.appendChild(style);
    shadowRoot.appendChild(root);
    document.body.appendChild(hostEl);

    ui = {
      root,
      fab: shadowRoot.getElementById('spt-fab'),
      fabQuickHide: shadowRoot.getElementById('spt-fab-quick-hide'),
      panel: shadowRoot.getElementById('spt-panel'),
      dragHandle: shadowRoot.getElementById('spt-drag-handle'),
      btnMini: shadowRoot.getElementById('spt-btn-mini'),
      btnHideHeader: shadowRoot.getElementById('spt-btn-hide-header'),
      btnClose: shadowRoot.getElementById('spt-btn-close'),
      sourceLabel: shadowRoot.getElementById('spt-source-label'),
      siteHost: shadowRoot.getElementById('spt-site-host'),
      targetSelect: shadowRoot.getElementById('spt-target-select'),
      styleNatural: shadowRoot.getElementById('spt-style-natural'),
      styleFormal: shadowRoot.getElementById('spt-style-formal'),
      styleSimple: shadowRoot.getElementById('spt-style-simple'),
      modeOriginal: shadowRoot.getElementById('spt-mode-original'),
      modeReplace: shadowRoot.getElementById('spt-mode-replace'),
      modeBilingual: shadowRoot.getElementById('spt-mode-bilingual'),
      modeOverlay: shadowRoot.getElementById('spt-mode-overlay'),
      progressFill: shadowRoot.getElementById('spt-progress-fill'),
      statusRow: shadowRoot.getElementById('spt-status-row'),
      statusText: shadowRoot.getElementById('spt-status-text'),
      progressPct: shadowRoot.getElementById('spt-progress-pct'),
      btnTranslate: shadowRoot.getElementById('spt-btn-translate'),
      btnStop: shadowRoot.getElementById('spt-btn-stop'),
      btnToggleOrig: shadowRoot.getElementById('spt-btn-toggle-orig'),
      btnResume: shadowRoot.getElementById('spt-btn-resume'),
      btnRestoreSession: shadowRoot.getElementById('spt-btn-restore-session'),
      btnSelection: shadowRoot.getElementById('spt-btn-selection'),
      btnImages: shadowRoot.getElementById('spt-btn-images'),
      btnRestore: shadowRoot.getElementById('spt-btn-restore'),
      btnOpenOptions: shadowRoot.getElementById('spt-btn-open-options'),
      siteOverrideCheck: shadowRoot.getElementById('spt-site-override-check'),
      hoverCheck: shadowRoot.getElementById('spt-hover-check'),
      uiCheck: shadowRoot.getElementById('spt-ui-check'),
      opacityRange: shadowRoot.getElementById('spt-opacity-range'),
      btnHidePerm: shadowRoot.getElementById('spt-btn-hide-perm'),
      btnAbout: shadowRoot.getElementById('spt-btn-about')
    };

    populateTargetSelectOptions();
    refreshWidgetLocale(t('readyToTranslate'));
    ui.siteHost.textContent = location.hostname || '';
    bindWidgetEvents();
    applyWidgetAppearance();
    applySavedPosition();
    updateWidgetUI({});
  }

  function populateTargetSelectOptions() {
    if (!ui.targetSelect) return;
    const prevVal = ui.targetSelect.value || settings.targetLang || 'ar';
    ui.targetSelect.innerHTML = '';
    for (const lang of SUPPORTED_LANGUAGES) {
      const opt = document.createElement('option');
      opt.value = lang.code;
      opt.textContent = `${lang.flag || ''} ${getLangLabel(lang.code)}`;
      ui.targetSelect.appendChild(opt);
    }
    ui.targetSelect.value = prevVal;
  }

  function refreshWidgetLocale(statusFallback) {
    if (!ui.root) return;
    ui.root.setAttribute('dir', getUiDir());
    ui.root.setAttribute('lang', getUiLang());
    if (I18n && typeof I18n.applyDomTranslations === 'function') {
      I18n.applyDomTranslations(ui.root);
    }
    populateTargetSelectOptions();
    if (typeof statusFallback === 'string') {
      ui.statusText.textContent = statusFallback;
    } else if (!isTranslating && !hasActiveTranslations) {
      ui.statusText.textContent = t('readyToTranslate');
    }
    updateWidgetUI({});
  }

  function applySavedPosition() {
    if (!ui.fab) return;
    const pos = settings.widgetPosition;
    if (pos && typeof pos.left === 'number' && typeof pos.top === 'number') {
      const fabRect = ui.fab.getBoundingClientRect();
      const fabW = fabRect.width || 64;
      const fabH = fabRect.height || 46;
      const maxX = Math.max(8, window.innerWidth - fabW - 8);
      const maxY = Math.max(8, window.innerHeight - fabH - 8);
      const clampedX = Math.min(Math.max(8, pos.left), maxX);
      const clampedY = Math.min(Math.max(8, pos.top), maxY);
      ui.fab.style.left = `${clampedX}px`;
      ui.fab.style.top = `${clampedY}px`;
      ui.fab.style.right = 'auto';
      ui.fab.style.bottom = 'auto';
    } else {
      ui.fab.style.left = 'auto';
      ui.fab.style.top = 'auto';
      ui.fab.style.right = '24px';
      ui.fab.style.bottom = '24px';
    }

    if (isPanelOpen) {
      positionFloatingPanel();
    }
  }

  function positionFloatingPanel() {
    if (!ui.fab || !ui.panel) return;
    const vw = window.innerWidth || 1024;
    const vh = window.innerHeight || 768;
    const panelW = ui.panel.offsetWidth || 356;
    const panelH = Math.min(ui.panel.offsetHeight || 520, vh - 28);

    if (panelPosition && typeof panelPosition.left === 'number' && typeof panelPosition.top === 'number') {
      const left = Math.min(Math.max(12, panelPosition.left), Math.max(12, vw - panelW - 12));
      const top = Math.min(Math.max(12, panelPosition.top), Math.max(12, vh - panelH - 12));
      ui.panel.style.left = `${left}px`;
      ui.panel.style.top = `${top}px`;
      return;
    }

    const fabRect = ui.fab.getBoundingClientRect();
    const spaceAbove = fabRect.top - 16;
    const spaceBelow = vh - fabRect.bottom - 16;

    let top;
    if (spaceAbove >= panelH || spaceAbove >= spaceBelow) {
      top = Math.max(12, fabRect.top - panelH - 12);
    } else {
      top = Math.min(vh - panelH - 12, fabRect.bottom + 12);
    }

    // محاذاة النافذة بجانب الأيقونة دون الخروج من حدود الشاشة
    let left = fabRect.right - panelW;
    if (left < 12) left = Math.max(12, fabRect.left);
    left = Math.min(Math.max(12, left), Math.max(12, vw - panelW - 12));

    ui.panel.style.left = `${left}px`;
    ui.panel.style.top = `${top}px`;
  }

  function applyWidgetAppearance() {
    if (!hostEl || !ui.fab || !ui.panel) return;
    hostEl.style.display = 'block';

    if (!settings.enabled || settings.widgetHidden) {
      isPanelOpen = false;
      ui.fab.classList.add('spt-is-hidden');
      ui.fab.classList.remove('is-open');
      ui.panel.classList.remove('is-open');
      ui.panel.setAttribute('aria-hidden', 'true');
      return;
    }

    ui.fab.classList.remove('spt-is-hidden');
    ui.fab.style.opacity = String(settings.widgetOpacity ?? 0.96);

    ui.fab.classList.remove('size-sm', 'size-md', 'size-lg', 'is-mini', 'is-open');
    ui.fab.classList.add(`size-${settings.widgetSize || 'md'}`);
    if (settings.widgetMinimized) ui.fab.classList.add('is-mini');

    if (isPanelOpen) {
      ui.fab.classList.add('is-open');
      positionFloatingPanel();
      ui.panel.classList.add('is-open');
      ui.panel.setAttribute('aria-hidden', 'false');
    } else {
      ui.panel.classList.remove('is-open');
      ui.panel.setAttribute('aria-hidden', 'true');
    }
  }

  async function setFloatingWidgetHidden(hidden) {
    const nextHidden = Boolean(hidden);
    settings.widgetHidden = nextHidden;
    if (!nextHidden) {
      settings.widgetMinimized = false;
      if (!settings.enabled) {
        settings.enabled = true;
        await Storage.saveSettings({ enabled: true });
      }
    } else {
      isPanelOpen = false;
    }
    await Storage.setWidgetVisibility(nextHidden, location.href);
    applyWidgetAppearance();
    if (!nextHidden) {
      applySavedPosition();
    }
  }

  function updateWidgetUI({ statusText, progress, isError }) {
    if (!ui.targetSelect) return;

    ui.targetSelect.value = settings.targetLang || 'ar';
    ui.siteOverrideCheck.checked = siteOverrideActive;
    ui.hoverCheck.checked = Boolean(settings.hoverTranslate);
    ui.uiCheck.checked = Boolean(settings.translateUIControls);
    ui.opacityRange.value = String(settings.widgetOpacity ?? 0.96);

    const style = settings.translationStyle || 'natural';
    ui.styleNatural.classList.toggle('active', style === 'natural');
    ui.styleFormal.classList.toggle('active', style === 'formal');
    ui.styleSimple.classList.toggle('active', style === 'simple');

    ui.modeOriginal.classList.toggle('active', settings.mode === 'original');
    ui.modeReplace.classList.toggle('active', settings.mode === 'replace');
    ui.modeBilingual.classList.toggle('active', settings.mode === 'bilingual');
    ui.modeOverlay.classList.toggle('active', settings.mode === 'overlay');

    ui.sourceLabel.textContent = detectedSourceLang
      ? t('autoDetectWithLang', getLangLabel(detectedSourceLang))
      : t('autoDetect');

    ui.btnTranslate.classList.toggle('spt-hidden', isTranslating);
    ui.btnStop.classList.toggle('spt-hidden', !isTranslating);
    ui.btnToggleOrig.textContent =
      hasActiveTranslations && settings.mode === 'original'
        ? t('btnToggleShowTrans')
        : hasActiveTranslations
          ? t('btnToggleShowOrig')
          : t('btnToggleDefault');
    ui.btnResume.classList.toggle('spt-hidden', !isPausedMidway || isTranslating);
    ui.btnRestoreSession.classList.toggle(
      'spt-hidden',
      !savedSessionForPage || hasActiveTranslations || isTranslating
    );
    ui.btnRestore.disabled = !hasActiveTranslations && !isTranslating;

    if (typeof statusText === 'string') ui.statusText.textContent = statusText;
    if (typeof progress === 'number') {
      const clamped = Math.max(0, Math.min(100, progress));
      ui.progressFill.style.width = `${clamped}%`;
      ui.progressPct.textContent = `${clamped}%`;
    }
    if (typeof isError === 'boolean') ui.statusRow.classList.toggle('error', isError);
  }

  function makeDraggable(triggerEl, targetEl, isFab) {
    let dragging = false;
    let moved = false;
    let startX = 0;
    let startY = 0;
    let originLeft = 0;
    let originTop = 0;

    const endDrag = (commit) => {
      if (!dragging) return;
      dragging = false;
      targetEl.classList.remove('is-dragging');

      if (!commit) return;

      if (moved) {
        const rect = targetEl.getBoundingClientRect();
        const pos = { left: rect.left, top: rect.top };
        if (isFab) {
          settings.widgetPosition = pos;
          Storage.saveSettings({ widgetPosition: pos });
          if (isPanelOpen && !panelPosition) {
            positionFloatingPanel();
          }
        } else {
          panelPosition = pos;
        }
      } else if (isFab) {
        isPanelOpen = !isPanelOpen;
        if (isPanelOpen) {
          panelPosition = null;
        }
        applyWidgetAppearance();
      }
    };

    triggerEl.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      if (e.target && e.target.closest && e.target.closest('button.spt-icon-btn, button.spt-fab-hide-btn')) {
        return;
      }

      dragging = true;
      moved = false;
      startX = e.clientX;
      startY = e.clientY;
      const rect = targetEl.getBoundingClientRect();
      originLeft = rect.left;
      originTop = rect.top;
      try {
        triggerEl.setPointerCapture(e.pointerId);
      } catch {
        // تجاهل
      }
    });

    triggerEl.addEventListener('pointermove', (e) => {
      if (!dragging) return;
      const dx = e.clientX - startX;
      const dy = e.clientY - startY;
      if (Math.abs(dx) > 4 || Math.abs(dy) > 4) {
        if (!moved) {
          moved = true;
          targetEl.classList.add('is-dragging');
        }
      }
      if (!moved) return;

      const boxRect = targetEl.getBoundingClientRect();
      const maxX = Math.max(8, window.innerWidth - boxRect.width - 8);
      const maxY = Math.max(8, window.innerHeight - boxRect.height - 8);
      const nextLeft = Math.min(Math.max(8, originLeft + dx), maxX);
      const nextTop = Math.min(Math.max(8, originTop + dy), maxY);

      targetEl.style.left = `${nextLeft}px`;
      targetEl.style.top = `${nextTop}px`;
      targetEl.style.right = 'auto';
      targetEl.style.bottom = 'auto';
    });

    triggerEl.addEventListener('pointerup', () => endDrag(true));
    triggerEl.addEventListener('pointercancel', () => endDrag(false));
  }

  function bindWidgetEvents() {
    makeDraggable(ui.fab, ui.fab, true);
    makeDraggable(ui.dragHandle, ui.panel, false);

    ui.fab.addEventListener('keydown', (e) => {
      if (e.target !== ui.fab) return;
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        isPanelOpen = !isPanelOpen;
        if (isPanelOpen) panelPosition = null;
        applyWidgetAppearance();
      }
    });

    if (ui.fabQuickHide) {
      ui.fabQuickHide.addEventListener('pointerdown', (e) => e.stopPropagation());
      ui.fabQuickHide.addEventListener('click', (e) => {
        e.stopPropagation();
        setFloatingWidgetHidden(true);
      });
    }

    // إغلاق نافذة الترجمة تلقائياً عند الضغط خارجها مع بقاء الأيقونة مستقلة
    document.addEventListener(
      'pointerdown',
      (e) => {
        if (!isPanelOpen) return;
        const path = typeof e.composedPath === 'function' ? e.composedPath() : [];
        if (path.includes(ui.fab) || path.includes(ui.panel)) return;
        isPanelOpen = false;
        applyWidgetAppearance();
      },
      true
    );

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && isPanelOpen) {
        isPanelOpen = false;
        applyWidgetAppearance();
      }
    });

    ui.btnMini.addEventListener('click', () => {
      settings.widgetMinimized = !settings.widgetMinimized;
      Storage.saveSettings({ widgetMinimized: settings.widgetMinimized });
      applyWidgetAppearance();
      applySavedPosition();
    });

    if (ui.btnHideHeader) {
      ui.btnHideHeader.addEventListener('click', () => {
        setFloatingWidgetHidden(true);
      });
    }

    ui.btnClose.addEventListener('click', () => {
      isPanelOpen = false;
      applyWidgetAppearance();
    });

    ui.btnHidePerm.addEventListener('click', () => {
      setFloatingWidgetHidden(true);
    });

    ui.targetSelect.addEventListener('change', () => {
      const nextLang = ui.targetSelect.value;
      persistSettingUpdate({ targetLang: nextLang });
      if (hasActiveTranslations) startPageTranslation(nextLang, false);
    });

    const setStyle = (style) => {
      persistSettingUpdate({ translationStyle: style });
      updateWidgetUI({});
      if (hasActiveTranslations) startPageTranslation(settings.targetLang, false);
    };

    ui.styleNatural.addEventListener('click', () => setStyle('natural'));
    ui.styleFormal.addEventListener('click', () => setStyle('formal'));
    ui.styleSimple.addEventListener('click', () => setStyle('simple'));

    ui.modeOriginal.addEventListener('click', () => {
      switchAppliedMode('original');
    });
    ui.modeReplace.addEventListener('click', () => {
      switchAppliedMode('replace');
    });
    ui.modeBilingual.addEventListener('click', () => {
      switchAppliedMode('bilingual');
    });
    ui.modeOverlay.addEventListener('click', () => {
      switchAppliedMode('overlay');
    });

    ui.siteOverrideCheck.addEventListener('change', async () => {
      siteOverrideActive = ui.siteOverrideCheck.checked;
      if (siteOverrideActive) {
        await Storage.saveSiteOverride(location.href, {
          targetLang: settings.targetLang,
          mode: settings.mode,
          lastTranslatedMode: settings.lastTranslatedMode || 'replace',
          translationStyle: settings.translationStyle,
          autoTranslate: settings.autoTranslate
        });
        updateWidgetUI({ statusText: t('siteOverrideEnabled', location.hostname) });
      } else {
        await Storage.clearSiteOverride(location.href);
        settings = await Storage.getEffectiveSettings(location.href);
        updateWidgetUI({ statusText: t('siteOverrideDisabled') });
      }
    });

    ui.btnTranslate.addEventListener('click', () => startPageTranslation(ui.targetSelect.value, false));
    ui.btnStop.addEventListener('click', () => stopTranslationProcess(true));
    ui.btnToggleOrig.addEventListener('click', toggleOriginalTranslation);
    ui.btnResume.addEventListener('click', () => startPageTranslation(ui.targetSelect.value, true));
    ui.btnRestoreSession.addEventListener('click', () => {
      if (savedSessionForPage) restoreFromSavedSession(savedSessionForPage);
    });

    ui.btnSelection.addEventListener('click', () => translateSelectionFromContextOrButton());
    ui.btnImages.addEventListener('click', handleTranslateImages);
    ui.btnRestore.addEventListener('click', () => restoreOriginalPage(true));

    ui.btnOpenOptions.addEventListener('click', () => {
      chrome.runtime.sendMessage({ type: 'OPEN_EXTENSION_PAGE', page: 'options.html' });
    });

    ui.btnAbout.addEventListener('click', () => {
      chrome.runtime.sendMessage({ type: 'OPEN_EXTENSION_PAGE', page: 'about.html' });
    });

    ui.hoverCheck.addEventListener('change', () => {
      persistSettingUpdate({ hoverTranslate: ui.hoverCheck.checked });
    });

    ui.uiCheck.addEventListener('change', () => {
      persistSettingUpdate({ translateUIControls: ui.uiCheck.checked });
    });

    ui.opacityRange.addEventListener('input', () => {
      settings.widgetOpacity = Number(ui.opacityRange.value);
      applyWidgetAppearance();
      Storage.saveSettings({ widgetOpacity: settings.widgetOpacity });
    });

    window.addEventListener('resize', applySavedPosition);
  }

  function setupChromeListeners() {
    chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
      if (!message || typeof message.type !== 'string') return false;

      if (message.type === 'SETTINGS_UPDATED' && message.settings) {
        const prevMode = settings.mode;
        const prevUiLang = settings.interfaceLanguage;
        settings = { ...settings, ...message.settings };
        siteOverrideActive = Boolean(settings.hasSiteOverride);
        applyWidgetAppearance();
        applySavedPosition();

        if (prevUiLang !== settings.interfaceLanguage && I18n) {
          I18n.init(settings.interfaceLanguage || 'auto').then(() => {
            refreshWidgetLocale();
          });
        }

        if (prevMode !== settings.mode && (hasActiveTranslations || originalTextMap.size > 0)) {
          switchAppliedMode(settings.mode);
        }
        if (!settings.enabled && (isTranslating || hasActiveTranslations)) {
          restoreOriginalPage(false);
        }
        updateWidgetUI({});
        sendResponse({ ok: true });
        return false;
      }

      if (message.type === 'TRIGGER_TRANSLATE') {
        if (message.mode && message.mode !== settings.mode) settings.mode = message.mode;
        startPageTranslation(message.targetLang || settings.targetLang, false);
        sendResponse({ ok: true });
        return false;
      }

      if (message.type === 'CONTEXT_TRANSLATE_SELECTION') {
        translateSelectionFromContextOrButton(message.text, message.targetLang);
        sendResponse({ ok: true });
        return false;
      }

      if (message.type === 'CONTEXT_RESTORE_PAGE') {
        restoreOriginalPage(true);
        sendResponse({ ok: true });
        return false;
      }

      if (message.type === 'RESTORE_SAVED_SESSION') {
        if (savedSessionForPage) {
          restoreFromSavedSession(savedSessionForPage);
        }
        sendResponse({ ok: Boolean(savedSessionForPage) });
        return false;
      }

      if (message.type === 'SHOW_FLOATING_WIDGET') {
        settings.widgetHidden = false;
        settings.widgetMinimized = false;
        if (!settings.enabled) settings.enabled = true;
        applyWidgetAppearance();
        applySavedPosition();
        sendResponse({ ok: true });
        return false;
      }

      if (message.type === 'HIDE_FLOATING_WIDGET') {
        settings.widgetHidden = true;
        isPanelOpen = false;
        applyWidgetAppearance();
        sendResponse({ ok: true });
        return false;
      }

      return false;
    });

    if (chrome.storage && chrome.storage.onChanged) {
      chrome.storage.onChanged.addListener(async (changes, areaName) => {
        if (areaName !== 'local') return;
        if (!changes[Storage.STORAGE_KEYS.SETTINGS] && !changes[Storage.STORAGE_KEYS.SITE_OVERRIDES]) {
          return;
        }
        const prevUiLang = settings.interfaceLanguage;
        const prevMode = settings.mode;
        const effective = await Storage.getEffectiveSettings(location.href);
        settings = { ...settings, ...effective };
        siteOverrideActive = Boolean(effective.hasSiteOverride);

        if (prevUiLang !== settings.interfaceLanguage && I18n) {
          await I18n.init(settings.interfaceLanguage || 'auto');
          refreshWidgetLocale();
        }
        if (prevMode !== settings.mode && (hasActiveTranslations || originalTextMap.size > 0)) {
          switchAppliedMode(settings.mode);
        }
        if (!settings.enabled && (isTranslating || hasActiveTranslations)) {
          restoreOriginalPage(false);
        }
        applyWidgetAppearance();
        applySavedPosition();
        updateWidgetUI({});
      });
    }
  }

  async function init() {
    const effective = await Storage.getEffectiveSettings(location.href);
    settings = effective;
    siteOverrideActive = Boolean(effective.hasSiteOverride);
    if (I18n) {
      await I18n.init(settings.interfaceLanguage || 'auto');
    }
    savedSessionForPage = await Storage.getPageSession(location.href);

    buildFloatingWidget();
    setupChromeListeners();
    setupHoverTranslation();

    if (settings.enabled && savedSessionForPage && settings.autoRestoreSession) {
      restoreFromSavedSession(savedSessionForPage);
    } else if (settings.enabled && settings.autoTranslate) {
      const docLang = (document.documentElement.lang || '').split('-')[0].toLowerCase();
      if (!docLang || docLang !== settings.targetLang.split('-')[0].toLowerCase()) {
        startPageTranslation(settings.targetLang, false);
      }
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init, { once: true });
  } else {
    init();
  }
})();
