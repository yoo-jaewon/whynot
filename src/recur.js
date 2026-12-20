/**
 * Works out when a schedule happens.
 *
 * Every rule part that limits days is one entry in DAY_FILTERS. The expansion
 * keeps a day when all filters accept it, and explain.js reports the filters
 * that did not. Both read the same table, so an explanation cannot drift away
 * from what the rule really does.
 */
import {
  MAX_YEAR,
  SECONDS_PER_DAY,
  daysInMonth,
  daysInYear,
  fromDayNumber,
  startOfWeek,
  toDayNumber,
  weekOf,
  weekdayOf,
} from './calendar.js';
import { offsetAt, wallToInstant } from './zone.js';

const LAST_DAY = toDayNumber(MAX_YEAR, 12, 31);

// The Gregorian calendar, weekdays included, repeats exactly every 400 years.
const PERIODS_IN_400_YEARS = { DAILY: 146097, WEEKLY: 20871, MONTHLY: 4800, YEARLY: 400 };

const greatestCommonDivisor = (a, b) => (b === 0 ? a : greatestCommonDivisor(b, a % b));

/**
 * How many periods in a row can be empty before the rule is proven never to
 * match again. After this many steps the calendar is back where it started.
 */
export function longestPossibleSilence({ freq, interval }) {
  const periods = PERIODS_IN_400_YEARS[freq];
  return periods / greatestCommonDivisor(periods, interval);
}

/** True if the list holds the position counted from the start or from the end. */
const holdsPosition = (list, position, total) =>
  list.includes(position) || list.includes(position - total - 1);

export const DAY_FILTERS = [
  {
    part: 'BYMONTH',
    accepts: (rule, date) => rule.BYMONTH.includes(date.month),
  },
  {
    part: 'BYWEEKNO',
    accepts(rule, date) {
      const { week, weeksInYear } = weekOf(date.dayNumber, rule.wkst);
      return holdsPosition(rule.BYWEEKNO, week, weeksInYear);
    },
  },
  {
    part: 'BYYEARDAY',
    accepts: (rule, date) => holdsPosition(rule.BYYEARDAY, dayOfYear(date), daysInYear(date.year)),
  },
  {
    part: 'BYMONTHDAY',
    accepts: (rule, date) =>
      holdsPosition(rule.BYMONTHDAY, date.day, daysInMonth(date.year, date.month)),
  },
  {
    part: 'BYDAY',
    accepts(rule, date) {
      const weekday = weekdayOf(date.dayNumber);
      return rule.BYDAY.some((entry) => {
        if (entry.weekday !== weekday) return false;
        if (entry.nth === null) return true;
        const { fromStart, fromEnd } = weekdayPosition(rule, date);
        return entry.nth === fromStart || entry.nth === fromEnd;
      });
    },
  },
];

export function dayOfYear(date) {
  return date.dayNumber - toDayNumber(date.year, 1, 1) + 1;
}

/** Positions such as 2MO count within the year for a plain yearly rule, else within the month. */
export function positionScope(rule) {
  return rule.freq === 'YEARLY' && rule.BYMONTH.length === 0 ? 'year' : 'month';
}

/** Which Monday (or other weekday) of its month or year a date is, from both ends. */
export function weekdayPosition(rule, date) {
  const inYear = positionScope(rule) === 'year';
  const index = inYear ? dayOfYear(date) : date.day;
  const length = inYear ? daysInYear(date.year) : daysInMonth(date.year, date.month);
  return {
    fromStart: Math.floor((index - 1) / 7) + 1,
    fromEnd: -(Math.floor((length - index) / 7) + 1),
  };
}

export function describeDay(dayNumber) {
  const { year, month, day } = fromDayNumber(dayNumber);
  return { year, month, day, dayNumber };
}

const activeFilters = (rule) => DAY_FILTERS.filter(({ part }) => rule[part].length > 0);

export function rejectingFilters(rule, date) {
  return activeFilters(rule).filter(({ accepts }) => !accepts(rule, date));
}

/** How many frequency periods (days, weeks, months, years) a day is after DTSTART's. */
export function periodIndexOf({ start, rule }, dayNumber) {
  const from = fromDayNumber(start.day);
  const to = fromDayNumber(dayNumber);
  switch (rule.freq) {
    case 'DAILY':
      return dayNumber - start.day;
    case 'WEEKLY':
      return (startOfWeek(dayNumber, rule.wkst) - startOfWeek(start.day, rule.wkst)) / 7;
    case 'MONTHLY':
      return (to.year - from.year) * 12 + to.month - from.month;
    default:
      return to.year - from.year;
  }
}

/** First and last day of a period. */
export function periodAt({ start, rule }, index) {
  // Daily rules come here once per day, so they skip the date arithmetic.
  if (rule.freq === 'DAILY') return { first: start.day + index, last: start.day + index };
  const { year, month } = fromDayNumber(start.day);
  switch (rule.freq) {
    case 'WEEKLY': {
      const first = startOfWeek(start.day, rule.wkst) + index * 7;
      return { first, last: first + 6 };
    }
    case 'MONTHLY': {
      const months = year * 12 + month - 1 + index;
      const targetYear = Math.floor(months / 12);
      const targetMonth = (months % 12) + 1;
      const first = toDayNumber(targetYear, targetMonth, 1);
      return { first, last: first + daysInMonth(targetYear, targetMonth) - 1 };
    }
    default:
      return {
        first: toDayNumber(year + index, 1, 1),
        last: toDayNumber(year + index, 12, 31),
      };
  }
}

