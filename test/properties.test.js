/** Statements that must hold for any schedule, tried on many random ones. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { RuleError, explainDay, formatSchedule, parseSchedule, suggestRepair } from '../src/index.js';
import { formatDay } from '../src/calendar.js';
import { rejectingFilters, describeDay } from '../src/recur.js';
import { expand, randomFrom, randomSchedule } from '../support/helpers.js';

// WHYNOT_EFFORT=3 npm test tries three times as many.
const EFFORT = Number(process.env.WHYNOT_EFFORT ?? 1);

function forRandomSchedules(seed, cases, check) {
  const random = randomFrom(seed);
  for (let i = 0; i < Math.ceil(cases * EFFORT); i += 1) {
    const text = randomSchedule(random);
    check(text, parseSchedule(text), random);
  }
}

test('the explanation and the list never disagree', () => {
  forRandomSchedules(1, 130, (text, schedule) => {
    const listed = new Set(expand(text, 1500));
    for (let day = schedule.start.day - 3; day < schedule.start.day + 120; day += 1) {
      const { happens, reasons } = explainDay(schedule, formatDay(day));
      assert.equal(happens, listed.has(formatDay(day)), `${text} on ${formatDay(day)}`);
      assert.equal(reasons.length === 0, happens, `${text} on ${formatDay(day)} needs a reason`);
    }
  });
});

test('the neighbours are the listed days next to the one asked about', () => {
  forRandomSchedules(2, 400, (text, schedule, random) => {
    const listed = expand(text, 1500);
    const day = formatDay(schedule.start.day + random.int(0, 900));
    const { previous, next } = explainDay(schedule, day);
    const nameOf = (occurrence) => occurrence && formatDay(occurrence.wall / 86400);
    assert.equal(nameOf(previous), listed.filter((other) => other < day).at(-1) ?? null, `${text} before ${day}`);
    assert.equal(nameOf(next), listed.find((other) => other > day) ?? null, `${text} after ${day}`);
  });
});

test('a reason is a real cause: without that one condition, the day passes', () => {
  let checked = 0;
  forRandomSchedules(3, 400, (text, schedule, random) => {
    const day = schedule.start.day + random.int(0, 400);
    const { reasons } = explainDay(schedule, formatDay(day));
    if (reasons.length !== 1 || !reasons[0].part.startsWith('BY') || reasons[0].part === 'BYSETPOS') return;
    const { part } = reasons[0];
    const without = { ...schedule.rule, [part]: [] };
    assert.deepEqual(rejectingFilters(without, describeDay(day)), [], `${text} on ${formatDay(day)}`);
    checked += 1;
  });
  assert.ok(checked > 80 * Math.min(EFFORT, 1), `only ${checked} cases had a single reason`);
});

test('a repair always includes the day and reports every other change', () => {
  let repaired = 0;
  forRandomSchedules(4, 400, (text, schedule, random) => {
    const day = formatDay(schedule.start.day + random.int(0, 300));
    const repair = suggestRepair(schedule, day);
    const { happens, reasons } = explainDay(schedule, day);
    if (repair === null) {
      const isExpected = happens || reasons.some(({ part }) => part === 'INTERVAL') || text.includes('BYSETPOS') || text.includes('COUNT');
      assert.ok(isExpected, `no repair for ${text} on ${day}`);
      return;
    }
    repaired += 1;
    const after = new Set(expand(repair.schedule, 2500));
    const before = new Set(expand(text, 2500));
    const isNear = (other) => Math.abs(Date.parse(other) - Date.parse(day)) <= 366 * 86400000 && other !== day;
    assert.ok(after.has(day), `${repair.schedule} misses ${day}`);
    assert.deepEqual(repair.added, [...after].filter((other) => isNear(other) && !before.has(other)), text);
    assert.deepEqual(repair.removed, [...before].filter((other) => isNear(other) && !after.has(other)), text);
  });
  assert.ok(repaired > 150 * Math.min(EFFORT, 1), `only ${repaired} repairs`);
});

test('writing a schedule out and reading it back changes nothing', () => {
  forRandomSchedules(5, 400, (text, schedule) => {
    const written = formatSchedule(schedule);
    assert.equal(formatSchedule(parseSchedule(written)), written);
    assert.deepEqual(expand(written, 20), expand(text, 20));
  });
});

test('moving a schedule by 400 years moves every answer by 400 years', () => {
  forRandomSchedules(6, 400, (text) => {
    const later = text.replace(/(DTSTART:|UNTIL=)(\d{4})/g, (_, name, year) => `${name}${Number(year) + 400}`);
    const shifted = expand(text, 20).map((day) => `${Number(day.slice(0, 4)) + 400}${day.slice(4)}`);
    assert.deepEqual(expand(later, 20), shifted, text);
  });
});

test('damaged input is refused with a RuleError or read, never anything else', () => {
  const random = randomFrom(7);
  const junk = [...';:=,-+0919TZ\n\t "\\\u0000é🎿', 'FREQ', 'BYDAY=', 'DTSTART', '99999999', 'COUNT=1;'];
  for (let i = 0; i < 4000; i += 1) {
    const characters = [...randomSchedule(random)];
    for (let edits = random.int(1, 4); edits > 0; edits -= 1) {
      characters.splice(random.int(0, characters.length), random.int(0, 3), random.pick(junk));
    }
    const text = characters.join('');
    try {
      const schedule = parseSchedule(text);
      explainDay(schedule, '2030-06-15');
      suggestRepair(schedule, '2030-06-15');
    } catch (error) {
      assert.ok(error instanceof RuleError, `${JSON.stringify(text)} gave ${error.stack}`);
    }
  }
});

test('the slowest rules we know answer within two seconds', () => {
  const every15Minutes = 'BYHOUR=0,1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19,20,21,22,23;BYMINUTE=0,15,30,45';
  const slow = [
    'DTSTART:20270101\nRRULE:FREQ=DAILY;BYMONTH=2;BYMONTHDAY=30',
    'DTSTART:20270101\nRRULE:FREQ=DAILY;INTERVAL=99999;BYMONTH=2;BYMONTHDAY=30',
    'DTSTART:20270101\nRRULE:FREQ=YEARLY;INTERVAL=7;BYWEEKNO=53;BYDAY=MO;BYMONTH=6',
    'DTSTART;TZID=America/New_York:20270101T000000\nRRULE:FREQ=DAILY;COUNT=10000',
    `DTSTART;TZID=America/New_York:20270101T000000\nRRULE:FREQ=YEARLY;BYDAY=MO,TU,WE,TH,FR,SA,SU;${every15Minutes}`,
  ];
  for (const text of slow) {
    const schedule = parseSchedule(text);
    for (const day of ['2027-06-15', '9999-12-31']) {
      const begin = performance.now();
      explainDay(schedule, day);
      const elapsed = performance.now() - begin;
      assert.ok(elapsed < 2000, `${text} on ${day} took ${Math.round(elapsed)} ms`);
    }
  }
});
