import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeftRight,
  Check,
  ChevronLeft,
  Copy,
  Eye,
  EyeOff,
  Globe,
  History,
  Image as ImageIcon,
  Languages,
  Maximize2,
  Minimize2,
  Moon,
  Move,
  Play,
  Plus,
  RotateCcw,
  Settings,
  Square,
  Sun,
  Type,
  Volume2,
  X
} from 'lucide-react';
import {
  DEFAULT_EXTENSION_SETTINGS,
  ExtensionSettings,
  InterfaceLanguage,
  SUPPORTED_LANGUAGES,
  TranslationMode,
  TranslationStyle,
  UI_LANGUAGE_OPTIONS,
  WidgetSize
} from '../types/extension';
import arMessages from '../../Smart-Page-Translator/_locales/ar/messages.json';
import enMessages from '../../Smart-Page-Translator/_locales/en/messages.json';
import frMessages from '../../Smart-Page-Translator/_locales/fr/messages.json';
import esMessages from '../../Smart-Page-Translator/_locales/es/messages.json';
import deMessages from '../../Smart-Page-Translator/_locales/de/messages.json';
import itMessages from '../../Smart-Page-Translator/_locales/it/messages.json';
import trMessages from '../../Smart-Page-Translator/_locales/tr/messages.json';
import ptMessages from '../../Smart-Page-Translator/_locales/pt/messages.json';

interface LiveSimulatorProps {
  isDark: boolean;
  onToggleTheme: () => void;
}

const SIM_STORAGE_KEY = 'spt_pro_sim_state_v3';
const SIM_HOST = 'journal.web-standards.org';

type ResolvedUiLang = 'ar' | 'en' | 'fr' | 'es' | 'de' | 'it' | 'tr' | 'pt';
type LocaleCatalog = Record<string, { message: string }>;

const SUPPORTED_UI_LANGS: readonly ResolvedUiLang[] = ['ar', 'en', 'fr', 'es', 'de', 'it', 'tr', 'pt'];
const UI_LOCALE_BUNDLES: Record<ResolvedUiLang, LocaleCatalog> = {
  ar: arMessages as LocaleCatalog,
  en: enMessages as LocaleCatalog,
  fr: frMessages as LocaleCatalog,
  es: esMessages as LocaleCatalog,
  de: deMessages as LocaleCatalog,
  it: itMessages as LocaleCatalog,
  tr: trMessages as LocaleCatalog,
  pt: ptMessages as LocaleCatalog
};

function normalizeUiLang(raw?: string | null): ResolvedUiLang | null {
  if (!raw || typeof raw !== 'string') return null;
  const base = raw.trim().toLowerCase().replace(/_/g, '-').split('-')[0];
  return (SUPPORTED_UI_LANGS as readonly string[]).includes(base) ? (base as ResolvedUiLang) : null;
}

function getBrowserDetectedUiLang(): ResolvedUiLang {
  if (typeof navigator === 'undefined') return 'en';
  const candidates = [navigator.language, ...(navigator.languages || [])];
  for (const candidate of candidates) {
    const normalized = normalizeUiLang(candidate);
    if (normalized) return normalized;
  }
  return 'en';
}

function resolveSimUiLang(pref?: InterfaceLanguage | null): ResolvedUiLang {
  if (pref && pref !== 'auto') {
    const manual = normalizeUiLang(pref);
    if (manual) return manual;
  }
  return getBrowserDetectedUiLang();
}

const DYNAMIC_SAMPLES = [
  {
    lang: 'en',
    title: 'Dynamic Update: Live Feed Injection',
    body: 'New paragraphs added after translation are captured automatically by MutationObserver while existing translated sections stay intact.'
  },
  {
    lang: 'fr',
    title: 'Mise à jour dynamique : Contenu asynchrone',
    body: 'Les nouveaux blocs sont traduits progressivement sans bloquer le navigateur ni recharger la page.'
  }
];

const LANG_MAP = Object.fromEntries(SUPPORTED_LANGUAGES.map((l) => [l.code, l]));
const RTL_CODES = new Set(['ar', 'he', 'fa', 'ur']);

interface ContextMenuState {
  open: boolean;
  x: number;
  y: number;
  hasSelection: boolean;
  selectedText: string;
  showSubmenu: boolean;
}

interface StatusInfo {
  key: string;
  subs?: (string | number)[];
  raw?: string;
}

