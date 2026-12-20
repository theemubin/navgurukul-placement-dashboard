import { ExternalLink, LogOut } from 'lucide-react';
import { useAuth } from '../lib/auth';
import { dashboardUrl } from '../lib/config';
import { openExternal } from '../lib/native';

export default function NotStudent() {
  const { user, signOut } = useAuth();
  return (
    <div className="flex h-full flex-col items-center justify-center gap-4 p-8 pt-safe text-center">
      <h1 className="text-xl font-bold">This app is for students</h1>
      <p className="text-sm text-gray-600">
        You are signed in as {user?.email} ({String(user?.role || '').replace('_', ' ')}).
        Please use the placement dashboard on the website.
      </p>
      <button type="button" className="btn-primary w-full" onClick={() => openExternal(dashboardUrl('/'))}>
        <ExternalLink className="h-4 w-4" /> Open dashboard
      </button>
      <button type="button" className="btn-secondary w-full" onClick={signOut}>
        <LogOut className="h-4 w-4" /> Sign out
      </button>
    </div>
  );
}
