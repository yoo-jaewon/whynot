/**
 * Answers "why is there nothing on this day?" for any day.
 *
 * The verdict comes from the expansion itself. The reasons come from the same
 * filter table the expansion uses. Nothing here decides on its own whether a
 * day belongs to the schedule.
 */
import { RuleError } from './errors.js';
import {
  MAX_YEAR,
  MIN_YEAR,
  SECONDS_PER_DAY,
  WEEKDAYS,
  daysInMonth,
  daysInYear,
  formatDay,
  formatSeconds,
  formatTime,
  toDayNumber,
  weekOf,
  weekdayOf,
} from './calendar.js';
import {
  candidatesIn,
  dayOfYear,
  describeDay,
  isPicked,
  longestPossibleSilence,
  periodAt,
  periodIndexOf,
  positionScope,
  rejectingFilters,
  timesOfDay,
  toOccurrence,
  walk,
  weekdayPosition,
} from './recur.js';

const MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];
const WEEKDAY_NAMES = [
  'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday',
];
const PERIOD_NAMES = { DAILY: 'day', WEEKLY: 'week', MONTHLY: 'month', YEARLY: 'year' };

export const plural = (count, noun) => `${count} ${noun}${count === 1 ? '' : 's'}`;

export function ordinal(number) {
  const lastTwo = number % 100;
  const suffix = lastTwo >= 11 && lastTwo <= 13 ? 'th' : ({ 1: 'st', 2: 'nd', 3: 'rd' }[number % 10] ?? 'th');
  return `${number}${suffix}`;
}

/** "last", "2nd last" or "3rd", for positions that may count from the end. */
function position(number) {
  if (number > 0) return ordinal(number);
  return number === -1 ? 'last' : `${ordinal(-number)} last`;
}

function joinWords(words) {
  if (words.length < 2) return words.join('');
  return `${words.slice(0, -1).join(', ')} or ${words.at(-1)}`;
}

const longDay = ({ year, month, day }) => `${day} ${MONTH_NAMES[month - 1]} ${year}`;

/** What each filter says when it turns a date away. */
const FILTER_TEXT = {
  BYMONTH: (rule, date) =>
    `It is in ${MONTH_NAMES[date.month - 1]}. The rule only covers ${joinWords(rule.BYMONTH.map((month) => MONTH_NAMES[month - 1]))}.`,
  BYWEEKNO(rule, date) {
    const { week, weeksInYear } = weekOf(date.dayNumber, rule.wkst);
    return `It is in week ${week} of ${weeksInYear}. The rule wants week ${joinWords(rule.BYWEEKNO.map(position))}.`;
  },
  BYYEARDAY: (rule, date) =>
    `It is day ${dayOfYear(date)} of ${daysInYear(date.year)}. The rule wants day ${joinWords(rule.BYYEARDAY.map(position))} of the year.`,
  BYMONTHDAY(rule, date) {
    const length = daysInMonth(date.year, date.month);
    const tooShort = rule.BYMONTHDAY.every((day) => Math.abs(day) > length);
    const wanted = `The rule wants the ${joinWords(rule.BYMONTHDAY.map((day) => (day > 0 ? ordinal(day) : `${position(day)} day`)))}.`;
    return tooShort
      ? `${MONTH_NAMES[date.month - 1]} ${date.year} has only ${length} days. ${wanted}`
      : `It is the ${ordinal(date.day)}. ${wanted}`;
  },
  BYDAY(rule, date) {
    const name = WEEKDAY_NAMES[weekdayOf(date.dayNumber)];
    const hasPositions = rule.BYDAY.some(({ nth }) => nth !== null);
    const wanted = joinWords(
      rule.BYDAY.map(({ nth, weekday }) => (nth === null ? WEEKDAY_NAMES[weekday] : `the ${position(nth)} ${WEEKDAY_NAMES[weekday]}`)),
    );
    if (!hasPositions) return `It is a ${name}. The rule wants ${wanted}.`;
    const scope = positionScope(rule);
    const { fromStart, fromEnd } = weekdayPosition(rule, date);
    const last = fromEnd === -1 ? ' and the last' : '';
    return `It is the ${ordinal(fromStart)}${last} ${name} of the ${scope}. The rule wants ${wanted}.`;
  },
};

