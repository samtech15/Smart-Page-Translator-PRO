import React from 'react';
import { Languages } from 'lucide-react';

export const InstallGuide: React.FC = () => {
  return (
    <div className="space-y-8 max-w-4xl">
      <div>
        <h1 className="text-xl font-bold text-slate-900 dark:text-slate-100">
          دليل التثبيت والاختبار — الإصدار النهائي PRO (v3.0.0)
        </h1>
        <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
          خطوات تثبيت الإضافة في Google Chrome وBrave Browser، واختبار قائمة الفأرة اليمنى، الترجمة الشخصية لكل موقع، الصوت، OCR، وصفحات الإضافة المتكاملة.
        </p>
      </div>

      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-4">
        <h2 className="text-base font-bold">01. التثبيت المباشر في Chrome وBrave (بخطوة واحدة)</h2>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="rounded-lg border border-purple-200 dark:border-purple-900/50 bg-purple-50/50 dark:bg-purple-950/20 p-4 space-y-2">
            <h3 className="text-sm font-bold text-purple-700 dark:text-purple-300">
              الطريقة الأولى: حزمة ملف واحد (.CRX)
            </h3>
            <ol className="list-decimal pr-5 space-y-1.5 text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
              <li>
                اضغط على <strong>حزمة CRX جاهزة</strong> في الأعلى لتحميل ملف{' '}
                <code className="font-mono" dir="ltr">Smart-Page-Translator-PRO.crx</code>.
              </li>
              <li>
                افتح <code className="font-mono" dir="ltr">chrome://extensions</code> أو{' '}
                <code className="font-mono" dir="ltr">brave://extensions</code> وفعّل{' '}
                <strong>وضع مطوري البرامج (Developer mode)</strong>.
              </li>
              <li>
                اسحب ملف <code className="font-mono" dir="ltr">.crx</code> وأفلته مباشرة داخل صفحة الإضافات ليتم تثبيته كإضافة جاهزة فوراً.
              </li>
            </ol>
          </div>

          <div className="rounded-lg border border-blue-200 dark:border-blue-900/50 bg-blue-50/50 dark:bg-blue-950/20 p-4 space-y-2">
            <h3 className="text-sm font-bold text-blue-700 dark:text-blue-300">
              الطريقة الثانية: حزمة ZIP الجاهزة (مضمونة 100%)
            </h3>
            <ol className="list-decimal pr-5 space-y-1.5 text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
              <li>
                اضغط على <strong>تحميل الإضافة ZIP</strong> ثم فك الضغط عن{' '}
                <code className="font-mono" dir="ltr">Smart-Page-Translator-PRO.zip</code> إلى مجلد واحد (يحتوي على{' '}
                <code className="font-mono" dir="ltr">manifest.json</code> مباشرة في المستوى الأول دون أي مجلدات فرعية متداخلة).
              </li>
              <li>
                فعّل <strong>وضع مطوري البرامج</strong> في صفحة الإضافات ثم اختر{' '}
                <strong>تحميل إضافة غير محزمة (Load unpacked)</strong>.
              </li>
              <li>
                حدّد المجلد المستخرج مباشرة وستعمل الإضافة فوراً وتفتح شاشة الترحيب تلقائياً.
              </li>
            </ol>
          </div>
        </div>
      </section>

      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-4">
        <h2 className="text-base font-bold">02. اختبار ميزات PRO وقائمة الزر الأيمن</h2>
        <ul className="list-disc pr-5 space-y-2.5 text-sm text-slate-700 dark:text-slate-300 leading-relaxed">
          <li>
            <strong>الترجمة بزر الفأرة الأيمن (مع تحديد نص):</strong> ظلّل كلمة أو فقرة في أي موقع ثم اضغط بالزر الأيمن لاختيار{' '}
            <strong>🌐 ترجمة النص المحدد</strong> أو اللغة المباشرة أو القائمة الفرعية ذات 15 لغة؛ تظهر نافذة أنيقة بجانب التحديد تتضمن نسخ الترجمة، نسخ الأصل، النطق الصوتي عبر{' '}
            <code className="font-mono text-xs">SpeechSynthesis</code>، وتبديل اللغة فورياً.
          </li>
          <li>
            <strong>الترجمة بزر الفأرة الأيمن (دون تحديد):</strong> اضغط بالزر الأيمن في أي مكان بالصفحة لتجد خيارات ترجمة الصفحة بالكامل، الترجمة إلى العربية أو الإنجليزية، اختيار لغة أخرى، أو استعادة النص الأصلي.
          </li>
          <li>
            <strong>الترجمة الشخصية وتخصيص كل موقع:</strong> اختر الأسلوب (<strong>طبيعي</strong>، <strong>رسمي</strong>، أو <strong>بسيط</strong>)، وفعّل أو عطّل عرض النص الأصلي، واحفظ إعدادات مستقلة لكل موقع من نافذة الإضافة أو صفحة الخيارات{' '}
            <code className="font-mono text-xs">options.html</code>.
          </li>
          <li>
            <strong>الأيقونة العائمة والأوضاع الثلاثة وOCR:</strong> اسحب الأيقونة لتثبيت موقعها عبر الجلسات، بدّل بين استبدال/ثنائي/طبقة عائمة، واستخرج نصوص الصور عبر{' '}
            <code className="font-mono text-xs">TextDetector</code> أو مزود OCR المخصص.
          </li>
        </ul>
      </section>

      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-4">
        <h2 className="text-base font-bold">03. صفحات الإضافة المستقلة والحماية</h2>
        <ul className="list-disc pr-5 space-y-2 text-sm text-slate-700 dark:text-slate-300 leading-relaxed">
          <li>
            تضم الحزمة صفحة الإعدادات الكاملة (<code className="font-mono text-xs">options.html</code>) لإدارة قواعد المواقع المستقلة، وصفحة معلومات الإضافة والمطور (<code className="font-mono text-xs">about.html</code>)، وشاشة الترحيب (<code className="font-mono text-xs">welcome.html</code>).
          </li>
          <li>
            تُبنى قوائم السياق (<code className="font-mono text-xs">chrome.contextMenus</code>) مرة واحدة دون تكرار وتُحدّث تلقائياً عند تغيير اللغة المفضلة، كما تحترم الصفحات المحمية (<code className="font-mono text-xs">chrome://</code>، <code className="font-mono text-xs">brave://</code>، ومتجر Chrome) دون تعطيل قائمة المتصفح الأصلية.
          </li>
        </ul>
      </section>

      {/* بطاقة حول المطور */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 flex flex-col sm:flex-row items-center justify-between gap-6">
        <div className="flex items-center gap-4">
          <div className="w-14 h-14 rounded-2xl bg-gradient-to-br from-blue-600 to-purple-600 text-white grid place-items-center shrink-0 shadow-lg">
            <Languages className="w-7 h-7" />
          </div>
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <strong className="text-base text-slate-900 dark:text-white" dir="ltr">
                Smart Page Translator PRO
              </strong>
              <span className="text-xs font-mono text-slate-500 dark:text-slate-400">v3.0.0</span>
            </div>
            <p dir="ltr" className="text-xs text-slate-600 dark:text-slate-400">
              Smart translation experience for every webpage.
            </p>
            <p dir="ltr" className="text-xs text-slate-500 dark:text-slate-400">
              Designed &amp; Developed by SamABDENNOUR.
            </p>
          </div>
        </div>

        <div className="text-center sm:text-left space-y-1 shrink-0">
          <div
            dir="ltr"
            className="font-serif text-lg font-bold tracking-wide bg-gradient-to-r from-blue-600 to-purple-600 dark:from-blue-400 dark:to-purple-400 bg-clip-text text-transparent transition-all hover:drop-shadow-[0_0_12px_rgba(139,92,246,0.5)]"
          >
            ✦ 𝑺𝒂𝒎𝑨𝑩𝑫𝑬𝑵𝑵𝑶𝑼𝑹 ✦
          </div>
          <div dir="ltr" className="text-[11px] text-slate-500 dark:text-slate-400">
            Crafted with Passion by SamABDENNOUR
          </div>
        </div>
      </section>
    </div>
  );
};
