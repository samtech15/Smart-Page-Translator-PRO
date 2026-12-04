import { useEffect, useState } from 'react';
import { Download, Package } from 'lucide-react';
import { LiveSimulator } from './components/LiveSimulator';
import { CodeExplorer } from './components/CodeExplorer';
import { InstallGuide } from './components/InstallGuide';

type ActiveTab = 'simulator' | 'files' | 'guide';

export default function App() {
  const [activeTab, setActiveTab] = useState<ActiveTab>('simulator');
  const [isDark, setIsDark] = useState(false);

  useEffect(() => {
    const prefersDark = window.matchMedia?.('(prefers-color-scheme: dark)').matches;
    if (prefersDark) {
      setIsDark(true);
      document.documentElement.classList.add('dark');
    }
  }, []);

  const handleToggleTheme = () => {
    setIsDark((prev) => {
      const next = !prev;
      document.documentElement.classList.toggle('dark', next);
      return next;
    });
  };

  const handleDownloadZip = () => {
    window.location.href = '/api/download-zip';
  };

  const handleDownloadCrx = () => {
    window.location.href = '/api/download-crx';
  };

  return (
    <div dir="rtl" className="min-h-screen flex flex-col bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100">
      {/* شريط علوي بثلاث مناطق محددة بدقة */}
      <header className="sticky top-0 z-30 border-b border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-slate-900/95 backdrop-blur">
        <div className="max-w-7xl mx-auto px-6 h-16 flex items-center justify-between gap-8">
          <a
            href="#top"
            onClick={(e) => {
              e.preventDefault();
              setActiveTab('simulator');
            }}
            className="text-base font-bold tracking-tight text-slate-900 dark:text-white whitespace-nowrap shrink-0"
          >
            Smart Page Translator PRO
          </a>

          <nav className="flex items-center gap-6 text-sm font-medium">
            <button
              type="button"
              onClick={() => setActiveTab('simulator')}
              className={`py-1 whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                activeTab === 'simulator'
                  ? 'text-blue-600 dark:text-blue-400 font-semibold border-b-2 border-blue-600 dark:border-blue-400'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              المحاكاة الحية
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('files')}
              className={`py-1 whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                activeTab === 'files'
                  ? 'text-blue-600 dark:text-blue-400 font-semibold border-b-2 border-blue-600 dark:border-blue-400'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              ملفات الإضافة
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('guide')}
              className={`py-1 whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                activeTab === 'guide'
                  ? 'text-blue-600 dark:text-blue-400 font-semibold border-b-2 border-blue-600 dark:border-blue-400'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              دليل التثبيت
            </button>
          </nav>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleDownloadCrx}
              title="حزمة إكستنشن جاهزة بصيغة CRX للسحب والإفلات المباشر"
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-700 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Package className="w-3.5 h-3.5 text-purple-600 dark:text-purple-400" />
              حزمة CRX جاهزة
            </button>
            <button
              type="button"
              onClick={handleDownloadZip}
              title="حزمة جاهزة بمجلد واحد مباشر يحتوي على manifest.json في المستوى الأول"
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              تحميل الإضافة ZIP
            </button>
          </div>
        </div>
      </header>

      <main className="flex-1 max-w-7xl w-full mx-auto px-6 py-8">
        {activeTab === 'simulator' && (
          <LiveSimulator isDark={isDark} onToggleTheme={handleToggleTheme} />
        )}
        {activeTab === 'files' && <CodeExplorer />}
        {activeTab === 'guide' && <InstallGuide />}
      </main>

      <footer className="border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
        <div className="max-w-7xl mx-auto px-6 py-4 flex flex-wrap items-center justify-between gap-4 text-xs text-slate-500 dark:text-slate-400">
          <span dir="ltr">Smart Page Translator PRO · v3.0.0 · Chrome &amp; Brave MV3</span>
          <div className="flex items-center gap-3" dir="ltr">
            <span className="font-serif text-sm font-semibold tracking-wide bg-gradient-to-r from-blue-600 to-purple-600 dark:from-blue-400 dark:to-purple-400 bg-clip-text text-transparent transition-all hover:drop-shadow-[0_0_10px_rgba(139,92,246,0.45)]">
              ✦ 𝑺𝒂𝒎𝑨𝑩𝑫𝑬𝑵𝑵𝑶𝑼𝑹 ✦
            </span>
            <span aria-hidden="true">·</span>
            <span>Crafted with Passion by SamABDENNOUR</span>
          </div>
        </div>
      </footer>
    </div>
  );
}
