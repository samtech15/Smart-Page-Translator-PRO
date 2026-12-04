import express from 'express';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import JSZip from 'jszip';
import { createServer as createViteServer } from 'vite';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const EXTENSION_DIR = path.resolve(__dirname, 'Smart-Page-Translator');
const PORT = 3000;

const BATCH_SEPARATOR = '\n⟪SPT_9F2A⟫\n';

interface ExtensionFileItem {
  path: string;
  name: string;
  language: string;
  isBinary: boolean;
  content: string;
  sizeBytes: number;
}

function getExtensionFilesList(): ExtensionFileItem[] {
  const orderedRelativePaths = [
    'manifest.json',
    'background.js',
    'storage.js',
    'i18n.js',
    'translator.js',
    'image-ocr.js',
    'content.js',
    'content.css',
    'popup.html',
    'popup.css',
    'popup.js',
    'pro-pages.css',
    'options.html',
    'options.js',
    'about.html',
    'welcome.html',
    '_locales/ar/messages.json',
    '_locales/en/messages.json',
    '_locales/fr/messages.json',
    '_locales/es/messages.json',
    '_locales/de/messages.json',
    '_locales/it/messages.json',
    '_locales/tr/messages.json',
    '_locales/pt/messages.json',
    'icons/icon16.png',
    'icons/icon48.png',
    'icons/icon128.png'
  ];

  const items: ExtensionFileItem[] = [];
  for (const relPath of orderedRelativePaths) {
    const absPath = path.join(EXTENSION_DIR, relPath);
    if (!fs.existsSync(absPath)) continue;

    const stat = fs.statSync(absPath);
    const ext = path.extname(relPath).toLowerCase();
    const isBinary = ext === '.png';
    const rawBuffer = fs.readFileSync(absPath);

    let language = 'text';
    if (ext === '.json') language = 'json';
    else if (ext === '.js') language = 'javascript';
    else if (ext === '.css') language = 'css';
    else if (ext === '.html') language = 'html';
    else if (ext === '.png') language = 'image';

    items.push({
      path: `Smart-Page-Translator/${relPath}`,
      name: relPath,
      language,
      isBinary,
      content: isBinary ? `data:image/png;base64,${rawBuffer.toString('base64')}` : rawBuffer.toString('utf8'),
      sizeBytes: stat.size
    });
  }
  return items;
}

