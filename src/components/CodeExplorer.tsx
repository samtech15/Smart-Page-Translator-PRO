import React, { useEffect, useState } from 'react';
import { Check, Copy, FileCode2, Image as ImageIcon } from 'lucide-react';
import { ExtensionFileItem } from '../types/extension';

export const CodeExplorer: React.FC = () => {
  const [files, setFiles] = useState<ExtensionFileItem[]>([]);
  const [selectedPath, setSelectedPath] = useState<string>('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [copiedPath, setCopiedPath] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    fetch('/api/extension-files')
      .then((res) => res.json())
      .then((data: { ok: boolean; files?: ExtensionFileItem[]; error?: string }) => {
        if (!active) return;
        if (!data.ok || !data.files) {
          throw new Error(data.error || 'تعذر تحميل ملفات الإضافة');
        }
        setFiles(data.files);
        if (data.files.length > 0) {
          setSelectedPath(data.files[0].path);
        }
      })
      .catch((err) => {
        if (active) setError((err as Error).message);
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, []);

  const selectedFile = files.find((f) => f.path === selectedPath) || files[0] || null;

  const handleCopy = async (file: ExtensionFileItem) => {
    if (file.isBinary) return;
    await navigator.clipboard.writeText(file.content);
    setCopiedPath(file.path);
    setTimeout(() => setCopiedPath(null), 2000);
  };

  if (loading) {
    return (
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-8 text-center text-sm text-slate-500">
        جارٍ تحميل ملفات الإضافة...
      </div>
    );
  }

  if (error) {
    return (
      <div className="rounded-xl border border-red-200 dark:border-red-900/50 bg-red-50 dark:bg-red-950/30 p-6 text-sm text-red-700 dark:text-red-300">
        {error}
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-bold text-slate-900 dark:text-slate-100">
          ملفات حزمة الإضافة (Smart-Page-Translator)
        </h1>
        <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
          جميع ملفات الإضافة الكاملة متوافقة مع Manifest V3 وجاهزة للنسخ أو التحميل الفوري بصيغة ZIP.
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <nav
          aria-label="قائمة ملفات الإضافة"
          className="lg:col-span-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 divide-y divide-slate-200 dark:divide-slate-800 overflow-hidden"
        >
          {files.map((file) => {
            const isActive = selectedFile?.path === file.path;
            return (
              <button
                key={file.path}
                type="button"
                onClick={() => setSelectedPath(file.path)}
                className={`w-full flex items-center justify-between gap-3 px-4 py-3 text-right transition-colors cursor-pointer ${
                  isActive
                    ? 'bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300'
                    : 'text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800/60'
                }`}
              >
                <span className="flex items-center gap-2.5 min-w-0">
                  {file.isBinary ? (
                    <ImageIcon className="w-4 h-4 shrink-0" />
                  ) : (
                    <FileCode2 className="w-4 h-4 shrink-0" />
                  )}
                  <span className="font-mono text-xs truncate" dir="ltr">
                    {file.name}
                  </span>
                </span>
                <span className="font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400 shrink-0">
                  {(file.sizeBytes / 1024).toFixed(1)} KB
                </span>
              </button>
            );
          })}
        </nav>

        <div className="lg:col-span-8 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
          {selectedFile && (
            <>
              <div className="flex items-center justify-between gap-4 px-4 py-3 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/50">
                <span className="font-mono text-xs font-medium text-slate-800 dark:text-slate-200" dir="ltr">
                  {selectedFile.path}
                </span>
                {!selectedFile.isBinary && (
                  <button
                    type="button"
                    onClick={() => handleCopy(selectedFile)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer whitespace-nowrap shrink-0"
                  >
                    {copiedPath === selectedFile.path ? (
                      <>
                        <Check className="w-3.5 h-3.5 text-emerald-600" />
                        تم النسخ
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5" />
                        نسخ الكود
                      </>
                    )}
                  </button>
                )}
              </div>

              {selectedFile.isBinary ? (
                <div className="p-10 flex flex-col items-center justify-center gap-4">
                  <img
                    src={selectedFile.content}
                    alt={selectedFile.name}
                    className="w-24 h-24 rounded-xl border border-slate-200 dark:border-slate-700 object-contain bg-slate-50 dark:bg-slate-800 p-2"
                  />
                  <span className="font-mono text-xs text-slate-500 dark:text-slate-400">
                    {selectedFile.name} · {(selectedFile.sizeBytes / 1024).toFixed(2)} KB
                  </span>
                </div>
              ) : (
                <pre
                  dir="ltr"
                  className="p-4 text-left text-xs font-mono leading-relaxed text-slate-800 dark:text-slate-200 overflow-x-auto max-h-[620px] overflow-y-auto bg-slate-50/40 dark:bg-slate-950/40"
                >
                  <code>{selectedFile.content}</code>
                </pre>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
};
