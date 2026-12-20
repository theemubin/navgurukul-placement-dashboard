import { Link } from 'react-router-dom';
import { Clock, IndianRupee, MapPin } from 'lucide-react';
import { daysLeft, formatSalary, jobTypeLabel } from '../lib/format';
import { jobClosedLabel, jobClosedTone } from '../lib/jobStatus';
import { StatusChip } from './ui';

export const DeadlineText = ({ deadline }) => {
  const left = daysLeft(deadline);
  if (left === null) return null;
  if (left < 0) return <span className="text-gray-400">Closed</span>;
  if (left === 0) return <span className="font-semibold text-red-600">Closes within 24 hours</span>;
  return <span className={left <= 3 ? 'font-semibold text-red-600' : ''}>{left} day{left === 1 ? '' : 's'} left</span>;
};

export default function JobCard({ job, application, statusLabel }) {
  const salary = formatSalary(job.salary);
  const closed = jobClosedLabel(job);
  return (
    <Link to={`/jobs/${job._id}`} className="card block p-4 active:bg-gray-50">
      <div className="flex items-start gap-3">
        <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-primary-50 text-base font-extrabold text-primary-700">
          {(job.company?.name || '?')[0]}
        </div>
        <div className="min-w-0 flex-1">
          <p className="line-clamp-2 text-[15px] font-bold leading-snug text-gray-900">{job.title}</p>
          <p className="truncate text-sm text-gray-500">{job.company?.name}</p>
        </div>
        {application ? <StatusChip status={application.status} label={statusLabel?.(application.status)} />
          : closed && <span className={`chip ${jobClosedTone(job)}`}>{closed}</span>}
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs text-gray-600">
        <span className="rounded-md bg-gray-100 px-2 py-0.5 font-semibold text-gray-700">{jobTypeLabel(job.jobType)}</span>
        {job.location && <span className="flex items-center gap-1"><MapPin className="h-3.5 w-3.5" />{job.location}</span>}
        {salary && <span className="flex items-center gap-1"><IndianRupee className="h-3.5 w-3.5" />{salary.replace('₹', '')}</span>}
        <span className="flex items-center gap-1"><Clock className="h-3.5 w-3.5" />{closed ? <span className="text-gray-400">{job.status === 'on_hold' ? 'Paused' : 'Closed'}</span> : <DeadlineText deadline={job.applicationDeadline} />}</span>
      </div>
    </Link>
  );
}
