import { useState } from 'react';
import { Download, Share, Smartphone, X } from 'lucide-react';
import { usePWAInstall } from '../lib/usePWAInstall';
import { sfx } from '../lib/db';

interface InstallAppButtonProps {
  variant?: 'hero' | 'compact' | 'auth';
  label?: string;
  onToast?: (msg: string, type?: 'info' | 'success' | 'error') => void;
}

export function InstallAppButton({
  variant = 'hero',
  label = 'تحميل التطبيق',
  onToast,
}: InstallAppButtonProps) {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);

  // Hide once already running as an installed app
  if (isInstalled) return null;

  const handleClick = async () => {
    sfx.click();
    if (isInstallable) {
      const ok = await install();
      if (ok) {
        onToast?.('تم تثبيت تطبيق عراق بيت بنجاح', 'success');
      }
      return;
    }
    setShowGuide(true);
  };

  const buttonClass =
    variant === 'compact'
      ? 'px-2.5 py-1.5 rounded-xl bg-sky-500/15 hover:bg-sky-500/25 border border-sky-400/35 text-sky-200 font-black text-xs inline-flex items-center gap-1.5 shrink-0 transition-colors'
      : variant === 'auth'
        ? 'w-full py-2.5 px-4 rounded-xl bg-sky-500/15 hover:bg-sky-500/25 border border-sky-400/35 text-sky-200 font-black text-xs inline-flex items-center justify-center gap-2 transition-colors'
        : 'px-4 py-2.5 rounded-xl bg-sky-500 hover:bg-sky-400 text-navy-950 font-black text-xs sm:text-sm inline-flex items-center justify-center gap-1.5 transition-colors';

  return (
    <>
      <button type="button" onClick={() => void handleClick()} className={buttonClass}>
        <Download className="w-4 h-4 shrink-0" />
        <span>{label}</span>
      </button>

      {showGuide && (
        <div
          className="fixed inset-0 z-[110] bg-black/75 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          onClick={() => setShowGuide(false)}
        >
          <div
            className="surface-panel w-full max-w-sm rounded-2xl p-5 space-y-4 text-right"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-2">
              <h3 className="font-black text-base text-white flex items-center gap-2">
                <Smartphone className="w-4 h-4 text-sky-300" />
                <span>تثبيت تطبيق عراق بيت</span>
              </h3>
              <button
                type="button"
                onClick={() => setShowGuide(false)}
                className="text-slate-300 hover:text-white p-1"
                aria-label="إغلاق"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {isIOS ? (
              <ol className="space-y-2.5 text-xs text-slate-200 leading-relaxed bg-navy-950/90 rounded-xl p-4 border border-white/10">
                <li className="flex items-start gap-2">
                  <span className="font-black text-sky-300 shrink-0">1.</span>
                  <span className="inline-flex items-center gap-1 flex-wrap">
                    افتح الموقع في متصفح <strong>Safari</strong> ثم اضغط زر المشاركة{' '}
                    <Share className="w-3.5 h-3.5 text-sky-300 inline" />
                  </span>
                </li>
                <li className="flex items-start gap-2">
                  <span className="font-black text-sky-300 shrink-0">2.</span>
                  <span>
                    اختر <strong>إضافة إلى الشاشة الرئيسية (Add to Home Screen)</strong>.
                  </span>
                </li>
                <li className="flex items-start gap-2">
                  <span className="font-black text-sky-300 shrink-0">3.</span>
                  <span>اضغط <strong>إضافة</strong> وسيظهر التطبيق على شاشة هاتفك فوراً.</span>
                </li>
              </ol>
            ) : (
              <ol className="space-y-2.5 text-xs text-slate-200 leading-relaxed bg-navy-950/90 rounded-xl p-4 border border-white/10">
                <li className="flex items-start gap-2">
                  <span className="font-black text-sky-300 shrink-0">1.</span>
                  <span>
                    اضغط قائمة المتصفح (<strong>⋮</strong>) في أعلى الشاشة داخل Google Chrome أو Edge.
                  </span>
                </li>
                <li className="flex items-start gap-2">
                  <span className="font-black text-sky-300 shrink-0">2.</span>
                  <span>
                    اختر <strong>تثبيت التطبيق (Install App)</strong> أو{' '}
                    <strong>إضافة إلى الشاشة الرئيسية</strong>.
                  </span>
                </li>
                <li className="flex items-start gap-2">
                  <span className="font-black text-sky-300 shrink-0">3.</span>
                  <span>سيعمل التطبيق بملء الشاشة وبأيقونة عراق بيت على جهازك.</span>
                </li>
              </ol>
            )}

            <button
              type="button"
              onClick={() => setShowGuide(false)}
              className="w-full py-2.5 rounded-xl bg-sky-400 hover:bg-sky-300 text-navy-950 font-black text-xs"
            >
              فهمت / إغلاق
            </button>
          </div>
        </div>
      )}
    </>
  );
}
