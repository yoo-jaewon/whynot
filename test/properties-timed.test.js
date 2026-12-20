/**
 * The same idea as properties.test.js, for schedules with times, time zones and
 * EXDATE, where one day can have several planned times that fail for different
 * reasons.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { explainDay, listOccurrences, parseSchedule, suggestRepair } from '../src/index.js';
import { formatDay } from '../src/calendar.js';
import { ALL_MONTHS, EFFORT, forRandomSchedules, randomTimedSchedule } from '../support/helpers.js';

/** The schedule as if the conditions named in the reasons had never been written. */
function withoutReasons(schedule, parts) {
  const rule = { ...schedule.rule };
  for (const part of parts) {
    if (part === 'UNTIL') rule.until = null;
    else if (part === 'COUNT') rule.count = null;
    else if (part === 'INTERVAL') rule.interval = 1;
    // Dropping BYMONTH would make positions such as 2MO count within the year.
    else if (part === 'BYMONTH') rule.BYMONTH = ALL_MONTHS;
    else if (part.startsWith('BY')) rule[part] = [];
  }
  // More days in the schedule use up COUNT sooner, which would be a new reason.
  if (parts.some((part) => part.startsWith('BY') || part === 'INTERVAL')) rule.count = null;
  return { ...schedule, rule, exdates: parts.includes('EXDATE') ? [] : schedule.exdates };
}

test('the reasons are complete: without the conditions they name, the day happens', () => {
  const seen = new Map();
  forRandomSchedules(8, 2500, (text, schedule, random) => {
    const day = formatDay(schedule.start.day + random.int(-1, random.pick([3, 60, 800])));
    const { happens, reasons } = explainDay(schedule, day);
    for (const { text: reason } of reasons) assert.doesNotMatch(reason, /null|undefined|NaN/, `${text} on ${day}`);
    if (happens) return;
    const parts = [...new Set(reasons.map(({ part }) => part))];
    assert.ok(parts.length > 0, `${text} on ${day} has no reason`);
    for (const part of parts) seen.set(part, (seen.get(part) ?? 0) + 1);
    // No edit undoes the start or a clock change. And letting more days in
    // changes which ones BYSETPOS picks, so there the claim does not hold.
    const changesPicks = schedule.rule.BYSETPOS.length > 0 && !parts.includes('BYSETPOS');
    if (parts.includes('DTSTART') || parts.includes('TZID') || changesPicks) return;
    const { happens: happensWithout } = explainDay(withoutReasons(schedule, parts), day);
    assert.ok(happensWithout, `${text} on ${day} still missing without ${parts}`);
  }, randomTimedSchedule);
  if (EFFORT >= 1) {
    for (const part of ['DTSTART', 'UNTIL', 'COUNT', 'INTERVAL', 'BYDAY', 'BYSETPOS', 'EXDATE']) {
      assert.ok(seen.get(part) >= 5, `${part} came up ${seen.get(part) ?? 0} times`);
    }
  }
});

test('with times and zones too, the explanation and the list agree', () => {
  forRandomSchedules(9, 400, (text, schedule, random) => {
    const listed = listOccurrences(schedule, 400);
    const lastListed = listed.length === 400 ? Math.floor(listed.at(-1).wall / 86400) - 1 : Infinity;
    const days = new Set(listed.map(({ wall }) => Math.floor(wall / 86400)));
    for (let i = 0; i < 25; i += 1) {
      const day = schedule.start.day + random.int(-2, 200);
      if (day > lastListed) continue;
      assert.equal(explainDay(schedule, formatDay(day)).happens, days.has(day), `${text} on ${formatDay(day)}`);
    }
  }, randomTimedSchedule);
});

test('a repair with times and zones includes the day and never removes one', () => {
  let repaired = 0;
  forRandomSchedules(10, 300, (text, schedule, random) => {
    const day = formatDay(schedule.start.day + random.int(0, 300));
    const repair = suggestRepair(schedule, day);
    if (!repair) return;
    repaired += 1;
    assert.equal(explainDay(parseSchedule(repair.schedule), day).happens, true, `${text} on ${day}`);
    if (schedule.rule.BYSETPOS.length === 0) assert.deepEqual(repair.removed, [], `${text} on ${day}`);
  }, randomTimedSchedule);
  assert.ok(repaired > 80 * Math.min(EFFORT, 1), `only ${repaired} repairs`);
});
