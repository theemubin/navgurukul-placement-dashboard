// Dates people read (exports, Discord, timeline text) are dd-mm-yyyy.
// The server may run in UTC, so dates are shown in India time.
// Do not use for storage, query keys or <input type="date"> values; those stay ISO.

const DISPLAY_TIME_ZONE = 'Asia/Kolkata';

const partsFormatter = new Intl.DateTimeFormat('en-GB', {
  timeZone: DISPLAY_TIME_ZONE,
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hour12: true
});

const toValidDate = (value) => {
  if (value === null || value === undefined || value === '') return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
};

const getParts = (date) => Object.fromEntries(
  partsFormatter.formatToParts(date).map(({ type, value }) => [type, value])
);

// 15-12-2026
const formatDisplayDate = (value, fallback = '') => {
  const date = toValidDate(value);
  if (!date) return fallback;
  const p = getParts(date);
  return `${p.day}-${p.month}-${p.year}`;
};

// 15-12-2026, 03:45 PM
const formatDisplayDateTime = (value, fallback = '') => {
  const date = toValidDate(value);
  if (!date) return fallback;
  const p = getParts(date);
  const hour = p.hour === '00' ? '12' : p.hour;
  return `${p.day}-${p.month}-${p.year}, ${hour}:${p.minute} ${String(p.dayPeriod).toUpperCase()}`;
};

module.exports = { formatDisplayDate, formatDisplayDateTime, DISPLAY_TIME_ZONE };