/** Times of day the rule asks for, in seconds after midnight. */
export function timesOfDay({ start, rule }) {
  if (start.form === 'date') return [0];
  return rule.BYHOUR.flatMap((hour) =>
    rule.BYMINUTE.flatMap((minute) =>
      rule.BYSECOND.map((second) => hour * 3600 + minute * 60 + second),
    ),
  );
}

/** Wall clock times the BY parts match in a period, before BYSETPOS picks from them. */
export function candidatesIn(schedule, index) {
  const { rule } = schedule;
  const { first, last } = periodAt(schedule, index);
  const filters = activeFilters(rule);
  const times = timesOfDay(schedule);
  const candidates = [];
  let day = first;
  while (day <= Math.min(last, LAST_DAY)) {
    const date = describeDay(day);
    if (rule.BYMONTH.length > 0 && !rule.BYMONTH.includes(date.month)) {
      // Nothing else in this month can match either.
      day += daysInMonth(date.year, date.month) - date.day + 1;
      continue;
    }
    if (filters.every(({ accepts }) => accepts(rule, date))) {
      for (const time of times) candidates.push(day * SECONDS_PER_DAY + time);
    }
    day += 1;
  }
  return candidates;
}

export function isPicked(rule, position, total) {
  return rule.BYSETPOS.length === 0 || holdsPosition(rule.BYSETPOS, position, total);
}

/**
 * Turns a wall clock time into an occurrence.
 * `key` orders occurrences, `wall` is what the clock really shows at that moment.
 */
export function toOccurrence({ start, exdates }, plannedWall) {
  if (start.form !== 'zoned') {
    return { key: plannedWall, wall: plannedWall, plannedWall, clock: 'normal', excluded: exdates.includes(plannedWall) };
  }
  const { instant, clock } = wallToInstant(start.zone, plannedWall);
  const wall = clock === 'skipped' ? instant + offsetAt(start.zone, instant) : plannedWall;
  return { key: instant, wall, plannedWall, clock, excluded: exdates.includes(instant) };
}

/** Occurrences one period plans, in planned order, whatever DTSTART, UNTIL or COUNT say. */
export function occurrencesIn(schedule, index) {
  const candidates = candidatesIn(schedule, index);
  return candidates
    .filter((_, i) => isPicked(schedule.rule, i + 1, candidates.length))
    .map((wall) => toOccurrence(schedule, wall));
}

/**
 * Sorts by real time and drops repeats. A time moved out of a clock change can
 * land on, or after, a time that was already planned.
 */
function mergeByTime(occurrences) {
  const byKey = new Map();
  for (const occurrence of occurrences) {
    const existing = byKey.get(occurrence.key);
    if (!existing || existing.clock === 'skipped') byKey.set(occurrence.key, occurrence);
  }
  return [...byKey.values()].sort((a, b) => a.key - b.key);
}

/**
 * Occurrences from a period onwards, in order, including those EXDATE removes
 * (they still use up COUNT, so callers have to see them).
 *
 * COUNT can only be honoured from the first period, which is why `number` is
 * null when starting later.
 */
export function* walk(schedule, fromIndex = 0) {
  const { start, rule } = schedule;
  const longestSilence = longestPossibleSilence(rule);
  let silence = 0;
  let number = 0;
  let pending = [];

  function* release(ready) {
    for (const occurrence of ready) {
      if (occurrence.key < start.key) continue;
      if (rule.until !== null && occurrence.key > rule.until) return true;
      number += 1;
      yield { ...occurrence, number: fromIndex === 0 ? number : null };
      if (fromIndex === 0 && number === rule.count) return true;
    }
    return false;
  }

  for (let index = fromIndex; periodAt(schedule, index).first <= LAST_DAY; index += rule.interval) {
    if (isPastUntil(schedule, index)) break;
    const found = occurrencesIn(schedule, index);
    if (found.length === 0) {
      silence += 1;
      if (silence >= longestSilence) break;
      continue;
    }
    silence = 0;
    // Hold back anything a clock change pushed past the start of this period.
    const earliest = Math.min(...found.map(({ key }) => key));
    const finished = yield* release(pending.filter(({ key }) => key < earliest));
    if (finished) return;
    pending = mergeByTime([...pending.filter(({ key }) => key >= earliest), ...found]);
  }
  yield* release(pending);
}

/** Whether a whole period is after UNTIL, with two days to spare for time zones. */
function isPastUntil(schedule, index) {
  const { until } = schedule.rule;
  return until !== null && (periodAt(schedule, index).first - 2) * SECONDS_PER_DAY > until;
}

/** The first `limit` occurrences, without those EXDATE removes. */
export function listOccurrences(schedule, limit) {
  const result = [];
  if (limit <= 0) return result;
  for (const occurrence of walk(schedule)) {
    if (occurrence.excluded) continue;
    result.push(occurrence);
    if (result.length === limit) break;
  }
  return result;
}
