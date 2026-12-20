/**
 * Reads the DTSTART, RRULE and EXDATE lines of an iCalendar event.
 *
 * The parser is strict on purpose. A calendar that guesses what a broken rule
 * meant puts meetings on the wrong day without telling anyone, so every input
 * is either read exactly as RFC 5545 defines it or refused with a reason.
 */
import { RuleError } from './errors.js';
import {
  MAX_YEAR,
  MIN_YEAR,
  SECONDS_PER_DAY,
  WEEKDAYS,
  daysInMonth,
  fromDayNumber,
  toDayNumber,
  weekdayOf,
} from './calendar.js';
import { assertZone, wallToInstant } from './zone.js';

export const MAX_INPUT_LENGTH = 20_000;
export const MAX_COUNT = 10_000;
const MAX_INTERVAL = 100_000;
// Every 15 minutes. Without a cap, three long lists ask for 86400 times a day.
const MAX_TIMES_PER_DAY = 96;

const FREQUENCIES = ['DAILY', 'WEEKLY', 'MONTHLY', 'YEARLY'];
const SUB_DAILY = ['HOURLY', 'MINUTELY', 'SECONDLY'];

/** Number lists: the rule part, its range, and whether it may count from the end. */
const NUMBER_LISTS = {
  BYMONTH: { max: 12, min: 1 },
  BYWEEKNO: { max: 53, min: 1, signed: true },
  BYYEARDAY: { max: 366, min: 1, signed: true },
  BYMONTHDAY: { max: 31, min: 1, signed: true },
  BYHOUR: { max: 23, min: 0 },
  BYMINUTE: { max: 59, min: 0 },
  BYSECOND: { max: 59, min: 0 },
  BYSETPOS: { max: 366, min: 1, signed: true },
};
export const LIST_PARTS = [...Object.keys(NUMBER_LISTS), 'BYDAY'];
const KNOWN_PARTS = ['FREQ', 'INTERVAL', 'COUNT', 'UNTIL', 'WKST', ...LIST_PARTS];

const fail = (code, message) => {
  throw new RuleError(code, message);
};

// Error messages quote the input, which may be very long or contain newlines.
const quote = (text) => JSON.stringify(text.length > 60 ? `${text.slice(0, 57)}...` : text);

/**
 * @param {string} text iCalendar lines, one property each
 * @returns the schedule every other module works on
 */
export function parseSchedule(text) {
  if (typeof text !== 'string' || text.trim() === '') {
    fail('empty', 'Nothing to read. Give a DTSTART line and an RRULE line.');
  }
  if (text.length > MAX_INPUT_LENGTH) {
    fail('too-long', `Input is ${text.length} characters. The limit is ${MAX_INPUT_LENGTH}.`);
  }

  const properties = splitProperties(text);
  const only = (name) => {
    const found = properties.filter((property) => property.name === name);
    if (found.length === 0) fail('missing', `There is no ${name} line.`);
    if (found.length > 1) fail('repeated', `There are ${found.length} ${name} lines. Use one.`);
    return found[0];
  };

  const start = parseStart(only('DTSTART'));
  const ruleProperty = only('RRULE');
  if (ruleProperty.params.size > 0) fail('bad-param', 'RRULE takes no parameters.');
  const rule = parseRule(ruleProperty.value, start);
  const exdates = properties
    .filter((property) => property.name === 'EXDATE')
    .flatMap((property) => parseExdates(property, start));
  return { start, rule, exdates };
}

/** Splits text into properties, joining lines folded as in RFC 5545 section 3.1. */
function splitProperties(text) {
  const lines = text
    .replace(/\r\n?/g, '\n')
    .replace(/\n[ \t]/g, '')
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);

  return lines.map((line) => {
    const match = /^([A-Za-z-]+)((?:;[A-Za-z-]+=(?:"[^"]*"|[^";:]*))*):(.*)$/s.exec(line);
    if (!match) {
      fail('bad-line', `Cannot read ${quote(line)}. Lines look like RRULE:FREQ=DAILY.`);
    }
    const name = match[1].toUpperCase();
    if (!['DTSTART', 'RRULE', 'EXDATE'].includes(name)) {
      fail('unsupported-line', `${quote(name)} lines are not supported. Use DTSTART, RRULE and EXDATE.`);
    }
    const params = new Map();
    for (const [, key, value] of match[2].matchAll(/;([A-Za-z-]+)=("[^"]*"|[^";:]*)/g)) {
      if (params.has(key.toUpperCase())) fail('bad-param', `${name} repeats ${key}.`);
      params.set(key.toUpperCase(), value.replace(/^"|"$/g, ''));
    }
    return { name, params, value: match[3].trim() };
  });
}

