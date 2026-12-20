/**
 * Suggests a rule that does include a day.
 *
 * A suggestion is never trusted because it looks right. Each one is written
 * out, parsed again, and expanded again, and it is only offered if the day is
 * now there. The same run measures which other days would change.
 */
import { RuleError } from './errors.js';
import {
  SECONDS_PER_DAY,
  WEEKDAYS,
  daysInMonth,
  daysInYear,
  formatDay,
  formatSeconds,
  toDayNumber,
  weekOf,
  weekdayOf,
} from './calendar.js';
import { explainDay, periodToStartFrom, wallDayOf } from './explain.js';
import { LIST_PARTS, MAX_COUNT, parseSchedule } from './parse.js';
import {
  candidatesIn,
  dayOfYear,
  describeDay,
  periodIndexOf,
  timesOfDay,
  toOccurrence,
  walk,
  weekdayPosition,
} from './recur.js';
import { offsetAt } from './zone.js';

const MAX_ROUNDS = 5;
const COMPARED_DAYS = 366;

const compact = (seconds) => formatSeconds(seconds).replace(/[-:]/g, '');

function formatKey(key, { form }) {
  if (form === 'date') return compact(key).slice(0, 8);
  return form === 'local' ? compact(key) : `${compact(key)}Z`;
}

/** Writes a rule back as text. Parts taken from DTSTART are left out, as in the input. */
export function formatRule({ start, rule }) {
  const parts = [`FREQ=${rule.freq}`];
  if (rule.interval !== 1) parts.push(`INTERVAL=${rule.interval}`);
  if (rule.count !== null) parts.push(`COUNT=${rule.count}`);
  if (rule.until !== null) parts.push(`UNTIL=${formatKey(rule.until, start)}`);
  if (rule.wkst !== 0) parts.push(`WKST=${WEEKDAYS[rule.wkst]}`);
  for (const part of LIST_PARTS) {
    if (rule[part].length === 0 || rule.implied.has(part)) continue;
    const values = part === 'BYDAY' ? rule.BYDAY.map(({ nth, weekday }) => `${nth ?? ''}${WEEKDAYS[weekday]}`) : rule[part];
    parts.push(`${part}=${values.join(',')}`);
  }
  return parts.join(';');
}

export function formatSchedule(schedule) {
  const { start, exdates } = schedule;
  const wall = start.day * SECONDS_PER_DAY + start.second;
  const param = { date: ';VALUE=DATE', zoned: `;TZID=${start.zone}` }[start.form] ?? '';
  const lines = [
    `DTSTART${param}:${formatKey(wall, start.form === 'zoned' ? { form: 'local' } : start)}`,
    `RRULE:${formatRule(schedule)}`,
  ];
  if (exdates.length > 0) {
    const exdateParam = start.form === 'date' ? ';VALUE=DATE' : '';
    lines.push(`EXDATE${exdateParam}:${exdates.map((key) => formatKey(key, start)).join(',')}`);
  }
  return lines.join('\n');
}

const DAY_PARTS = ['BYMONTH', 'BYWEEKNO', 'BYYEARDAY', 'BYMONTHDAY', 'BYDAY'];

/**
 * Replaces rule parts. DTSTART only fills in days for a rule that names none,
 * so as soon as one day part is written down, the others have to be as well.
 */
function withRule(schedule, changes) {
  const namesDays = DAY_PARTS.some((part) => part in changes);
  const implied = new Set(
    [...schedule.rule.implied].filter((part) => !(namesDays && DAY_PARTS.includes(part))),
  );
  return { ...schedule, rule: { ...schedule.rule, ...changes, implied } };
}

/**
 * Adds a position to a list. A list that counts from the end keeps doing so:
 * next to "the last workday" belongs "the 2nd last", not "the 22nd".
 */
function withPosition(schedule, part, fromStart, total) {
  const list = schedule.rule[part];
  const countsFromEnd = list.length > 0 && list.every((value) => value < 0);
  const value = countsFromEnd ? fromStart - total - 1 : fromStart;
  return withRule(schedule, { [part]: [...list, value].sort((x, y) => x - y) });
}

/**
 * One edit per reason. INTERVAL, DTSTART and TZID are missing on purpose:
 * changing those gives a different schedule, not a repaired one. COUNT is not
 * here because withCountRestored takes care of it.
 */
const EDITS = {
  BYMONTH: (schedule, date) => withPosition(schedule, 'BYMONTH', date.month, 12),
  BYWEEKNO(schedule, date) {
    const { week, weeksInYear } = weekOf(date.dayNumber, schedule.rule.wkst);
    return withPosition(schedule, 'BYWEEKNO', week, weeksInYear);
  },
  BYYEARDAY: (schedule, date) =>
    withPosition(schedule, 'BYYEARDAY', dayOfYear(date), daysInYear(date.year)),
  BYMONTHDAY: (schedule, date) =>
    withPosition(schedule, 'BYMONTHDAY', date.day, daysInMonth(date.year, date.month)),
  BYDAY(schedule, date) {
    const { rule } = schedule;
    const { fromStart, fromEnd } = weekdayPosition(rule, date);
    const countsFromEnd = rule.BYDAY.every(({ nth }) => nth < 0);
    const hasPositions = rule.BYDAY.some(({ nth }) => nth !== null);
    const numbered = countsFromEnd ? fromEnd : fromStart;
    const entry = { nth: hasPositions ? numbered : null, weekday: weekdayOf(date.dayNumber) };
    return withRule(schedule, { BYDAY: [...rule.BYDAY, entry] });
  },
  BYSETPOS(schedule, date) {
    const candidates = candidatesIn(schedule, periodIndexOf(schedule, date.dayNumber));
    const index = candidates.findIndex((wall) => wall >= date.dayNumber * SECONDS_PER_DAY);
    return withPosition(schedule, 'BYSETPOS', index + 1, candidates.length);
  },
  UNTIL(schedule, date) {
    const lastTime = timesOfDay(schedule).at(-1);
    const { key } = toOccurrence(schedule, date.dayNumber * SECONDS_PER_DAY + lastTime);
    return withRule(schedule, { until: key });
  },
  EXDATE(schedule, date) {
    const { start, exdates } = schedule;
    const wallOf = (key) => (start.form === 'zoned' ? key + offsetAt(start.zone, key) : key);
    return {
      ...schedule,
      exdates: exdates.filter((key) => Math.floor(wallOf(key) / SECONDS_PER_DAY) !== date.dayNumber),
    };
  },
};

