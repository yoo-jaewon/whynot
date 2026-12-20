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
  occurrencesIn,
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

/** "week 2" or "the last week". */
const numbered = (noun, number) => (number > 0 ? `${noun} ${number}` : `the ${position(number)} ${noun}`);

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
    return `It is in week ${week} of ${weeksInYear}. The rule wants ${joinWords(rule.BYWEEKNO.map((wanted) => numbered('week', wanted)))}.`;
  },
  BYYEARDAY: (rule, date) =>
    `It is day ${dayOfYear(date)} of ${daysInYear(date.year)}. The rule wants ${joinWords(rule.BYYEARDAY.map((day) => numbered('day', day)))} of the year.`,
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
  const kept = around.on.filter(({ excluded }) => !excluded);

  if (!asked.exists) {
    const text = `${MONTH_NAMES[asked.month - 1]} ${asked.year} has only ${asked.length} days, so this date does not exist.`;
    const previous = kept.at(-1) ?? around.previous;
    return {
      day: String(dayText).trim(), happens: false, occurrences: [],
      reasons: [{ part: 'CALENDAR', implied: false, text }], previous, next: around.next,
    };
  }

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

/**
 * Occurrences on a day, and the nearest ones that really happen on either side.
 * `last` is the occurrence that used up COUNT, if that came before the search ended.
 */
