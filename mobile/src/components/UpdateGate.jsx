import { createContext, useContext, useEffect, useState } from 'react';
import { Download } from 'lucide-react';
import { getConfig, loadConfig } from '../lib/config';
import { compareVersions, getAppVersion, isNative, openExternal } from '../lib/native';

const UpdateContext = createContext({ updateAvailable: false });

// APKs installed outside the Play Store don't update themselves: the backend
// says which version is newest and which is the oldest that still works
// (LATEST_VERSION and MIN_VERSION in backend/constants/mobileApp.js).
export default function UpdateGate({ children }) {
  const [state, setState] = useState({ updateAvailable: false, required: false, version: null, latest: null, downloadUrl: null });

  useEffect(() => {
    (async () => {
      const cfg = await loadConfig().catch(() => getConfig());
      const version = await getAppVersion();
      const latest = cfg?.latestVersion;
      const min = cfg?.minVersion;
      setState({
        version,
        latest,
        downloadUrl: cfg?.downloadUrl || null,
        updateAvailable: Boolean(isNative && latest && cfg?.downloadUrl && compareVersions(version, latest) < 0),
        required: Boolean(isNative && min && cfg?.downloadUrl && compareVersions(version, min) < 0)
      });
    })();
  }, []);

  if (state.required) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-4 p-8 pt-safe text-center">
        <div className="flex h-16 w-16 items-center justify-center rounded-2xl bg-primary-50">
          <Download className="h-8 w-8 text-primary-600" />
        </div>
        <h1 className="text-xl font-bold">Please update the app</h1>
        <p className="text-sm text-gray-600">
          This version ({state.version}) is no longer supported. Download version {state.latest} and install it over this one.
          Your login and data stay the same.
        </p>
        <button type="button" className="btn-primary w-full" onClick={() => openExternal(state.downloadUrl)}>
          <Download className="h-4 w-4" /> Download update
        </button>
      </div>
    );
  }

  return <UpdateContext.Provider value={state}>{children}</UpdateContext.Provider>;
}

export const useUpdate = () => useContext(UpdateContext);

export const UpdateBanner = () => {
  const { updateAvailable, latest, downloadUrl } = useUpdate();
  if (!updateAvailable) return null;
  return (
    <button
      type="button"
      onClick={() => openExternal(downloadUrl)}
      className="mb-4 flex w-full items-center gap-3 rounded-2xl bg-primary-600 px-4 py-3 text-left text-white shadow-sm"
    >
      <Download className="h-5 w-5 shrink-0" />
      <span className="text-sm"><b>Update available</b> · Version {latest}. Tap to download.</span>
    </button>
  );
};
