import { listOccurrences, parseSchedule } from '../src/index.js';
import { formatSeconds } from '../src/calendar.js';

/** Occurrences as short text: dates for all-day schedules, otherwise local date and time. */
export function expand(text, limit = 10) {
  const schedule = parseSchedule(text);
  return listOccurrences(schedule, limit).map(({ wall }) => {
    const local = formatSeconds(wall);
    return schedule.start.form === 'date' ? local.slice(0, 10) : local;
  });
}

export const allDay = (date, rule, ...more) => [`DTSTART:${date}`, `RRULE:${rule}`, ...more].join('\n');

/** Small seeded generator, so a failing random case can be repeated from its number. */
export function randomFrom(seed) {
  let state = seed >>> 0;
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
  const int = (min, max) => min + Math.floor(next() * (max - min + 1));
  const pick = (items) => items[int(0, items.length - 1)];
  const some = (items, most) => {
    const pool = [...items];
    return Array.from({ length: int(1, most) }, () => pool.splice(int(0, pool.length - 1), 1)[0]);
  };
  return { chance: (p) => next() < p, int, pick, some };
}

const range = (from, to) => Array.from({ length: to - from + 1 }, (_, i) => from + i);
const signed = (max) => [...range(1, max), ...range(1, max).map((n) => -n)];
const DAYS = ['MO', 'TU', 'WE', 'TH', 'FR', 'SA', 'SU'];

/** A random valid all-day schedule. Covers every rule part that limits days. */
export function randomSchedule(random) {
  const freq = random.pick(['DAILY', 'WEEKLY', 'MONTHLY', 'YEARLY']);
  const parts = [`FREQ=${freq}`];
  const dayParts = [];
  if (random.chance(0.5)) parts.push(`INTERVAL=${random.int(1, 4)}`);
  if (random.chance(0.25)) dayParts.push(`BYMONTH=${random.some(range(1, 12), 4)}`);
  const usesWeekNo = freq === 'YEARLY' && random.chance(0.2);
  if (usesWeekNo) dayParts.push(`BYWEEKNO=${random.some(signed(53), 4)}`);
  if (freq === 'YEARLY' && random.chance(0.2)) dayParts.push(`BYYEARDAY=${random.some(signed(366), 12)}`);
  if (freq !== 'WEEKLY' && random.chance(0.35)) dayParts.push(`BYMONTHDAY=${random.some(signed(31), 6)}`);
  if (random.chance(0.45)) {
    const canCount = ['MONTHLY', 'YEARLY'].includes(freq) && !usesWeekNo && random.chance(0.5);
    const most = freq === 'YEARLY' ? 20 : 5;
    const days = random.some(DAYS, 4);
    dayParts.push(`BYDAY=${canCount ? days.map((day) => `${random.pick(signed(most))}${day}`) : days}`);
  }
  if (dayParts.length > 0 && random.chance(0.25)) dayParts.push(`BYSETPOS=${random.some(signed(4), 2)}`);
  if (random.chance(0.3)) parts.push(`WKST=${random.pick(DAYS)}`);
  const year = random.int(1996, 2040);
  const pad = (n) => String(n).padStart(2, '0');
  const date = () => `${pad(random.int(1, 12))}${pad(random.int(1, 28))}`;
  if (random.chance(0.2)) parts.push(`COUNT=${random.int(1, 20)}`);
  else if (random.chance(0.2)) parts.push(`UNTIL=${year + random.int(1, 5)}${date()}`);
  return `DTSTART:${year}${date()}\nRRULE:${[...parts, ...dayParts].join(';')}`;
}

const ZONES = ['America/New_York', 'America/Nuuk', 'Australia/Lord_Howe', 'Asia/Seoul', 'Pacific/Apia'];

/**
 * A random schedule with times: in a zone, in UTC or floating, often several
 * times a day, and sometimes with a few of its own occurrences removed.
 */
export function randomTimedSchedule(random) {
  const [startLine, ruleLine] = randomSchedule(random).split('\n');
  const form = random.pick(['zoned', 'zoned', 'utc', 'floating']);
  const suffix = form === 'utc' ? 'Z' : '';
  const untilSuffix = form === 'floating' ? '' : 'Z';
  const time = () => `T${String(random.pick([0, 2, 8, 12, 23])).padStart(2, '0')}${random.pick(['00', '30'])}00`;
  const param = form === 'zoned' ? `;TZID=${random.pick(ZONES)}` : '';
  const start = startLine.replace('DTSTART:', `DTSTART${param}:`) + time() + suffix;
  let rule = ruleLine.replace(/UNTIL=\d{8}/, (until) => until + time() + untilSuffix);
  if (random.chance(0.6)) rule += `;BYHOUR=${random.some([0, 2, 8, 12, 23], 3)}`;
  if (random.chance(0.2)) rule += ';BYMINUTE=0,30';
  const text = `${start}\n${rule}`;
  if (random.chance(0.6)) return text;
  const removed = listOccurrences(parseSchedule(text), 12).filter(() => random.chance(0.4));
  if (removed.length === 0) return text;
  const exdates = removed.map(({ key }) => formatSeconds(key).replace(/[-:]/g, '') + untilSuffix);
  return `${text}\nEXDATE:${exdates}`;
}

// WHYNOT_EFFORT=3 npm test tries three times as many.
export const EFFORT = Number(process.env.WHYNOT_EFFORT ?? 1);

export function forRandomSchedules(seed, cases, check, make = randomSchedule) {
  const random = randomFrom(seed);
  for (let i = 0; i < Math.ceil(cases * EFFORT); i += 1) {
    const text = make(random);
    check(text, parseSchedule(text), random);
  }
}

export const ALL_MONTHS = range(1, 12);