/** Writes an edited schedule out and reads it back, so every parser rule applies to it too. */
function reread(schedule) {
  try {
    return parseSchedule(formatSchedule(schedule));
  } catch (error) {
    if (error instanceof RuleError) return null;
    throw error;
  }
}

/** Edits away each reason until the day appears. One fix can uncover another, such as BYSETPOS. */
function editUntilIncluded(schedule, date) {
  let current = schedule;
  for (let round = 0; round < MAX_ROUNDS; round += 1) {
    const { happens, reasons } = explainDay(current, formatDay(date.dayNumber));
    if (happens) return current;
    for (const { part } of reasons) {
      const edited = EDITS[part]?.(current, date);
      if (!edited) return null;
      current = edited;
    }
    current = reread(current);
    if (!current) return null;
  }
  return null;
}

/**
 * The usual fix for "on the 31st": take the 31st, or the last day of a month
 * that is shorter. RFC 5545 has no direct way to say it, but listing the
 * possible last days and keeping the latest one does the same.
 */
function moveToMonthEnd(schedule, date) {
  const { rule } = schedule;
  const [wanted] = rule.BYMONTHDAY;
  const isMonthEnd = date.day === daysInMonth(date.year, date.month);
  const picksOneDay =
    (rule.freq === 'MONTHLY' || (rule.freq === 'YEARLY' && rule.BYMONTH.length === 1)) &&
    rule.BYMONTHDAY.length === 1 &&
    rule.BYDAY.length === 0 &&
    rule.BYYEARDAY.length === 0 &&
    rule.BYSETPOS.length === 0 &&
    timesOfDay(schedule).length === 1;
  if (!picksOneDay || !isMonthEnd || wanted <= date.day) return null;
  const lastDays = [28, 29, 30, 31].filter((day) => day <= wanted);
  return reread(withRule(schedule, { BYMONTHDAY: lastDays, BYSETPOS: [-1] }));
}

/** The days from `first` to `last` on which something happens. */
export function daysWithin(schedule, first, last) {
  const days = new Set();
  for (const occurrence of walk(schedule, periodToStartFrom(schedule, first))) {
    const day = wallDayOf(occurrence);
    if (day > last) break;
    if (day >= first && !occurrence.excluded) days.add(day);
  }
  return days;
}

/**
 * Puts COUNT back on an edited schedule, raised so that the new days do not push
 * out the ones that were there. Returns null if that takes a COUNT over the limit.
 */
function withCountRestored(original, edited, dayNumber) {
  const { count } = original.rule;
  if (count === null) return edited;
  const lastKey = [...walk(original)].at(-1)?.key ?? -Infinity;
  let needed = 0;
  for (const { key, wall } of walk(edited)) {
    if (key > lastKey && Math.floor(wall / SECONDS_PER_DAY) > dayNumber) break;
    needed += 1;
    if (needed > MAX_COUNT) return null;
  }
  return reread(withRule(edited, { count: Math.max(count, needed) }));
}

/** Days within a year either side that the edit adds or removes, apart from the day asked for. */
function sideEffects(before, after, dayNumber) {
  const range = [dayNumber - COMPARED_DAYS, dayNumber + COMPARED_DAYS];
  const old = daysWithin(before, ...range);
  const fresh = daysWithin(after, ...range);
  const onlyIn = (a, b) => [...a].filter((day) => !b.has(day) && day !== dayNumber).map(formatDay);
  return { added: onlyIn(fresh, old), removed: onlyIn(old, fresh) };
}

/**
 * @returns {{rule: string, schedule: string, day: string, added: string[], removed: string[]}|null}
 *   the edit that disturbs the fewest other days, or null if none works
 */
export function suggestRepair(schedule, dayText) {
  const explained = explainDay(schedule, dayText);
  if (explained.happens) return null;
  const [year, month, day] = explained.day.split('-').map(Number);
  // For 30 February, the day to rescue is the last day February does have.
  const date = describeDay(toDayNumber(year, month, Math.min(day, daysInMonth(year, month))));
  const dayToAdd = formatDay(date.dayNumber);
  if (explainDay(schedule, dayToAdd).happens) return null;

  const unlimited = withRule(schedule, { count: null });
  return (
    [moveToMonthEnd(unlimited, date), editUntilIncluded(unlimited, date)]
      .map((edited) => edited && withCountRestored(schedule, edited, date.dayNumber))
      .filter((edited) => edited && explainDay(edited, dayToAdd).happens)
      .map((edited) => ({
        rule: formatRule(edited),
        schedule: formatSchedule(edited),
        day: dayToAdd,
        ...sideEffects(schedule, edited, date.dayNumber),
      }))
      .sort((a, b) => a.added.length + a.removed.length - b.added.length - b.removed.length)[0] ?? null
  );
}
