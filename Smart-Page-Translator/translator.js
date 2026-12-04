/**
 * Smart Page Translator PRO - Translation Engine & Style Adapter
 * محرك ترجمة مستقل يدعم الدفعات، الذاكرة المؤقتة، وتكييف أسلوب الصياغة (رسمي، بسيط، طبيعي).
 */

(function (rootScope) {
  'use strict';

  if (rootScope.SPTTranslator) return;

  const BATCH_SEPARATOR = '\n⟪SPT_9F2A⟫\n';
  const MAX_CHUNK_CHARS = 1400;

  function applyStylePostProcessing(translatedText, style, targetLang) {
    if (!translatedText || typeof translatedText !== 'string') return translatedText;
    if (!style || style === 'natural') return translatedText;

    let out = translatedText.trim();

    if (style === 'simple') {
      // تبسيط الجمل الطويلة بإدراج فواصل أو علامات توضيحية قصيرة لسهولة القراءة
      out = out
        .replace(/([؛;])\s+/g, '، ')
        .replace(/\s*\(([^)]{1,60})\)\s*/g, ' — $1 — ')
        .replace(/\s{2,}/g, ' ');
      return out.trim();
    }

    if (style === 'formal') {
      if (targetLang === 'en') {
        out = out
          .replace(/\bcan't\b/gi, 'cannot')
          .replace(/\bwon't\b/gi, 'will not')
          .replace(/\bdon't\b/gi, 'do not')
          .replace(/\bdoesn't\b/gi, 'does not')
          .replace(/\bit's\b/gi, 'it is')
          .replace(/\bthey're\b/gi, 'they are');
      } else if (targetLang === 'ar') {
        out = out
          .replace(/\s+,\s+/g, '، ')
          .replace(/\?/g, '؟')
          .replace(/!+/g, '.');
      }
      return out.trim();
    }

    return out;
  }

  const TranslationProviders = {
    googleUnofficial: {
      id: 'googleUnofficial',
      name: 'Google Translate (GTX)',
      async translateRaw(text, sourceLang, targetLang, signal, config = {}) {
        const url =
          'https://translate.googleapis.com/translate_a/single' +
          `?client=gtx&sl=${encodeURIComponent(sourceLang || 'auto')}` +
          `&tl=${encodeURIComponent(targetLang)}` +
          `&dt=t&q=${encodeURIComponent(text)}`;

        const response = await fetch(url, {
          method: 'GET',
          signal,
          headers: { Accept: 'application/json' }
        });

        if (!response.ok) {
          const err = new Error(`HTTP_${response.status}`);
          err.status = response.status;
          throw err;
        }

        const data = await response.json();
        if (!Array.isArray(data) || !Array.isArray(data[0])) {
          throw new Error('INVALID_TRANSLATION_RESPONSE');
        }

        const rawTranslated = data[0]
          .map((seg) => (Array.isArray(seg) && typeof seg[0] === 'string' ? seg[0] : ''))
          .join('');
        const detectedLang = typeof data[2] === 'string' ? data[2] : sourceLang || 'auto';

        return {
          translatedText: applyStylePostProcessing(
            rawTranslated,
            config.translationStyle || 'natural',
            targetLang
          ),
          detectedLang
        };
      }
    },

    customRest: {
      id: 'customRest',
      name: 'مزود ترجمة مخصص (REST)',
      async translateRaw(text, sourceLang, targetLang, signal, config = {}) {
        const endpoint = (config.customTranslateEndpoint || '').trim();
        if (!endpoint) {
          return TranslationProviders.googleUnofficial.translateRaw(
            text,
            sourceLang,
            targetLang,
            signal,
            config
          );
        }

        const response = await fetch(endpoint, {
          method: 'POST',
          signal,
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            q: text,
            source: sourceLang || 'auto',
            target: targetLang,
            style: config.translationStyle || 'natural',
            format: 'text'
          })
        });

        if (!response.ok) {
          const err = new Error(`CUSTOM_HTTP_${response.status}`);
          err.status = response.status;
          throw err;
        }

        const data = await response.json();
        const rawTranslated =
          typeof data.translatedText === 'string'
            ? data.translatedText
            : typeof data.translation === 'string'
              ? data.translation
              : text;

        return {
          translatedText: applyStylePostProcessing(
            rawTranslated,
            config.translationStyle || 'natural',
            targetLang
          ),
          detectedLang: data.detectedLanguage?.language || sourceLang || 'auto'
        };
      }
    }
  };

  function splitLongText(text, maxLen = MAX_CHUNK_CHARS) {
    if (!text || text.length <= maxLen) return [text];
    const chunks = [];
    let remaining = text;

    while (remaining.length > maxLen) {
      let splitIdx = -1;
      const slice = remaining.slice(0, maxLen);
      const sentenceMatches = [...slice.matchAll(/[.!?؟。\n]\s+/g)];
      if (sentenceMatches.length > 0) {
        const last = sentenceMatches[sentenceMatches.length - 1];
        if (last.index > maxLen * 0.4) {
          splitIdx = last.index + last[0].length;
        }
      }
      if (splitIdx === -1) {
        const lastSpace = slice.lastIndexOf(' ');
        splitIdx = lastSpace > maxLen * 0.4 ? lastSpace + 1 : maxLen;
      }
      chunks.push(remaining.slice(0, splitIdx));
      remaining = remaining.slice(splitIdx);
    }

    if (remaining) chunks.push(remaining);
    return chunks;
  }

  function sendRuntimeTranslate(texts, sourceLang, targetLang, translationStyle) {
    return new Promise((resolve) => {
      try {
        chrome.runtime.sendMessage(
          {
            type: 'TRANSLATE_BATCH',
            texts,
            sourceLang: sourceLang || 'auto',
            targetLang: targetLang || 'ar',
            translationStyle: translationStyle || 'natural'
          },
          (response) => {
            if (chrome.runtime.lastError) {
              resolve({ ok: false, error: chrome.runtime.lastError.message });
              return;
            }
            const fallbackErr =
              rootScope.SPTI18n && typeof rootScope.SPTI18n.t === 'function'
                ? rootScope.SPTI18n.t('statusEngineNoResponse')
                : 'Background translation engine did not respond';
            resolve(response || { ok: false, error: fallbackErr });
          }
        );
      } catch (err) {
        resolve({ ok: false, error: err.message });
      }
    });
  }

  function cancelRuntimeTranslation() {
    return new Promise((resolve) => {
      try {
        chrome.runtime.sendMessage({ type: 'CANCEL_TRANSLATION' }, () => {
          resolve();
        });
      } catch {
        resolve();
      }
    });
  }

  rootScope.SPTTranslator = {
    BATCH_SEPARATOR,
    MAX_CHUNK_CHARS,
    TranslationProviders,
    applyStylePostProcessing,
    splitLongText,
    sendRuntimeTranslate,
    cancelRuntimeTranslation
  };
})(typeof globalThis !== 'undefined' ? globalThis : self);
