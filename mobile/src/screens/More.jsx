import { useEffect, useState } from 'react';
import {
  BadgeCheck, BellRing, ChevronRight, ExternalLink, FileSearch, FolderKanban, GraduationCap,
  LayoutDashboard, LogOut, ShieldAlert, Smartphone, Sparkles
} from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { useWhatsNew } from '../lib/whatsNew';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { useAppState } from '../lib/appState';
import { dashboardUrl } from '../lib/config';
import { getAppVersion, isNative, openExternal } from '../lib/native';
import { useUpdate } from '../components/UpdateGate';
import { BUNDLE_VERSION } from '../lib/liveUpdate';
import { PageHeader, Spinner } from '../components/ui';

// Everything else stays on the website; these open it in the browser.
const DASHBOARD_LINKS = [
  { path: '/student/job-readiness', label: 'Job readiness', text: 'Track your readiness criteria', icon: BadgeCheck },
  { path: '/student/applications?view=personal', label: 'Self applications', text: 'Jobs you applied to outside the portal', icon: FolderKanban },
  { path: '/student/ats-checker', label: 'Resume checker (ATS)', text: 'Check and improve your resume', icon: FileSearch },
  { path: '/scam-detector', label: 'Scam check', text: 'Check if a job offer is genuine', icon: ShieldAlert },
  { path: '/student/post-placement', label: 'Post placement', text: 'Documents and tracking after placement', icon: GraduationCap },
  { path: '/student', label: 'Full dashboard', text: 'Everything else on the website', icon: LayoutDashboard }
];

export default function More() {
  const { user, signOut } = useAuth();
  const navigate = useNavigate();
  const { unseenCount } = useWhatsNew();
  const { showToast } = useAppState();
  const { updateAvailable, latest, downloadUrl } = useUpdate();
  const [version, setVersion] = useState('');
  const [testing, setTesting] = useState(false);
  const [signingOut, setSigningOut] = useState(false);

  useEffect(() => { getAppVersion().then(setVersion); }, []);

  const testPush = async () => {
    setTesting(true);
    try {
      const res = await api.post('/notifications/test-push');
      if (!res.devices) {
        showToast({ tone: 'error', title: 'This phone is not registered yet', message: 'Allow notifications for the app, then open it again.' });
      } else {
        showToast({ title: 'Test sent', message: 'You should see a notification in a few seconds.' });
      }
    } catch (e) {
      showToast({ tone: 'error', title: 'Could not send a test', message: e.message });
    } finally {
      setTesting(false);
    }
  };

  const doSignOut = async () => {
    if (!window.confirm('Sign out of NG Placements? You will stop getting notifications on this phone.')) return;
    setSigningOut(true);
    await signOut();
  };

  return (
    <div>
      <PageHeader title="More" />
      <div className="space-y-4 px-4 pt-4">
        <button type="button" onClick={() => navigate('/whats-new')} className="card flex w-full items-center gap-3 p-3.5 text-left active:bg-gray-50">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-primary-600 text-white"><Sparkles className="h-[18px] w-[18px]" /></span>
          <span className="min-w-0 flex-1">
            <span className="block text-sm font-semibold text-gray-900">What's new</span>
            <span className="block truncate text-xs text-gray-500">New features and how they help you</span>
          </span>
          {unseenCount > 0 && (
            <span className="rounded-full bg-primary-600 px-2 py-0.5 text-[11px] font-bold text-white">{unseenCount} new</span>
          )}
          <ChevronRight className="h-4 w-4 text-gray-300" />
        </button>

        <section>
          <p className="mb-2 px-1 text-xs font-semibold uppercase tracking-wide text-gray-500">On the dashboard</p>
          <div className="card divide-y divide-gray-50 overflow-hidden">
            {DASHBOARD_LINKS.map(({ path, label, text, icon: Icon }) => (
              <button key={path} type="button" onClick={() => openExternal(dashboardUrl(path))} className="flex w-full items-center gap-3 p-3.5 text-left active:bg-gray-50">
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-primary-50 text-primary-600"><Icon className="h-[18px] w-[18px]" /></span>
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-semibold text-gray-900">{label}</span>
                  <span className="block truncate text-xs text-gray-500">{text}</span>
                </span>
                <ExternalLink className="h-4 w-4 text-gray-300" />
              </button>
            ))}
          </div>
          <p className="mt-2 px-1 text-xs text-gray-500">These open the website in your browser. Sign in there with the same Google account.</p>
        </section>

        <section>
          <p className="mb-2 px-1 text-xs font-semibold uppercase tracking-wide text-gray-500">App</p>
          <div className="card divide-y divide-gray-50 overflow-hidden">
            {isNative && (
              <button type="button" onClick={testPush} disabled={testing} className="flex w-full items-center gap-3 p-3.5 text-left active:bg-gray-50">
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-amber-50 text-amber-600">
                  {testing ? <Spinner className="h-4 w-4" /> : <BellRing className="h-[18px] w-[18px]" />}
                </span>
                <span className="flex-1 text-sm font-semibold">Send me a test notification</span>
                <ChevronRight className="h-4 w-4 text-gray-300" />
              </button>
            )}
            {updateAvailable && (
              <button type="button" onClick={() => openExternal(downloadUrl)} className="flex w-full items-center gap-3 p-3.5 text-left active:bg-gray-50">
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-primary-600 text-white"><Smartphone className="h-[18px] w-[18px]" /></span>
                <span className="flex-1 text-sm font-semibold">Download version {latest}</span>
                <ChevronRight className="h-4 w-4 text-gray-300" />
              </button>
            )}
            <button type="button" onClick={doSignOut} disabled={signingOut} className="flex w-full items-center gap-3 p-3.5 text-left text-red-600 active:bg-gray-50">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-red-50">
                {signingOut ? <Spinner className="h-4 w-4 text-red-600" /> : <LogOut className="h-[18px] w-[18px]" />}
              </span>
              <span className="flex-1 text-sm font-semibold">Sign out</span>
            </button>
          </div>
        </section>

        <p className="pb-4 text-center text-xs text-gray-400">
          Signed in as {user?.email}<br />NG Placements {version ? `v${version}` : ''}{BUNDLE_VERSION.includes('-live.') ? ` · update ${BUNDLE_VERSION.split('-live.')[1]}` : ''}
        </p>
      </div>
    </div>
  );
}
