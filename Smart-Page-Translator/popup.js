/**
 * Smart Page Translator PRO - Popup Controller
 * يتحكم في الإعدادات العامة وإعدادات كل موقع وأسلوب الترجمة وتبويب المطور ولغة الواجهة.
 */

'use strict';

const Storage = window.SPTStorage;
const I18n = window.SPTI18n;

const elements = {
  enabled: document.getElementById('toggle-enabled'),
  tabControls: document.getElementById('tab-controls'),
  tabAbout: document.getElementById('tab-about'),
  viewControls: document.getElementById('view-controls'),
  viewAbout: document.getElementById('view-about'),
  restrictedBanner: document.getElementById('restricted-banner'),
  currentSiteHost: document.getElementById('current-site-host'),
  siteOverrideToggle: document.getElementById('toggle-site-override'),
  interfaceLang: document.getElementById('select-interface-lang'),
  targetLang: document.getElementById('select-target-lang'),
  styleNatural: document.getElementById('btn-style-natural'),
  styleFormal: document.getElementById('btn-style-formal'),
  styleSimple: document.getElementById('btn-style-simple'),
  modeOriginal: document.getElementById('btn-mode-original'),
  modeReplace: document.getElementById('btn-mode-replace'),
  modeBilingual: document.getElementById('btn-mode-bilingual'),
  modeOverlay: document.getElementById('btn-mode-overlay'),
  sizeSm: document.getElementById('btn-size-sm'),
  sizeMd: document.getElementById('btn-size-md'),
  sizeLg: document.getElementById('btn-size-lg'),
  opacityRange: document.getElementById('range-opacity'),
  showWidget: document.getElementById('toggle-show-widget'),
  showOriginal: document.getElementById('toggle-show-original'),
  autoRestore: document.getElementById('toggle-auto-restore'),
  autoTranslate: document.getElementById('toggle-auto-translate'),
  hoverTranslate: document.getElementById('toggle-hover-translate'),
  uiControls: document.getElementById('toggle-ui-controls'),
  storageStats: document.getElementById('storage-stats'),
  translateNow: document.getElementById('btn-translate-now'),
  restoreSession: document.getElementById('btn-restore-session'),
  openOptions: document.getElementById('btn-open-options'),
  restoreDefaults: document.getElementById('btn-restore-defaults'),
  openAboutPage: document.getElementById('btn-open-about-page'),
  openWelcomePage: document.getElementById('btn-open-welcome-page'),
  statusMessage: document.getElementById('status-message')
};

let currentSettings = { ...Storage.DEFAULT_SETTINGS };
let activeTabUrl = '';
let siteOverrideEnabled = false;
let isRestrictedPage = false;
let statusTimer = null;

function showStatus(text) {
  if (!elements.statusMessage) return;
  elements.statusMessage.textContent = text;
  clearTimeout(statusTimer);
  statusTimer = setTimeout(() => {
    elements.statusMessage.textContent = '';
  }, 2400);
}

function isRestrictedUrl(url) {
  if (!url) return false;
  return (
    /^(chrome|brave|edge|about|chrome-extension|devtools|view-source|file):/i.test(url) ||
    url.startsWith('https://chrome.google.com/webstore') ||
    url.startsWith('https://chromewebstore.google.com')
  );
}

function populateLanguages() {
  const prev = elements.targetLang.value;
  elements.targetLang.innerHTML = '';
  for (const lang of Storage.SUPPORTED_LANGUAGES) {
    const option = document.createElement('option');
    option.value = lang.code;
    option.textContent = `${lang.flag || ''} ${I18n.getLanguageName(lang.code, lang.label)}`;
    elements.targetLang.appendChild(option);
  }
  if (prev) elements.targetLang.value = prev;
}

async function applyPopupLocale(interfaceLanguageSetting) {
  const state = await I18n.init(interfaceLanguageSetting || 'auto');
  I18n.applyDocumentDirection(state.lang);
  I18n.applyDomTranslations(document);
  I18n.populateInterfaceLanguageSelect(elements.interfaceLang, interfaceLanguageSetting || 'auto');
  populateLanguages();
  elements.targetLang.value = currentSettings.targetLang || 'ar';
  if (isRestrictedPage) {
    elements.currentSiteHost.textContent = I18n.t('restrictedHost');
  } else if (!activeTabUrl) {
    elements.currentSiteHost.textContent = I18n.t('siteScopeGlobal');
  }
  await refreshStorageStats();
}

