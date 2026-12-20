// Same date style as the website: dd-mm-yyyy, 12-hour times.
const pad = (n) => String(n).padStart(2, '0');

const toDate = (value) => {
  if (value === null || value === undefined || value === '') return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
};

export const formatDate = (value, fallback = '-') => {
  const d = toDate(value);
  return d ? `${pad(d.getDate())}-${pad(d.getMonth() + 1)}-${d.getFullYear()}` : fallback;
};

export const formatDateTime = (value, fallback = '-') => {
  const d = toDate(value);
  if (!d) return fallback;
  const h = d.getHours();
  return `${formatDate(d)}, ${pad(h % 12 || 12)}:${pad(d.getMinutes())} ${h < 12 ? 'AM' : 'PM'}`;
};

export const timeAgo = (value) => {
  const d = toDate(value);
  if (!d) return '';
  const s = Math.max(0, Math.floor((Date.now() - d.getTime()) / 1000));
  if (s < 60) return 'just now';
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  const days = Math.floor(h / 24);
  if (days < 7) return `${days}d ago`;
  return formatDate(d);
};

// Whole days left until the deadline: -1 once it has passed, 0 in the last 24 hours.
// Uses the exact deadline the server checks (it is not stretched to the end of the day).
export const daysLeft = (value) => {
  const d = toDate(value);
  if (!d) return null;
  const ms = d.getTime() - Date.now();
  if (ms <= 0) return -1;
  return Math.floor(ms / 86400000);
};

export const humanize = (id = '') => String(id)
  .replace(/[_-]+/g, ' ')
  .replace(/\b\w/g, (c) => c.toUpperCase())
  .trim();

const JOB_TYPES = {
  full_time: 'Full time',
  part_time: 'Part time',
  internship: 'Internship',
  contract: 'Contract',
  paid_project: 'Paid project'
};
export const jobTypeLabel = (type) => JOB_TYPES[type] || humanize(type);

export const formatSalary = (salary) => {
  if (!salary || (!salary.min && !salary.max)) return null;
  const fmt = (n) => {
    if (!n) return null;
    if (n >= 100000) return `${(n / 100000).toFixed(n % 100000 ? 1 : 0)} LPA`;
    return `₹${Number(n).toLocaleString('en-IN')}`;
  };
  const min = fmt(salary.min);
  const max = fmt(salary.max);
  if (min && max && min !== max) return `${min.replace(' LPA', '')} – ${max}`;
  return min || max;
};

// Status chip colours, by application status id (pipeline stage ids are configurable).
const STATUS_TONES = {
  applied: 'blue',
  interested: 'pink',
  shortlisted: 'purple',
  in_progress: 'amber',
  interviewing: 'amber',
  selected: 'green',
  filled: 'green',
  rejected: 'red',
  withdrawn: 'gray'
};
export const statusTone = (status) => STATUS_TONES[status] || 'blue';

export const TONE_CLASSES = {
  blue: 'bg-blue-50 text-blue-700 ring-blue-200',
  pink: 'bg-pink-50 text-pink-700 ring-pink-200',
  purple: 'bg-purple-50 text-purple-700 ring-purple-200',
  amber: 'bg-amber-50 text-amber-700 ring-amber-200',
  green: 'bg-green-50 text-green-700 ring-green-200',
  red: 'bg-red-50 text-red-700 ring-red-200',
  gray: 'bg-gray-100 text-gray-600 ring-gray-200'
};
