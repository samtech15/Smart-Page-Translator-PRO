export interface ExtensionFileItem {
  path: string;
  name: string;
  language: string;
  isBinary: boolean;
  content: string;
  sizeBytes: number;
}

export type TranslationMode = 'original' | 'replace' | 'bilingual' | 'overlay';
export type TranslationStyle = 'natural' | 'formal' | 'simple';
export type WidgetSize = 'sm' | 'md' | 'lg';
export type InterfaceLanguage = 'auto' | 'ar' | 'en' | 'fr' | 'es' | 'de' | 'it' | 'tr' | 'pt';

export const UI_LANGUAGE_OPTIONS: { code: InterfaceLanguage; nativeLabel: string | null }[] = [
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

export interface ExtensionSettings {
  enabled: boolean;
  interfaceLanguage: InterfaceLanguage;
  targetLang: string;
  mode: TranslationMode;
  lastTranslatedMode?: TranslationMode;
  translationStyle: TranslationStyle;
  showOriginalInPopover: boolean;
  autoTranslate: boolean;
  autoRestoreSession: boolean;
  hoverTranslate: boolean;
  translateUIControls: boolean;
  widgetHidden: boolean;
  widgetMinimized: boolean;
  widgetSize: WidgetSize;
  widgetOpacity: number;
}

export interface LanguageOption {
  code: string;
  label: string;
  flag: string;
  ttsLang: string;
  dir: 'rtl' | 'ltr';
}

export const SUPPORTED_LANGUAGES: LanguageOption[] = [
  { code: 'ar', label: 'العربية', flag: '🇸🇦', ttsLang: 'ar-SA', dir: 'rtl' },
  { code: 'en', label: 'الإنجليزية', flag: '🇬🇧', ttsLang: 'en-US', dir: 'ltr' },
  { code: 'fr', label: 'الفرنسية', flag: '🇫🇷', ttsLang: 'fr-FR', dir: 'ltr' },
  { code: 'es', label: 'الإسبانية', flag: '🇪🇸', ttsLang: 'es-ES', dir: 'ltr' },
  { code: 'de', label: 'الألمانية', flag: '🇩🇪', ttsLang: 'de-DE', dir: 'ltr' },
  { code: 'it', label: 'الإيطالية', flag: '🇮🇹', ttsLang: 'it-IT', dir: 'ltr' },
  { code: 'tr', label: 'التركية', flag: '🇹🇷', ttsLang: 'tr-TR', dir: 'ltr' },
  { code: 'zh-CN', label: 'الصينية المبسطة', flag: '🇨🇳', ttsLang: 'zh-CN', dir: 'ltr' },
  { code: 'ja', label: 'اليابانية', flag: '🇯🇵', ttsLang: 'ja-JP', dir: 'ltr' },
  { code: 'ko', label: 'الكورية', flag: '🇰🇷', ttsLang: 'ko-KR', dir: 'ltr' },
  { code: 'ru', label: 'الروسية', flag: '🇷🇺', ttsLang: 'ru-RU', dir: 'ltr' },
  { code: 'pt', label: 'البرتغالية', flag: '🇵🇹', ttsLang: 'pt-PT', dir: 'ltr' },
  { code: 'nl', label: 'الهولندية', flag: '🇳🇱', ttsLang: 'nl-NL', dir: 'ltr' },
  { code: 'hi', label: 'الهندية', flag: '🇮🇳', ttsLang: 'hi-IN', dir: 'ltr' },
  { code: 'id', label: 'الإندونيسية', flag: '🇮🇩', ttsLang: 'id-ID', dir: 'ltr' }
];

export const DEFAULT_EXTENSION_SETTINGS: ExtensionSettings = {
  enabled: true,
  interfaceLanguage: 'auto',
  targetLang: 'ar',
  mode: 'replace',
  lastTranslatedMode: 'replace',
  translationStyle: 'natural',
  showOriginalInPopover: true,
  autoTranslate: false,
  autoRestoreSession: true,
  hoverTranslate: false,
  translateUIControls: true,
  widgetHidden: false,
  widgetMinimized: false,
  widgetSize: 'md',
  widgetOpacity: 0.96
};