async function fetchGoogleTranslate(text: string, sourceLang: string, targetLang: string) {
  const url =
    'https://translate.googleapis.com/translate_a/single' +
    `?client=gtx&sl=${encodeURIComponent(sourceLang || 'auto')}` +
    `&tl=${encodeURIComponent(targetLang)}` +
    `&dt=t&q=${encodeURIComponent(text)}`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12000);

  try {
    const response = await fetch(url, {
      method: 'GET',
      signal: controller.signal,
      headers: {
        Accept: 'application/json',
        'User-Agent': 'Mozilla/5.0'
      }
    });

    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }

    const data = (await response.json()) as unknown[];
    if (!Array.isArray(data) || !Array.isArray(data[0])) {
      throw new Error('Invalid translation response');
    }

    const translatedText = (data[0] as unknown[][])
      .map((seg) => (Array.isArray(seg) && typeof seg[0] === 'string' ? seg[0] : ''))
      .join('');

    const detectedLang = typeof data[2] === 'string' ? data[2] : sourceLang || 'auto';
    return { translatedText, detectedLang };
  } finally {
    clearTimeout(timer);
  }
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '1mb' }));

  app.get('/api/extension-files', (_req, res) => {
    try {
      const files = getExtensionFilesList();
      res.json({ ok: true, files });
    } catch (err) {
      res.status(500).json({ ok: false, error: (err as Error).message });
    }
  });

  const CRX_RSA_PAIR = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const CRX_PUBLIC_DER = CRX_RSA_PAIR.publicKey.export({ type: 'spki', format: 'der' }) as Buffer;
  const CRX_ID_BYTES = crypto.createHash('sha256').update(CRX_PUBLIC_DER).digest().subarray(0, 16);

  function encodeVarint(num: number): Buffer {
    const out: number[] = [];
    let n = num >>> 0;
    while (n >= 0x80) {
      out.push((n & 0x7f) | 0x80);
      n >>>= 7;
    }
    out.push(n);
    return Buffer.from(out);
  }

  function encodeProtoBytesField(fieldNumber: number, value: Buffer): Buffer {
    const tag = encodeVarint((fieldNumber << 3) | 2);
    const len = encodeVarint(value.length);
    return Buffer.concat([tag, len, value]);
  }

  async function buildFlatExtensionZipBuffer(): Promise<Buffer> {
    const zip = new JSZip();
    const files = getExtensionFilesList();
    for (const file of files) {
      const absPath = path.join(EXTENSION_DIR, file.name);
      const buf = fs.readFileSync(absPath);
      zip.file(file.name, buf);
    }
    return zip.generateAsync({
      type: 'nodebuffer',
      compression: 'DEFLATE',
      compressionOptions: { level: 9 }
    });
  }

  function buildSignedCrx3Buffer(zipBuffer: Buffer): Buffer {
    const signedHeaderData = encodeProtoBytesField(1, CRX_ID_BYTES);
    const signedHeaderLen = Buffer.alloc(4);
    signedHeaderLen.writeUInt32LE(signedHeaderData.length, 0);

    const signedPayload = Buffer.concat([
      Buffer.from('CRX3 SignedData\x00', 'utf8'),
      signedHeaderLen,
      signedHeaderData,
      zipBuffer
    ]);

    const signature = crypto.sign('RSA-SHA256', signedPayload, CRX_RSA_PAIR.privateKey);
    const proof = Buffer.concat([
      encodeProtoBytesField(1, CRX_PUBLIC_DER),
      encodeProtoBytesField(2, signature)
    ]);

    const crxHeader = Buffer.concat([
      encodeProtoBytesField(2, proof),
      encodeProtoBytesField(10000, signedHeaderData)
    ]);

    const preamble = Buffer.alloc(12);
    preamble.write('Cr24', 0, 'utf8');
    preamble.writeUInt32LE(3, 4);
    preamble.writeUInt32LE(crxHeader.length, 8);

    return Buffer.concat([preamble, crxHeader, zipBuffer]);
  }

  app.get('/api/download-zip', async (_req, res) => {
    try {
      const zipBuffer = await buildFlatExtensionZipBuffer();
      res.setHeader('Content-Type', 'application/zip');
      res.setHeader('Content-Disposition', 'attachment; filename="Smart-Page-Translator-PRO.zip"');
      res.send(zipBuffer);
    } catch (err) {
      res.status(500).json({ ok: false, error: (err as Error).message });
    }
  });

  app.get('/api/download-crx', async (_req, res) => {
    try {
      const zipBuffer = await buildFlatExtensionZipBuffer();
      const crxBuffer = buildSignedCrx3Buffer(zipBuffer);
      res.setHeader('Content-Type', 'application/x-chrome-extension');
      res.setHeader('Content-Disposition', 'attachment; filename="Smart-Page-Translator-PRO.crx"');
      res.send(crxBuffer);
    } catch (err) {
      res.status(500).json({ ok: false, error: (err as Error).message });
    }
  });

  function applyStylePostProcessing(
    translatedText: string,
    style: string | undefined,
    targetLang: string
  ): string {
    if (!translatedText || !style || style === 'natural') return translatedText;
    let out = translatedText.trim();
    if (style === 'simple') {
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

  app.post('/api/translate', async (req, res) => {
    try {
      const {
        texts,
        sourceLang = 'auto',
        targetLang = 'ar',
        translationStyle = 'natural'
      } = req.body as {
        texts?: string[];
        sourceLang?: string;
        targetLang?: string;
        translationStyle?: string;
      };

      if (!Array.isArray(texts) || texts.length === 0) {
        res.status(400).json({ ok: false, error: 'قائمة النصوص مطلوبة' });
        return;
      }

      const limitedTexts = texts.slice(0, 20).map((t) => String(t ?? ''));
      if (limitedTexts.length === 1) {
        const single = await fetchGoogleTranslate(limitedTexts[0], sourceLang, targetLang);
        res.json({
          ok: true,
          translations: [applyStylePostProcessing(single.translatedText, translationStyle, targetLang)],
          detectedLang: single.detectedLang
        });
        return;
      }

      const joined = limitedTexts.join(BATCH_SEPARATOR);
      try {
        const batchRes = await fetchGoogleTranslate(joined, sourceLang, targetLang);
        const parts = batchRes.translatedText.split(/\s*⟪\s*SPT_9F2A\s*⟫\s*/);
        if (parts.length === limitedTexts.length) {
          res.json({
            ok: true,
            translations: parts.map((p) => applyStylePostProcessing(p, translationStyle, targetLang)),
            detectedLang: batchRes.detectedLang
          });
          return;
        }
      } catch {
        // المتابعة للترجمة الفردية كخطة بديلة
      }

      let detectedLang: string | null = null;
      const translations = await Promise.all(
        limitedTexts.map(async (item) => {
          if (!item.trim()) return item;
          const r = await fetchGoogleTranslate(item, sourceLang, targetLang);
          if (!detectedLang) detectedLang = r.detectedLang;
          return applyStylePostProcessing(r.translatedText, translationStyle, targetLang);
        })
      );

      res.json({ ok: true, translations, detectedLang });
    } catch (err) {
      res.status(502).json({
        ok: false,
        error: (err as Error).message || 'تعذر الاتصال بخدمة الترجمة'
      });
    }
  });

  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa'
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Smart Page Translator Workbench listening on http://localhost:${PORT}`);
  });
}

startServer();