/**
 * Reads 20270131, 20270131T090000 or 20270131T090000Z.
 * A date that is not on the calendar is an error, never rolled over.
 */
function parseMoment(text, where) {
  const match = /^(\d{4})(\d\d)(\d\d)(?:T(\d\d)(\d\d)(\d\d)(Z?))?$/.exec(text);
  if (!match) {
    fail('bad-date', `${where} has ${quote(text)}. Write 20270131 or 20270131T090000.`);
  }
  const [year, month, day] = match.slice(1, 4).map(Number);
  if (year < MIN_YEAR) {
    fail('year-range', `${where} is in year ${year}. Years ${MIN_YEAR} to ${MAX_YEAR} are supported.`);
  }
  if (month < 1 || month > 12) fail('bad-date', `${where} has month ${month}. Months are 1 to 12.`);
  if (day < 1 || day > daysInMonth(year, month)) {
    fail('bad-date', `${where} has day ${day}, but ${year}-${match[2]} has ${daysInMonth(year, month)} days.`);
  }
  const dayNumber = toDayNumber(year, month, day);
  if (match[4] === undefined) return { form: 'date', day: dayNumber, second: 0 };

  const [hour, minute, second] = match.slice(4, 7).map(Number);
  if (hour > 23 || minute > 59 || second > 59) {
    const leap = second === 60 ? ' Leap seconds are not supported.' : '';
    fail('bad-time', `${where} has time ${match[4]}:${match[5]}:${match[6]}, which no clock shows.${leap}`);
  }
  return {
    form: match[7] ? 'utc' : 'local',
    day: dayNumber,
    second: hour * 3600 + minute * 60 + second,
  };
}

/** Reads a DTSTART or EXDATE value together with its TZID and VALUE parameters. */
function parseZonedMoment(text, { name, params }) {
  for (const key of params.keys()) {
    if (key !== 'TZID' && key !== 'VALUE') fail('bad-param', `${name} does not take ${key}.`);
  }
  const moment = parseMoment(text, name);
  const valueType = params.get('VALUE')?.toUpperCase();
  if (valueType !== undefined && !['DATE', 'DATE-TIME'].includes(valueType)) {
    fail('bad-param', `${name} has VALUE=${valueType}. Use DATE or DATE-TIME.`);
  }
  if ((valueType === 'DATE' && moment.form !== 'date') || (valueType === 'DATE-TIME' && moment.form === 'date')) {
    fail('bad-param', `${name} says VALUE=${valueType}, but ${quote(text)} is not one.`);
  }
  const zone = params.get('TZID');
  if (zone === undefined) return { ...moment, zone: null };
  if (moment.form !== 'local') {
    fail('bad-param', `${name} has a TZID, so it needs a local time such as 20270131T090000.`);
  }
  assertZone(zone);
  return { ...moment, form: 'zoned', zone };
}

/**
 * A number that orders moments of the same schedule: UTC seconds when the
 * schedule is tied to real time, wall clock seconds when it is not.
 */
function keyOf({ form, day, second, zone }) {
  const wall = day * SECONDS_PER_DAY + second;
  return form === 'zoned' ? wallToInstant(zone, wall).instant : wall;
}

function parseStart(property) {
  const start = parseZonedMoment(property.value, property);
  return { ...start, key: keyOf(start) };
}

const FORM_NAMES = {
  date: 'a date (20270131)',
  local: 'a local time (20270131T090000)',
  utc: 'a UTC time (20270131T090000Z)',
  zoned: 'a time with TZID',
};

const isRealTime = (form) => form === 'utc' || form === 'zoned';

function parseExdates(property, start) {
  return property.value.split(',').map((text) => {
    const exdate = parseZonedMoment(text.trim(), property);
    const comparable = exdate.form === start.form || (isRealTime(exdate.form) && isRealTime(start.form));
    if (!comparable) {
      fail('exdate-type', `EXDATE is ${FORM_NAMES[exdate.form]}, but DTSTART is ${FORM_NAMES[start.form]}. They must match.`);
    }
    return keyOf(exdate);
  });
}

