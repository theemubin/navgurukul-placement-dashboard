import { Capacitor } from '@capacitor/core';

export const isNative = Capacitor.isNativePlatform();

// Opens a link outside the app (Chrome custom tab on Android, new tab on the web).
export const openExternal = async (url) => {
  if (!url) return;
  if (isNative) {
    const { Browser } = await import('@capacitor/browser');
    await Browser.open({ url });
  } else {
    window.open(url, '_blank', 'noopener,noreferrer');
  }
};

export const getAppVersion = async () => {
  if (!isNative) return import.meta.env.VITE_APP_VERSION || '0.0.0-web';
  const { App } = await import('@capacitor/app');
  const info = await App.getInfo();
  return info.version;
};

// "1.2.10" > "1.2.9"
export const compareVersions = (a = '0', b = '0') => {
  const pa = String(a).split(/[.-]/).map((n) => parseInt(n, 10) || 0);
  const pb = String(b).split(/[.-]/).map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const diff = (pa[i] || 0) - (pb[i] || 0);
    if (diff) return diff > 0 ? 1 : -1;
  }
  return 0;
};
