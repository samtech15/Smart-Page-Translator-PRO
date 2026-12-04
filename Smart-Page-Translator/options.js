/**
 * Smart Page Translator PRO - Options Page Controller
 */

'use strict';

const Storage = window.SPTStorage;
const I18n = window.SPTI18n;

const els = {
  interfaceLang: document.getElementById('opt-interface-lang'),
  targetLang: document.getElementById('opt-target-lang'),
  style: document.getElementById('opt-style'),
  mode: document.getElementById('opt-mode'),
  size: document.getElementById('opt-size'),
  showOriginal: document.getElementById('opt-show-original'),
  autoTranslate: document.getElementById('opt-auto-translate'),
  autoRestore: document.getElementById('opt-auto-restore'),
  hover: document.getElementById('opt-hover'),
  uiControls: document.getElementById('opt-ui-controls'),
  showWidget: document.getElementById('opt-show-widget'),
  ocrEndpoint: document.getElementById('opt-ocr-endpoint'),
  ocrKey: document.getElementById('opt-ocr-key'),
  saveBtn: document.getElementById('opt-save'),
  clearCacheBtn: document.getElementById('opt-clear-cache'),
  resetBtn: document.getElementById('opt-reset'),
  status: document.getElementById('opt-status'),
  sitesTbody: document.getElementById('sites-tbody')
};

function notify(msg) {
  els.status.textContent = msg;
  setTimeout(() => {
    els.status.textContent = '';
  }, 2600);
}

function populateLangs() {
  const prev = els.targetLang.value;
  els.targetLang.innerHTML = '';
  for (const lang of Storage.SUPPORTED_LANGUAGES) {
    const opt = document.createElement('option');
    opt.value = lang.code;
    opt.textContent = `${lang.flag || ''} ${I18n.getLanguageName(lang.code, lang.label)}`;
    els.targetLang.appendChild(opt);
  }
  if (prev) els.targetLang.value = prev;
}

async function applyOptionsLocale(interfaceLanguageSetting) {
  const state = await I18n.init(interfaceLanguageSetting || 'auto');
  I18n.applyDocumentDirection(state.lang);
  I18n.applyDomTranslations(document);
  I18n.populateInterfaceLanguageSelect(els.interfaceLang, interfaceLanguageSetting || 'auto');
  populateLangs();
}

function getLocalizedMode(mode) {
  if (mode === 'original') return I18n.t('modeOriginal');
  if (mode === 'replace') return I18n.t('modeReplace');
  if (mode === 'bilingual') return I18n.t('modeBilingual');
  if (mode === 'overlay') return I18n.t('modeOverlay');
  return mode || '-';
}

function getLocalizedStyle(style) {
  if (style === 'natural') return I18n.t('styleNatural');
  if (style === 'formal') return I18n.t('styleFormal');
  if (style === 'simple') return I18n.t('styleSimple');
  return style || '-';
}

async function renderForm() {
  const s = await Storage.getSettings();
  els.interfaceLang.value = s.interfaceLanguage || 'auto';
  els.targetLang.value = s.targetLang || 'ar';
  els.style.value = s.translationStyle || 'natural';
  els.mode.value = s.mode || 'replace';
  els.size.value = s.widgetSize || 'md';
  els.showOriginal.checked = s.showOriginalInPopover !== false;
  els.autoTranslate.checked = Boolean(s.autoTranslate);
  els.autoRestore.checked = Boolean(s.autoRestoreSession);
  els.hover.checked = Boolean(s.hoverTranslate);
  els.uiControls.checked = Boolean(s.translateUIControls);
  els.showWidget.checked = !s.widgetHidden;
  els.ocrEndpoint.value = s.customOcrEndpoint || '';
  els.ocrKey.value = s.customOcrApiKey || '';
}

