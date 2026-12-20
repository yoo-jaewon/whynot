/**
 * Wall clock time to real time, using the time zone data built into the runtime.
 *
 * All times are whole seconds since 1970-01-01T00:00:00. "Wall" seconds count
 * what a clock on the wall reads, "instant" seconds count UTC.
 */
import { RuleError } from './errors.js';
import { SECONDS_PER_DAY, toDayNumber } from './calendar.js';

const formatters = new Map();

function formatterFor(zone) {
  let formatter = formatters.get(zone);
  if (!formatter) {
    try {
      formatter = new Intl.DateTimeFormat('en-US', {
        timeZone: zone,
        calendar: 'gregory',
        numberingSystem: 'latn',
        hourCycle: 'h23',
        year: 'numeric',
        month: 'numeric',
        day: 'numeric',
        hour: 'numeric',
        minute: 'numeric',
        second: 'numeric',
      });
    } catch {
      throw new RuleError(
        'unknown-zone',
        `Unknown time zone "${zone}". Use an IANA name such as Europe/London.`,
      );
    }
    formatters.set(zone, formatter);
  }
  return formatter;
}

/** Throws if the runtime does not know the zone. */
export function assertZone(zone) {
  // Intl also accepts raw offsets such as +09:00, which iCalendar does not.
  if (!/^[A-Za-z]/.test(zone)) {
    throw new RuleError(
      'unknown-zone',
      `Unknown time zone "${zone}". Use an IANA name such as Asia/Seoul, not an offset.`,
    );
  }
  formatterFor(zone);
}

/** Seconds the zone is ahead of UTC at an instant. */
export function offsetAt(zone, instant) {
  const parts = {};
  for (const { type, value } of formatterFor(zone).formatToParts(instant * 1000)) {
    parts[type] = Number(value);
  }
  const wall =
    toDayNumber(parts.year, parts.month, parts.day) * SECONDS_PER_DAY +
    parts.hour * 3600 +
    parts.minute * 60 +
    parts.second;
  return wall - instant;
}

// Enough for decades of daily events, small enough to never matter for memory.
const MAX_CACHED_DAYS = 20_000;
const offsetsAtMidnight = new Map();

/** Offset at midnight UTC. Cached, because a rule may ask for 96 times on the same day. */
function offsetAtMidnight(zone, day) {
  const key = `${zone} ${day}`;
  let offset = offsetsAtMidnight.get(key);
  if (offset === undefined) {
    offset = offsetAt(zone, day * SECONDS_PER_DAY);
    if (offsetsAtMidnight.size >= MAX_CACHED_DAYS) offsetsAtMidnight.clear();
    offsetsAtMidnight.set(key, offset);
  }
  return offset;
}

/**
 * Finds the instant a wall clock time refers to.
 *
 * Clocks jump, so some wall times never happen and others happen twice.
 * RFC 5545 section 3.3.5 settles both: a time inside a gap is read with the
 * offset from before the gap, which moves it later, and a repeated time means
 * the first one.
 *
 * @returns {{instant: number, clock: 'normal' | 'skipped' | 'repeated'}}
 */
export function wallToInstant(zone, wall) {
  // No zone is more than a day from UTC, so these two offsets are the ones in
  // force on either side of any jump near this wall time. zones.test.js checks
  // that no zone jumps twice within the days between them.
  const day = Math.floor(wall / SECONDS_PER_DAY);
  const before = offsetAtMidnight(zone, day - 1);
  const after = offsetAtMidnight(zone, day + 2);
  if (before === after) return { instant: wall - before, clock: 'normal' };

  const candidates = [wall - before, wall - after].filter(
    (instant) => wall - instant === offsetAt(zone, instant),
  );
  if (candidates.length === 0) return { instant: wall - before, clock: 'skipped' };
  return {
    instant: Math.min(...candidates),
    clock: candidates.length === 2 ? 'repeated' : 'normal',
  };
}