function parseRule(text, start) {
  const parts = splitRuleParts(text);
  const freq = parts.get('FREQ')?.toUpperCase();
  if (freq === undefined) fail('missing-freq', 'RRULE has no FREQ. Try FREQ=WEEKLY.');
  if (SUB_DAILY.includes(freq)) {
    fail('unsupported-freq', `FREQ=${freq} is not supported. WhyNot explains days: ${FREQUENCIES.join(', ')}.`);
  }
  if (!FREQUENCIES.includes(freq)) {
    fail('bad-freq', `FREQ=${quote(freq)} is not a frequency. Use ${FREQUENCIES.join(', ')}.`);
  }

  const rule = {
    freq,
    interval: parts.has('INTERVAL') ? parsePositive('INTERVAL', parts.get('INTERVAL'), MAX_INTERVAL) : 1,
    count: parts.has('COUNT') ? parsePositive('COUNT', parts.get('COUNT'), MAX_COUNT) : null,
    until: parts.has('UNTIL') ? parseUntil(parts.get('UNTIL'), start) : null,
    wkst: parts.has('WKST') ? parseWeekStart(parts.get('WKST')) : 0,
    BYDAY: parts.has('BYDAY') ? parseByDay(parts.get('BYDAY')) : [],
  };
  for (const [part, range] of Object.entries(NUMBER_LISTS)) {
    rule[part] = parts.has(part) ? parseNumberList(part, parts.get(part), range) : [];
  }
  assertPartsCombine(rule, start);
  const complete = { ...rule, ...impliedParts(rule, start) };
  const times = complete.BYHOUR.length * complete.BYMINUTE.length * complete.BYSECOND.length;
  if (times > MAX_TIMES_PER_DAY) {
    fail('too-many-times', `The rule asks for ${times} times a day. The limit is ${MAX_TIMES_PER_DAY}.`);
  }
  return complete;
}

function splitRuleParts(text) {
  if (text === '') fail('empty-rule', 'RRULE is empty. Try RRULE:FREQ=DAILY.');
  const parts = new Map();
  for (const piece of text.split(';')) {
    const [, name, value] = /^([A-Za-z]+)=(.+)$/.exec(piece.trim()) ?? [];
    if (!name) fail('bad-part', `Cannot read ${quote(piece)} in RRULE. Parts look like FREQ=DAILY.`);
    const key = name.toUpperCase();
    if (!KNOWN_PARTS.includes(key)) fail('unknown-part', `${quote(name)} is not an RRULE part.`);
    if (parts.has(key)) fail('repeated-part', `${key} appears twice. Use one, with commas between values.`);
    parts.set(key, value.trim());
  }
  return parts;
}

function parsePositive(part, text, max) {
  const value = /^\d{1,9}$/.test(text) ? Number(text) : NaN;
  if (!(value >= 1 && value <= max)) {
    fail('bad-number', `${part}=${quote(text)} must be a whole number from 1 to ${max}.`);
  }
  return value;
}

function parseNumberList(part, text, { min, max, signed = false }) {
  const values = text.split(',').map((item) => {
    const isNumber = signed ? /^[+-]?\d{1,3}$/.test(item) : /^\d{1,3}$/.test(item);
    const value = isNumber ? Number(item) : NaN;
    const size = signed ? Math.abs(value) : value;
    if (!(size >= min && size <= max)) {
      const range = signed ? `${min} to ${max} or -${max} to -${min}` : `${min} to ${max}`;
      fail('bad-number', `${part} has ${quote(item)}. Allowed: ${range}.`);
    }
    return value;
  });
  return [...new Set(values)].sort((a, b) => a - b);
}

function parseWeekStart(text) {
  const index = WEEKDAYS.indexOf(text.toUpperCase());
  if (index < 0) fail('bad-weekday', `WKST=${quote(text)} is not a weekday. Use ${WEEKDAYS.join(', ')}.`);
  return index;
}