export const LiveSimulator: React.FC<LiveSimulatorProps> = ({ isDark, onToggleTheme }) => {
  const [settings, setSettings] = useState<ExtensionSettings>(() => {
    try {
      const saved = localStorage.getItem(SIM_STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        return { ...DEFAULT_EXTENSION_SETTINGS, ...(parsed.settings || {}) };
      }
    } catch {
      // تجاهل
    }
    return DEFAULT_EXTENSION_SETTINGS;
  });

  const [siteOverrideActive, setSiteOverrideActive] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem(SIM_STORAGE_KEY);
      if (saved) return Boolean(JSON.parse(saved).siteOverrideActive);
    } catch {
      // تجاهل
    }
    return false;
  });

  const [savedSession, setSavedSession] = useState<{
    targetLang: string;
    mode: TranslationMode;
    entries: Record<string, string>;
  } | null>(() => {
    try {
      const saved = localStorage.getItem(SIM_STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        return parsed.session || null;
      }
    } catch {
      // تجاهل
    }
    return null;
  });

  const [widgetPos, setWidgetPos] = useState<{ x: number; y: number } | null>(() => {
    try {
      const saved = localStorage.getItem(SIM_STORAGE_KEY);
      if (saved) return JSON.parse(saved).widgetPos || null;
    } catch {
      // تجاهل
    }
    return null;
  });

  const [isPanelOpen, setIsPanelOpen] = useState(false);
  const [panelPos, setPanelPos] = useState<{ x: number; y: number } | null>(null);
  const [isDraggingWidget, setIsDraggingWidget] = useState(false);
  const [isDraggingPanel, setIsDraggingPanel] = useState(false);
  const [popupTab, setPopupTab] = useState<'controls' | 'about'>('controls');
  const [isTranslating, setIsTranslating] = useState(false);
  const [isPausedMidway, setIsPausedMidway] = useState(false);
  const [hasTranslated, setHasTranslated] = useState(false);
  const [detectedLang, setDetectedLang] = useState<string | null>(null);
  const [progress, setProgress] = useState(0);
  const [statusInfo, setStatusInfo] = useState<StatusInfo>({ key: 'readyToTranslate' });
  const [isError, setIsError] = useState(false);
  const [dynamicItems, setDynamicItems] = useState<typeof DYNAMIC_SAMPLES>([]);

  const uiLang = useMemo(() => resolveSimUiLang(settings.interfaceLanguage), [settings.interfaceLanguage]);
  const uiDir: 'rtl' | 'ltr' = uiLang === 'ar' ? 'rtl' : 'ltr';
  const detectedBrowserUiLang = useMemo(() => getBrowserDetectedUiLang(), []);

  const tr = useCallback(
    (key: string, subs?: (string | number)[]) => {
      const catalog = UI_LOCALE_BUNDLES[uiLang] || UI_LOCALE_BUNDLES.en;
      const entry = catalog[key] || UI_LOCALE_BUNDLES.en[key];
      let msg = entry?.message || key;
      if (subs && subs.length > 0) {
        subs.forEach((val, idx) => {
          msg = msg.replace(new RegExp(`\\$${idx + 1}`, 'g'), String(val));
        });
      }
      return msg;
    },
    [uiLang]
  );

  const getLangLabel = useCallback(
    (code?: string | null) => {
      if (!code) return '';
      const normKey = `langName_${code.replace(/-/g, '_')}`;
      const catalog = UI_LOCALE_BUNDLES[uiLang] || UI_LOCALE_BUNDLES.en;
      const entry = catalog[normKey] || UI_LOCALE_BUNDLES.en[normKey];
      return entry?.message || LANG_MAP[code]?.label || code;
    },
    [uiLang]
  );

  const statusText = statusInfo.raw || tr(statusInfo.key, statusInfo.subs);

  const [overlayPreview, setOverlayPreview] = useState<{ orig: string; trans: string } | null>(null);
  const [selectionPreview, setSelectionPreview] = useState<{
    orig: string;
    trans: string;
    targetLang: string;
    loading?: boolean;
  } | null>(null);
  const [copiedKey, setCopiedKey] = useState<'trans' | 'orig' | null>(null);
  const [isSpeaking, setIsSpeaking] = useState(false);

  const [contextMenu, setContextMenu] = useState<ContextMenuState>({
    open: false,
    x: 0,
    y: 0,
    hasSelection: false,
    selectedText: '',
    showSubmenu: false
  });

  const [imageOcrResult, setImageOcrResult] = useState<{
    openModal: boolean;
    extracted: string;
    translated: string;
  }>({
    openModal: false,
    extracted: 'Smart Pipeline: TreeWalker -> Viewport Queue -> Map Cache -> DOM Apply',
    translated: ''
  });

  const articleContainerRef = useRef<HTMLDivElement | null>(null);
  const sandboxRef = useRef<HTMLDivElement | null>(null);
  const fabRef = useRef<HTMLDivElement | null>(null);
  const panelRef = useRef<HTMLElement | null>(null);
  const fabMovedRef = useRef(false);

  const originalMapRef = useRef<Map<Text, string>>(new Map());
  const translatedMetaRef = useRef<
    Map<Text, { translatedCore: string; targetLang: string; style: TranslationStyle; origCore: string }>
  >(new Map());
  const variantsMapRef = useRef<Map<Text, Map<string, string>>>(new Map());
  const bilingualMapRef = useRef<Map<Text, HTMLElement>>(new Map());
  const overlayDataMapRef = useRef<Map<HTMLElement, { orig: string; trans: string }>>(new Map());
  const cacheRef = useRef<Map<string, string>>(new Map());
  const processedRef = useRef<WeakSet<Text>>(new WeakSet());
  const abortControllerRef = useRef<AbortController | null>(null);
  const sessionIdRef = useRef(0);
  const isInternalWriteRef = useRef(false);
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const hasTranslatedRef = useRef(hasTranslated);
  hasTranslatedRef.current = hasTranslated;

  const sampleDiagramDataUrl = useMemo(() => {
    if (typeof document === 'undefined') return '';
    const canvas = document.createElement('canvas');
    canvas.width = 640;
    canvas.height = 170;
    const ctx = canvas.getContext('2d');
    if (!ctx) return '';

    ctx.fillStyle = '#0f172a';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    ctx.strokeStyle = '#334155';
    ctx.lineWidth = 2;
    ctx.strokeRect(12, 12, canvas.width - 24, canvas.height - 24);

    ctx.fillStyle = '#93c5fd';
    ctx.font = 'bold 16px sans-serif';
    ctx.fillText('Browser Translation Architecture (OCR Sample Diagram)', 28, 44);

    const boxes = [
      { x: 28, label: '1. TreeWalker DOM' },
      { x: 228, label: '2. Batch + Cache' },
      { x: 428, label: '3. Safe Render' }
    ];
    for (const box of boxes) {
      ctx.fillStyle = '#1e293b';
      ctx.fillRect(box.x, 70, 180, 62);
      ctx.strokeStyle = '#3b82f6';
      ctx.strokeRect(box.x, 70, 180, 62);
      ctx.fillStyle = '#f8fafc';
      ctx.font = '14px sans-serif';
      ctx.fillText(box.label, box.x + 16, 106);
    }

    return canvas.toDataURL('image/png');
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem(
        SIM_STORAGE_KEY,
        JSON.stringify({ settings, widgetPos, session: savedSession, siteOverrideActive })
      );
    } catch {
      // تجاهل
    }
  }, [settings, widgetPos, savedSession, siteOverrideActive]);

  useEffect(() => {
    const closeMenu = () => setContextMenu((prev) => (prev.open ? { ...prev, open: false, showSubmenu: false } : prev));
    const handleOutsidePointer = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (!target) return;
      if (fabRef.current?.contains(target) || panelRef.current?.contains(target)) {
        return;
      }
      setIsPanelOpen((prev) => (prev ? false : prev));
    };
    const handleEscape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setIsPanelOpen(false);
      }
    };

    window.addEventListener('click', closeMenu);
    document.addEventListener('pointerdown', handleOutsidePointer, true);
    document.addEventListener('keydown', handleEscape);
    return () => {
      window.removeEventListener('click', closeMenu);
      document.removeEventListener('pointerdown', handleOutsidePointer, true);
      document.removeEventListener('keydown', handleEscape);
      if (typeof window.speechSynthesis !== 'undefined') {
        window.speechSynthesis.cancel();
      }
    };
  }, []);

  const isMeaningful = (raw: string | null) => {
    if (!raw) return false;
    const t = raw.trim();
    if (t.length < 2) return false;
    if (/^[\d\s.,:%+\-/*=<>()[\]{}|\\~`!@#$^&?_"'؛،؟—–•·…]+$/.test(t)) return false;
    return /[\p{L}]/u.test(t);
  };

  const applyNodeTranslation = useCallback(
    (
      node: Text,
      translatedCore: string,
      targetLang: string,
      mode: TranslationMode,
      style: TranslationStyle = settingsRef.current.translationStyle
    ) => {
      if (!node.isConnected) return;
      const orig = originalMapRef.current.get(node) ?? node.nodeValue ?? '';
      if (!originalMapRef.current.has(node)) {
        originalMapRef.current.set(node, orig);
      }

      const match = orig.match(/^(\s*)([\s\S]*?)(\s*)$/);
      const leading = match ? match[1] : '';
      const origCore = match ? match[2] : orig.trim();
      const trailing = match ? match[3] : '';
      const dir = RTL_CODES.has(targetLang) ? 'rtl' : 'ltr';

      let variants = variantsMapRef.current.get(node);
      if (!variants) {
        variants = new Map();
        variantsMapRef.current.set(node, variants);
      }
      variants.set(`${style}::${targetLang}`, translatedCore);

      translatedMetaRef.current.set(node, { translatedCore, targetLang, style, origCore });
      processedRef.current.add(node);

      isInternalWriteRef.current = true;
      try {
        if (mode === 'original') {
          const existingLine = bilingualMapRef.current.get(node);
          if (existingLine && existingLine.isConnected) existingLine.remove();
          bilingualMapRef.current.delete(node);
          if (node.nodeValue !== orig) node.nodeValue = orig;
          const block = node.parentElement?.closest('p, h1, h2, h3, h4, li, td, th, blockquote, div.sim-block');
          if (block) block.removeAttribute('dir');
        } else if (mode === 'bilingual') {
          if (node.nodeValue !== orig) node.nodeValue = orig;
          let lineEl = bilingualMapRef.current.get(node);
          if (!lineEl || !lineEl.isConnected) {
            lineEl = document.createElement('span');
            lineEl.className = 'spt-sim-bilingual-line';
            lineEl.setAttribute('data-spt-sim', '1');
            node.parentNode?.insertBefore(lineEl, node.nextSibling);
            bilingualMapRef.current.set(node, lineEl);
          }
          lineEl.setAttribute('dir', dir);
          lineEl.textContent = translatedCore;
        } else if (mode === 'overlay') {
          const existingLine = bilingualMapRef.current.get(node);
          if (existingLine && existingLine.isConnected) existingLine.remove();
          bilingualMapRef.current.delete(node);
          if (node.nodeValue !== orig) node.nodeValue = orig;
          const block = node.parentElement?.closest('p, h1, h2, h3, h4, li, td, th, blockquote, button, div.sim-block') as HTMLElement | null;
          if (block) {
            block.classList.add('outline', 'outline-1', 'outline-dashed', 'outline-blue-500/60', 'rounded');
            overlayDataMapRef.current.set(block, { orig: origCore, trans: translatedCore });
          }
        } else {
          const existingLine = bilingualMapRef.current.get(node);
          if (existingLine && existingLine.isConnected) existingLine.remove();
          bilingualMapRef.current.delete(node);
          node.nodeValue = `${leading}${translatedCore}${trailing}`;
          const block = node.parentElement?.closest('p, h1, h2, h3, h4, li, td, th, blockquote, div.sim-block');
          if (block && !['BUTTON', 'A'].includes(block.tagName)) {
            block.setAttribute('dir', dir);
          }
        }
      } finally {
        isInternalWriteRef.current = false;
      }
    },
    []
  );

  const persistCurrentEntries = useCallback((targetLang: string, mode: TranslationMode) => {
    const entries: Record<string, string> = {};
    for (const meta of translatedMetaRef.current.values()) {
      entries[meta.origCore] = meta.translatedCore;
    }
    if (Object.keys(entries).length > 0) {
      setSavedSession({ targetLang, mode, entries });
    }
  }, []);

  const restoreOriginal = useCallback((clearSession = false) => {
    sessionIdRef.current += 1;
    abortControllerRef.current?.abort();
    abortControllerRef.current = null;
    setIsTranslating(false);
    setIsPausedMidway(false);
    setOverlayPreview(null);

    isInternalWriteRef.current = true;
    try {
      for (const [node, orig] of originalMapRef.current.entries()) {
        if (node.isConnected) {
          node.nodeValue = orig;
          const block = node.parentElement?.closest('p, h1, h2, h3, h4, li, td, th, blockquote, div.sim-block');
          if (block) block.removeAttribute('dir');
        }
      }
      for (const line of bilingualMapRef.current.values()) {
        if (line.isConnected) line.remove();
      }
      for (const block of overlayDataMapRef.current.keys()) {
        block.classList.remove('outline', 'outline-1', 'outline-dashed', 'outline-blue-500/60', 'rounded');
      }
    } finally {
      isInternalWriteRef.current = false;
    }

    originalMapRef.current.clear();
    translatedMetaRef.current.clear();
    variantsMapRef.current.clear();
    bilingualMapRef.current.clear();
    overlayDataMapRef.current.clear();
    processedRef.current = new WeakSet();
    setHasTranslated(false);
    setDetectedLang(null);
    setProgress(0);
    setIsError(false);
    setImageOcrResult((prev) => ({ ...prev, translated: '' }));
    if (clearSession) setSavedSession(null);
    setStatusInfo({ key: 'statusOriginalRestored' });
  }, []);

  const switchMode = useCallback(
    (nextMode: TranslationMode) => {
      setSettings((prev) => ({
        ...prev,
        mode: nextMode,
        ...(nextMode !== 'original' ? { lastTranslatedMode: nextMode } : {})
      }));
      setOverlayPreview(null);
      if (translatedMetaRef.current.size === 0 && originalMapRef.current.size === 0) return;

      if (nextMode !== 'replace') {
        articleContainerRef.current?.querySelectorAll('[dir]').forEach((el) => {
          if (!el.classList.contains('spt-sim-bilingual-line')) el.removeAttribute('dir');
        });
      }
      if (nextMode !== 'overlay') {
        for (const block of overlayDataMapRef.current.keys()) {
          block.classList.remove('outline', 'outline-1', 'outline-dashed', 'outline-blue-500/60', 'rounded');
        }
      }

      if (nextMode === 'original') {
        isInternalWriteRef.current = true;
        try {
          for (const line of bilingualMapRef.current.values()) {
            if (line.isConnected) line.remove();
          }
          bilingualMapRef.current.clear();
          for (const [node, orig] of originalMapRef.current.entries()) {
            if (node.isConnected && node.nodeValue !== orig) {
              node.nodeValue = orig;
            }
          }
        } finally {
          isInternalWriteRef.current = false;
        }
        setStatusInfo({ key: 'statusModeOriginal' });
        return;
      }

      const activeStyle = settingsRef.current.translationStyle;
      const activeLang = settingsRef.current.targetLang;
      const variantKey = `${activeStyle}::${activeLang}`;

      for (const [node, meta] of translatedMetaRef.current.entries()) {
        if (node.isConnected) {
          const variant = variantsMapRef.current.get(node)?.get(variantKey);
          const useText = typeof variant === 'string' ? variant : meta.translatedCore;
          const useLang = typeof variant === 'string' ? activeLang : meta.targetLang;
          applyNodeTranslation(node, useText, useLang, nextMode, activeStyle);
        }
      }
      persistCurrentEntries(activeLang, nextMode);
      setStatusInfo({
        key:
          nextMode === 'bilingual'
            ? 'statusModeBilingual'
            : nextMode === 'overlay'
              ? 'statusModeOverlay'
              : 'statusModeReplace'
      });
    },
    [applyNodeTranslation, persistCurrentEntries]
  );

  const collectTextNodes = useCallback((root: HTMLElement | null) => {
    if (!root) return [];
    const nodes: Text[] = [];
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
      acceptNode(node) {
        if (processedRef.current.has(node as Text)) return NodeFilter.FILTER_REJECT;
        if (translatedMetaRef.current.has(node as Text) && !originalMapRef.current.has(node as Text)) {
          return NodeFilter.FILTER_REJECT;
        }
        const parent = node.parentElement;
        if (!parent) return NodeFilter.FILTER_REJECT;
        if (parent.closest('code, pre, [data-spt-sim], [data-spt-ignore]')) {
          return NodeFilter.FILTER_REJECT;
        }
        if (!settingsRef.current.translateUIControls && parent.closest('button')) {
          return NodeFilter.FILTER_REJECT;
        }
        if (!isMeaningful(node.nodeValue)) return NodeFilter.FILTER_SKIP;
        return NodeFilter.FILTER_ACCEPT;
      }
    });
    let current;
    while ((current = walker.nextNode())) {
      nodes.push(current as Text);
    }
    return nodes;
  }, []);

  const translateNodesList = useCallback(
    async (
      nodes: Text[],
      targetLang: string,
      translationStyle: TranslationStyle,
      sessionId: number,
      modeOverride?: TranslationMode
    ) => {
      if (nodes.length === 0) return;
      const applyMode = modeOverride || settingsRef.current.mode;
      const controller = new AbortController();
      abortControllerRef.current = controller;

      const uncached: { node: Text; core: string }[] = [];
      for (const node of nodes) {
        if (!node.isConnected) continue;
        const raw = originalMapRef.current.get(node) ?? node.nodeValue ?? '';
        if (!originalMapRef.current.has(node)) {
          originalMapRef.current.set(node, raw);
        }
        const core = raw.trim();
        const variantKey = `${translationStyle}::${targetLang}`;
        const savedVariant = variantsMapRef.current.get(node)?.get(variantKey);
        const cacheKey = `${targetLang}::${translationStyle}::${core}`;

        if (typeof savedVariant === 'string') {
          applyNodeTranslation(node, savedVariant, targetLang, applyMode, translationStyle);
        } else if (cacheRef.current.has(cacheKey)) {
          applyNodeTranslation(node, cacheRef.current.get(cacheKey)!, targetLang, applyMode, translationStyle);
        } else {
          uncached.push({ node, core });
        }
      }

      if (uncached.length === 0) {
        setHasTranslated(true);
        setProgress(100);
        setIsTranslating(false);
        setIsPausedMidway(false);
        persistCurrentEntries(targetLang, applyMode);
        setStatusInfo({ key: 'statusTranslationComplete' });
        return;
      }

      const batchSize = 5;
      let done = 0;

      for (let i = 0; i < uncached.length; i += batchSize) {
        if (sessionId !== sessionIdRef.current) return;

        const batch = uncached.slice(i, i + batchSize);
        const res = await fetch('/api/translate', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: controller.signal,
          body: JSON.stringify({
            texts: batch.map((b) => b.core),
            sourceLang: 'auto',
            targetLang,
            translationStyle
          })
        });

        const data = (await res.json()) as {
          ok: boolean;
          translations?: string[];
          detectedLang?: string;
          error?: string;
        };

        if (!res.ok || !data.ok) {
          throw new Error(data.error || tr('statusConnectionError'));
        }
        if (sessionId !== sessionIdRef.current) return;

        if (data.detectedLang) setDetectedLang((prev) => prev || data.detectedLang || null);

        const translations = data.translations || [];
        batch.forEach((item, idx) => {
          const translated = translations[idx] ?? item.core;
          cacheRef.current.set(`${targetLang}::${translationStyle}::${item.core}`, translated);
          applyNodeTranslation(item.node, translated, targetLang, applyMode, translationStyle);
        });

        done += batch.length;
        const pct = Math.round((done / uncached.length) * 100);
        setProgress(pct);
        setHasTranslated(true);
        setStatusInfo({ key: 'statusTranslatingProgress', subs: [done, uncached.length] });
      }

      setHasTranslated(true);
      setIsTranslating(false);
      setIsPausedMidway(false);
      setProgress(100);
      persistCurrentEntries(targetLang, applyMode);
      setStatusInfo({ key: 'statusTranslationComplete' });
    },
    [applyNodeTranslation, persistCurrentEntries, tr]
  );

  const startTranslation = useCallback(
    async (overrideLang?: string, resumeOnly = false, overrideStyle?: TranslationStyle) => {
      if (!settingsRef.current.enabled) {
        setIsError(true);
        setStatusInfo({ key: 'statusExtDisabledInSettings' });
        return;
      }

      const targetLang = overrideLang || settingsRef.current.targetLang;
      const style = overrideStyle || settingsRef.current.translationStyle;
      const nextMode: TranslationMode =
        settingsRef.current.mode === 'original'
          ? settingsRef.current.lastTranslatedMode && settingsRef.current.lastTranslatedMode !== 'original'
            ? settingsRef.current.lastTranslatedMode
            : 'replace'
          : settingsRef.current.mode;

      setSettings((prev) => ({
        ...prev,
        targetLang,
        translationStyle: style,
        mode: nextMode,
        lastTranslatedMode: nextMode
      }));

      if (!resumeOnly) {
        // إعادة فحص العقد مع الحفاظ الكامل على originalMapRef حتى تتم الترجمة دائماً من النص الأصلي
        processedRef.current = new WeakSet();
      }

      sessionIdRef.current += 1;
      const sessionId = sessionIdRef.current;
      setIsError(false);
      setIsTranslating(true);
      setIsPausedMidway(false);
      setProgress(resumeOnly ? Math.max(20, progress) : 10);
      setStatusInfo({ key: resumeOnly ? 'statusResumingTranslation' : 'statusScanningPage' });

      try {
        const seen = new Set<Text>();
        const allNodes: Text[] = [];
        for (const existing of originalMapRef.current.keys()) {
          if (existing.isConnected && !processedRef.current.has(existing) && !seen.has(existing)) {
            seen.add(existing);
            allNodes.push(existing);
          }
        }
        for (const fresh of collectTextNodes(articleContainerRef.current)) {
          if (!seen.has(fresh)) {
            seen.add(fresh);
            allNodes.push(fresh);
          }
        }

        if (allNodes.length === 0) {
          setIsTranslating(false);
          setProgress(100);
          setStatusInfo({ key: 'statusAllTextsTranslated' });
          return;
        }
        await translateNodesList(allNodes, targetLang, style, sessionId, nextMode);
      } catch (err) {
        if ((err as Error).name === 'AbortError') return;
        setIsTranslating(false);
        setIsError(true);
        setProgress(0);
        setStatusInfo({ key: 'statusConnectionError', raw: (err as Error).message || undefined });
      }
    },
    [collectTextNodes, progress, translateNodesList]
  );

  const toggleOriginalTranslation = useCallback(() => {
    if (!hasTranslatedRef.current && translatedMetaRef.current.size === 0) {
      startTranslation();
      return;
    }
    if (settingsRef.current.mode === 'original') {
      const targetMode =
        settingsRef.current.lastTranslatedMode && settingsRef.current.lastTranslatedMode !== 'original'
          ? settingsRef.current.lastTranslatedMode
          : 'replace';
      switchMode(targetMode);
    } else {
      switchMode('original');
    }
  }, [startTranslation, switchMode]);

  const stopTranslation = () => {
    sessionIdRef.current += 1;
    abortControllerRef.current?.abort();
    setIsTranslating(false);
    setIsPausedMidway(true);
    persistCurrentEntries(settings.targetLang, settings.mode);
    setStatusInfo({ key: 'statusPausedMidway' });
  };

  const handleRestoreSavedSession = () => {
    if (!savedSession) return;
    const restoredMode: TranslationMode =
      savedSession.mode && savedSession.mode !== 'original' ? savedSession.mode : 'replace';
    setSettings((prev) => ({
      ...prev,
      targetLang: savedSession.targetLang,
      mode: restoredMode,
      lastTranslatedMode: restoredMode
    }));
    const nodes = collectTextNodes(articleContainerRef.current);
    let count = 0;
    for (const node of nodes) {
      const raw = originalMapRef.current.get(node) ?? node.nodeValue ?? '';
      const core = raw.trim();
      if (savedSession.entries[core]) {
        cacheRef.current.set(
          `${savedSession.targetLang}::${settings.translationStyle}::${core}`,
          savedSession.entries[core]
        );
        applyNodeTranslation(node, savedSession.entries[core], savedSession.targetLang, restoredMode);
        count += 1;
      }
    }
    if (count > 0) {
      setHasTranslated(true);
      setProgress(100);
      setStatusInfo({ key: 'statusSessionRestored', subs: [count] });
    }
  };

  const translateSingleText = async (
    text: string,
    langOverride?: string,
    styleOverride?: TranslationStyle
  ) => {
    const lang = langOverride || settings.targetLang;
    const style = styleOverride || settings.translationStyle;
    const key = `${lang}::${style}::${text}`;
    if (cacheRef.current.has(key)) return cacheRef.current.get(key)!;
    const res = await fetch('/api/translate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        texts: [text],
        sourceLang: 'auto',
        targetLang: lang,
        translationStyle: style
      })
    });
    const data = (await res.json()) as { ok: boolean; translations?: string[]; error?: string };
    if (!res.ok || !data.ok) throw new Error(data.error || tr('statusConnectionError'));
    const translatedVal = data.translations?.[0] || text;
    cacheRef.current.set(key, translatedVal);
    return translatedVal;
  };

  const openSelectionTranslationPopover = async (rawText: string, langOverride?: string) => {
    const targetLang = langOverride || settings.targetLang;
    setIsError(false);
    setCopiedKey(null);
    setIsSpeaking(false);
    setSelectionPreview({ orig: rawText, trans: tr('statusTranslating'), targetLang, loading: true });
    setStatusInfo({ key: 'statusTranslating' });
    try {
      const translated = await translateSingleText(rawText, targetLang);
      setSelectionPreview({ orig: rawText, trans: translated, targetLang, loading: false });
      setStatusInfo({ key: 'statusSelectionDone' });
    } catch (err) {
      setIsError(true);
      setSelectionPreview(null);
      setStatusInfo({ key: 'statusSelectionError', raw: (err as Error).message || undefined });
    }
  };

  const handleTranslateSelection = async () => {
    const sel = window.getSelection()?.toString().trim() || '';
    if (!sel) {
      setIsError(true);
      setStatusInfo({ key: 'statusSelectTextFirst' });
      return;
    }
    await openSelectionTranslationPopover(sel);
  };

  const handleTranslateImages = async () => {
    setIsError(false);
    setStatusInfo({ key: 'statusImgScanning' });
    try {
      const translated = await translateSingleText(imageOcrResult.extracted);
      setImageOcrResult((prev) => ({ ...prev, translated }));
      setStatusInfo({ key: 'statusImgDoneCount', subs: [1, 1] });
    } catch (err) {
      setIsError(true);
      setStatusInfo({ key: 'statusImgError', raw: (err as Error).message || undefined });
    }
  };

  const handleCopyPopoverText = async (which: 'trans' | 'orig', text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(which);
      setTimeout(() => setCopiedKey(null), 1600);
    } catch {
      // تجاهل
    }
  };

  const handleSpeakSelection = (text: string, langCode: string) => {
    if (typeof window.speechSynthesis === 'undefined' || !text) return;
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(text);
    utter.lang = LANG_MAP[langCode]?.ttsLang || langCode || 'en-US';
    utter.onstart = () => setIsSpeaking(true);
    utter.onend = () => setIsSpeaking(false);
    utter.onerror = () => setIsSpeaking(false);
    window.speechSynthesis.speak(utter);
  };

  const handleArticleContextMenu = (e: React.MouseEvent<HTMLElement>) => {
    // السماح بقائمة المتصفح الأصلية عند الضغط مع Shift
    if (e.shiftKey) return;
    e.preventDefault();
    e.stopPropagation();

    const sandbox = sandboxRef.current;
    if (!sandbox) return;
    const rect = sandbox.getBoundingClientRect();
    const selText = window.getSelection()?.toString().trim() || '';
    const menuW = 248;
    const menuH = 260;
    const rawX = e.clientX - rect.left;
    const rawY = e.clientY - rect.top;

    setContextMenu({
      open: true,
      x: Math.min(Math.max(10, rawX), Math.max(10, rect.width - menuW - 10)),
      y: Math.min(Math.max(10, rawY), Math.max(10, rect.height - menuH - 10)),
      hasSelection: selText.length > 0,
      selectedText: selText,
      showSubmenu: false
    });
  };

  useEffect(() => {
    const root = articleContainerRef.current;
    if (!root) return;

    const observer = new MutationObserver(() => {
      if (isInternalWriteRef.current || !hasTranslatedRef.current || !settingsRef.current.enabled) return;
      const newNodes = collectTextNodes(root);
      if (newNodes.length > 0) {
        translateNodesList(
          newNodes,
          settingsRef.current.targetLang,
          settingsRef.current.translationStyle,
          sessionIdRef.current
        ).catch(() => {});
      }
    });
    observer.observe(root, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, [collectTextNodes, translateNodesList]);

  const handleArticleMouseOver = async (e: React.MouseEvent<HTMLDivElement>) => {
    const block = (e.target as HTMLElement).closest('p, h2, h3, li, td, th, blockquote') as HTMLElement | null;
    if (!block) return;

    if (settings.mode === 'overlay' && overlayDataMapRef.current.has(block)) {
      setOverlayPreview(overlayDataMapRef.current.get(block)!);
      return;
    }

    if (settings.hoverTranslate && !isTranslating) {
      const text = (block.innerText || '').trim();
      if (!isMeaningful(text) || text.length > 400) return;
      try {
        const trans = await translateSingleText(text);
        setOverlayPreview({ orig: text, trans });
      } catch {
        // تجاهل
      }
    }
  };

  const setSimWidgetHidden = useCallback((hidden: boolean) => {
    setSettings((prev) => ({
      ...prev,
      enabled: hidden ? prev.enabled : true,
      widgetHidden: hidden,
      widgetMinimized: hidden ? prev.widgetMinimized : false
    }));
    if (hidden) {
      setIsPanelOpen(false);
      setStatusInfo({ key: 'statusWidgetHidden' });
    } else {
      setStatusInfo({ key: 'statusWidgetShown' });
    }
  }, []);

  useEffect(() => {
    const clampPositions = () => {
      const sandbox = sandboxRef.current;
      if (!sandbox) return;
      const sandboxRect = sandbox.getBoundingClientRect();
      const fabRect = fabRef.current?.getBoundingClientRect();
      const panelRect = panelRef.current?.getBoundingClientRect();

      setWidgetPos((prev) => {
        if (!prev) return prev;
        const maxX = Math.max(12, sandboxRect.width - (fabRect?.width || 110) - 12);
        const maxY = Math.max(12, sandboxRect.height - (fabRect?.height || 44) - 12);
        return {
          x: Math.min(Math.max(12, prev.x), maxX),
          y: Math.min(Math.max(12, prev.y), maxY)
        };
      });

      setPanelPos((prev) => {
        if (!prev) return prev;
        const maxX = Math.max(12, sandboxRect.width - (panelRect?.width || 344) - 12);
        const maxY = Math.max(12, sandboxRect.height - (panelRect?.height || 490) - 12);
        return {
          x: Math.min(Math.max(12, prev.x), maxX),
          y: Math.min(Math.max(12, prev.y), maxY)
        };
      });
    };

    window.addEventListener('resize', clampPositions);
    return () => window.removeEventListener('resize', clampPositions);
  }, []);

  const computeAnchoredPanelPos = useCallback(() => {
    const sandbox = sandboxRef.current;
    const fab = fabRef.current;
    if (!sandbox) return null;

    const sandboxRect = sandbox.getBoundingClientRect();
    const fabRect = fab?.getBoundingClientRect();
    const panelW = 344;
    const panelH = 490;
    const gap = 12;

    const fabLeft = fabRect ? fabRect.left - sandboxRect.left : sandboxRect.width - 140;
    const fabTop = fabRect ? fabRect.top - sandboxRect.top : sandboxRect.height - 64;
    const fabRight = fabRect ? fabRect.right - sandboxRect.left : sandboxRect.width - 20;
    const fabBottom = fabRect ? fabRect.bottom - sandboxRect.top : sandboxRect.height - 20;

    let left = fabRight - panelW;
    left = Math.max(12, Math.min(left, sandboxRect.width - panelW - 12));

    let top = fabTop - panelH - gap;
    if (top < 12) {
      const belowTop = fabBottom + gap;
      if (belowTop + panelH <= sandboxRect.height - 12) {
        top = belowTop;
      } else {
        const leftBeside = fabLeft - panelW - gap;
        const rightBeside = fabRight + gap;
        if (leftBeside >= 12) {
          left = leftBeside;
          top = Math.max(12, Math.min(fabBottom - panelH, sandboxRect.height - panelH - 12));
        } else if (rightBeside + panelW <= sandboxRect.width - 12) {
          left = rightBeside;
          top = Math.max(12, Math.min(fabBottom - panelH, sandboxRect.height - panelH - 12));
        } else {
          top = Math.max(12, sandboxRect.height - panelH - 12);
        }
      }
    }
    return { x: left, y: top };
  }, []);

  const handleTogglePanel = useCallback(() => {
    if (fabMovedRef.current) {
      fabMovedRef.current = false;
      return;
    }
    setIsPanelOpen((prev) => {
      const next = !prev;
      if (next) {
        setPanelPos(computeAnchoredPanelPos());
      }
      return next;
    });
  }, [computeAnchoredPanelPos]);

  const handleFabDrag = (e: React.PointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest('[data-spt-fab-hide]')) return;
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    const sandbox = sandboxRef.current;
    const fab = fabRef.current;
    if (!sandbox || !fab) return;

    fabMovedRef.current = false;
    const startX = e.clientX;
    const startY = e.clientY;
    const fabRect = fab.getBoundingClientRect();
    const sandboxRect = sandbox.getBoundingClientRect();
    const initLeft = fabRect.left - sandboxRect.left;
    const initTop = fabRect.top - sandboxRect.top;

    const onMove = (moveEvent: PointerEvent) => {
      const dx = moveEvent.clientX - startX;
      const dy = moveEvent.clientY - startY;
      if (!fabMovedRef.current && (Math.abs(dx) > 4 || Math.abs(dy) > 4)) {
        fabMovedRef.current = true;
        setIsDraggingWidget(true);
      }
      if (!fabMovedRef.current) return;

      const maxX = Math.max(12, sandboxRect.width - fabRect.width - 12);
      const maxY = Math.max(12, sandboxRect.height - fabRect.height - 12);
      setWidgetPos({
        x: Math.min(Math.max(12, initLeft + dx), maxX),
        y: Math.min(Math.max(12, initTop + dy), maxY)
      });
    };

    const cleanup = () => {
      setIsDraggingWidget(false);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', cleanup);
      window.removeEventListener('pointercancel', cleanup);
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', cleanup);
    window.addEventListener('pointercancel', cleanup);
  };

  const handlePanelDrag = (e: React.PointerEvent<HTMLElement>) => {
    if ((e.target as HTMLElement).closest('button, select, input')) return;
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    const sandbox = sandboxRef.current;
    const panel = panelRef.current;
    if (!sandbox || !panel) return;

    const startX = e.clientX;
    const startY = e.clientY;
    const panelRect = panel.getBoundingClientRect();
    const sandboxRect = sandbox.getBoundingClientRect();
    const initLeft = panelRect.left - sandboxRect.left;
    const initTop = panelRect.top - sandboxRect.top;
    let moved = false;

    const onMove = (moveEvent: PointerEvent) => {
      const dx = moveEvent.clientX - startX;
      const dy = moveEvent.clientY - startY;
      if (!moved && (Math.abs(dx) > 4 || Math.abs(dy) > 4)) {
        moved = true;
        setIsDraggingPanel(true);
      }
      if (!moved) return;

      const maxX = Math.max(12, sandboxRect.width - panelRect.width - 12);
      const maxY = Math.max(12, sandboxRect.height - panelRect.height - 12);
      setPanelPos({
        x: Math.min(Math.max(12, initLeft + dx), maxX),
        y: Math.min(Math.max(12, initTop + dy), maxY)
      });
    };

    const cleanup = () => {
      setIsDraggingPanel(false);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', cleanup);
      window.removeEventListener('pointercancel', cleanup);
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', cleanup);
    window.addEventListener('pointercancel', cleanup);
  };

  const fabSizeClasses =
    settings.widgetSize === 'sm'
      ? 'h-9 px-3 text-xs'
      : settings.widgetSize === 'lg'
        ? 'h-13 px-5 text-sm'
        : 'h-11 px-4 text-xs';

  const speechSupported = typeof window !== 'undefined' && 'speechSynthesis' in window;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 dark:border-slate-800 pb-4">
        <div>
          <h1 className="text-xl font-bold text-slate-900 dark:text-slate-100">
            بيئة المحاكاة الحية — الإصدار النهائي PRO
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
            ظلّل أي جملة واضغط بزر الفأرة الأيمن لاختبار قائمة السياق، النطق الصوتي، أساليب الصياغة، أوضاع العرض، وOCR.
          </p>
        </div>

        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => setDynamicItems((prev) => [...prev, DYNAMIC_SAMPLES[prev.length % DYNAMIC_SAMPLES.length]])}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            إضافة محتوى ديناميكي
          </button>

          <button
            type="button"
            onClick={onToggleTheme}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            {isDark ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
            {isDark ? 'الوضع الفاتح' : 'الوضع الداكن'}
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* نافذة المتصفح المحاكاة */}
        <div
          ref={sandboxRef}
          className="lg:col-span-8 relative rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden min-h-[760px]"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60">
            <span className="text-xs text-slate-500 dark:text-slate-400 font-mono truncate" dir="ltr">
              https://{SIM_HOST}/pro-context-menu-demo
            </span>
            <div className="flex items-center gap-2.5 flex-wrap">
              <button
                type="button"
                onClick={() => setSimWidgetHidden(!settings.widgetHidden && settings.enabled)}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[11px] font-semibold transition-all cursor-pointer ${
                  settings.widgetHidden || !settings.enabled
                    ? 'bg-blue-600 text-white hover:bg-blue-700 shadow-sm'
                    : 'border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:border-blue-500'
                }`}
              >
                {settings.widgetHidden || !settings.enabled ? (
                  <Eye className="w-3.5 h-3.5" />
                ) : (
                  <EyeOff className="w-3.5 h-3.5" />
                )}
                <span>
                  {settings.widgetHidden || !settings.enabled
                    ? tr('btnShowFloatingWidget')
                    : tr('btnHideQuickTitle')}
                </span>
              </button>
              <span className="text-[11px] text-blue-600 dark:text-blue-400 font-medium whitespace-nowrap shrink-0">
                اضغط بالزر الأيمن داخل المقال لتجربة قائمة السياق (Shift+Right-Click للأصلية)
              </span>
            </div>
          </div>

          <article
            ref={articleContainerRef}
            onMouseOver={handleArticleMouseOver}
            onContextMenu={handleArticleContextMenu}
            dir="ltr"
            lang="en"
            className="p-6 md:p-8 text-left space-y-5 text-slate-800 dark:text-slate-200 leading-relaxed pb-36"
          >
            <div className="text-xs text-slate-500 dark:text-slate-400 flex items-center gap-2">
              <span>Browser Architecture</span>
              <span aria-hidden="true">·</span>
              <span>November 2026</span>
            </div>

            <h2 className="text-2xl font-bold text-slate-900 dark:text-white tracking-tight">
              Next-Generation Page Translation with Context Menus & Personalized Styles
            </h2>

            <p className="text-[15px] text-slate-700 dark:text-slate-300">
              High-performance translation extensions prioritize visible content, support instant right-click selection translation with speech playback, and remember per-site preferences cleanly.
            </p>

            {/* جدول لاختبار ترجمة الجداول */}
            <div className="overflow-x-auto rounded-lg border border-slate-200 dark:border-slate-700">
              <table className="w-full text-sm text-left">
                <thead className="bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-200">
                  <tr>
                    <th className="px-4 py-2.5 font-semibold">PRO Capability</th>
                    <th className="px-4 py-2.5 font-semibold">User Experience</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-700">
                  <tr>
                    <td className="px-4 py-2.5">Right-Click Context Menu</td>
                    <td className="px-4 py-2.5">Translates highlighted text or the full webpage directly</td>
                  </tr>
                  <tr>
                    <td className="px-4 py-2.5">Personalized Style</td>
                    <td className="px-4 py-2.5">Adapts output between Natural, Formal, and Simple wording</td>
                  </tr>
                  <tr>
                    <td className="px-4 py-2.5">Per-Site Overrides</td>
                    <td className="px-4 py-2.5">Stores independent language and mode rules per domain</td>
                  </tr>
                </tbody>
              </table>
            </div>

            {/* صورة تعليمية لاختبار ترجمة الصور OCR */}
            <div className="space-y-2" data-spt-ignore="1">
              <span className="text-xs text-slate-500 dark:text-slate-400 block text-right" dir="rtl">
                صورة تعليمية لاختبار ترجمة الصور (OCR) — اضغط «ترجمة الصور» أو انقر على الصورة:
              </span>
              <div
                onClick={() => setImageOcrResult((prev) => ({ ...prev, openModal: true }))}
                className="relative rounded-xl overflow-hidden border border-slate-200 dark:border-slate-700 cursor-pointer group"
              >
                {sampleDiagramDataUrl && (
                  <img
                    src={sampleDiagramDataUrl}
                    alt="Browser Translation Architecture Diagram"
                    className="w-full h-auto block"
                  />
                )}
                {imageOcrResult.translated && (
                  <div
                    dir="rtl"
                    className="px-4 py-2.5 bg-slate-900/90 text-white text-xs space-y-1 border-t border-slate-700"
                  >
                    <div className="text-slate-300 text-[11px]">{imageOcrResult.extracted}</div>
                    <div className="font-semibold">{imageOcrResult.translated}</div>
                  </div>
                )}
              </div>
            </div>

            <div className="sim-block pt-2 border-t border-slate-200 dark:border-slate-800">
              <h3 className="text-base font-semibold text-slate-900 dark:text-white mb-1.5">
                Section française : Menu contextuel et synthèse vocale
              </h3>
              <p className="text-[15px] text-slate-700 dark:text-slate-300">
                Sélectionnez cette phrase et faites un clic droit pour afficher la traduction instantanée avec lecture audio et copie rapide.
              </p>
            </div>

            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => setDynamicItems((prev) => [...prev, DYNAMIC_SAMPLES[prev.length % DYNAMIC_SAMPLES.length]])}
                className="px-4 py-2 text-xs font-semibold rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 cursor-pointer"
              >
                Load Dynamic Comment
              </button>
            </div>

            {dynamicItems.map((item, idx) => (
              <div
                key={`${item.lang}-${idx}`}
                className="sim-block p-4 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/50 space-y-1"
              >
                <h4 className="text-sm font-semibold text-slate-900 dark:text-white">{item.title}</h4>
                <p className="text-sm text-slate-700 dark:text-slate-300">{item.body}</p>
              </div>
            ))}
          </article>

          {/* محاكاة قائمة الزر الأيمن Context Menu */}
          {contextMenu.open && (
            <div
              dir={uiDir}
              onClick={(e) => e.stopPropagation()}
              style={{ left: `${contextMenu.x}px`, top: `${contextMenu.y}px` }}
              className="absolute z-40 w-64 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 shadow-2xl py-1.5 text-xs text-slate-800 dark:text-slate-100"
            >
              <div className="px-3 py-1.5 text-[11px] font-bold text-slate-500 dark:text-slate-400 border-b border-slate-100 dark:border-slate-700 flex items-center justify-between">
                <span>Smart Page Translator PRO</span>
                <span>{contextMenu.hasSelection ? tr('btnSelection') : tr('siteScopeOnly')}</span>
              </div>

              {contextMenu.hasSelection ? (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      const txt = contextMenu.selectedText;
                      setContextMenu((p) => ({ ...p, open: false }));
                      openSelectionTranslationPopover(txt);
                    }}
                    className="w-full px-3 py-2 text-start hover:bg-blue-50 dark:hover:bg-blue-950/50 flex items-center gap-2 cursor-pointer"
                  >
                    <span className="font-semibold">
                      {tr('ctxSelPreferred', [getLangLabel(settings.targetLang)])}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const txt = contextMenu.selectedText;
                      setContextMenu((p) => ({ ...p, open: false }));
                      openSelectionTranslationPopover(txt, 'ar');
                    }}
                    className="w-full px-3 py-1.5 text-start hover:bg-slate-100 dark:hover:bg-slate-700 flex items-center gap-2 cursor-pointer"
                  >
                    <span>{tr('ctxSelAr')}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const txt = contextMenu.selectedText;
                      setContextMenu((p) => ({ ...p, open: false }));
                      openSelectionTranslationPopover(txt, 'en');
                    }}
                    className="w-full px-3 py-1.5 text-start hover:bg-slate-100 dark:hover:bg-slate-700 flex items-center gap-2 cursor-pointer"
                  >
                    <span>{tr('ctxSelEn')}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const txt = contextMenu.selectedText;
                      setContextMenu((p) => ({ ...p, open: false }));
                      openSelectionTranslationPopover(txt, 'fr');
                    }}
                    className="w-full px-3 py-1.5 text-start hover:bg-slate-100 dark:hover:bg-slate-700 flex items-center gap-2 cursor-pointer"
                  >
                    <span>{tr('ctxSelFr')}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const txt = contextMenu.selectedText;
                      setContextMenu((p) => ({ ...p, open: false }));
                      openSelectionTranslationPopover(txt, 'es');
                    }}
                    className="w-full px-3 py-1.5 text-start hover:bg-slate-100 dark:hover:bg-slate-700 flex items-center gap-2 cursor-pointer"
                  >
                    <span>{tr('ctxSelEs')}</span>
                  </button>
                  <div className="border-t border-slate-100 dark:border-slate-700 mt-1 pt-1">
                    <button
                      type="button"
                      onClick={() => setContextMenu((p) => ({ ...p, showSubmenu: !p.showSubmenu }))}
                      className="w-full px-3 py-1.5 text-start hover:bg-slate-100 dark:hover:bg-slate-700 flex items-center justify-between cursor-pointer"
                    >
                      <span>{tr('ctxSelChooseLang')}</span>
                      <ChevronLeft
                        className={`w-3.5 h-3.5 text-slate-400 ${uiDir === 'ltr' ? 'rotate-180' : ''}`}
                      />
                    </button>
                  </div>
                </>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      setContextMenu((p) => ({ ...p, open: false }));
                      startTranslation();
                    }}
                    className="w-full px-3 py-2 text-start hover:bg-blue-50 dark:hover:bg-blue-950/50 font-semibold cursor-pointer"
                  >
                    {tr('ctxPagePreferred', [getLangLabel(settings.targetLang)])}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setContextMenu((p) => ({ ...p, open: false }));
                      startTranslation('ar');
                    }}
                    className="w-full px-3 py-1.5 text-start hover:bg-slate-100 dark:hover:bg-slate-700 cursor-pointer"
                  >
                    {tr('ctxPageAr')}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setContextMenu((p) => ({ ...p, open: false }));
                      startTranslation('en');
                    }}
                    className="w-full px-3 py-1.5 text-start hover:bg-slate-100 dark:hover:bg-slate-700 cursor-pointer"
                  >
                    {tr('ctxPageEn')}
                  </button>
                  <button
                    type="button"
                    onClick={() => setContextMenu((p) => ({ ...p, showSubmenu: !p.showSubmenu }))}
                    className="w-full px-3 py-1.5 text-start hover:bg-slate-100 dark:hover:bg-slate-700 flex items-center justify-between cursor-pointer"
                  >
                    <span>{tr('ctxPageChooseLang')}</span>
                    <ChevronLeft
                      className={`w-3.5 h-3.5 text-slate-400 ${uiDir === 'ltr' ? 'rotate-180' : ''}`}
                    />
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setContextMenu((p) => ({ ...p, open: false }));
                      setSimWidgetHidden(!settings.widgetHidden && settings.enabled);
                    }}
                    className="w-full px-3 py-1.5 text-start hover:bg-slate-100 dark:hover:bg-slate-700 border-t border-slate-100 dark:border-slate-700 mt-1 pt-1.5 cursor-pointer"
                  >
                    {tr('ctxPageToggleWidget')}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setContextMenu((p) => ({ ...p, open: false }));
                      restoreOriginal(true);
                    }}
                    className="w-full px-3 py-1.5 text-start text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 border-t border-slate-100 dark:border-slate-700 pt-1.5 cursor-pointer"
                  >
                    {tr('ctxPageRestore')}
                  </button>
                </>
              )}

              {contextMenu.showSubmenu && (
                <div className="mt-1 mx-1.5 p-1.5 max-h-48 overflow-y-auto rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 grid grid-cols-1 gap-0.5">
                  {SUPPORTED_LANGUAGES.map((lang) => (
                    <button
                      key={lang.code}
                      type="button"
                      onClick={() => {
                        const sel = contextMenu.selectedText;
                        const hasSel = contextMenu.hasSelection;
                        setContextMenu((p) => ({ ...p, open: false, showSubmenu: false }));
                        if (hasSel) {
                          openSelectionTranslationPopover(sel, lang.code);
                        } else {
                          startTranslation(lang.code);
                        }
                      }}
                      className="w-full px-2.5 py-1.5 rounded text-start hover:bg-white dark:hover:bg-slate-800 flex items-center gap-2 cursor-pointer"
                    >
                      <span>{lang.flag}</span>
                      <span>{getLangLabel(lang.code)}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* بطاقة الطبقة العائمة (Overlay Mode / Hover Translate) */}
          {overlayPreview && (
            <div
              dir={uiDir}
              className="absolute top-14 left-4 z-20 max-w-sm rounded-xl border border-slate-200 dark:border-slate-700 bg-white/95 dark:bg-slate-800/95 p-3.5 shadow-xl backdrop-blur"
            >
              <div className="flex items-center justify-between gap-4 text-[11px] font-bold text-blue-600 dark:text-blue-400 mb-1.5">
                <span>{tr('overlayCardTitle', [getLangLabel(settings.targetLang)])}</span>
                <button
                  type="button"
                  onClick={() => setOverlayPreview(null)}
                  title={tr('closeLabel')}
                  className="cursor-pointer"
                >
                  ×
                </button>
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400 border-b border-slate-200 dark:border-slate-700 pb-1.5 mb-1.5">
                {overlayPreview.orig}
              </p>
              <p
                dir={RTL_CODES.has(settings.targetLang) ? 'rtl' : 'ltr'}
                className="text-xs text-slate-900 dark:text-slate-100 font-medium leading-relaxed"
              >
                {overlayPreview.trans}
              </p>
            </div>
          )}

          {/* نافذة ترجمة التحديد PRO بجانب التحديد مع الصوت والنسخ وتغيير اللغة */}
          {selectionPreview && (
            <div
              dir={uiDir}
              className="absolute top-14 right-4 z-30 w-96 max-w-[calc(100%-2rem)] rounded-2xl border border-blue-200 dark:border-blue-800 bg-white dark:bg-slate-800 p-4 shadow-2xl space-y-2.5"
            >
              <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-200 dark:border-slate-700">
                <div className="flex items-center gap-1.5 text-xs font-bold text-blue-600 dark:text-blue-400">
                  <Languages className="w-3.5 h-3.5" />
                  <span>{tr('popoverTitle')}</span>
                </div>
                <div className="flex items-center gap-2">
                  <select
                    aria-label={tr('popoverTargetLangAria')}
                    value={selectionPreview.targetLang}
                    onChange={(e) => {
                      const nextLang = e.target.value;
                      setSettings((prev) => ({ ...prev, targetLang: nextLang }));
                      openSelectionTranslationPopover(selectionPreview.orig, nextLang);
                    }}
                    className="h-7 px-2 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-[11px] font-medium outline-none"
                  >
                    {SUPPORTED_LANGUAGES.map((l) => (
                      <option key={l.code} value={l.code}>
                        {l.flag} {getLangLabel(l.code)}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    onClick={() => {
                      if (typeof window.speechSynthesis !== 'undefined') window.speechSynthesis.cancel();
                      setSelectionPreview(null);
                    }}
                    title={tr('closeLabel')}
                    className="w-6 h-6 rounded-md grid place-items-center text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-700 cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              {settings.showOriginalInPopover && (
                <div className="p-2 rounded-lg bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-700">
                  <span className="block text-[10px] font-bold text-slate-400 mb-0.5">{tr('modeOriginal')}</span>
                  <p dir="ltr" className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                    {selectionPreview.orig}
                  </p>
                </div>
              )}

              <div className="p-2.5 rounded-lg bg-blue-50/70 dark:bg-blue-950/30 border border-blue-100 dark:border-blue-900/60">
                <span className="block text-[10px] font-bold text-blue-600 dark:text-blue-400 mb-0.5">
                  {getLangLabel(selectionPreview.targetLang)}
                </span>
                <p
                  dir={RTL_CODES.has(selectionPreview.targetLang) ? 'rtl' : 'ltr'}
                  className="text-xs text-slate-900 dark:text-slate-100 font-semibold leading-relaxed"
                >
                  {selectionPreview.trans}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-1.5 pt-1">
                <button
                  type="button"
                  disabled={selectionPreview.loading}
                  onClick={() => handleCopyPopoverText('trans', selectionPreview.trans)}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-[11px] font-semibold cursor-pointer disabled:opacity-50"
                >
                  {copiedKey === 'trans' ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                  {copiedKey === 'trans' ? tr('copiedDone') : tr('copyTranslation')}
                </button>

                <button
                  type="button"
                  onClick={() => handleCopyPopoverText('orig', selectionPreview.orig)}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-[11px] font-semibold cursor-pointer"
                >
                  {copiedKey === 'orig' ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3" />}
                  {copiedKey === 'orig' ? tr('copiedDone') : tr('copyOriginal')}
                </button>

                {speechSupported && (
                  <button
                    type="button"
                    disabled={selectionPreview.loading}
                    onClick={() => handleSpeakSelection(selectionPreview.trans, selectionPreview.targetLang)}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-[11px] font-semibold cursor-pointer disabled:opacity-50"
                  >
                    <Volume2 className={`w-3 h-3 ${isSpeaking ? 'text-blue-600' : ''}`} />
                    {isSpeaking ? tr('statusTranslating') : tr('listenBtn')}
                  </button>
                )}
              </div>
            </div>
          )}

          {/* نافذة فحص وترجمة الصورة OCR */}
          {imageOcrResult.openModal && (
            <div
              dir={uiDir}
              className="absolute inset-0 z-30 bg-slate-950/60 grid place-items-center p-4"
            >
              <div className="w-full max-w-md rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-4 space-y-3 shadow-2xl">
                <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-2">
                  <strong className="text-sm">{tr('ocrModalTitle')}</strong>
                  <button
                    type="button"
                    onClick={() => setImageOcrResult((prev) => ({ ...prev, openModal: false }))}
                    title={tr('closeLabel')}
                    className="text-lg text-slate-500 cursor-pointer"
                  >
                    ×
                  </button>
                </div>
                <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400">
                  {tr('ocrExtractedLabel')}
                </label>
                <textarea
                  dir="ltr"
                  rows={3}
                  value={imageOcrResult.extracted}
                  onChange={(e) => setImageOcrResult((prev) => ({ ...prev, extracted: e.target.value }))}
                  placeholder={tr('ocrTextareaPlaceholder')}
                  className="w-full p-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs font-mono"
                />
                {imageOcrResult.translated && (
                  <div
                    dir={RTL_CODES.has(settings.targetLang) ? 'rtl' : 'ltr'}
                    className="p-2.5 rounded-lg bg-slate-100 dark:bg-slate-800 text-xs font-medium"
                  >
                    {imageOcrResult.translated}
                  </div>
                )}
                <button
                  type="button"
                  onClick={handleTranslateImages}
                  className="w-full h-9 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold cursor-pointer"
                >
                  {tr('ocrBtnApply')}
                </button>
              </div>
            </div>
          )}

          {/* الأيقونة العائمة المستقلة + النافذة المنفصلة مع انتقال سلس وإخفاء/استعادة فوري */}
          <div
            ref={fabRef}
            role="button"
            tabIndex={settings.enabled && !settings.widgetHidden ? 0 : -1}
            dir={uiDir}
            aria-expanded={isPanelOpen}
            aria-hidden={!settings.enabled || settings.widgetHidden}
            aria-label={tr('fabTitle')}
            title={tr('fabTitle')}
            onPointerDown={handleFabDrag}
            onClick={handleTogglePanel}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                handleTogglePanel();
              }
            }}
            style={{
              opacity: settings.enabled && !settings.widgetHidden ? settings.widgetOpacity : 0,
              ...(widgetPos
                ? { left: `${widgetPos.x}px`, top: `${widgetPos.y}px`, right: 'auto', bottom: 'auto' }
                : { right: '20px', bottom: '20px' })
            }}
            className={`group absolute z-30 flex items-center gap-2 rounded-full border select-none ${
              isPanelOpen
                ? 'border-blue-500 ring-2 ring-blue-500/20'
                : 'border-slate-200 dark:border-slate-700 hover:border-blue-500'
            } bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-lg ${
              isDraggingWidget
                ? 'transition-none cursor-grabbing scale-105'
                : 'transition-[transform,opacity,visibility,border-color,box-shadow] duration-200 ease-out cursor-grab'
            } ${
              !settings.enabled || settings.widgetHidden
                ? 'pointer-events-none invisible scale-75 translate-y-2'
                : 'visible scale-100 translate-y-0'
            } ${fabSizeClasses}`}
          >
            <span className="w-6 h-6 rounded-full bg-blue-600 text-white grid place-items-center shrink-0">
              <Languages className="w-3.5 h-3.5" />
            </span>
            {!settings.widgetMinimized && <span className="font-semibold whitespace-nowrap">{tr('fabLabel')}</span>}
            {!settings.widgetMinimized && (
              <button
                type="button"
                data-spt-fab-hide="1"
                title={tr('btnHideQuickTitle')}
                aria-label={tr('btnHideQuickTitle')}
                onPointerDown={(e) => e.stopPropagation()}
                onClick={(e) => {
                  e.stopPropagation();
                  setSimWidgetHidden(true);
                }}
                className="w-4 h-4 rounded-full grid place-items-center text-[11px] leading-none text-slate-400 hover:text-red-500 hover:bg-red-500/10 opacity-75 group-hover:opacity-100 transition-colors cursor-pointer shrink-0"
              >
                ×
              </button>
            )}
          </div>

          <section
            ref={panelRef}
            dir={uiDir}
            aria-label={tr('panelAriaLabel')}
            aria-hidden={!isPanelOpen || !settings.enabled || settings.widgetHidden}
            style={
              panelPos
                ? { left: `${panelPos.x}px`, top: `${panelPos.y}px`, right: 'auto', bottom: 'auto' }
                : { right: '20px', bottom: '76px' }
            }
            className={`absolute z-20 w-[344px] rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 shadow-2xl overflow-hidden text-slate-900 dark:text-slate-100 ${
              isDraggingPanel
                ? 'transition-none'
                : 'transition-[transform,opacity,visibility] duration-200 ease-out'
            } ${
              isPanelOpen && settings.enabled && !settings.widgetHidden
                ? 'opacity-100 scale-100 translate-y-0 visible pointer-events-auto'
                : 'opacity-0 scale-95 translate-y-2 invisible pointer-events-none'
            }`}
          >
            <header
              onPointerDown={handlePanelDrag}
              className="flex items-center justify-between px-3.5 py-2.5 border-b border-slate-200 dark:border-slate-700 cursor-grab active:cursor-grabbing select-none"
            >
              <div className="flex items-center gap-2">
                <span className="w-6 h-6 rounded-full bg-blue-600 text-white grid place-items-center">
                  <Languages className="w-3.5 h-3.5" />
                </span>
                <span className="text-xs font-bold" dir="ltr">
                  Smart Page Translator PRO
                </span>
                <Move className="w-3 h-3 text-slate-400" />
              </div>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => setSettings((prev) => ({ ...prev, widgetMinimized: !prev.widgetMinimized }))}
                  title={tr('btnMiniTitle')}
                  className="w-7 h-7 rounded-md grid place-items-center text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-700 cursor-pointer"
                >
                  {settings.widgetMinimized ? (
                    <Maximize2 className="w-3.5 h-3.5" />
                  ) : (
                    <Minimize2 className="w-3.5 h-3.5" />
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => setSimWidgetHidden(true)}
                  title={tr('btnHideQuickTitle')}
                  aria-label={tr('btnHideQuickTitle')}
                  className="w-7 h-7 rounded-md grid place-items-center text-slate-500 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-950/40 cursor-pointer"
                >
                  <EyeOff className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => setIsPanelOpen(false)}
                  title={tr('btnCloseTitle')}
                  className="w-7 h-7 rounded-md grid place-items-center text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-700 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            </header>

                  <div className="p-3.5 space-y-2.5 max-h-[560px] overflow-y-auto">
                    <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
                      <span>
                        {tr('sourceLabelPrefix')}{' '}
                        <strong className="text-slate-800 dark:text-slate-200">
                          {detectedLang ? tr('autoDetectWithLang', [getLangLabel(detectedLang)]) : tr('autoDetect')}
                        </strong>
                      </span>
                      <span>{tr('targetLangLabel')}</span>
                    </div>

                    <select
                      value={settings.targetLang}
                      onChange={(e) => {
                        const nextLang = e.target.value;
                        setSettings((prev) => ({ ...prev, targetLang: nextLang }));
                        if (hasTranslated) startTranslation(nextLang, false);
                      }}
                      className="w-full h-9 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs font-medium outline-none"
                    >
                      {SUPPORTED_LANGUAGES.map((l) => (
                        <option key={l.code} value={l.code}>
                          {l.flag} {getLangLabel(l.code)}
                        </option>
                      ))}
                    </select>

                    {/* أوضاع العرض الأربعة: الأصلي، الترجمة، ثنائي، عائمة */}
                    <div className="grid grid-cols-4 gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-900">
                      {(
                        [
                          { id: 'original', label: tr('modeOriginal') },
                          { id: 'replace', label: tr('modeReplace') },
                          { id: 'bilingual', label: tr('modeBilingual') },
                          { id: 'overlay', label: tr('modeOverlay') }
                        ] as { id: TranslationMode; label: string }[]
                      ).map((m) => (
                        <button
                          key={m.id}
                          type="button"
                          onClick={() => switchMode(m.id)}
                          className={`py-1.5 text-[11px] font-semibold rounded-md transition-colors cursor-pointer ${
                            settings.mode === m.id
                              ? 'bg-white dark:bg-slate-800 text-blue-600 dark:text-blue-400 shadow-sm'
                              : 'text-slate-600 dark:text-slate-400'
                          }`}
                        >
                          {m.label}
                        </button>
                      ))}
                    </div>

                    <div className="grid grid-cols-3 gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-900">
                      {(
                        [
                          { id: 'natural', label: tr('styleNatural') },
                          { id: 'formal', label: tr('styleFormal') },
                          { id: 'simple', label: tr('styleSimple') }
                        ] as { id: TranslationStyle; label: string }[]
                      ).map((st) => (
                        <button
                          key={st.id}
                          type="button"
                          onClick={() => {
                            setSettings((p) => ({ ...p, translationStyle: st.id }));
                            if (hasTranslated) startTranslation(undefined, false, st.id);
                          }}
                          className={`py-1 text-[11px] font-semibold rounded-md transition-colors cursor-pointer ${
                            settings.translationStyle === st.id
                              ? 'bg-white dark:bg-slate-800 text-purple-600 dark:text-purple-400 shadow-sm'
                              : 'text-slate-600 dark:text-slate-400'
                          }`}
                        >
                          {st.label}
                        </button>
                      ))}
                    </div>

                    <div className="space-y-1">
                      <div className="h-1.5 w-full rounded-full bg-slate-100 dark:bg-slate-900 overflow-hidden">
                        <div className="h-full bg-blue-600 transition-all duration-200" style={{ width: `${progress}%` }} />
                      </div>
                      <div
                        className={`flex items-center justify-between text-[11px] font-mono tabular-nums ${
                          isError ? 'text-red-600 dark:text-red-400' : 'text-slate-500 dark:text-slate-400'
                        }`}
                      >
                        <span className="font-sans">{statusText}</span>
                        <span>{progress}%</span>
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-1.5">
                      {!isTranslating ? (
                        <button
                          type="button"
                          onClick={() => startTranslation()}
                          className="col-span-2 h-9 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold cursor-pointer"
                        >
                          {tr('btnTranslateFull')}
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={stopTranslation}
                          className="col-span-2 h-9 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                        >
                          <Square className="w-3 h-3 fill-current" />
                          {tr('btnStopTranslate')}
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={toggleOriginalTranslation}
                        className={`col-span-2 h-8 rounded-lg border text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer ${
                          settings.mode === 'original'
                            ? 'border-blue-300 dark:border-blue-700 bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300'
                            : 'border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-700 dark:text-slate-200'
                        }`}
                      >
                        <ArrowLeftRight className="w-3.5 h-3.5" />
                        {settings.mode === 'original' ? tr('btnToggleShowTrans') : tr('btnToggleDefault')}
                      </button>

                      {isPausedMidway && !isTranslating && (
                        <button
                          type="button"
                          onClick={() => startTranslation(undefined, true)}
                          className="col-span-2 h-8 rounded-lg bg-blue-50 dark:bg-blue-950/60 border border-blue-200 dark:border-blue-800 text-blue-700 dark:text-blue-300 text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                        >
                          <Play className="w-3 h-3" />
                          {tr('btnResumeMidway')}
                        </button>
                      )}

                      {savedSession && !hasTranslated && !isTranslating && (
                        <button
                          type="button"
                          onClick={handleRestoreSavedSession}
                          className="col-span-2 h-8 rounded-lg bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-blue-600 dark:text-blue-400 text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                        >
                          <History className="w-3.5 h-3.5" />
                          {tr('btnRestoreLastSession')}
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={handleTranslateSelection}
                        className="h-8 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-[11px] font-semibold inline-flex items-center justify-center gap-1 cursor-pointer"
                      >
                        <Type className="w-3 h-3" />
                        {tr('btnSelection')}
                      </button>

                      <button
                        type="button"
                        onClick={handleTranslateImages}
                        className="h-8 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-[11px] font-semibold inline-flex items-center justify-center gap-1 cursor-pointer"
                      >
                        <ImageIcon className="w-3 h-3" />
                        {tr('btnImages')}
                      </button>

                      <button
                        type="button"
                        disabled={!hasTranslated && !isTranslating}
                        onClick={() => restoreOriginal(true)}
                        className="col-span-2 h-8 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs font-semibold disabled:opacity-45 inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:cursor-not-allowed"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        {tr('btnRestorePage')}
                      </button>
                    </div>

                    <div className="pt-2 border-t border-slate-200 dark:border-slate-700 space-y-1.5 text-[11px]">
                      <label className="flex items-center justify-between cursor-pointer">
                        <span>{tr('chkHoverTranslate')}</span>
                        <input
                          type="checkbox"
                          checked={settings.hoverTranslate}
                          onChange={(e) => setSettings((p) => ({ ...p, hoverTranslate: e.target.checked }))}
                          className="accent-blue-600"
                        />
                      </label>
                      <button
                        type="button"
                        onClick={() => setSimWidgetHidden(true)}
                        className="w-full text-center text-red-600 dark:text-red-400 font-semibold pt-1 cursor-pointer"
                      >
                        {tr('btnHidePerm')}
                      </button>

                      <div className="pt-1.5 border-t border-slate-100 dark:border-slate-700/70 text-center">
                        <span
                          dir="ltr"
                          className="inline-block font-serif text-[11px] font-semibold tracking-wide bg-gradient-to-r from-blue-600 to-purple-600 dark:from-blue-400 dark:to-purple-400 bg-clip-text text-transparent transition-all hover:drop-shadow-[0_0_8px_rgba(139,92,246,0.45)]"
                        >
                          ✦ 𝑺𝒂𝒎𝑨𝑩𝑫𝑬𝑵𝑵𝑶𝑼𝑹 ✦
                        </span>
                      </div>
                    </div>
                  </div>
                </section>
        </div>

        {/* محاكي نافذة الإضافة في شريط المتصفح */}
        <aside
          dir={uiDir}
          className="lg:col-span-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <Settings className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
              <div className="min-w-0">
                <h2 className="text-sm font-bold truncate" dir="ltr">
                  Smart Page Translator PRO
                </h2>
                <span className="block text-[10px] text-slate-500 dark:text-slate-400">
                  {tr('proVersionShort')} · {uiLang.toUpperCase()} ({uiDir.toUpperCase()})
                </span>
              </div>
            </div>
            <label className="inline-flex items-center gap-2 text-xs font-semibold cursor-pointer shrink-0">
              <input
                type="checkbox"
                checked={settings.enabled}
                onChange={(e) => {
                  const enabled = e.target.checked;
                  setSettings((prev) => ({ ...prev, enabled }));
                  if (!enabled && hasTranslated) restoreOriginal(false);
                }}
                className="accent-blue-600 w-4 h-4"
              />
              <span>{settings.enabled ? tr('statusEnabled') : tr('statusDisabled')}</span>
            </label>
          </div>

          <div className="grid grid-cols-2 gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-950">
            <button
              type="button"
              onClick={() => setPopupTab('controls')}
              className={`py-1.5 text-xs font-semibold rounded-md cursor-pointer ${
                popupTab === 'controls'
                  ? 'bg-white dark:bg-slate-800 text-blue-600 dark:text-blue-400 shadow-sm'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              {tr('tabControls')}
            </button>
            <button
              type="button"
              onClick={() => setPopupTab('about')}
              className={`py-1.5 text-xs font-semibold rounded-md cursor-pointer ${
                popupTab === 'about'
                  ? 'bg-white dark:bg-slate-800 text-purple-600 dark:text-purple-400 shadow-sm'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              {tr('tabAbout')}
            </button>
          </div>

          {popupTab === 'controls' ? (
            <>
              {/* لغة واجهة الإضافة (تلقائي حسب المتصفح أو يدوي) */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-slate-600 dark:text-slate-400">
                    {tr('interfaceLanguageLabel')}
                  </span>
                  <span className="text-[10px] text-slate-500 dark:text-slate-400">
                    {settings.interfaceLanguage === 'auto'
                      ? `${getLangLabel(detectedBrowserUiLang)} (${uiDir.toUpperCase()})`
                      : uiDir.toUpperCase()}
                  </span>
                </div>
                <select
                  value={settings.interfaceLanguage}
                  onChange={(e) => {
                    const nextUiLang = e.target.value as InterfaceLanguage;
                    setSettings((prev) => ({ ...prev, interfaceLanguage: nextUiLang }));
                  }}
                  className="w-full h-9 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs font-medium outline-none"
                >
                  {UI_LANGUAGE_OPTIONS.map((opt) => (
                    <option key={opt.code} value={opt.code}>
                      {opt.code === 'auto'
                        ? `${tr('interfaceLangAuto')} — ${getLangLabel(detectedBrowserUiLang)}`
                        : opt.nativeLabel}
                    </option>
                  ))}
                </select>
              </div>

              {/* تخصيص الموقع الحالي */}
              <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 p-3 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 text-xs font-semibold">
                    <Globe className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                    <span className="truncate font-mono text-[11px]" dir="ltr">
                      {SIM_HOST}
                    </span>
                  </div>
                  <label className="inline-flex items-center gap-1.5 text-[11px] font-semibold cursor-pointer">
                    <input
                      type="checkbox"
                      checked={siteOverrideActive}
                      onChange={(e) => setSiteOverrideActive(e.target.checked)}
                      className="accent-blue-600"
                    />
                    <span>{tr('siteScopeOnly')}</span>
                  </label>
                </div>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  {siteOverrideActive ? tr('siteOverrideEnabled', [SIM_HOST]) : tr('siteScopeGlobal')}
                </p>
              </div>

              <div className="space-y-3 border-t border-slate-200 dark:border-slate-800 pt-3">
                <div className="space-y-1.5">
                  <span className="block text-xs font-semibold text-slate-600 dark:text-slate-400">
                    {tr('modeLabel')}
                  </span>
                  <div className="grid grid-cols-4 gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-950">
                    {(
                      [
                        { id: 'original', label: tr('modeOriginal') },
                        { id: 'replace', label: tr('modeReplace') },
                        { id: 'bilingual', label: tr('modeBilingual') },
                        { id: 'overlay', label: tr('modeOverlay') }
                      ] as { id: TranslationMode; label: string }[]
                    ).map((m) => (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => switchMode(m.id)}
                        className={`py-1.5 text-[11px] font-semibold rounded-md cursor-pointer ${
                          settings.mode === m.id
                            ? 'bg-white dark:bg-slate-800 text-blue-600 dark:text-blue-400 shadow-sm'
                            : 'text-slate-600 dark:text-slate-400'
                        }`}
                      >
                        {m.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="space-y-1.5">
                  <span className="block text-xs font-semibold text-slate-600 dark:text-slate-400">
                    {tr('styleLabel')}
                  </span>
                  <div className="grid grid-cols-3 gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-950">
                    {(
                      [
                        { id: 'natural', label: tr('styleNatural') },
                        { id: 'formal', label: tr('styleFormal') },
                        { id: 'simple', label: tr('styleSimple') }
                      ] as { id: TranslationStyle; label: string }[]
                    ).map((st) => (
                      <button
                        key={st.id}
                        type="button"
                        onClick={() => {
                          setSettings((p) => ({ ...p, translationStyle: st.id }));
                          if (hasTranslated) startTranslation(undefined, false, st.id);
                        }}
                        className={`py-1.5 text-[11px] font-semibold rounded-md cursor-pointer ${
                          settings.translationStyle === st.id
                            ? 'bg-white dark:bg-slate-800 text-blue-600 dark:text-blue-400 shadow-sm'
                            : 'text-slate-600 dark:text-slate-400'
                        }`}
                      >
                        {st.label}
                      </button>
                    ))}
                  </div>
                </div>

                <label className="flex items-center justify-between gap-3 pt-2 border-t border-slate-200 dark:border-slate-800 cursor-pointer">
                  <div>
                    <span className="block text-xs font-semibold">{tr('showOriginalTitle')}</span>
                    <span className="block text-[11px] text-slate-500 dark:text-slate-400">
                      {tr('showOriginalDesc')}
                    </span>
                  </div>
                  <input
                    type="checkbox"
                    checked={settings.showOriginalInPopover}
                    onChange={(e) =>
                      setSettings((prev) => ({ ...prev, showOriginalInPopover: e.target.checked }))
                    }
                    className="accent-blue-600 w-4 h-4 shrink-0"
                  />
                </label>

                <div className="space-y-1.5 pt-2 border-t border-slate-200 dark:border-slate-800">
                  <span className="block text-xs font-semibold text-slate-600 dark:text-slate-400">
                    {tr('widgetAppearanceLabel')}
                  </span>
                  <div className="flex items-center gap-2">
                    <div className="grid grid-cols-3 gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-950 flex-1">
                      {(
                        [
                          { id: 'sm', label: tr('sizeSm') },
                          { id: 'md', label: tr('sizeMd') },
                          { id: 'lg', label: tr('sizeLg') }
                        ] as { id: WidgetSize; label: string }[]
                      ).map((sz) => (
                        <button
                          key={sz.id}
                          type="button"
                          onClick={() => setSettings((p) => ({ ...p, widgetSize: sz.id }))}
                          className={`py-1 text-[11px] font-semibold rounded-md cursor-pointer ${
                            settings.widgetSize === sz.id
                              ? 'bg-white dark:bg-slate-800 text-blue-600 dark:text-blue-400 shadow-sm'
                              : 'text-slate-600 dark:text-slate-400'
                          }`}
                        >
                          {sz.label}
                        </button>
                      ))}
                    </div>
                    <input
                      type="range"
                      min="0.45"
                      max="1"
                      step="0.05"
                      title={tr('opacityTitle')}
                      value={settings.widgetOpacity}
                      onChange={(e) => setSettings((p) => ({ ...p, widgetOpacity: Number(e.target.value) }))}
                      className="w-20 accent-blue-600"
                    />
                  </div>
                </div>

                <div className="flex items-center justify-between gap-3 pt-2 border-t border-slate-200 dark:border-slate-800">
                  <div>
                    <span className="block text-xs font-semibold">{tr('showWidgetTitle')}</span>
                    <span className="block text-[11px] text-slate-500 dark:text-slate-400">
                      {tr('showWidgetDesc')}
                    </span>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => setSimWidgetHidden(!settings.widgetHidden && settings.enabled)}
                      className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-semibold cursor-pointer ${
                        settings.widgetHidden || !settings.enabled
                          ? 'bg-blue-600 text-white hover:bg-blue-700'
                          : 'border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-700 dark:text-slate-200 hover:border-blue-500'
                      }`}
                    >
                      {settings.widgetHidden || !settings.enabled ? (
                        <Eye className="w-3 h-3" />
                      ) : (
                        <EyeOff className="w-3 h-3" />
                      )}
                      <span>
                        {settings.widgetHidden || !settings.enabled
                          ? tr('btnShowFloatingWidget')
                          : tr('btnHideQuickTitle')}
                      </span>
                    </button>
                    <input
                      type="checkbox"
                      aria-label={tr('showWidgetTitle')}
                      checked={!settings.widgetHidden}
                      onChange={(e) => setSimWidgetHidden(!e.target.checked)}
                      className="accent-blue-600 w-4 h-4 shrink-0 cursor-pointer"
                    />
                  </div>
                </div>

                <label className="flex items-center justify-between gap-3 pt-2 border-t border-slate-200 dark:border-slate-800 cursor-pointer">
                  <div>
                    <span className="block text-xs font-semibold">{tr('uiControlsTitle')}</span>
                    <span className="block text-[11px] text-slate-500 dark:text-slate-400">
                      {tr('uiControlsDesc')}
                    </span>
                  </div>
                  <input
                    type="checkbox"
                    checked={settings.translateUIControls}
                    onChange={(e) =>
                      setSettings((prev) => ({ ...prev, translateUIControls: e.target.checked }))
                    }
                    className="accent-blue-600 w-4 h-4 shrink-0"
                  />
                </label>

                <label className="flex items-center justify-between gap-3 pt-2 border-t border-slate-200 dark:border-slate-800 cursor-pointer">
                  <div>
                    <span className="block text-xs font-semibold">{tr('hoverTranslateTitle')}</span>
                    <span className="block text-[11px] text-slate-500 dark:text-slate-400">
                      {tr('hoverTranslateDesc')}
                    </span>
                  </div>
                  <input
                    type="checkbox"
                    checked={settings.hoverTranslate}
                    onChange={(e) => setSettings((prev) => ({ ...prev, hoverTranslate: e.target.checked }))}
                    className="accent-blue-600 w-4 h-4 shrink-0"
                  />
                </label>
              </div>

              <div className="space-y-2 pt-3 border-t border-slate-200 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => startTranslation()}
                  className="w-full h-9 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold cursor-pointer"
                >
                  {tr('translateNow')}
                </button>
                <button
                  type="button"
                  onClick={toggleOriginalTranslation}
                  className="w-full h-8 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs font-semibold text-slate-700 dark:text-slate-200 inline-flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <ArrowLeftRight className="w-3.5 h-3.5" />
                  {settings.mode === 'original' ? tr('btnToggleShowTrans') : tr('btnToggleDefault')}
                </button>
                {savedSession && (
                  <button
                    type="button"
                    onClick={handleRestoreSavedSession}
                    className="w-full h-9 rounded-lg border border-blue-200 dark:border-blue-800 bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300 text-xs font-semibold cursor-pointer"
                  >
                    {tr('restoreSession')} ({Object.keys(savedSession.entries).length})
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    restoreOriginal(true);
                    setSettings(DEFAULT_EXTENSION_SETTINGS);
                    setSiteOverrideActive(false);
                    setWidgetPos(null);
                    setDynamicItems([]);
                  }}
                  className="w-full h-9 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs font-semibold text-slate-700 dark:text-slate-300 cursor-pointer"
                >
                  {tr('restoreDefaults')}
                </button>
              </div>
            </>
          ) : (
            /* تبويب حول المطور */
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 p-5 text-center space-y-3">
              <div className="w-14 h-14 mx-auto rounded-2xl bg-gradient-to-br from-blue-600 to-purple-600 text-white grid place-items-center shadow-lg">
                <Languages className="w-7 h-7" />
              </div>
              <div className="space-y-1">
                <h3 className="text-sm font-bold text-slate-900 dark:text-white" dir="ltr">
                  Smart Page Translator PRO
                </h3>
                <span className="inline-block text-[11px] font-mono text-slate-500 dark:text-slate-400">
                  {tr('versionLabel')}
                </span>
              </div>
              <p className="text-xs text-slate-600 dark:text-slate-300">
                {tr('aboutDesc')}
              </p>
              <div className="pt-2 border-t border-slate-200 dark:border-slate-800 space-y-1.5">
                <span className="block text-[11px] text-slate-500 dark:text-slate-400">{tr('developerLabel')}</span>
                <div
                  dir="ltr"
                  className="font-serif text-base font-bold tracking-wide bg-gradient-to-r from-blue-600 to-purple-600 dark:from-blue-400 dark:to-purple-400 bg-clip-text text-transparent transition-all hover:drop-shadow-[0_0_12px_rgba(139,92,246,0.5)]"
                >
                  ✦ 𝑺𝒂𝒎𝑨𝑩𝑫𝑬𝑵𝑵𝑶𝑼𝑹 ✦
                </div>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  {tr('aboutDesignedBy')}
                </p>
              </div>
            </div>
          )}

          <div className="pt-2 border-t border-slate-200 dark:border-slate-800 text-center space-y-0.5">
            <div
              dir="ltr"
              className="font-serif text-xs font-semibold bg-gradient-to-r from-blue-600 to-purple-600 dark:from-blue-400 dark:to-purple-400 bg-clip-text text-transparent"
            >
              ✦ 𝑺𝒂𝒎𝑨𝑩𝑫𝑬𝑵𝑵𝑶𝑼𝑹 ✦
            </div>
            <div className="text-[10px] text-slate-500 dark:text-slate-400">
              {tr('craftedWithPassion')}
            </div>
          </div>
        </aside>
      </div>
    </div>
  );
};
