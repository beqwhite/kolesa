const DAY = 86_400_000;

function utcDate(year, month, day) {
  const date = new Date(0);
  date.setUTCFullYear(year, month - 1, day);
  return date;
}

export function dateKey(year, month, day) {
  return [String(year).padStart(4, '0'), String(month).padStart(2, '0'),
    String(day).padStart(2, '0')].join('-');
}

export function dayNumber(key) {
  if (typeof key !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(key)) return NaN;
  const [year, month, day] = key.split('-').map(Number);
  const date = utcDate(year, month, day);
  if (!year || date.getUTCFullYear() !== year || date.getUTCMonth() + 1 !== month ||
      date.getUTCDate() !== day) return NaN;
  // UTC encodes a civil day here. No local timestamp participates in arithmetic.
  return date.getTime() / DAY;
}

export function addDays(key, count) {
  const date = new Date((dayNumber(key) + count) * DAY);
  const year = date.getUTCFullYear();
  return year >= 1 && year <= 9999
    ? dateKey(year, date.getUTCMonth() + 1, date.getUTCDate())
    : null;
}

export function localDay(now = new Date()) {
  return dateKey(now.getFullYear(), now.getMonth() + 1, now.getDate());
}

export function monthGrid(month) {
  const [year, number] = month.split('-').map(Number);
  return {
    offset: (utcDate(year, number, 1).getUTCDay() + 6) % 7,
    days: utcDate(year, number + 1, 0).getUTCDate(),
  };
}

export function shiftMonth(month, step) {
  const [year, number] = month.split('-').map(Number);
  const date = utcDate(year, number + step, 1);
  const nextYear = date.getUTCFullYear();
  return nextYear >= 1 && nextYear <= 9999
    ? dateKey(nextYear, date.getUTCMonth() + 1, 1).slice(0, 7)
    : null;
}

export function formatDay(key, options) {
  return calendarFormatter(options)(key);
}

export function calendarFormatter(options) {
  const format = new Intl.DateTimeFormat('ru', { ...options, timeZone: 'UTC' });
  return (key) => format.format(dayNumber(key) * DAY);
}

export function watchLocalDay(onChange, {
  now = () => new Date(),
  schedule = setTimeout,
  cancel = clearTimeout,
} = {}) {
  let current = localDay(now());
  let timer;

  function check() {
    cancel(timer);
    const instant = now();
    const next = localDay(instant);
    if (next !== current) {
      const previous = current;
      current = next;
      onChange(next, previous);
    }
    const midnight = new Date(instant);
    midnight.setHours(24, 0, 0, 0);
    timer = schedule(check, Math.max(1, midnight - instant));
  }

  check();
  return check;
}
