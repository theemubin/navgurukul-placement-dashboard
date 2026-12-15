// One place for how dates look on screen: dd-mm-yyyy everywhere.
// Times are 12-hour, e.g. "15-12-2026, 03:45 PM". Uses the viewer's local time zone.
// Do NOT use these for <input type="date"> values — those must stay yyyy-mm-dd.

const pad = (n) => String(n).padStart(2, '0');

const toValidDate = (value) => {
  if (value === null || value === undefined || value === '') return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
};

// 15-12-2026
export const formatDisplayDate = (value, fallback = '-') => {
  const date = toValidDate(value);
  if (!date) return fallback;
  return `${pad(date.getDate())}-${pad(date.getMonth() + 1)}-${date.getFullYear()}`;
};

// 03:45 PM
export const formatDisplayTime = (value, fallback = '-') => {
  const date = toValidDate(value);
  if (!date) return fallback;
  const hours = date.getHours();
  const h12 = hours % 12 || 12;
  return `${pad(h12)}:${pad(date.getMinutes())} ${hours < 12 ? 'AM' : 'PM'}`;
};

// 15-12-2026, 03:45 PM
export const formatDisplayDateTime = (value, fallback = '-') => {
  const date = toValidDate(value);
  if (!date) return fallback;
  return `${formatDisplayDate(date)}, ${formatDisplayTime(date)}`;
};
