import { useMemo } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { CalendarDays, ExternalLink, Globe, IndianRupee, MapPin, Timer, Users } from 'lucide-react';
import { useApi } from '../lib/useApi';
import { useAppState } from '../lib/appState';
import { dashboardUrl } from '../lib/config';
import { openExternal } from '../lib/native';
import { formatDate, formatSalary, jobTypeLabel } from '../lib/format';
import { DeadlineText } from '../components/JobCard';
import { CachedNotice, ErrorState, PageHeader, Skeleton, StatusChip } from '../components/ui';

const List = ({ title, items }) => (items?.length ? (
  <section className="card p-4">
    <h3 className="mb-2 text-sm font-bold">{title}</h3>
    <ul className="list-disc space-y-1 pl-5 text-sm text-gray-700">
      {items.map((item, i) => <li key={i}>{item}</li>)}
    </ul>
  </section>
) : null);

const Fact = ({ icon: Icon, label, value }) => (value ? (
  <div className="flex items-start gap-2.5">
    <Icon className="mt-0.5 h-4 w-4 shrink-0 text-gray-400" />
    <div className="min-w-0">
      <p className="text-[11px] font-medium uppercase tracking-wide text-gray-400">{label}</p>
      <div className="text-sm font-semibold text-gray-800">{value}</div>
    </div>
  </div>
) : null);

const eligibilityLines = (e = {}) => {
  const lines = [];
  if (e.minCgpa) lines.push(`Minimum CGPA ${e.minCgpa}`);
  if (e.femaleOnly) lines.push('Open to female students only');
  if (e.minMonthsAtNavgurukul) lines.push(`At least ${e.minMonthsAtNavgurukul} months at NavGurukul`);
  if (e.minAttendance) lines.push(`Attendance ${e.minAttendance}% or more`);
  if (e.englishSpeaking) lines.push(`English speaking: ${e.englishSpeaking}`);
  if (e.englishWriting) lines.push(`English writing: ${e.englishWriting}`);
  if (e.minReadTheoryLevel) lines.push(`ReadTheory level ${e.minReadTheoryLevel}+`);
  if (e.minAtCoderRating) lines.push(`AtCoder rating ${e.minAtCoderRating}+`);
  if (e.readinessRequirement && e.readinessRequirement !== 'no') lines.push('Job readiness required');
  return lines;
};

export default function JobDetail() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { statusLabel } = useAppState();
  const job = useApi(`/jobs/${id}`);
  const apps = useApi('/applications?page=1&limit=100');
  const application = useMemo(
    () => (apps.data?.applications || []).find((a) => a.job?._id === id),
    [apps.data, id]
  );

  const back = () => (window.history.length > 1 ? navigate(-1) : navigate('/jobs'));
  const j = job.data;
  const salary = j && formatSalary(j.salary);
  const skills = (j?.requiredSkills || []).map((s) => s.skill?.name || s.name).filter(Boolean);
  const eligibility = eligibilityLines(j?.eligibility);

  return (
    <div className="min-h-full pb-[calc(var(--safe-bottom)+96px)]">
      <PageHeader title={j?.company?.name || 'Job'} onBack={back} />
      <div className="space-y-3 px-4 pt-4">
        <CachedNotice show={job.fromCache} />
        {job.error && !j ? <ErrorState error={job.error} onRetry={job.reload} /> : !j ? <Skeleton rows={3} /> : (
          <>
            <section className="card p-4">
              <div className="flex items-start gap-3">
                <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-primary-50 text-lg font-extrabold text-primary-700">
                  {(j.company?.name || '?')[0]}
                </div>
                <div className="min-w-0 flex-1">
                  <h1 className="text-lg font-extrabold leading-snug">{j.title}</h1>
                  <p className="text-sm text-gray-500">{j.company?.name}</p>
                </div>
              </div>
              <div className="mt-3 flex flex-wrap gap-2">
                <span className="rounded-md bg-gray-100 px-2 py-0.5 text-xs font-semibold text-gray-700">{jobTypeLabel(j.jobType)}</span>
                {j.roleCategory && <span className="rounded-md bg-gray-100 px-2 py-0.5 text-xs font-semibold text-gray-700">{j.roleCategory}</span>}
                {application && <StatusChip status={application.status} label={`You: ${statusLabel(application.status)}`} />}
              </div>
              <div className="mt-4 grid grid-cols-2 gap-4">
                <Fact icon={MapPin} label="Location" value={j.location} />
                <Fact icon={IndianRupee} label="Salary" value={salary} />
                <Fact icon={CalendarDays} label="Apply by" value={<>{formatDate(j.applicationDeadline)}<br /><span className="text-xs font-medium"><DeadlineText deadline={j.applicationDeadline} /></span></>} />
                <Fact icon={Users} label="Openings" value={j.maxPositions} />
                <Fact icon={Timer} label="Duration" value={j.duration} />
              </div>
            </section>

            {j.description && (
              <section className="card p-4">
                <h3 className="mb-2 text-sm font-bold">About the role</h3>
                <p className="whitespace-pre-line text-sm leading-relaxed text-gray-700">{j.description}</p>
              </section>
            )}
            <List title="Responsibilities" items={j.responsibilities} />
            <List title="Requirements" items={j.requirements} />
            {skills.length > 0 && (
              <section className="card p-4">
                <h3 className="mb-2 text-sm font-bold">Skills</h3>
                <div className="flex flex-wrap gap-2">
                  {skills.map((s) => <span key={s} className="rounded-full bg-primary-50 px-3 py-1 text-xs font-semibold text-primary-700">{s}</span>)}
                </div>
              </section>
            )}
            <List title="Eligibility" items={eligibility} />
            {j.company?.website && (
              <button type="button" onClick={() => openExternal(j.company.website)} className="card flex w-full items-center gap-3 p-4 text-left text-sm font-semibold text-primary-700">
                <Globe className="h-4 w-4" /> Company website
              </button>
            )}
          </>
        )}
      </div>

      {j && (
        <div className="fixed inset-x-0 bottom-0 z-30 border-t border-gray-100 bg-white px-4 pb-[calc(var(--safe-bottom)+0.75rem)] pt-3">
          <button type="button" className="btn-primary w-full py-3.5 text-[15px]" onClick={() => openExternal(dashboardUrl(`/student/jobs/${id}`))}>
            <ExternalLink className="h-4 w-4" /> {application ? 'View application on dashboard' : 'Apply on dashboard'}
          </button>
          <p className="mt-1.5 text-center text-[11px] text-gray-400">Applying, questions and resume choice happen on the website.</p>
        </div>
      )}
    </div>
  );
}
