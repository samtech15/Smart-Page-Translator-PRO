/**
 * Smart Page Translator - Image OCR & Visual Overlay Engine
 * يستخرج النصوص من الصور عبر TextDetector المحلي أو مزود OCR قابل للتبديل أو تحليل Canvas،
 * ثم يترجمها ويعرضها فوق/أسفل الصورة دون المساس بأبعاد الصورة الأصلية.
 */

(function (rootScope) {
  'use strict';

  if (rootScope.SPTImageOCR) return;

  const MIN_IMG_WIDTH = 80;
  const MIN_IMG_HEIGHT = 40;

  const tr = (key, subs) =>
    rootScope.SPTI18n && typeof rootScope.SPTI18n.t === 'function' ? rootScope.SPTI18n.t(key, subs) : key;
  const getUiDir = () =>
    rootScope.SPTI18n && typeof rootScope.SPTI18n.getState === 'function' ? rootScope.SPTI18n.getState().dir : 'ltr';
  const getLangName = (code) =>
    rootScope.SPTI18n && typeof rootScope.SPTI18n.getLanguageName === 'function'
      ? rootScope.SPTI18n.getLanguageName(code, code)
      : code;

  const processedImages = new WeakMap(); // HTMLImageElement -> { wrapper, overlay, extractedText, translatedText, mode }
  let activeModal = null;

  function isEligibleImage(img) {
    if (!img || img.tagName !== 'IMG') return false;
    if (img.closest('#smart-page-translator-host') || img.closest('.spt-image-modal')) return false;
    const rect = img.getBoundingClientRect();
    if (rect.width < MIN_IMG_WIDTH || rect.height < MIN_IMG_HEIGHT) return false;
    const src = img.currentSrc || img.src || '';
    if (!src) return false;
    if (src.startsWith('data:image/svg+xml')) return false;
    return true;
  }

  function fetchImageAsDataUrl(url) {
    return new Promise((resolve) => {
      try {
        chrome.runtime.sendMessage({ type: 'FETCH_IMAGE_DATA_URL', url }, (res) => {
          if (chrome.runtime.lastError || !res || !res.ok) {
            resolve(null);
            return;
          }
          resolve(res.dataUrl || null);
        });
      } catch {
        resolve(null);
      }
    });
  }

  async function loadDrawableBitmap(img) {
    const src = img.currentSrc || img.src;
    try {
      // محاولة الرسم المباشر إذا سمح CORS
      const canvas = document.createElement('canvas');
      canvas.width = img.naturalWidth || img.width;
      canvas.height = img.naturalHeight || img.height;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx || canvas.width === 0 || canvas.height === 0) return null;

      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      // اختبار عدم تلوث اللوحة
      ctx.getImageData(0, 0, 1, 1);
      return { canvas, ctx, dataUrl: canvas.toDataURL('image/png') };
    } catch {
      // جلب الصورة عبر الخلفية لتجاوز قيود CORS دون تعديل الصورة الأصلية
      const fetchedDataUrl = await fetchImageAsDataUrl(src);
      if (!fetchedDataUrl) return null;

      return new Promise((resolve) => {
        const tempImg = new Image();
        tempImg.onload = () => {
          const canvas = document.createElement('canvas');
          canvas.width = tempImg.naturalWidth || img.width;
          canvas.height = tempImg.naturalHeight || img.height;
          const ctx = canvas.getContext('2d', { willReadFrequently: true });
          if (!ctx || canvas.width === 0 || canvas.height === 0) {
            resolve(null);
            return;
          }
          ctx.drawImage(tempImg, 0, 0, canvas.width, canvas.height);
          resolve({ canvas, ctx, dataUrl: fetchedDataUrl });
        };
        tempImg.onerror = () => resolve(null);
        tempImg.src = fetchedDataUrl;
      });
    }
  }

  // كشف مبدئي لاحتمال وجود خطوط/حروف عالية التباين عبر إسقاط التباين في Canvas
  function analyzeCanvasTextLikelihood(canvas, ctx) {
    try {
      const sampleW = Math.min(240, canvas.width);
      const sampleH = Math.min(240, canvas.height);
      const temp = document.createElement('canvas');
      temp.width = sampleW;
      temp.height = sampleH;
      const tctx = temp.getContext('2d');
      tctx.drawImage(canvas, 0, 0, sampleW, sampleH);
      const pixels = tctx.getImageData(0, 0, sampleW, sampleH).data;

      let sharpTransitions = 0;
      for (let y = 0; y < sampleH; y += 2) {
        let prevLum = 0;
        for (let x = 0; x < sampleW; x += 2) {
          const idx = (y * sampleW + x) * 4;
          const lum = 0.299 * pixels[idx] + 0.587 * pixels[idx + 1] + 0.114 * pixels[idx + 2];
          if (x > 0 && Math.abs(lum - prevLum) > 55) {
            sharpTransitions += 1;
          }
          prevLum = lum;
        }
      }
      const density = sharpTransitions / ((sampleW / 2) * (sampleH / 2));
      return { hasTextLikeRegions: density > 0.035, contrastScore: Number(density.toFixed(3)) };
    } catch {
      return { hasTextLikeRegions: true, contrastScore: 0 };
    }
  }

  async function extractTextViaBrowserTextDetector(canvas) {
    if (typeof rootScope.TextDetector !== 'function') return null;
    try {
      const detector = new rootScope.TextDetector();
      const blocks = await detector.detect(canvas);
      if (!Array.isArray(blocks) || blocks.length === 0) return '';
      const lines = blocks
        .map((b) => (b && typeof b.rawValue === 'string' ? b.rawValue.trim() : ''))
        .filter(Boolean);
      return lines.join('\n');
    } catch {
      return null;
    }
  }

  async function extractTextViaCustomEndpoint(dataUrl, settings) {
    const endpoint = (settings.customOcrEndpoint || '').trim();
    if (!endpoint) return null;

    return new Promise((resolve) => {
      try {
        chrome.runtime.sendMessage(
          {
            type: 'RUN_CUSTOM_OCR',
            endpoint,
            apiKey: settings.customOcrApiKey || '',
            imageDataUrl: dataUrl
          },
          (res) => {
            if (chrome.runtime.lastError || !res || !res.ok) {
              resolve(null);
              return;
            }
            resolve(res.text || '');
          }
        );
      } catch {
        resolve(null);
      }
    });
  }

  async function extractTextFromImage(img, settings) {
    // التحقق أولاً من سمات بديلة واضحة فقط كبيانات وصفية مساعدة وليست بديلاً عن OCR
    const drawable = await loadDrawableBitmap(img);
    let extracted = null;
    let engineUsed = 'none';

    if (drawable) {
      if (settings.ocrProvider === 'customRest' && settings.customOcrEndpoint) {
        extracted = await extractTextViaCustomEndpoint(drawable.dataUrl, settings);
        if (extracted !== null) engineUsed = 'customRest';
      }

      if (extracted === null) {
        const nativeText = await extractTextViaBrowserTextDetector(drawable.canvas);
        if (nativeText !== null) {
          extracted = nativeText;
          engineUsed = 'browserTextDetector';
        }
      }

      if (extracted === null && settings.customOcrEndpoint) {
        extracted = await extractTextViaCustomEndpoint(drawable.dataUrl, settings);
        if (extracted !== null) engineUsed = 'customRest';
      }

      if (extracted === null) {
        const analysis = analyzeCanvasTextLikelihood(drawable.canvas, drawable.ctx);
        return {
          ok: false,
          engineUsed: 'canvasDetector',
          requiresManualOrEndpoint: true,
          hasTextLikeRegions: analysis.hasTextLikeRegions,
          extractedText: img.getAttribute('alt')?.trim() || ''
        };
      }
    }

    return {
      ok: Boolean(extracted && extracted.trim()),
      engineUsed,
      requiresManualOrEndpoint: false,
      extractedText: (extracted || '').trim()
    };
  }

  function ensureImageWrapper(img) {
    const existing = processedImages.get(img);
    if (existing && existing.wrapper && existing.wrapper.isConnected) {
      return existing;
    }

    const parent = img.parentElement;
    let wrapper;
    const computedParentPos = parent ? window.getComputedStyle(parent).position : 'static';

    // تغليف آمن يحافظ على أبعاد الصورة ونسبة العرض والارتفاع 100%
    if (parent && parent.classList.contains('spt-img-wrap')) {
      wrapper = parent;
    } else {
      wrapper = document.createElement('span');
      wrapper.className = 'spt-img-wrap';
      wrapper.setAttribute('translate', 'no');
      const imgStyle = window.getComputedStyle(img);
      if (imgStyle.display === 'block') {
        wrapper.style.display = 'block';
      } else {
        wrapper.style.display = 'inline-block';
      }
      if (computedParentPos === 'static') {
        wrapper.style.position = 'relative';
      }
      img.parentNode.insertBefore(wrapper, img);
      wrapper.appendChild(img);
    }

    const overlay = document.createElement('span');
    overlay.className = 'spt-img-caption spt-hidden';
    overlay.setAttribute('translate', 'no');
    wrapper.appendChild(overlay);

    const record = {
      wrapper,
      overlay,
      extractedText: '',
      translatedText: '',
      mode: 'bilingual',
      engineUsed: 'none',
      clickHandler: null
    };
    processedImages.set(img, record);
    return record;
  }

  function closeImageModal() {
    if (activeModal && activeModal.isConnected) {
      activeModal.remove();
    }
    activeModal = null;
  }

  function openImageInspectionModal(img, record, targetLang, onTranslateText) {
    closeImageModal();

    const modal = document.createElement('div');
    modal.className = 'spt-image-modal';
    modal.setAttribute('dir', getUiDir());
    modal.setAttribute('translate', 'no');

    const needsInput = !record.extractedText;
    const targetLabel = getLangName(targetLang);
    modal.innerHTML = `
      <div class="spt-image-modal-card">
        <div class="spt-image-modal-head">
          <strong></strong>
          <button type="button" class="spt-img-close"></button>
        </div>
        <div class="spt-image-modal-body">
          <div class="spt-img-preview-row">
            <img src="${img.currentSrc || img.src}" alt="" />
          </div>
          <label class="spt-img-field-label" data-role="extracted-label"></label>
          <textarea class="spt-img-textarea" rows="3"></textarea>
          <div class="spt-img-hint"></div>
          <label class="spt-img-field-label" data-role="translation-label"></label>
          <div class="spt-img-result-box"></div>
          <div class="spt-img-actions">
            <button type="button" class="spt-img-btn-primary"></button>
            <button type="button" class="spt-img-btn-secondary"></button>
          </div>
        </div>
      </div>
    `;

    modal.querySelector('.spt-image-modal-head strong').textContent = tr('ocrModalTitle');
    const btnClose = modal.querySelector('.spt-img-close');
    btnClose.setAttribute('aria-label', tr('closeLabel'));
    btnClose.textContent = '×';
    modal.querySelector('[data-role="extracted-label"]').textContent = tr('ocrExtractedLabel');
    modal.querySelector('[data-role="translation-label"]').textContent = tr('ocrTranslationLabel', targetLabel);

    const textarea = modal.querySelector('.spt-img-textarea');
    textarea.setAttribute('placeholder', tr('ocrTextareaPlaceholder'));
    const hint = modal.querySelector('.spt-img-hint');
    const resultBox = modal.querySelector('.spt-img-result-box');
    const btnApply = modal.querySelector('.spt-img-btn-primary');
    const btnHide = modal.querySelector('.spt-img-btn-secondary');

    btnApply.textContent = tr('ocrBtnApply');
    btnHide.textContent = tr('ocrBtnHide');

    textarea.value = record.extractedText || '';
    resultBox.textContent = record.translatedText || tr('ocrNotTranslatedYet');
    hint.textContent = needsInput
      ? tr('ocrHintManual')
      : tr('ocrHintEngine', record.engineUsed === 'browserTextDetector' ? tr('ocrEngineBrowser') : tr('ocrEngineCustom'));

    btnClose.addEventListener('click', closeImageModal);
    modal.addEventListener('click', (e) => {
      if (e.target === modal) closeImageModal();
    });

    btnHide.addEventListener('click', () => {
      record.overlay.classList.add('spt-hidden');
      closeImageModal();
    });

    btnApply.addEventListener('click', async () => {
      const sourceText = textarea.value.trim();
      if (!sourceText) return;
      btnApply.disabled = true;
      btnApply.textContent = tr('statusTranslating');
      try {
        const translated = await onTranslateText(sourceText);
        record.extractedText = sourceText;
        record.translatedText = translated;
        resultBox.textContent = translated;
        renderImageOverlay(img, record, targetLang);
      } finally {
        btnApply.disabled = false;
        btnApply.textContent = tr('ocrBtnApply');
      }
    });

    document.body.appendChild(modal);
    activeModal = modal;
  }

  function renderImageOverlay(img, record, targetLang, displayMode = 'bilingual') {
    const RTL = new Set(['ar', 'he', 'fa', 'ur']);
    const dir = RTL.has(targetLang) ? 'rtl' : 'ltr';
    record.overlay.setAttribute('dir', dir);
    record.overlay.classList.remove('spt-hidden');

    if (displayMode === 'bilingual' && record.extractedText) {
      record.overlay.innerHTML = '';
      const origSpan = document.createElement('span');
      origSpan.className = 'spt-img-orig';
      origSpan.textContent = record.extractedText;

      const transSpan = document.createElement('span');
      transSpan.className = 'spt-img-trans';
      transSpan.textContent = record.translatedText;

      record.overlay.appendChild(origSpan);
      record.overlay.appendChild(transSpan);
    } else {
      record.overlay.textContent = record.translatedText;
    }
  }

  async function scanAndTranslateImages({ targetLang, mode, settings, translateTextFn, onProgress }) {
    const imgs = Array.from(document.querySelectorAll('img')).filter(isEligibleImage);
    const total = imgs.length;
    let processed = 0;
    let translatedCount = 0;
    const savedImageMap = {};

    for (const img of imgs) {
      const record = ensureImageWrapper(img);

      if (!record.clickHandler) {
        record.clickHandler = (e) => {
          if (e.ctrlKey || e.metaKey || e.shiftKey || record.overlay.classList.contains('spt-hidden')) {
            e.preventDefault();
            e.stopPropagation();
            openImageInspectionModal(img, record, targetLang, translateTextFn);
          }
        };
        img.addEventListener('click', record.clickHandler);
        record.overlay.addEventListener('click', (e) => {
          e.preventDefault();
          e.stopPropagation();
          openImageInspectionModal(img, record, targetLang, translateTextFn);
        });
      }

      const extraction = await extractTextFromImage(img, settings);
      record.engineUsed = extraction.engineUsed;

      if (extraction.ok && extraction.extractedText) {
        const translated = await translateTextFn(extraction.extractedText);
        record.extractedText = extraction.extractedText;
        record.translatedText = translated;
        renderImageOverlay(img, record, targetLang, mode === 'replace' ? 'replace' : 'bilingual');
        translatedCount += 1;
        const srcKey = img.currentSrc || img.src;
        if (srcKey) {
          savedImageMap[srcKey] = {
            extractedText: extraction.extractedText,
            translatedText: translated
          };
        }
      } else {
        // عرض شارة تفاعلية خفيفة فوق الصورة لفتح نافذة OCR عند النقر دون تشويه الصورة
        record.extractedText = extraction.extractedText || '';
        record.overlay.classList.remove('spt-hidden');
        record.overlay.setAttribute('dir', getUiDir());
        record.overlay.textContent = tr('ocrClickBadge');
      }

      processed += 1;
      if (typeof onProgress === 'function') {
        onProgress(processed, total);
      }
    }

    return { total, translatedCount, savedImageMap };
  }

  function restoreAllImages() {
    closeImageModal();
    document.querySelectorAll('.spt-img-wrap').forEach((wrap) => {
      const img = wrap.querySelector('img');
      const caption = wrap.querySelector('.spt-img-caption');
      if (caption) caption.remove();
      if (img && wrap.parentNode) {
        wrap.parentNode.insertBefore(img, wrap);
        wrap.remove();
      }
    });
  }

  rootScope.SPTImageOCR = {
    isEligibleImage,
    scanAndTranslateImages,
    restoreAllImages,
    openImageInspectionModal
  };
})(typeof globalThis !== 'undefined' ? globalThis : self);
