/**
 * Gregorian calendar arithmetic on plain integers.
 *
 * A day is an integer: days since 1970-01-01. JavaScript's Date is avoided on
 * purpose. It silently turns 30 February into 2 March, and turning a date that
 * does not exist into a different one is the exact mistake this tool explains.
 */

export const WEEKDAYS = ['MO', 'TU', 'WE', 'TH', 'FR', 'SA', 'SU'];
export const SECONDS_PER_DAY = 86400;

// Below 1583 the Gregorian calendar was not in use for a full year anywhere.
// Above 9999 iCalendar cannot write the year.
export const MIN_YEAR = 1583;
export const MAX_YEAR = 9999;

const DAYS_IN_MONTH = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

export function isLeapYear(year) {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

export function daysInMonth(year, month) {
  return month === 2 && isLeapYear(year) ? 29 : DAYS_IN_MONTH[month - 1];
}

export function daysInYear(year) {
  return isLeapYear(year) ? 366 : 365;
}

/** Remainder that is never negative, unlike JavaScript's `%`. */
export function mod(value, divisor) {
  return ((value % divisor) + divisor) % divisor;
}

/**
 * Day number of a date. The year is treated as starting in March so that the
 * leap day falls at the end and needs no special case.
 */
export function toDayNumber(year, month, day) {
  const marchYear = month <= 2 ? year - 1 : year;
  const marchMonth = mod(month - 3, 12);
  const dayOfMarchYear = Math.floor((153 * marchMonth + 2) / 5) + day - 1;
  const leapDays =
    Math.floor(marchYear / 4) - Math.floor(marchYear / 100) + Math.floor(marchYear / 400);
  // 719468 is the distance from 0000-03-01 to 1970-01-01.
  return 365 * marchYear + leapDays + dayOfMarchYear - 719468;
}

/** Inverse of toDayNumber. */
export function fromDayNumber(dayNumber) {
  const shifted = dayNumber + 719468;
  // A 400-year era always has 146097 days.
  const era = Math.floor(shifted / 146097);
  const dayOfEra = shifted - era * 146097;
  const yearOfEra = Math.floor(
    (dayOfEra -
      Math.floor(dayOfEra / 1460) +
      Math.floor(dayOfEra / 36524) -
      Math.floor(dayOfEra / 146096)) /
      365,
  );
  const dayOfMarchYear =
    dayOfEra - (365 * yearOfEra + Math.floor(yearOfEra / 4) - Math.floor(yearOfEra / 100));
  const marchMonth = Math.floor((5 * dayOfMarchYear + 2) / 153);
  const day = dayOfMarchYear - Math.floor((153 * marchMonth + 2) / 5) + 1;
  const month = marchMonth < 10 ? marchMonth + 3 : marchMonth - 9;
  const year = yearOfEra + era * 400 + (month <= 2 ? 1 : 0);
  return { year, month, day };
}

/** 0 is Monday, 6 is Sunday. 1970-01-01 was a Thursday. */
export function weekdayOf(dayNumber) {
  return mod(dayNumber + 3, 7);
}

export function startOfWeek(dayNumber, weekStart) {
  return dayNumber - mod(weekdayOf(dayNumber) - weekStart, 7);
}

/**
 * First day of week 1. RFC 5545 uses the ISO rule, the first week with at least
 * four days in the year, but lets the week start on any weekday.
 */
function startOfWeekOne(year, weekStart) {
  // The week holding 4 January always has at least four January days.
  return startOfWeek(toDayNumber(year, 1, 4), weekStart);
}

/**
 * Week number of a day, and how many weeks that week's year has. 1 January can
 * belong to week 53 of the year before.
 */
export function weekOf(dayNumber, weekStart) {
  const { year } = fromDayNumber(dayNumber);
  let weekYear = year;
  if (dayNumber < startOfWeekOne(year, weekStart)) weekYear = year - 1;
  else if (dayNumber >= startOfWeekOne(year + 1, weekStart)) weekYear = year + 1;
  const first = startOfWeekOne(weekYear, weekStart);
  return {
    week: Math.floor((dayNumber - first) / 7) + 1,
    weeksInYear: (startOfWeekOne(weekYear + 1, weekStart) - first) / 7,
  };
}

const pad = (value, width = 2) => String(value).padStart(width, '0');

export function formatDay(dayNumber) {
  const { year, month, day } = fromDayNumber(dayNumber);
  return `${pad(year, 4)}-${pad(month)}-${pad(day)}`;
}

export function formatTime(secondOfDay) {
  const hours = Math.floor(secondOfDay / 3600);
  const minutes = Math.floor(secondOfDay / 60) % 60;
  return `${pad(hours)}:${pad(minutes)}:${pad(secondOfDay % 60)}`;
}

/** Formats seconds since 1970-01-01T00:00:00 as a date and time. */
export function formatSeconds(seconds) {
  const day = Math.floor(seconds / SECONDS_PER_DAY);
  return `${formatDay(day)}T${formatTime(seconds - day * SECONDS_PER_DAY)}`;
}