/** Reads the day being asked about. A day that is not on the calendar is still a fair question. */
function parseAskedDay(text) {
  const match = /^(\d{4})-(\d\d)-(\d\d)$/.exec(String(text).trim());
  if (!match) throw new RuleError('bad-question', 'Write the day to ask about as 2027-02-28.');
  const [year, month, day] = match.slice(1).map(Number);
  if (year < MIN_YEAR || year > MAX_YEAR) {
    throw new RuleError('year-range', `Ask about a year from ${MIN_YEAR} to ${MAX_YEAR}.`);
  }
  if (month < 1 || month > 12 || day < 1 || day > 31) {
    throw new RuleError('bad-question', `${match[0]} is not a date. Months go to 12, days to 31.`);
  }
  const length = daysInMonth(year, month);
  return { exists: day <= length, year, month, day, length, dayNumber: toDayNumber(year, month, Math.min(day, length)) };
}

/**
 * @param schedule result of parseSchedule
 * @param {string} dayText the day to ask about, as 2027-02-28
 * @returns {{day: string, happens: boolean, occurrences: object[],
 *   reasons: {part: string, implied: boolean, text: string}[],
 *   previous: object|null, next: object|null}}
 */
export function explainDay(schedule, dayText) {
  const asked = parseAskedDay(dayText);
  const around = occurrencesAround(schedule, asked.dayNumber);

  if (!asked.exists) {
    const text = `${MONTH_NAMES[asked.month - 1]} ${asked.year} has only ${asked.length} days, so this date does not exist.`;
    const previous = around.on.at(-1) ?? around.previous;
    return {
      day: String(dayText).trim(), happens: false, occurrences: [],
      reasons: [{ part: 'CALENDAR', implied: false, text }], previous, next: around.next,
    };
  }

  const kept = around.on.filter(({ excluded }) => !excluded);
  return {
    day: formatDay(asked.dayNumber),
    happens: kept.length > 0,
    occurrences: kept,
    reasons: kept.length > 0 ? [] : reasonsAgainst(schedule, asked.dayNumber, around),
    previous: around.previous,
    next: around.next,
  };
}

export const wallDayOf = ({ wall }) => Math.floor(wall / SECONDS_PER_DAY);

/** Occurrences on a day, and the nearest ones that really happen on either side. */
function occurrencesAround(schedule, dayNumber) {
  const on = [];
  let previous = null;
  let lastNumber = null;
  for (const occurrence of walk(schedule, periodToStartFrom(schedule, dayNumber))) {
    const day = wallDayOf(occurrence);
    lastNumber = occurrence.number;
    if (day === dayNumber) on.push(occurrence);
    if (occurrence.excluded) continue;
    if (day < dayNumber) previous = occurrence;
    if (day > dayNumber) return { on, previous, next: occurrence, isUsedUp: false };
  }
  const isUsedUp = schedule.rule.count !== null && lastNumber === schedule.rule.count;
  return { on, previous, next: null, isUsedUp };
}

/**
 * Skips ahead to the last period before the day that has something in it.
 * COUNT rules have to be counted from the beginning.
 */
export function periodToStartFrom(schedule, dayNumber) {
  const { interval, count, until } = schedule.rule;
  if (count !== null) return 0;
  const lastDay = until === null ? dayNumber : Math.min(dayNumber, Math.floor(until / SECONDS_PER_DAY) + 1);
  const nearest = Math.floor(periodIndexOf(schedule, lastDay) / interval) * interval;
  const furthest = nearest - longestPossibleSilence(schedule.rule) * interval;
  for (let index = nearest; index > Math.max(0, furthest); index -= interval) {
    const hasEarlier = candidateOccurrences(schedule, index).some(
      (occurrence) =>
        !occurrence.excluded &&
        wallDayOf(occurrence) < dayNumber &&
        (until === null || occurrence.key <= until),
    );
    // One more period back, because a clock change can move an occurrence into this one.
    if (hasEarlier) return Math.max(0, index - interval);
  }
  return 0;
}

function candidateOccurrences(schedule, index) {
  const candidates = candidatesIn(schedule, index);
  return candidates
    .filter((_, i) => isPicked(schedule.rule, i + 1, candidates.length))
    .map((wall) => toOccurrence(schedule, wall));
}

