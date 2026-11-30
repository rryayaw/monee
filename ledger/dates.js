import { InputError } from './errors.js';

export const CADENCES = new Set(['weekly', 'biweekly', 'monthly', 'yearly']);

export const today = (d = new Date()) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

export function isValidDay(day) {
  if (typeof day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return false;
  const stamp = new Date(`${day}T12:00:00Z`);
  return !Number.isNaN(stamp.getTime()) && stamp.toISOString().slice(0, 10) === day;
}

function daysInMonth(year, month) {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

export function advanceRecurringDate(
  nextDay,
  cadence,
  anchorDay = Number(String(nextDay ?? '').slice(8, 10)),
) {
  if (!isValidDay(nextDay)) {
    throw new InputError('Enter a valid calendar date (YYYY-MM-DD).');
  }
  const [year, month, day] = nextDay.split('-').map(Number);
  const anchor = Number.isInteger(anchorDay) && anchorDay >= 1 && anchorDay <= 31 ? anchorDay : day;

  if (cadence === 'weekly' || cadence === 'biweekly') {
    const deltaDays = cadence === 'weekly' ? 7 : 14;
    const dt = new Date(Date.UTC(year, month - 1, day + deltaDays));
    const targetYear = dt.getUTCFullYear();
    if (targetYear > 9999) {
      throw new InputError('Next due date is out of range.');
    }
    return dt.toISOString().slice(0, 10);
  }

  if (cadence === 'monthly') {
    const targetYear = month === 12 ? year + 1 : year;
    if (targetYear > 9999) {
      throw new InputError('Next due date is out of range.');
    }
    const targetMonth = month === 12 ? 1 : month + 1;
    const targetDay = Math.min(anchor, daysInMonth(targetYear, targetMonth));
    return `${String(targetYear).padStart(4, '0')}-${String(targetMonth).padStart(2, '0')}-${String(targetDay).padStart(2, '0')}`;
  }

  if (cadence === 'yearly') {
    const targetYear = year + 1;
    if (targetYear > 9999) {
      throw new InputError('Next due date is out of range.');
    }
    const targetDay = Math.min(anchor, daysInMonth(targetYear, month));
    return `${String(targetYear).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(targetDay).padStart(2, '0')}`;
  }

  throw new InputError('Choose Weekly, Biweekly, Monthly, or Yearly.');
}