function renderSettings(settings) {
  elements.enabled.checked = Boolean(settings.enabled);
  if (elements.interfaceLang) {
    elements.interfaceLang.value = settings.interfaceLanguage || 'auto';
  }
  elements.targetLang.value = settings.targetLang || 'ar';
  elements.siteOverrideToggle.checked = siteOverrideEnabled;
  elements.showWidget.checked = !settings.widgetHidden;
  elements.showOriginal.checked = settings.showOriginalInPopover !== false;
  elements.autoRestore.checked = Boolean(settings.autoRestoreSession);
  elements.autoTranslate.checked = Boolean(settings.autoTranslate);
  elements.hoverTranslate.checked = Boolean(settings.hoverTranslate);
  elements.uiControls.checked = Boolean(settings.translateUIControls);
  elements.opacityRange.value = String(settings.widgetOpacity ?? 0.96);

  const style = settings.translationStyle || 'natural';
  elements.styleNatural.classList.toggle('active', style === 'natural');
  elements.styleFormal.classList.toggle('active', style === 'formal');
  elements.styleSimple.classList.toggle('active', style === 'simple');

  elements.modeOriginal.classList.toggle('active', settings.mode === 'original');
  elements.modeReplace.classList.toggle('active', settings.mode === 'replace');
  elements.modeBilingual.classList.toggle('active', settings.mode === 'bilingual');
  elements.modeOverlay.classList.toggle('active', settings.mode === 'overlay');

  elements.sizeSm.classList.toggle('active', settings.widgetSize === 'sm');
  elements.sizeMd.classList.toggle('active', (settings.widgetSize || 'md') === 'md');
  elements.sizeLg.classList.toggle('active', settings.widgetSize === 'lg');
}

async function refreshStorageStats() {
  const stats = await Storage.getStorageStats();
  elements.storageStats.textContent = I18n.t('storageStats', [stats.cacheCount, stats.sessionCount]);
}

async function notifyActiveTab(payload) {
  try {
    const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
    if (tabs && tabs[0] && typeof tabs[0].id === 'number') {
      if (isRestrictedUrl(tabs[0].url)) {
        elements.restrictedBanner.classList.remove('hidden');
        return false;
      }
      await chrome.tabs.sendMessage(tabs[0].id, payload);
      return true;
    }
  } catch {
    return false;
  }
  return false;
}

async function saveAndSync(partial, statusText) {
  if (siteOverrideEnabled && activeTabUrl && !isRestrictedUrl(activeTabUrl)) {
    await Storage.saveSiteOverride(activeTabUrl, partial);
    currentSettings = await Storage.getEffectiveSettings(activeTabUrl);
  } else {
    await Storage.saveSettings(partial);
    currentSettings = { ...currentSettings, ...partial };
  }

  renderSettings(currentSettings);
  if (partial.targetLang || partial.interfaceLanguage) {
    chrome.runtime.sendMessage({ type: 'REBUILD_CONTEXT_MENUS' });
  }
  await notifyActiveTab({
    type: 'SETTINGS_UPDATED',
    settings: { ...currentSettings, hasSiteOverride: siteOverrideEnabled }
  });
  if (statusText) showStatus(statusText);
}

function switchPopupTab(tabName) {
  const isAbout = tabName === 'about';
  elements.tabControls.classList.toggle('active', !isAbout);
  elements.tabAbout.classList.toggle('active', isAbout);
  elements.viewControls.classList.toggle('hidden', isAbout);
  elements.viewAbout.classList.toggle('hidden', !isAbout);
}