function occurrencesAround(schedule, dayNumber) {
  const on = [];
  let previous = null;
  let last = null;
  for (const occurrence of walk(schedule, periodToStartFrom(schedule, dayNumber))) {
    const day = wallDayOf(occurrence);
    if (occurrence.number !== null && occurrence.number === schedule.rule.count) last = occurrence;
    if (day === dayNumber) on.push(occurrence);
    if (occurrence.excluded) continue;
    if (day < dayNumber) previous = occurrence;
    if (day > dayNumber) return { on, previous, next: occurrence, last: null };
  }
  return { on, previous, next: null, last };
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
    const hasEarlier = occurrencesIn(schedule, index).some(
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

/**
 * Every condition that keeps the day out of the schedule, not just the first.
 *
 * If the rule turns the whole day away, the reasons are about the day. If it
 * does not, each planned time of the day is looked at on its own, because one
 * can be too early while another is dropped by BYSETPOS.
 */
function reasonsAgainst(schedule, dayNumber, around) {
  const { rule } = schedule;
  const toReason = ([part, text]) => ({ part, implied: rule.implied.has(part), text });
  const planned = timesOfDay(schedule).map((time) =>
    toOccurrence(schedule, dayNumber * SECONDS_PER_DAY + time),
  );
  const againstDay = reasonsAgainstDay(schedule, dayNumber);

  if (againstDay.length > 0) {
    const outside = outsideReason(schedule, planned, around.last);
    return [...(outside ? [outside] : []), ...againstDay].map(toReason);
  }
  return reasonsAgainstTimes(schedule, dayNumber, planned, around).map(toReason);
}

/** The rule parts that turn the whole day away. */
function reasonsAgainstDay(schedule, dayNumber) {
  const { rule } = schedule;
  const date = describeDay(dayNumber);
  const periodIndex = periodIndexOf(schedule, dayNumber);
  const reasons = rejectingFilters(rule, date).map(({ part }) => [part, FILTER_TEXT[part](rule, date)]);
  if (periodIndex >= 0 && periodIndex % rule.interval !== 0) {
    reasons.unshift(['INTERVAL', intervalText(schedule, periodIndex)]);
  }
  return reasons;
}

/** Whether all the given occurrences are before the start or after the end. */
function outsideReason({ start, rule }, occurrences, last) {
  const all = (test) => occurrences.every(({ key }) => test(key));
  if (all((key) => key < start.key)) {
    return ['DTSTART', `The schedule starts later, on ${formatMoment(start.day * SECONDS_PER_DAY + start.second, start)}.`];
  }
  if (rule.until !== null && all((key) => key > rule.until)) {
    const zoneNote = start.form === 'zoned' ? ' UTC' : '';
    return ['UNTIL', `The schedule ended before that. UNTIL is ${formatMoment(rule.until, start)}${zoneNote}.`];
  }
  if (last !== null && all((key) => key > last.key)) {
    return ['COUNT', `The schedule was already over. COUNT stops it after ${plural(rule.count, 'occurrence')}.`];
  }
  return null;
}

/** Why each time planned for a day the rule accepts still does not happen. */
function reasonsAgainstTimes(schedule, dayNumber, planned, around) {
  const { start } = schedule;
  const positions = unpickedPositions(schedule, dayNumber);
  const byText = new Map();
  for (const occurrence of planned) {
    const reasons = [outsideReason(schedule, [occurrence], around.last), positions.get(occurrence.plannedWall)];
    if (occurrence.excluded) reasons.push(['EXDATE', 'The rule covers this day, but EXDATE removes it.']);
    if (!reasons.some(Boolean)) {
      // The rule accepts this time and nothing removed it, so the clock did.
      const landed = formatSeconds(occurrence.wall).replace('T', ' ');
      reasons.push(['TZID', `Clocks in ${start.zone} skipped the planned time, which moved it to ${landed}.`]);
    }
    for (const [part, text] of reasons.filter(Boolean)) {
      const times = byText.get(text)?.times ?? [];
      byText.set(text, { part, times: [...times, occurrence.plannedWall] });
    }
  }
  return [...byText].map(([text, { part, times }]) => {
    if (times.length === planned.length) return [part, text];
    const clock = times.map((wall) => formatTime(wall - dayNumber * SECONDS_PER_DAY));
    return [part, `Planned for ${clock.join(', ')}: ${text}`];
  });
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

/** The times of a day that BYSETPOS passes over, each with its reason. */
function unpickedPositions(schedule, dayNumber) {
  const { rule } = schedule;
  const unpicked = new Map();
  const periodIndex = periodIndexOf(schedule, dayNumber);
  if (rule.BYSETPOS.length === 0 || periodIndex < 0) return unpicked;
  const candidates = candidatesIn(schedule, periodIndex);
  const kept = `BYSETPOS keeps only the ${joinWords(rule.BYSETPOS.map(position))}.`;
  const matches = [];
  candidates.forEach((wall, i) => {
    if (Math.floor(wall / SECONDS_PER_DAY) !== dayNumber || isPicked(rule, i + 1, candidates.length)) return;
    matches.push(i + 1);
    unpicked.set(wall, null);
  });
  const text = `It is match ${joinWords(matches.map(String))} of ${candidates.length} in this ${PERIOD_NAMES[rule.freq]}. ${kept}`;
  for (const wall of unpicked.keys()) unpicked.set(wall, ['BYSETPOS', text]);
  return unpicked;
}

/** A moment in the form the schedule uses: a date, or a date with a time. */
export function formatMoment(wall, start) {
  const day = Math.floor(wall / SECONDS_PER_DAY);
  const date = `${WEEKDAYS[weekdayOf(day)]} ${formatDay(day)}`;
  return start.form === 'date' ? date : `${date} ${formatTime(wall - day * SECONDS_PER_DAY)}`;
}

/** The day a schedule ends, or null if it goes on or never happens. */
function lastDayOf(schedule) {
  const { count, until } = schedule.rule;
  if (until !== null) return Math.floor(until / SECONDS_PER_DAY);
  if (count === null) return null;
  return wallDayOf([...walk(schedule)].at(-1) ?? { wall: Infinity });
}

/**
 * Months or years in which a rule stays silent without saying so, such as
 * February for "monthly on the 30th". Months that BYMONTH leaves out are not
 * gaps, because the author asked for that.
 */
export function findGaps(schedule, periods) {
  const { rule, start } = schedule;
  if (rule.freq !== 'MONTHLY' && rule.freq !== 'YEARLY') return [];
  const end = lastDayOf(schedule);
  const gaps = [];
  for (let checked = 0; checked < periods; checked += 1) {
    const index = checked * rule.interval;
    const { first, last } = periodAt(schedule, index);
    const date = describeDay(first);
    if (date.year > MAX_YEAR) break;
    if (end !== null && first > end) break;
    const isLeftOut = rule.freq === 'MONTHLY' && rule.BYMONTH.length > 0 && !rule.BYMONTH.includes(date.month);
    const isBeforeStart = last <= start.day;
    if (!isLeftOut && !isBeforeStart && occurrencesIn(schedule, index).length === 0) {
      gaps.push({ label: periodLabel(schedule, index), lastDay: formatDay(last) });
    }
  }
  return gaps;
}
