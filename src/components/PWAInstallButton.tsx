import { useState } from 'react';
import {
  Download,
  MapPin,
  MoreVertical,
  Share,
  ShieldCheck,
  Smartphone,
  X,
} from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';
import { getCurrentBranchLocation, type GeoFix } from '../utils/location';

export function PWAInstallButton() {
  const {
    isInstallable,
    isInstalled,
    isIOS,
    isAndroid,
    isChrome,
    isSafari,
    install,
  } = usePWAInstall();

  const [guideOpen, setGuideOpen] = useState(false);
  const [testingGeo, setTestingGeo] = useState(false);
  const [geoResult, setGeoResult] = useState<{
    ok: boolean;
    message: string;
    fix?: GeoFix;
  } | null>(null);

  const handleOpenGuide = () => {
    setGuideOpen(true);
  };

  const handleTestGeo = async () => {
    setTestingGeo(true);
    setGeoResult(null);
    try {
      const fix = await getCurrentBranchLocation();
      setGeoResult({
        ok: true,
        message: `تم تحديد الموقع بنجاح (دقة التقريب: ${fix.accuracyMeters} متر).`,
        fix,
      });
    } catch (err) {
      setGeoResult({
        ok: false,
        message:
          err instanceof Error
            ? err.message
            : 'تعذر قراءة الموقع الجغرافي (GPS).',
      });
    } finally {
      setTestingGeo(false);
    }
  };

  const buttonLabel = isInstalled
    ? 'تطبيق مثبّت'
    : isInstallable
      ? 'تثبيت التطبيق'
      : isIOS
        ? 'تثبيت على الآيفون'
        : isAndroid
          ? 'تثبيت على الأندرويد'
          : 'تثبيت / فحص الجوال';

  return (
    <>
      <div className="flex items-center gap-1.5 shrink-0">
        {!isInstalled && isInstallable ? (
          <button
            type="button"
            onClick={() => void install()}
            className="inline-flex items-center gap-1.5 min-h-[38px] px-3 py-1.5 bg-[#3b82f6] hover:bg-[#2563eb] text-white text-xs font-semibold rounded-[2px] transition-colors whitespace-nowrap shrink-0"
          >
            <Download className="w-3.5 h-3.5 shrink-0" />
            <span>تثبيت التطبيق</span>
          </button>
        ) : !isInstalled ? (
          <button
            type="button"
            onClick={handleOpenGuide}
            className="inline-flex items-center gap-1.5 min-h-[38px] px-3 py-1.5 bg-slate-100 hover:bg-slate-200 dark:bg-[#1e1e24] dark:hover:bg-[#272730] text-slate-800 dark:text-[#edeff2] border border-slate-200 dark:border-[#edeff2]/[0.08] text-xs font-semibold rounded-[2px] transition-colors whitespace-nowrap shrink-0"
          >
            <Smartphone className="w-3.5 h-3.5 shrink-0 text-[#2563eb] dark:text-[#3b82f6]" />
            <span>{buttonLabel}</span>
          </button>
        ) : null}

        {!isInstalled && isInstallable && (
          <button
            type="button"
            onClick={handleOpenGuide}
            title="فحص HTTPS وجاهزية الأندرويد والآيفون"
            aria-label="فحص HTTPS وجاهزية الجوال"
            className="inline-flex items-center justify-center min-h-[38px] min-w-[38px] p-2 bg-slate-100 hover:bg-slate-200 dark:bg-[#1e1e24] dark:hover:bg-[#272730] text-slate-800 dark:text-[#edeff2] border border-slate-200 dark:border-[#edeff2]/[0.08] rounded-[2px] transition-colors shrink-0"
          >
            <ShieldCheck className="w-4 h-4 text-[#2563eb] dark:text-[#3b82f6]" />
          </button>
        )}
      </div>

      {guideOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 dark:bg-black/75 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="pwa-readiness-title"
        >
          <div className="w-full max-w-lg max-h-[90vh] overflow-y-auto bg-white dark:bg-[#16161a] text-slate-900 dark:text-[#edeff2] border border-slate-200 dark:border-[#edeff2]/[0.12] rounded-[4px] p-5 sm:p-6 space-y-4">
            <div className="flex items-center justify-between gap-2 pb-3 border-b border-slate-200 dark:border-[#edeff2]/[0.08]">
              <div className="flex items-center gap-2">
                <Smartphone className="w-5 h-5 text-[#2563eb] dark:text-[#3b82f6]" />
                <h3 id="pwa-readiness-title" className="text-base font-bold text-slate-900 dark:text-[#edeff2]">
                  التثبيت على الجوال (Android / iPhone)
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setGuideOpen(false)}
                aria-label="إغلاق"
                className="p-1.5 text-slate-400 hover:text-slate-700 dark:text-[#edeff2]/50 dark:hover:text-[#edeff2] rounded-[2px]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Android / Chrome Section */}
            <div className="rounded-[4px] border border-slate-200 dark:border-[#edeff2]/[0.08] bg-slate-50 dark:bg-[#1e1e24] p-4 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <h4 className="text-sm font-bold text-slate-900 dark:text-[#edeff2]">
                  1. التثبيت على Android (متصفح Chrome)
                </h4>
                {isAndroid && isChrome && (
                  <span className="text-[11px] font-bold text-[#2563eb] dark:text-[#3b82f6]">جهازك الحالي</span>
                )}
              </div>

              {isInstallable ? (
                <button
                  type="button"
                  onClick={() => void install()}
                  className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 bg-[#3b82f6] hover:bg-[#2563eb] text-white text-xs font-bold rounded-[2px] transition-colors"
                >
                  <Download className="w-4 h-4" />
                  <span>اضغط هنا لتثبيت التطبيق مباشرة عبر Chrome</span>
                </button>
              ) : (
                <ol className="space-y-1.5 text-xs text-slate-600 dark:text-[#edeff2]/75 list-decimal list-inside leading-relaxed">
                  <li>
                    افتح الموقع في <strong>Google Chrome</strong> عبر رابط <strong>HTTPS</strong>.
                  </li>
                  <li>
                    اضغط على قائمة Chrome{' '}
                    <MoreVertical className="inline w-3.5 h-3.5 text-[#2563eb] dark:text-[#3b82f6]" /> أعلى الشاشة.
                  </li>
                  <li>
                    اختر <strong>تثبيت التطبيق (Install app)</strong> أو{' '}
                    <strong>الإضافة إلى الشاشة الرئيسية</strong>.
                  </li>
                </ol>
              )}
            </div>

            {/* iOS / Safari Section */}
            <div className="rounded-[4px] border border-slate-200 dark:border-[#edeff2]/[0.08] bg-slate-50 dark:bg-[#1e1e24] p-4 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <h4 className="text-sm font-bold text-slate-900 dark:text-[#edeff2]">
                  2. الإضافة للشاشة الرئيسية على iPhone (Safari)
                </h4>
                {isIOS && (
                  <span className="text-[11px] font-bold text-[#2563eb] dark:text-[#3b82f6]">
                    {isSafari ? 'Safari نشط' : 'افتحه في Safari'}
                  </span>
                )}
              </div>
              <ol className="space-y-1.5 text-xs text-slate-600 dark:text-[#edeff2]/75 list-decimal list-inside leading-relaxed">
                <li>
                  افتح الرابط في متصفح <strong>Safari</strong> (وليس داخل متصفح داخلي).
                </li>
                <li>
                  اضغط على زر <strong>المشاركة</strong>{' '}
                  <Share className="inline w-3.5 h-3.5 text-[#2563eb] dark:text-[#3b82f6] mx-0.5" /> في الشريط السفلي.
                </li>
                <li>
                  اختر <strong>إضافة إلى الشاشة الرئيسية (Add to Home Screen)</strong> ثم{' '}
                  <strong>إضافة</strong>.
                </li>
              </ol>
            </div>

            {/* GPS Test Section */}
            <div className="rounded-[4px] border border-slate-200 dark:border-[#edeff2]/[0.08] bg-slate-50 dark:bg-[#1e1e24] p-4 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-bold text-slate-900 dark:text-[#edeff2]">
                  3. اختبار صلاحية الموقع الجغرافي (GPS) على الجوال
                </span>
                <button
                  type="button"
                  disabled={testingGeo}
                  onClick={() => void handleTestGeo()}
                  className="inline-flex items-center gap-1.5 min-h-[38px] px-3 py-1.5 bg-[#3b82f6] hover:bg-[#2563eb] disabled:opacity-50 text-white text-xs font-semibold rounded-[2px]"
                >
                  <MapPin className="w-3.5 h-3.5" />
                  <span>{testingGeo ? 'جاري الفحص...' : 'اختبار GPS الآن'}</span>
                </button>
              </div>
              {geoResult && (
                <div
                  className={`p-2.5 rounded-[2px] text-xs font-semibold ${
                    geoResult.ok
                      ? 'bg-emerald-50 text-emerald-700 border border-emerald-200 dark:bg-[#10b981]/10 dark:text-[#10b981] dark:border-[#10b981]/30'
                      : 'bg-red-50 text-red-700 border border-red-200 dark:bg-red-500/10 dark:text-red-300 dark:border-red-500/30'
                  }`}
                >
                  <div>{geoResult.message}</div>
                  {geoResult.fix && (
                    <div className="font-mono text-[11px] mt-1 opacity-80" dir="ltr">
                      {geoResult.fix.lat.toFixed(6)}, {geoResult.fix.lng.toFixed(6)} (±{geoResult.fix.accuracyMeters}m)
                    </div>
                  )}
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={() => setGuideOpen(false)}
              className="w-full min-h-[44px] py-2.5 bg-transparent border border-[#2563eb] dark:border-[#3b82f6] text-[#2563eb] dark:text-[#3b82f6] hover:bg-[#3b82f6]/10 text-xs font-semibold rounded-[2px] transition-colors"
            >
              إغلاق
            </button>
          </div>
        </div>
      )}
    </>
  );
}
