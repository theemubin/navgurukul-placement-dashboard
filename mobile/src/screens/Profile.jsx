import { useEffect, useMemo, useRef, useState } from 'react';
import { Camera, CheckCircle2, ExternalLink, FileText, Info, Send } from 'lucide-react';
import { API_BASE, api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { useAppState } from '../lib/appState';
import { dashboardUrl } from '../lib/config';
import { openExternal } from '../lib/native';
import { Avatar, PageHeader, RefreshButton, Spinner } from '../components/ui';

const STATUS = {
  approved: { label: 'Approved', tone: 'bg-green-50 text-green-700 ring-green-200' },
  pending_approval: { label: 'Waiting for approval', tone: 'bg-amber-50 text-amber-700 ring-amber-200' },
  needs_revision: { label: 'Needs changes', tone: 'bg-red-50 text-red-700 ring-red-200' },
  draft: { label: 'Draft – not submitted', tone: 'bg-gray-100 text-gray-700 ring-gray-200' }
};

const FIELDS = [
  { key: 'phone', label: 'Phone number', type: 'tel', placeholder: '10-digit mobile number', inputMode: 'tel' },
  { key: 'linkedIn', label: 'LinkedIn', type: 'url', placeholder: 'https://linkedin.com/in/…' },
  { key: 'github', label: 'GitHub', type: 'url', placeholder: 'https://github.com/…' },
  { key: 'portfolio', label: 'Portfolio', type: 'url', placeholder: 'https://…' }
];

const fromUser = (u) => ({
  phone: u?.phone || '',
  linkedIn: u?.studentProfile?.linkedIn || '',
  github: u?.studentProfile?.github || '',
  portfolio: u?.studentProfile?.portfolio || '',
  about: u?.studentProfile?.about || ''
});

const absoluteUrl = (url) => (!url ? '' : /^https?:/i.test(url) ? url : `${API_BASE}${url.startsWith('/') ? '' : '/'}${url}`);

export default function Profile() {
  const { user, refreshUser } = useAuth();
  const { showToast } = useAppState();
  const [form, setForm] = useState(() => fromUser(user));
  const [saving, setSaving] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const fileInput = useRef(null);

  useEffect(() => { refreshUser().catch(() => {}); }, [refreshUser]);
  useEffect(() => { setForm(fromUser(user)); }, [user]);

  const original = useMemo(() => fromUser(user), [user]);
  const dirty = Object.keys(form).some((k) => form[k] !== original[k]);
  const profile = user?.studentProfile || {};
  const status = STATUS[profile.profileStatus] || STATUS.draft;
  const canSubmit = ['draft', 'needs_revision'].includes(profile.profileStatus || 'draft');
  const resumes = profile.resumes || [];
  const primaryResume = resumes.find((r) => r.isPrimary) || resumes[0];
  const resumeUrl = absoluteUrl(primaryResume?.url || profile.resume || profile.resumeLink);
  const school = user?.resolvedProfile?.currentSchool || profile.currentSchool;

  const refresh = async () => {
    setRefreshing(true);
    try { await refreshUser(); } catch { /* offline */ } finally { setRefreshing(false); }
  };

  const save = async () => {
    if (form.phone && !/^[+\d][\d\s-]{6,}$/.test(form.phone.trim())) {
      showToast({ tone: 'error', title: 'Check your phone number' });
      return;
    }
    setSaving(true);
    try {
      await api.put('/users/profile', {
        phone: form.phone.trim() || undefined,
        linkedIn: form.linkedIn.trim(),
        github: form.github.trim(),
        portfolio: form.portfolio.trim(),
        about: form.about.trim()
      });
      await refreshUser();
      showToast({ title: 'Profile saved' });
    } catch (e) {
      showToast({ tone: 'error', title: 'Could not save', message: e.message });
    } finally {
      setSaving(false);
    }
  };

  const submit = async () => {
    setSubmitting(true);
    try {
      if (dirty) await save();
      await api.post('/users/profile/submit');
      await refreshUser();
      showToast({ title: 'Profile submitted', message: 'Your campus PoC will review it. You will get a notification.' });
    } catch (e) {
      showToast({ tone: 'error', title: 'Could not submit', message: e.message });
    } finally {
      setSubmitting(false);
    }
  };

  const onPhoto = async (event) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    if (file.size > 5 * 1024 * 1024) {
      showToast({ tone: 'error', title: 'Photo is too large', message: 'Please pick a photo under 5 MB.' });
      return;
    }
    setUploading(true);
    try {
      const data = new FormData();
      data.append('avatar', file);
      await api.upload('/users/profile/avatar', data);
      await refreshUser();
      showToast({ title: 'Photo updated' });
    } catch (e) {
      showToast({ tone: 'error', title: 'Upload failed', message: e.message });
    } finally {
      setUploading(false);
    }
  };

  return (
    <div>
      <PageHeader title="My profile" right={<RefreshButton onClick={refresh} loading={refreshing} />} />
      <div className="space-y-4 px-4 pt-4">
        <section className="card flex flex-col items-center p-5 text-center">
          <button type="button" className="relative" onClick={() => fileInput.current?.click()} disabled={uploading} aria-label="Change photo">
            <Avatar user={user} src={absoluteUrl(user?.avatar)} size="h-24 w-24" />
            <span className="absolute bottom-0 right-0 flex h-8 w-8 items-center justify-center rounded-full bg-primary-600 text-white ring-2 ring-white">
              {uploading ? <Spinner className="h-4 w-4 text-white" /> : <Camera className="h-4 w-4" />}
            </span>
          </button>
          <input ref={fileInput} type="file" accept="image/*" className="hidden" onChange={onPhoto} />
          <h2 className="mt-3 text-lg font-extrabold">{user?.firstName} {user?.lastName}</h2>
          <p className="text-sm text-gray-500">{user?.email}</p>
          <p className="mt-0.5 text-xs text-gray-400">{[user?.campus?.name, school].filter(Boolean).join(' · ')}</p>
          <span className={`chip mt-3 ${status.tone}`}>{status.label}</span>
        </section>

        {profile.profileStatus === 'needs_revision' && profile.revisionNotes && (
          <section className="rounded-2xl bg-red-50 p-4 text-sm text-red-900">
            <p className="mb-1 font-bold">Changes requested</p>
            <p className="whitespace-pre-line">{profile.revisionNotes}</p>
          </section>
        )}

        <section className="card space-y-3 p-4">
          <h3 className="text-sm font-bold">Contact and links</h3>
          {FIELDS.map((f) => (
            <label key={f.key} className="block">
              <span className="mb-1 block text-xs font-semibold text-gray-600">{f.label}</span>
              <input
                className="input"
                type={f.type}
                inputMode={f.inputMode}
                placeholder={f.placeholder}
                value={form[f.key]}
                onChange={(e) => setForm((s) => ({ ...s, [f.key]: e.target.value }))}
              />
            </label>
          ))}
          <label className="block">
            <span className="mb-1 block text-xs font-semibold text-gray-600">About me</span>
            <textarea
              className="input min-h-[96px]"
              placeholder="A few lines about you"
              value={form.about}
              onChange={(e) => setForm((s) => ({ ...s, about: e.target.value }))}
            />
          </label>

          {profile.profileStatus === 'approved' && dirty && (
            <p className="flex gap-2 rounded-xl bg-amber-50 p-3 text-xs text-amber-800">
              <Info className="h-4 w-4 shrink-0" />
              Your profile is approved. Saving changes moves it back to draft, and you will need to submit it for approval again.
            </p>
          )}

          <button type="button" className="btn-primary w-full" disabled={!dirty || saving} onClick={save}>
            {saving ? <Spinner className="text-white" /> : <CheckCircle2 className="h-4 w-4" />} Save changes
          </button>
        </section>

        {canSubmit && (
          <section className="card p-4">
            <p className="mb-3 text-sm text-gray-600">
              {profile.profileStatus === 'needs_revision'
                ? 'After making the requested changes, send your profile for approval again.'
                : 'Your profile has not been sent for approval yet. Make sure it is complete (you can edit everything on the dashboard), then submit.'}
            </p>
            <button type="button" className="btn-secondary w-full" disabled={submitting} onClick={submit}>
              {submitting ? <Spinner /> : <Send className="h-4 w-4" />} Submit for approval
            </button>
          </section>
        )}

        <section className="card divide-y divide-gray-50">
          {resumeUrl && (
            <button type="button" onClick={() => openExternal(resumeUrl)} className="flex w-full items-center gap-3 p-4 text-left text-sm font-semibold">
              <FileText className="h-5 w-5 text-gray-400" />
              <span className="flex-1">My resume{primaryResume?.role ? ` (${primaryResume.role})` : ''}</span>
              <ExternalLink className="h-4 w-4 text-gray-400" />
            </button>
          )}
          <button type="button" onClick={() => openExternal(dashboardUrl('/student/profile'))} className="flex w-full items-center gap-3 p-4 text-left text-sm font-semibold text-primary-700">
            <ExternalLink className="h-5 w-5" />
            <span className="flex-1">Edit full profile on dashboard</span>
          </button>
          <p className="px-4 pb-4 pt-0 text-xs text-gray-500">
            Skills, education, English level, resumes and other details are edited on the website.
          </p>
        </section>
      </div>
    </div>
  );
}
