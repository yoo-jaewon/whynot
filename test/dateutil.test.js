/**
 * Compares WhyNot with python-dateutil, an independent implementation, on 2989
 * random schedules. See scripts/make-dateutil-fixture.py for how the answers
 * were recorded.
 *
 * The two disagree in three known ways. Each has its own test below that pins
 * down exactly how far the disagreement goes, so nothing is simply skipped.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { parseSchedule } from '../src/index.js';
import { formatDay, startOfWeek } from '../src/calendar.js';
import { expand } from '../support/helpers.js';

const fixture = JSON.parse(readFileSync(new URL('../support/dateutil.json', import.meta.url), 'utf8'));

// 1 January 2039 is in week 52 of 2038. dateutil answers 53. Python's own
// date.isocalendar() says 52, which calendar.test.js checks as well.
const WRONG_WEEK_53 = 'DTSTART:20381017\nRRULE:FREQ=YEARLY;UNTIL=20420112;BYWEEKNO=53,-23,-36;BYDAY=TU,SU,SA';

const hasWeekNumberOnly = (text) => /BYWEEKNO/.test(text) && !/BYDAY|BYMONTHDAY|BYYEARDAY/.test(text);
const picksWithinWeek = (text) => /FREQ=WEEKLY.*BYSETPOS/.test(text);

const groups = { same: [], weekNumberOnly: [], picksWithinWeek: [] };
for (const [text, days] of fixture.cases) {
  if (text === WRONG_WEEK_53) continue;
  if (hasWeekNumberOnly(text)) groups.weekNumberOnly.push([text, days]);
  else if (picksWithinWeek(text)) groups.picksWithinWeek.push([text, days]);
  else groups.same.push([text, days]);
}

test(`agrees with dateutil on ${groups.same.length} random schedules`, () => {
  assert.ok(groups.same.length > 2800, 'the fixture is complete');
  for (const [text, days] of groups.same) assert.deepEqual(expand(text, fixture.limit), days, text);
});

test('BYWEEKNO alone: dateutil means the whole week, WhyNot takes the weekday of DTSTART', () => {
  assert.ok(groups.weekNumberOnly.length > 20);
  for (const [text, days] of groups.weekNumberOnly) {
    const wholeWeek = text.replace(/(BYWEEKNO=[^;]+)/, '$1;BYDAY=MO,TU,WE,TH,FR,SA,SU');
    assert.deepEqual(expand(wholeWeek, fixture.limit), days, text);
  }
});

test('BYSETPOS in a weekly rule: dateutil counts the first week from DTSTART, WhyNot from its first day', () => {
  assert.ok(groups.picksWithinWeek.length > 20);
  for (const [text, days] of groups.picksWithinWeek) {
    // COUNT would let a difference in the first week shift the end.
    const { start, rule } = parseSchedule(text);
    if (rule.count !== null) continue;
    const secondWeek = formatDay(startOfWeek(start.day, rule.wkst) + 7);
    const later = days.filter((day) => day >= secondWeek);
    const found = expand(text, fixture.limit + 7).filter((day) => day >= secondWeek);
    assert.deepEqual(found.slice(0, later.length), later, text);
  }
});

test('answers the schedules on which dateutil itself crashes', () => {
  assert.equal(fixture.crashed.length, 11);
  for (const text of fixture.crashed) assert.doesNotThrow(() => expand(text), text);
});

test('week 53 of 2038 does not exist', () => {
  assert.equal(expand(WRONG_WEEK_53, 1)[0], '2039-04-26');
});