/** Each entry is a weekday and an optional position: -1SU is the last Sunday. */
function parseByDay(text) {
  const entries = new Map();
  for (const item of text.split(',')) {
    const match = /^([+-]?\d{1,2})?([A-Z]{2})$/i.exec(item);
    const weekday = match ? WEEKDAYS.indexOf(match[2].toUpperCase()) : -1;
    if (weekday < 0) {
      fail('bad-weekday', `BYDAY has ${quote(item)}. Use ${WEEKDAYS.join(', ')}, or 2MO, -1FR.`);
    }
    const nth = match[1] === undefined ? null : Number(match[1]);
    if (nth === 0 || Math.abs(nth) > 53) {
      fail('bad-number', `BYDAY has ${quote(item)}. Positions go from 1 to 53 or -53 to -1.`);
    }
    entries.set(`${nth}/${weekday}`, { nth, weekday });
  }
  return [...entries.values()].sort((a, b) => a.nth - b.nth || a.weekday - b.weekday);
}

/** UNTIL must be written in the same form as DTSTART, or in UTC if DTSTART has a zone. */
function parseUntil(text, start) {
  const until = parseMoment(text.toUpperCase(), 'UNTIL');
  const expected = start.form === 'zoned' ? 'utc' : start.form;
  if (until.form !== expected) {
    const why = start.form === 'zoned' ? ' because DTSTART has a time zone' : ' to match DTSTART';
    fail('until-type', `UNTIL is ${FORM_NAMES[until.form]}. It must be ${FORM_NAMES[expected]}${why}.`);
  }
  return keyOf(until);
}

/** Refuses the combinations RFC 5545 section 3.3.10 rules out. */
function assertPartsCombine(rule, start) {
  const { freq } = rule;
  const has = (part) => rule[part].length > 0;
  const refuse = (message) => fail('bad-combination', message);

  if (rule.count !== null && rule.until !== null) refuse('Use COUNT or UNTIL, not both.');
  if (has('BYWEEKNO') && freq !== 'YEARLY') refuse('BYWEEKNO only works with FREQ=YEARLY.');
  if (has('BYYEARDAY') && freq !== 'YEARLY') refuse('BYYEARDAY only works with FREQ=YEARLY.');
  if (has('BYMONTHDAY') && freq === 'WEEKLY') refuse('BYMONTHDAY does not work with FREQ=WEEKLY.');
  if (rule.BYDAY.some(({ nth }) => nth !== null)) {
    if (freq !== 'MONTHLY' && freq !== 'YEARLY') {
      refuse('Positions in BYDAY, such as 2MO, only work with FREQ=MONTHLY or YEARLY.');
    }
    if (has('BYWEEKNO')) refuse('Positions in BYDAY, such as 2MO, do not work with BYWEEKNO.');
  }
  if (start.form === 'date' && (has('BYHOUR') || has('BYMINUTE') || has('BYSECOND'))) {
    refuse('BYHOUR, BYMINUTE and BYSECOND need a DTSTART with a time.');
  }
  if (has('BYSETPOS') && !LIST_PARTS.some((part) => part !== 'BYSETPOS' && has(part))) {
    refuse('BYSETPOS picks from what the other BY parts match, so it needs at least one of them.');
  }
}

/**
 * Whatever the rule leaves open comes from DTSTART: "FREQ=MONTHLY" starting on
 * the 31st means the 31st. Writing that down as ordinary parts means the rest
 * of the program has no special cases, and `implied` lets an explanation say
 * where the condition came from.
 */
function impliedParts(rule, start) {
  const { month, day } = fromDayNumber(start.day);
  const has = (part) => rule[part].length > 0;
  const weekday = { nth: null, weekday: weekdayOf(start.day) };
  const implied = {};

  if (rule.freq === 'WEEKLY' && !has('BYDAY')) implied.BYDAY = [weekday];
  if (rule.freq === 'MONTHLY' && !has('BYDAY') && !has('BYMONTHDAY')) implied.BYMONTHDAY = [day];
  if (rule.freq === 'YEARLY' && !has('BYDAY') && !has('BYMONTHDAY') && !has('BYYEARDAY')) {
    if (has('BYWEEKNO')) {
      implied.BYDAY = [weekday];
    } else {
      if (!has('BYMONTH')) implied.BYMONTH = [month];
      implied.BYMONTHDAY = [day];
    }
  }
  if (start.form !== 'date') {
    if (!has('BYHOUR')) implied.BYHOUR = [Math.floor(start.second / 3600)];
    if (!has('BYMINUTE')) implied.BYMINUTE = [Math.floor(start.second / 60) % 60];
    if (!has('BYSECOND')) implied.BYSECOND = [start.second % 60];
  }
  return { ...implied, implied: new Set(Object.keys(implied)) };
}