async function initPopup() {
  try {
    const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
    if (tabs && tabs[0]) {
      activeTabUrl = tabs[0].url || '';
      if (isRestrictedUrl(activeTabUrl)) {
        isRestrictedPage = true;
        elements.restrictedBanner.classList.remove('hidden');
        elements.siteOverrideToggle.disabled = true;
      } else {
        elements.currentSiteHost.textContent = Storage.getHostKey(activeTabUrl);
      }
    }
  } catch {
    // تجاهل
  }

  const effective = await Storage.getEffectiveSettings(activeTabUrl);
  currentSettings = effective;
  siteOverrideEnabled = Boolean(effective.hasSiteOverride);

  await applyPopupLocale(effective.interfaceLanguage || 'auto');
  renderSettings(currentSettings);

  elements.tabControls.addEventListener('click', () => switchPopupTab('controls'));
  elements.tabAbout.addEventListener('click', () => switchPopupTab('about'));

  elements.interfaceLang.addEventListener('change', async () => {
    const nextUiLang = elements.interfaceLang.value || 'auto';
    await Storage.saveSettings({ interfaceLanguage: nextUiLang });
    currentSettings = { ...currentSettings, interfaceLanguage: nextUiLang };
    await applyPopupLocale(nextUiLang);
    renderSettings(currentSettings);
    chrome.runtime.sendMessage({ type: 'REBUILD_CONTEXT_MENUS' });
    await notifyActiveTab({
      type: 'SETTINGS_UPDATED',
      settings: { ...currentSettings, hasSiteOverride: siteOverrideEnabled }
    });
    showStatus(I18n.t('interfaceLanguageUpdated'));
  });

  elements.siteOverrideToggle.addEventListener('change', async () => {
    siteOverrideEnabled = elements.siteOverrideToggle.checked;
    if (siteOverrideEnabled && activeTabUrl) {
      await Storage.saveSiteOverride(activeTabUrl, {
        targetLang: currentSettings.targetLang,
        mode: currentSettings.mode,
        translationStyle: currentSettings.translationStyle,
        autoTranslate: currentSettings.autoTranslate
      });
      showStatus(I18n.t('siteOverrideEnabled', Storage.getHostKey(activeTabUrl)));
    } else if (activeTabUrl) {
      await Storage.clearSiteOverride(activeTabUrl);
      currentSettings = await Storage.getEffectiveSettings(activeTabUrl);
      renderSettings(currentSettings);
      showStatus(I18n.t('siteOverrideDisabled'));
    }
    await notifyActiveTab({
      type: 'SETTINGS_UPDATED',
      settings: { ...currentSettings, hasSiteOverride: siteOverrideEnabled }
    });
  });

  elements.enabled.addEventListener('change', () => {
    saveAndSync(
      { enabled: elements.enabled.checked },
      elements.enabled.checked ? I18n.t('statusEnabled') : I18n.t('statusDisabled')
    );
  });

  elements.targetLang.addEventListener('change', () => {
    saveAndSync({ targetLang: elements.targetLang.value }, I18n.t('statusLangSaved'));
  });

  elements.styleNatural.addEventListener('click', () =>
    saveAndSync({ translationStyle: 'natural' }, I18n.t('statusStyleNatural'))
  );
  elements.styleFormal.addEventListener('click', () =>
    saveAndSync({ translationStyle: 'formal' }, I18n.t('statusStyleFormal'))
  );
  elements.styleSimple.addEventListener('click', () =>
    saveAndSync({ translationStyle: 'simple' }, I18n.t('statusStyleSimple'))
  );

  elements.modeOriginal.addEventListener('click', () =>
    saveAndSync({ mode: 'original' }, I18n.t('statusModeOriginal'))
  );
  elements.modeReplace.addEventListener('click', () =>
    saveAndSync({ mode: 'replace', lastTranslatedMode: 'replace' }, I18n.t('statusModeReplace'))
  );
  elements.modeBilingual.addEventListener('click', () =>
    saveAndSync({ mode: 'bilingual', lastTranslatedMode: 'bilingual' }, I18n.t('statusModeBilingual'))
  );
  elements.modeOverlay.addEventListener('click', () =>
    saveAndSync({ mode: 'overlay', lastTranslatedMode: 'overlay' }, I18n.t('statusModeOverlay'))
  );

  elements.sizeSm.addEventListener('click', () => saveAndSync({ widgetSize: 'sm' }, I18n.t('statusSizeSm')));
  elements.sizeMd.addEventListener('click', () => saveAndSync({ widgetSize: 'md' }, I18n.t('statusSizeMd')));
  elements.sizeLg.addEventListener('click', () => saveAndSync({ widgetSize: 'lg' }, I18n.t('statusSizeLg')));

  elements.opacityRange.addEventListener('input', () => {
    saveAndSync({ widgetOpacity: Number(elements.opacityRange.value) });
  });

  elements.showWidget.addEventListener('change', async () => {
    const show = elements.showWidget.checked;
    let activeTabId = null;
    try {
      const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
      if (tabs && tabs[0] && typeof tabs[0].id === 'number') activeTabId = tabs[0].id;
    } catch {
      // تجاهل
    }

    currentSettings = await Storage.setWidgetVisibility(!show, activeTabUrl);
    if (show && !currentSettings.enabled) {
      await Storage.saveSettings({ enabled: true });
      currentSettings.enabled = true;
    }
    renderSettings(currentSettings);

    try {
      await chrome.runtime.sendMessage({
        type: 'SET_WIDGET_VISIBILITY',
        hidden: !show,
        tabId: activeTabId,
        url: activeTabUrl
      });
    } catch {
      await notifyActiveTab({ type: show ? 'SHOW_FLOATING_WIDGET' : 'HIDE_FLOATING_WIDGET' });
    }
    showStatus(show ? I18n.t('statusWidgetShown') : I18n.t('statusWidgetHidden'));
  });

  elements.showOriginal.addEventListener('change', () => {
    saveAndSync({ showOriginalInPopover: elements.showOriginal.checked }, I18n.t('statusPrefSaved'));
  });

  elements.autoRestore.addEventListener('change', () => {
    saveAndSync({ autoRestoreSession: elements.autoRestore.checked }, I18n.t('statusAutoRestoreUpdated'));
  });

  elements.autoTranslate.addEventListener('change', () => {
    saveAndSync({ autoTranslate: elements.autoTranslate.checked }, I18n.t('statusAutoTranslateUpdated'));
  });

  elements.hoverTranslate.addEventListener('change', () => {
    saveAndSync({ hoverTranslate: elements.hoverTranslate.checked }, I18n.t('statusHoverUpdated'));
  });

  elements.uiControls.addEventListener('change', () => {
    saveAndSync({ translateUIControls: elements.uiControls.checked }, I18n.t('statusUiControlsUpdated'));
  });

  elements.translateNow.addEventListener('click', async () => {
    if (!currentSettings.enabled) await saveAndSync({ enabled: true });
    const ok = await notifyActiveTab({
      type: 'TRIGGER_TRANSLATE',
      targetLang: currentSettings.targetLang,
      mode: currentSettings.mode
    });
    showStatus(ok ? I18n.t('statusPageTranslateStarted') : I18n.t('statusPageProtected'));
  });

  elements.restoreSession.addEventListener('click', async () => {
    const ok = await notifyActiveTab({ type: 'RESTORE_SAVED_SESSION' });
    showStatus(ok ? I18n.t('statusRestoreSent') : I18n.t('statusTabUnreachable'));
  });

  elements.openOptions.addEventListener('click', () => {
    chrome.runtime.openOptionsPage();
  });

  elements.openAboutPage.addEventListener('click', () => {
    chrome.tabs.create({ url: chrome.runtime.getURL('about.html') });
  });

  elements.openWelcomePage.addEventListener('click', () => {
    chrome.tabs.create({ url: chrome.runtime.getURL('welcome.html') });
  });

  elements.restoreDefaults.addEventListener('click', async () => {
    currentSettings = await Storage.resetSettings();
    siteOverrideEnabled = false;
    await applyPopupLocale(currentSettings.interfaceLanguage || 'auto');
    renderSettings(currentSettings);
    chrome.runtime.sendMessage({ type: 'REBUILD_CONTEXT_MENUS' });
    await notifyActiveTab({ type: 'SETTINGS_UPDATED', settings: currentSettings });
    showStatus(I18n.t('statusDefaultsRestored'));
  });
}

document.addEventListener('DOMContentLoaded', initPopup);
