import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import {
  AlertCircle, CalendarDays, CheckCircle2, Clock, Globe, Heart, IndianRupee, MapPin, Send, Timer, Users, XCircle
} from 'lucide-react';
import { api } from '../lib/api';
import { useApi } from '../lib/useApi';
import { useAuth } from '../lib/auth';
import { useAppState } from '../lib/appState';
import { openExternal } from '../lib/native';
import { formatDate, formatSalary, jobTypeLabel } from '../lib/format';
import {
  canApplyDirectly, defaultResume, gapsFromMatch, isActiveApplication, isPastDeadline, jobClosedLabel, jobClosedTone,
  meetsReadiness, readinessLabel, studentResumes
} from '../lib/jobStatus';
import { DeadlineText } from '../components/JobCard';
import ApplicationSheet from '../components/ApplicationSheet';
import ResumePicker from '../components/ResumePicker';
import { CachedNotice, ErrorState, PageHeader, Sheet, Skeleton, Spinner, StatusChip } from '../components/ui';

const MIN_REASON = 50;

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

const Notice = ({ tone = 'amber', icon: Icon = AlertCircle, title, children }) => {
  const tones = {
    amber: 'bg-amber-50 text-amber-900',
    red: 'bg-red-50 text-red-900',
    green: 'bg-green-50 text-green-900',
    gray: 'bg-gray-100 text-gray-700'
  };
  return (
    <section className={`flex gap-3 rounded-2xl p-4 text-sm ${tones[tone]}`}>
      <Icon className="mt-0.5 h-5 w-5 shrink-0" />
      <div className="min-w-0">
        <p className="font-bold">{title}</p>
        {children && <div className="mt-0.5 text-[13px] leading-relaxed">{children}</div>}
      </div>
    </section>
  );
};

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
  const { user, refreshUser } = useAuth();
  const { statusLabel, showToast } = useAppState();

  // /match adds the student's match score and interest request; fall back to the plain job if it fails.
  const match = useApi(`/jobs/${id}/match`);
  const plain = useApi(`/jobs/${id}`, { enabled: !!match.error && !match.data });
  const apps = useApi(`/applications?job=${id}&limit=5`);
  const readinessRes = useApi('/job-readiness/my-status');

  const [sheet, setSheet] = useState(null); // 'apply' | 'interest' | 'application'
  const [resume, setResume] = useState(null);
  const [coverLetter, setCoverLetter] = useState('');
  const [answers, setAnswers] = useState({});
  const [reason, setReason] = useState('');
  const [plan, setPlan] = useState('');
  const [sending, setSending] = useState(false);

  useEffect(() => { refreshUser().catch(() => {}); }, [refreshUser]);

  const j = match.data || plain.data;
  const loadError = match.error && (plain.error || !plain.loading) && !j ? (plain.error || match.error) : null;
  const matchDetails = match.data?.matchDetails || null;
  const interest = match.data?.interestRequest || null;
  const application = useMemo(
    () => (apps.data?.applications || []).find((a) => (a.job?._id || a.job) === id && isActiveApplication(a))
      || (apps.data?.applications || []).find((a) => (a.job?._id || a.job) === id),
    [apps.data, id]
  );
  const applied = isActiveApplication(application);
  const readinessPct = readinessRes.data?.readiness?.readinessPercentage ?? readinessRes.data?.readinessPercentage ?? 0;
  const resumes = useMemo(() => studentResumes(user), [user]);
  const profileStatus = user?.studentProfile?.profileStatus || 'draft';
  const closedLabel = jobClosedLabel(j);
  const pastDeadline = isPastDeadline(j);

  useEffect(() => {
    if (!resume || !resumes.some((r) => r.url === resume)) setResume(defaultResume(resumes));
  }, [resumes, resume]);

  const back = () => (window.history.length > 1 ? navigate(-1) : navigate('/jobs'));
  const salary = j && formatSalary(j.salary);
  const skills = (j?.requiredSkills || []).map((s) => s.skill?.name || s.name).filter(Boolean);
  const eligibility = eligibilityLines(j?.eligibility);
  const custom = j?.customRequirements || [];
  const missingMandatory = custom.some((r, i) => r.isMandatory && !answers[i]);
  const gaps = gapsFromMatch(matchDetails);
  const readinessOk = meetsReadiness(j, readinessPct);
  const canApply = j && canApplyDirectly(j, matchDetails, readinessPct);

  // What the student can do now, in the same order as the website.
  let state = 'loading';
  if (j && !apps.loading) {
    if (applied) state = 'applied';
    else if (closedLabel) state = 'closed';
    else if (pastDeadline) state = 'deadline';
    else if (profileStatus !== 'approved') state = 'profile';
    else if (interest?.status === 'pending') state = 'interest_pending';
    else if (match.loading || readinessRes.loading) state = 'loading';
    else state = canApply ? 'apply' : 'interest';
  }

  const closeSheet = () => { if (!sending) setSheet(null); };
  const customResponses = () => custom.map((r, i) => ({ requirement: r.requirement, response: !!answers[i], isMandatory: !!r.isMandatory }));

  // The job's yes/no requirements: confirmed in both the apply and the show-interest forms
  const customRequirementsBlock = custom.length > 0 && (
    <div className="mb-4">
      <p className="mb-2 text-sm font-bold">Please confirm</p>
      <div className="space-y-2">
        {custom.map((r, i) => (
          <label key={i} className="flex items-start gap-3 rounded-2xl bg-gray-50 p-3 text-sm">
            <input
              type="checkbox"
              className="mt-0.5 h-4 w-4 accent-primary-600"
              checked={!!answers[i]}
              onChange={(e) => setAnswers((s) => ({ ...s, [i]: e.target.checked }))}
            />
            <span>{r.requirement}{r.isMandatory && <span className="ml-1 text-red-500">*</span>}</span>
          </label>
        ))}
      </div>
      {custom.some((r) => r.isMandatory) && <p className="mt-1.5 text-xs text-gray-500">* You must tick these to continue.</p>}
    </div>
  );

  const submitApplication = async () => {
    setSending(true);
    try {
      await api.post('/applications', {
        jobId: id,
        coverLetter: coverLetter.trim(),
        customResponses: customResponses(),
        type: 'regular',
        resume
      });
      setSheet(null);
      showToast({ title: 'Application sent', message: 'You can follow its status on the Home tab.' });
      apps.reload();
      match.reload({ silent: true });
    } catch (e) {
      if (e.status === 403 && /job ready|must be/i.test(e.message || '')) {
        showToast({ tone: 'error', title: 'You cannot apply directly', message: `${e.message} You can show interest instead.` });
        setSheet('interest');
      } else {
        showToast({ tone: 'error', title: 'Could not apply', message: e.message });
      }
    } finally {
      setSending(false);
    }
  };

  const submitInterest = async () => {
    setSending(true);
    try {
      await api.post(`/jobs/${id}/interest`, {
        reason: reason.trim(),
        acknowledgedGaps: gaps,
        improvementPlan: plan.trim(),
        resume,
        customResponses: customResponses()
      });
      setSheet(null);
      setReason('');
      setPlan('');
      showToast({ title: 'Interest sent', message: 'Your Campus PoC will review it. You will get a notification.' });
      match.reload({ silent: true });
      apps.reload({ silent: true });
    } catch (e) {
      if (e.status === 409) {
        // Another tap or device already sent it
        setSheet(null);
        showToast({ title: 'Interest already sent', message: e.message });
        match.reload({ silent: true });
        apps.reload({ silent: true });
      } else {
        showToast({ tone: 'error', title: 'Could not send', message: e.message });
      }
    } finally {
      setSending(false);
    }
  };

  const bottom = {
    applied: { label: 'See my application', icon: CheckCircle2, onClick: () => setSheet('application'), style: 'btn-secondary' },
    profile: { label: 'Open my profile', onClick: () => navigate('/profile'), style: 'btn-secondary' },
    apply: { label: 'Apply now', icon: Send, onClick: () => setSheet('apply'), style: 'btn-primary' },
    interest: {
      label: ['rejected', 'withdrawn'].includes(interest?.status) ? 'Show interest again' : 'Show interest',
      icon: Heart,
      onClick: () => setSheet('interest'),
      style: 'btn-primary bg-orange-500 active:bg-orange-600'
    }
  }[state];

  return (
    <div className="min-h-full pb-[calc(var(--safe-bottom)+96px)]">
      <PageHeader title={j?.company?.name || 'Job'} onBack={back} />
      <div className="space-y-3 px-4 pt-4">
        <CachedNotice show={match.fromCache} />
        {loadError ? <ErrorState error={loadError} onRetry={() => { match.reload(); plain.reload(); }} /> : !j ? <Skeleton rows={3} /> : (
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
                {closedLabel && <span className={`chip ${jobClosedTone(j)}`}>{closedLabel}</span>}
                <span className="rounded-md bg-gray-100 px-2 py-0.5 text-xs font-semibold text-gray-700">{jobTypeLabel(j.jobType)}</span>
                {j.roleCategory && <span className="rounded-md bg-gray-100 px-2 py-0.5 text-xs font-semibold text-gray-700">{j.roleCategory}</span>}
                {applied && <StatusChip status={application.status} label={`You: ${statusLabel(application.status)}`} />}
              </div>
              <div className="mt-4 grid grid-cols-2 gap-4">
                <Fact icon={MapPin} label="Location" value={j.location} />
                <Fact icon={IndianRupee} label="Salary" value={salary} />
                <Fact
                  icon={CalendarDays}
                  label="Apply by"
                  value={<>{formatDate(j.applicationDeadline)}<br /><span className="text-xs font-medium">{closedLabel ? <span className="text-gray-400">{j.status === 'on_hold' ? 'Paused' : 'Closed'}</span> : <DeadlineText deadline={j.applicationDeadline} />}</span></>}
                />
                <Fact icon={Users} label="Openings" value={j.maxPositions} />
                <Fact icon={Timer} label="Duration" value={j.duration} />
              </div>
            </section>

            {state === 'applied' && (
              <Notice tone="green" icon={CheckCircle2} title="You have applied">
                Status: {statusLabel(application.status)}. You will get a notification when it changes.
              </Notice>
            )}
            {state === 'closed' && (
              <Notice tone="gray" title={`This job is ${closedLabel.toLowerCase()}`}>
                {j.status === 'on_hold'
                  ? 'The company has paused hiring for now. You cannot apply while it is on hold. If it opens again you will see it here.'
                  : 'This job is no longer taking applications.'}
              </Notice>
            )}
            {state === 'deadline' && <Notice tone="gray" title="Applications are closed">The last date to apply has passed.</Notice>}
            {state === 'profile' && (
              <Notice title="Your profile needs approval first">
                {profileStatus === 'pending_approval'
                  ? 'Your Campus PoC is reviewing your profile. You can apply once it is approved.'
                  : 'Complete your profile and send it for approval. You can apply once your Campus PoC approves it.'}
              </Notice>
            )}
            {state === 'interest_pending' && (
              <Notice icon={Clock} title="Interest request waiting for review">
                Your Campus PoC will review it. Sent {formatDate(interest.createdAt)}.
              </Notice>
            )}
            {['apply', 'interest'].includes(state) && interest?.status === 'rejected' && (
              <Notice tone="red" icon={XCircle} title="Your interest request was not approved">
                {interest.rejectionReason && <p><span className="font-semibold">Reason:</span> {interest.rejectionReason}</p>}
                {interest.canResubmit && <p className="mt-1">You can work on the gaps and send it again with a new reason.</p>}
              </Notice>
            )}
            {['apply', 'interest'].includes(state) && interest?.status === 'withdrawn' && (
              <Notice tone="gray" title="You withdrew your interest request">You can send it again while applications are open.</Notice>
            )}
            {state === 'interest' && !readinessOk && (
              <Notice title={`Needs job readiness: ${readinessLabel(j)}`}>
                Your readiness is {readinessPct}%. You cannot apply directly, but you can show interest and your Campus PoC will decide.
              </Notice>
            )}

            {matchDetails && !applied && !closedLabel && (
              <section className="card p-4">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-bold">Your match</h3>
                  <span className={`text-lg font-extrabold ${matchDetails.overallPercentage >= 60 ? 'text-green-600' : 'text-orange-600'}`}>
                    {matchDetails.overallPercentage}%
                  </span>
                </div>
                {matchDetails.capped && (
                  <p className="mt-2 rounded-lg bg-orange-50 px-3 py-2 text-xs text-orange-800">
                    🔒 Kept at 59% because {matchDetails.capReasons?.some((r) => r.type === 'required_skills') && matchDetails.capReasons?.some((r) => r.type === 'eligibility')
                      ? 'you miss a must-have skill and an eligibility rule'
                      : matchDetails.capReasons?.some((r) => r.type === 'required_skills') ? 'a must-have skill is below the level the job needs' : 'you miss an eligibility rule'}.
                    {' '}You can still show interest.
                  </p>
                )}
                <details className="mt-2 text-xs text-gray-600">
                  <summary className="cursor-pointer font-semibold text-primary-700">How is this calculated?</summary>
                  <ul className="mt-1 list-disc space-y-0.5 pl-5">
                    <li>Skills 40% + Eligibility 40% + Requirements 20%.</li>
                    <li>The score stays at 59% or lower if you miss a mandatory eligibility rule, or a skill marked "Required" is below the level the job asks for.</li>
                    <li>You need 60% to apply directly. Below that, show interest and your Campus PoC decides.</li>
                  </ul>
                  {matchDetails.capped && matchDetails.capReasons?.length > 0 && (
                    <>
                      <p className="mt-2 font-semibold text-gray-700">For this job</p>
                      <ul className="mt-1 list-disc space-y-0.5 pl-5">
                        {matchDetails.capReasons.map((r) => <li key={r.type}>{r.message}</li>)}
                      </ul>
                      {matchDetails.uncappedPercentage > matchDetails.overallPercentage && (
                        <p className="mt-1">Without this rule your score would be {matchDetails.uncappedPercentage}%.</p>
                      )}
                    </>
                  )}
                </details>
                {gaps.length > 0 ? (
                  <>
                    <p className="mt-2 text-xs font-semibold text-gray-500">What you are missing</p>
                    <ul className="mt-1 list-disc space-y-0.5 pl-5 text-sm text-gray-700">
                      {gaps.map((g) => <li key={g}>{g}</li>)}
                    </ul>
                  </>
                ) : (
                  <p className="mt-1 text-sm text-gray-600">You meet the skills and eligibility for this job.</p>
                )}
              </section>
            )}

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
          {state === 'loading' ? (
            <div className="flex justify-center py-3"><Spinner /></div>
          ) : bottom ? (
            <button type="button" className={`${bottom.style} w-full py-3.5 text-[15px]`} onClick={bottom.onClick}>
              {bottom.icon && <bottom.icon className="h-4 w-4" />} {bottom.label}
            </button>
          ) : (
            <p className="py-3 text-center text-sm font-semibold text-gray-500">
              {state === 'closed' ? `${closedLabel} – not accepting applications`
                : state === 'deadline' ? 'Applications closed'
                  : 'Interest request waiting for review'}
            </p>
          )}
        </div>
      )}

      <Sheet open={sheet === 'apply'} onClose={closeSheet} title="Apply for this job">
        <p className="-mt-2 mb-4 text-sm text-gray-500">{j?.title} · {j?.company?.name}</p>
        {customRequirementsBlock}
        <p className="mb-2 text-sm font-bold">Resume to send</p>
        <ResumePicker resumes={resumes} value={resume} onChange={setResume} onGoToProfile={() => setSheet(null)} />
        <label className="mt-4 block">
          <span className="mb-1 block text-sm font-bold">Cover letter <span className="font-normal text-gray-400">(optional)</span></span>
          <textarea className="input min-h-[96px]" placeholder="Why are you a good fit for this role?" value={coverLetter} onChange={(e) => setCoverLetter(e.target.value)} />
        </label>
        <button type="button" className="btn-primary mt-4 w-full py-3.5" disabled={sending || !resume || missingMandatory} onClick={submitApplication}>
          {sending ? <Spinner className="text-white" /> : <Send className="h-4 w-4" />} Send application
        </button>
      </Sheet>

      <Sheet open={sheet === 'interest'} onClose={closeSheet} title="Show interest">
        <p className="-mt-2 mb-3 text-sm text-gray-600">
          You do not meet every requirement for this job yet. Tell your Campus PoC why you still want it. If they approve, your application is sent.
        </p>
        {gaps.length > 0 && (
          <div className="mb-4 rounded-2xl bg-orange-50 p-3.5 text-sm text-orange-900">
            <p className="mb-1 font-bold">These gaps are sent with your request</p>
            <ul className="list-disc space-y-0.5 pl-5">{gaps.map((g) => <li key={g}>{g}</li>)}</ul>
          </div>
        )}
        <label className="block">
          <span className="mb-1 block text-sm font-bold">Why do you want this job?</span>
          <textarea
            className="input min-h-[110px]"
            placeholder="What you have done that fits this role, and why you are a good choice"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
          <span className={`mt-1 block text-xs ${reason.trim().length >= MIN_REASON ? 'text-green-600' : 'text-gray-400'}`}>
            {reason.trim().length >= MIN_REASON ? 'Looks good' : `At least ${MIN_REASON} letters (${reason.trim().length}/${MIN_REASON})`}
          </span>
        </label>
        <label className="mt-3 block">
          <span className="mb-1 block text-sm font-bold">How will you close the gaps? <span className="font-normal text-gray-400">(optional)</span></span>
          <textarea className="input min-h-[80px]" placeholder="For example: finishing the React module this week" value={plan} onChange={(e) => setPlan(e.target.value)} />
        </label>
        <div className="mt-4">{customRequirementsBlock}</div>
        <p className="mb-2 mt-4 text-sm font-bold">Resume to send</p>
        <ResumePicker resumes={resumes} value={resume} onChange={setResume} onGoToProfile={() => setSheet(null)} />
        <button
          type="button"
          className="btn-primary mt-4 w-full bg-orange-500 py-3.5 active:bg-orange-600"
          disabled={sending || !resume || reason.trim().length < MIN_REASON || missingMandatory}
          onClick={submitInterest}
        >
          {sending ? <Spinner className="text-white" /> : <Heart className="h-4 w-4" />} Send interest request
        </button>
      </Sheet>

      {sheet === 'application' && <ApplicationSheet application={application} onClose={() => setSheet(null)} />}
    </div>
  );
}