async function renderSiteOverrides() {
  const all = await Storage.getAllSiteOverrides();
  const hosts = Object.keys(all);
  els.sitesTbody.innerHTML = '';

  if (hosts.length === 0) {
    const tr = document.createElement('tr');
    const td = document.createElement('td');
    td.colSpan = 5;
    td.textContent = I18n.t('noSiteOverrides');
    tr.appendChild(td);
    els.sitesTbody.appendChild(tr);
    return;
  }

  for (const host of hosts) {
    const item = all[host];
    const tr = document.createElement('tr');

    const tdHost = document.createElement('td');
    tdHost.dir = 'ltr';
    tdHost.textContent = host;

    const tdLang = document.createElement('td');
    tdLang.textContent = item.targetLang ? I18n.getLanguageName(item.targetLang, item.targetLang) : '-';

    const tdMode = document.createElement('td');
    tdMode.textContent = getLocalizedMode(item.mode);

    const tdStyle = document.createElement('td');
    tdStyle.textContent = getLocalizedStyle(item.translationStyle);

    const tdAction = document.createElement('td');
    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'btn-danger';
    delBtn.textContent = I18n.t('btnDelete');
    delBtn.addEventListener('click', async () => {
      await Storage.clearSiteOverride(host);
      await renderSiteOverrides();
      notify(I18n.t('siteOverrideDeleted', host));
    });
    tdAction.appendChild(delBtn);

    tr.append(tdHost, tdLang, tdMode, tdStyle, tdAction);
    els.sitesTbody.appendChild(tr);
  }
}

async function broadcastSettingsToTabs(settings) {
  try {
    const tabs = await chrome.tabs.query({});
    for (const tab of tabs) {
      if (tab && typeof tab.id === 'number') {
        chrome.tabs.sendMessage(tab.id, { type: 'SETTINGS_UPDATED', settings }).catch(() => {});
      }
    }
  } catch {
    // تجاهل
  }
}

async function init() {
  const s = await Storage.getSettings();
  await applyOptionsLocale(s.interfaceLanguage || 'auto');
  await renderForm();
  await renderSiteOverrides();

  els.interfaceLang.addEventListener('change', async () => {
    const nextUiLang = els.interfaceLang.value || 'auto';
    const updated = await Storage.saveSettings({ interfaceLanguage: nextUiLang });
    await applyOptionsLocale(nextUiLang);
    await renderForm();
    await renderSiteOverrides();
    chrome.runtime.sendMessage({ type: 'REBUILD_CONTEXT_MENUS' });
    await broadcastSettingsToTabs(updated);
    notify(I18n.t('interfaceLanguageUpdated'));
  });

  els.saveBtn.addEventListener('click', async () => {
    const endpoint = els.ocrEndpoint.value.trim();
    const selectedMode = els.mode.value;
    const payload = {
      interfaceLanguage: els.interfaceLang.value || 'auto',
      targetLang: els.targetLang.value,
      translationStyle: els.style.value,
      mode: selectedMode,
      widgetSize: els.size.value,
      showOriginalInPopover: els.showOriginal.checked,
      autoTranslate: els.autoTranslate.checked,
      autoRestoreSession: els.autoRestore.checked,
      hoverTranslate: els.hover.checked,
      translateUIControls: els.uiControls.checked,
      widgetHidden: !els.showWidget.checked,
      customOcrEndpoint: endpoint,
      customOcrApiKey: els.ocrKey.value.trim(),
      ocrProvider: endpoint ? 'customRest' : 'auto'
    };
    if (selectedMode !== 'original') {
      payload.lastTranslatedMode = selectedMode;
    }
    const saved = await Storage.saveSettings(payload);
    await Storage.setWidgetVisibility(payload.widgetHidden, '');
    await applyOptionsLocale(saved.interfaceLanguage || 'auto');
    await renderForm();
    await renderSiteOverrides();
    chrome.runtime.sendMessage({ type: 'REBUILD_CONTEXT_MENUS' });
    await broadcastSettingsToTabs(saved);
    notify(I18n.t('settingsSavedSuccess'));
  });

  els.clearCacheBtn.addEventListener('click', () => {
    chrome.runtime.sendMessage({ type: 'CLEAR_CACHE' }, () => {
      notify(I18n.t('cacheClearedMsg'));
    });
  });

  els.resetBtn.addEventListener('click', async () => {
    const reset = await Storage.resetSettings();
    await applyOptionsLocale(reset.interfaceLanguage || 'auto');
    await renderForm();
    await renderSiteOverrides();
    chrome.runtime.sendMessage({ type: 'REBUILD_CONTEXT_MENUS' });
    await broadcastSettingsToTabs(reset);
    notify(I18n.t('statusDefaultsRestored'));
  });
}

document.addEventListener('DOMContentLoaded', init);
