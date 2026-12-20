import { Link } from 'react-router-dom';
import { ExternalLink, FileText } from 'lucide-react';
import { API_BASE } from '../lib/api';
import { openExternal } from '../lib/native';

export const absoluteUrl = (url) => (!url ? '' : /^https?:/i.test(url) ? url : `${API_BASE}${url.startsWith('/') ? '' : '/'}${url}`);

// Choose which of the student's resumes to send. Resumes are added on the Profile tab.
export default function ResumePicker({ resumes, value, onChange, onGoToProfile }) {
  if (!resumes.length) {
    return (
      <div className="rounded-2xl border border-dashed border-red-200 bg-red-50 p-3.5 text-sm text-red-700">
        <p className="font-semibold">You have no resume yet.</p>
        <p className="mt-0.5 text-xs">Add one on your Profile tab, then come back.</p>
        <Link to="/profile" onClick={onGoToProfile} className="mt-2 inline-block text-xs font-bold text-primary-700">Go to Profile</Link>
      </div>
    );
  }
  return (
    <div className="space-y-2">
      {resumes.map((r) => (
        <label key={r.url} className={`flex items-center gap-3 rounded-2xl border p-3 ${value === r.url ? 'border-primary-500 bg-primary-50/60' : 'border-gray-200'}`}>
          <input type="radio" name="resume" className="h-4 w-4 accent-primary-600" checked={value === r.url} onChange={() => onChange(r.url)} />
          <FileText className="h-4 w-4 shrink-0 text-gray-400" />
          <span className="min-w-0 flex-1">
            <span className="block truncate text-sm font-semibold">{r.name}</span>
            {r.isPrimary && <span className="text-[11px] font-bold uppercase text-primary-700">Main resume</span>}
          </span>
          <button type="button" className="p-1 text-gray-400" aria-label={`Open ${r.name}`} onClick={(e) => { e.preventDefault(); openExternal(absoluteUrl(r.url)); }}>
            <ExternalLink className="h-4 w-4" />
          </button>
        </label>
      ))}
    </div>
  );
}