/** Every condition that keeps the day out of the schedule, not just the first. */
function reasonsAgainst(schedule, dayNumber, around) {
  const { start, rule } = schedule;
  const reasons = [];
  const add = (part, text) => reasons.push({ part, implied: rule.implied.has(part), text });

  const date = describeDay(dayNumber);
  const planned = timesOfDay(schedule).map((time) => toOccurrence(schedule, dayNumber * SECONDS_PER_DAY + time));

  if (planned.every(({ key }) => key < start.key)) {
    add('DTSTART', `The schedule starts later, on ${formatMoment(start.day * SECONDS_PER_DAY + start.second, start)}.`);
  } else if (rule.until !== null && planned.every(({ key }) => key > rule.until)) {
    const zoneNote = start.form === 'zoned' ? ' UTC' : '';
    add('UNTIL', `The schedule ended before that. UNTIL is ${formatMoment(rule.until, start)}${zoneNote}.`);
  } else if (around.isUsedUp && around.on.length === 0) {
    add('COUNT', `The schedule was already over. COUNT stops it after ${plural(rule.count, 'occurrence')}.`);
  }

  const periodIndex = periodIndexOf(schedule, dayNumber);
  const isOffPeriod = periodIndex >= 0 && periodIndex % rule.interval !== 0;
  if (isOffPeriod) add('INTERVAL', intervalText(schedule, periodIndex));

  const rejecting = rejectingFilters(rule, date);
  for (const { part } of rejecting) add(part, FILTER_TEXT[part](rule, date));

  if (rejecting.length === 0 && !isOffPeriod && periodIndex >= 0) {
    const text = setPositionText(schedule, periodIndex, dayNumber);
    if (text) add('BYSETPOS', text);
  }
  if (around.on.length > 0) {
    add('EXDATE', `The rule covers this day, but EXDATE removes it.`);
  }
  if (reasons.length === 0) {
    // The rule accepts the day and nothing removed it, so the clock did.
    add('TZID', `Clocks in ${start.zone} skipped the planned time, which moved it to ${formatSeconds(planned[0].wall).replace('T', ' ')}.`);
  }
  return reasons;
}

function intervalText(schedule, periodIndex) {
  const { freq, interval } = schedule.rule;
  const unit = PERIOD_NAMES[freq];
  const before = periodIndex - (periodIndex % interval);
  const label = (index) => periodLabel(schedule, index);
  return `The rule runs every ${interval} ${unit}s and this ${unit} is off. The nearest ${unit}s that are on: ${label(before)} and ${label(before + interval)}.`;
}

export function periodLabel(schedule, index) {
  const { first } = periodAt(schedule, index);
  const date = describeDay(first);
  switch (schedule.rule.freq) {
    case 'MONTHLY':
      return `${MONTH_NAMES[date.month - 1]} ${date.year}`;
    case 'YEARLY':
      return String(date.year);
    case 'WEEKLY':
      return `the week of ${longDay(date)}`;
    default:
      return longDay(date);
  }
}

/** Explains BYSETPOS if it passed over every time on this day, else returns null. */
function setPositionText(schedule, periodIndex, dayNumber) {
  const { rule } = schedule;
  if (rule.BYSETPOS.length === 0) return null;
  const candidates = candidatesIn(schedule, periodIndex);
  const positions = candidates
    .map((wall, i) => ({ day: Math.floor(wall / SECONDS_PER_DAY), position: i + 1 }))
    .filter(({ day }) => day === dayNumber)
    .map((entry) => entry.position);
  if (positions.some((value) => isPicked(rule, value, candidates.length))) return null;
  const unit = PERIOD_NAMES[rule.freq];
  return `It is match ${joinWords(positions.map(String))} of ${candidates.length} in this ${unit}. BYSETPOS keeps only the ${joinWords(rule.BYSETPOS.map(position))}.`;
}

/** A moment in the form the schedule uses: a date, or a date with a time. */
export function formatMoment(wall, start) {
  const day = Math.floor(wall / SECONDS_PER_DAY);
  const date = `${WEEKDAYS[weekdayOf(day)]} ${formatDay(day)}`;
  return start.form === 'date' ? date : `${date} ${formatTime(wall - day * SECONDS_PER_DAY)}`;
}

/**
 * Months or years in which a rule stays silent without saying so, such as
 * February for "monthly on the 30th". Months that BYMONTH leaves out are not
 * gaps, because the author asked for that.
 */
export function findGaps(schedule, periods) {
  const { rule, start } = schedule;
  if (rule.freq !== 'MONTHLY' && rule.freq !== 'YEARLY') return [];
  const gaps = [];
  for (let checked = 0; checked < periods; checked += 1) {
    const index = checked * rule.interval;
    const { first, last } = periodAt(schedule, index);
    const date = describeDay(first);
    if (date.year > MAX_YEAR) break;
    if (rule.until !== null && first * SECONDS_PER_DAY > rule.until) break;
    const isLeftOut = rule.freq === 'MONTHLY' && rule.BYMONTH.length > 0 && !rule.BYMONTH.includes(date.month);
    const isBeforeStart = last <= start.day;
    if (!isLeftOut && !isBeforeStart && candidateOccurrences(schedule, index).length === 0) {
      gaps.push({ label: periodLabel(schedule, index), lastDay: formatDay(last) });
    }
  }
  return gaps;
}
