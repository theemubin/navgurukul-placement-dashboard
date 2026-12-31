import { Link } from 'react-router-dom';
import { Building, Briefcase, CalendarDays, ChevronRight, GraduationCap } from 'lucide-react';
import KanbanBoard from './KanbanBoard';
import { getApplicationStatusInfo, STATUS_TONE_CLASSES } from '../../utils/applicationStatus';

const STAGES = [
  { id: 'applied', label: 'Applied', color: 'blue' },
  { id: 'interested', label: 'Interest Pending', color: 'pink' },
  { id: 'shortlisted', label: 'Shortlisted', color: 'purple' },
  { id: 'in_progress', label: 'In Process', color: 'yellow' },
  { id: 'selected', label: 'Selected', color: 'green' },
  { id: 'rejected', label: 'Rejected', color: 'red' },
  { id: 'withdrawn', label: 'Withdrawn', color: 'gray' }
];

const STAGE_BY_STATUS = {
  applied: 'applied',
  interested: 'interested',
  shortlisted: 'shortlisted',
  hr_shortlisting: 'shortlisted',
  in_progress: 'in_progress',
  interviewing: 'in_progress',
  application_stage: 'in_progress',
  technical_round: 'in_progress',
  selected: 'selected',
  rejected: 'rejected',
  withdrawn: 'withdrawn'
};

export const formatStatus = (status = '') => status.replace(/_/g, ' ');

const ApplicationCard = ({ application, onViewDetails, onWithdraw, formatDate }) => {
  const isInternship = application.job?.jobType === 'internship';
  const canWithdraw = ['applied', 'interested', 'shortlisted', 'hr_shortlisting', 'in_progress', 'interviewing', 'application_stage'].includes(application.status);
  const rounds = application.job?.interviewRounds || [];
  const currentRound = application.currentRound || 0;
  const nextRound = rounds[currentRound];
  const roundResult = application.roundResults?.find((round) => round.round === currentRound);
  const nextRoundDate = roundResult?.scheduledDate || nextRound?.scheduledDate;

  return (
    <article className="rounded-xl border border-gray-100 bg-white p-3 shadow-sm transition-shadow hover:shadow-md">
      <div className="flex items-start gap-2.5">
        <div className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${isInternship ? 'bg-purple-100 text-purple-600' : 'bg-primary-50 text-primary-600'}`}>
          {isInternship ? <GraduationCap size={16} /> : <Briefcase size={16} />}
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-start justify-between gap-2">
            <h4 className="line-clamp-2 text-sm font-bold leading-tight text-gray-900">
              {application.job?.title || 'Job details unavailable'}
            </h4>
            {isInternship && (
              <span className="shrink-0 rounded bg-purple-100 px-1.5 py-0.5 text-[9px] font-black uppercase text-purple-700">
                Intern
              </span>
            )}
          </div>
          <p className="mt-1 flex items-center gap-1 truncate text-xs font-semibold text-gray-500">
            <Building size={12} className="shrink-0" />
            {application.job?.company?.name || 'Company unavailable'}
          </p>
        </div>
      </div>

      <div className="mt-3 space-y-2 border-t border-gray-100 pt-2.5 text-xs text-gray-500">
        <div className="flex flex-wrap items-center gap-2">
          {(() => {
            const info = getApplicationStatusInfo(application);
            return (
              <span className={`rounded-full px-2 py-0.5 font-semibold ${info.tone === 'default' ? 'capitalize bg-gray-100 text-gray-600' : STATUS_TONE_CLASSES[info.tone]}`}>
                {info.label}
              </span>
            );
          })()}
          <span className="flex items-center gap-1.5">
            <CalendarDays size={13} className="shrink-0 text-gray-400" />
            Applied {formatDate(application.createdAt)}
          </span>
        </div>
        {rounds.length > 0 && ['applied', 'shortlisted', 'hr_shortlisting', 'in_progress', 'interviewing', 'application_stage'].includes(application.status) && (
          <>
            <p className="text-gray-500">
              Interview progress: {Math.min(currentRound + 1, rounds.length)} of {rounds.length} rounds
            </p>
            {nextRound && (
              <p className="truncate text-gray-500">
                Next: {nextRound.name || `Round ${currentRound + 1}`}
                {nextRoundDate && ` · ${formatDate(nextRoundDate)}`}
              </p>
            )}
          </>
        )}
        {application.statusComment && (
          <p className="line-clamp-2 italic text-gray-500">{application.statusComment}</p>
        )}
      </div>

      <div className="mt-3 flex items-center justify-between border-t border-gray-100 pt-2">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => onViewDetails(application._id)}
            className="inline-flex items-center gap-1 text-xs font-bold text-primary-700 hover:text-primary-800"
          >
            View details
            <ChevronRight size={14} />
          </button>
          {application.job?._id && (
            <Link to={`/student/jobs/${application.job._id}`} className="text-xs font-semibold text-gray-500 hover:text-gray-800">
              Job page
            </Link>
          )}
        </div>
        {canWithdraw && (
          <button type="button" onClick={() => onWithdraw(application._id)} className="text-xs font-semibold text-red-600 hover:text-red-700">
            Withdraw
          </button>
        )}
      </div>
    </article>
  );
};

const PortalApplicationsKanban = ({ applications, onViewDetails, onWithdraw, formatDate, stageFilter = 'all' }) => {
  const stageForApplication = (application) => STAGE_BY_STATUS[application.status];
  // A status filter narrows the board to that one column. With "All", only columns that hold
  // applications are shown: a row of empty columns hid the student's only application
  // (for example a Rejected one) off-screen to the right. The pills above still show every count.
  const usedStageIds = new Set(applications.map(stageForApplication));
  const visibleStages = stageFilter === 'all'
    ? (usedStageIds.size > 0 ? STAGES.filter((stage) => usedStageIds.has(stage.id)) : STAGES)
    : STAGES.filter((stage) => stage.id === stageFilter);

  return (
    <KanbanBoard
      applications={applications}
      stages={visibleStages}
      getStageId={stageForApplication}
      getApplicationId={(application) => application._id}
      renderCard={(application) => (
        <ApplicationCard
          application={application}
          onViewDetails={onViewDetails}
          onWithdraw={onWithdraw}
          formatDate={formatDate}
        />
      )}
      heading="Application Pipeline"
      description="Your application stages update from placement team progress."
      readOnlyMessage="Statuses are read-only"
    />
  );
};

export default PortalApplicationsKanban;
