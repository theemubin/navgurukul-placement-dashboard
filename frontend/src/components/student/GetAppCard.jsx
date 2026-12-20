import { useState } from 'react';
import { Download, Smartphone, X } from 'lucide-react';
import useAppDownload from '../../hooks/useAppDownload';

const DISMISS_KEY = 'getApp:dismissed';

// Student dashboard card with the Android app download link. Hidden until a release exists.
export default function GetAppCard() {
  const url = useAppDownload();
  const [dismissed, setDismissed] = useState(() => {
    try { return localStorage.getItem(DISMISS_KEY) === '1'; } catch { return false; }
  });
  if (!url || dismissed) return null;

  const dismiss = () => {
    try { localStorage.setItem(DISMISS_KEY, '1'); } catch { /* private mode */ }
    setDismissed(true);
  };

  return (
    <div className="relative flex flex-col gap-3 rounded-2xl border border-primary-100 bg-primary-50 p-4 sm:p-5 sm:flex-row sm:items-center">
      <button
        type="button"
        onClick={dismiss}
        className="absolute right-3 top-3 rounded-lg p-1 text-primary-400 hover:bg-primary-100 hover:text-primary-700"
        aria-label="Hide this"
        title="Hide (the link stays in your profile menu)"
      >
        <X className="h-4 w-4" />
      </button>
      <div className="flex min-w-0 flex-1 items-start gap-3 pr-6">
      <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-primary-600 text-white">
        <Smartphone className="h-5 w-5" />
      </div>
      <div className="min-w-0 flex-1">
        <p className="font-bold text-gray-900">Get the NG Placements app on your Android phone</p>
        <p className="mt-0.5 text-sm text-gray-600">
          Job alerts on your phone. Apply and track your applications on the go.
        </p>
        <p className="mt-1 text-xs text-gray-500">
          Open this page on your phone and tap Download. Then open the file. If your phone asks, allow installing apps from your browser.
        </p>
      </div>
      </div>
      <a href={url} className="btn btn-primary flex shrink-0 items-center justify-center gap-2" rel="noopener noreferrer">
        <Download className="h-4 w-4" /> Download the app
      </a>
    </div>
  );
}
