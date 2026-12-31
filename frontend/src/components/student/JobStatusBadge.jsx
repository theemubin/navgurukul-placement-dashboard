import { Badge } from '../common/UIComponents';
import { jobStatusLabel } from '../../utils/jobStatus';

const COLOR_VARIANTS = {
  gray: 'default', yellow: 'warning', green: 'success',
  orange: 'warning', blue: 'info', red: 'danger',
  purple: 'primary', pink: 'primary', indigo: 'info'
};

// A job's stage as students should read it ("Applications Open", "Interviews Ongoing"),
// from the pipeline stage list. Before the list loads it shows a readable fallback,
// never the raw id such as "application_stage".
const JobStatusBadge = ({ status, stages = [] }) => {
  if (!status) return null;
  const stage = stages.find((s) => s.id === status);
  if (stage && !stage.visibleToStudents) return null;
  const label = stage ? (stage.studentLabel || stage.label) : jobStatusLabel(status);
  const variant = stage ? (COLOR_VARIANTS[stage.color] || 'default') : 'default';
  return <Badge variant={variant} className="flex items-center gap-1 capitalize">{label}</Badge>;
};

export default JobStatusBadge;
