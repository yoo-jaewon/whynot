import assert from 'node:assert/strict';
import { test } from 'node:test';
import { explainDay, formatSchedule, parseSchedule, suggestRepair } from '../src/index.js';
import { formatDay, toDayNumber } from '../src/calendar.js';
import { daysWithin } from '../src/repair.js';
import { allDay, expand } from '../support/helpers.js';

const repair = (text, day) => suggestRepair(parseSchedule(text), day);

/** [what it repairs, schedule, day, repaired rule] */
const REPAIRS = [
  ['the 31st in short months', allDay('20270131', 'FREQ=MONTHLY'), '2027-02-28', 'FREQ=MONTHLY;BYMONTHDAY=28,29,30,31;BYSETPOS=-1'],
  ['a leap day birthday', allDay('20280229', 'FREQ=YEARLY'), '2029-02-28', 'FREQ=YEARLY;BYMONTH=2;BYMONTHDAY=28,29;BYSETPOS=-1'],
  ['a month left out', allDay('20270104', 'FREQ=DAILY;BYMONTH=1'), '2027-02-01', 'FREQ=DAILY;BYMONTH=1,2'],
  ['a day of the month', allDay('20270105', 'FREQ=MONTHLY'), '2027-02-09', 'FREQ=MONTHLY;BYMONTHDAY=5,9'],
  ['a weekday', allDay('20270104', 'FREQ=WEEKLY'), '2027-01-06', 'FREQ=WEEKLY;BYDAY=MO,WE'],
  ['a weekday position', allDay('20270101', 'FREQ=MONTHLY;BYDAY=1MO'), '2027-01-11', 'FREQ=MONTHLY;BYDAY=1MO,2MO'],
  ['a week number', allDay('20270101', 'FREQ=YEARLY;BYWEEKNO=2;BYDAY=MO'), '2027-01-18', 'FREQ=YEARLY;BYWEEKNO=2,3;BYDAY=MO'],
  ['a day of the year', allDay('20270101', 'FREQ=YEARLY;BYYEARDAY=1'), '2027-01-10', 'FREQ=YEARLY;BYYEARDAY=1,10'],
  ['a BYSETPOS pick', allDay('20270101', 'FREQ=MONTHLY;BYDAY=MO,TU;BYSETPOS=1'), '2027-01-11', 'FREQ=MONTHLY;BYSETPOS=1,3;BYDAY=MO,TU'],
  ['UNTIL', allDay('20270101', 'FREQ=DAILY;UNTIL=20270105'), '2027-01-09', 'FREQ=DAILY;UNTIL=20270109'],
  ['COUNT', allDay('20270101', 'FREQ=DAILY;COUNT=2'), '2027-01-09', 'FREQ=DAILY;COUNT=9'],
  ['a list that counts from the end', allDay('20270129', 'FREQ=MONTHLY;BYDAY=MO,TU,WE,TH,FR;BYSETPOS=-1'), '2027-03-30', 'FREQ=MONTHLY;BYSETPOS=-2,-1;BYDAY=MO,TU,WE,TH,FR'],
  ['a weekday counted from the end', allDay('20270101', 'FREQ=MONTHLY;BYDAY=-1FR'), '2027-02-22', 'FREQ=MONTHLY;BYDAY=-1MO,-1FR'],
  ['a day counted from the end', allDay('20270101', 'FREQ=MONTHLY;BYMONTHDAY=-1'), '2027-02-27', 'FREQ=MONTHLY;BYMONTHDAY=-2,-1'],
  ['a week counted from the end', allDay('20270101', 'FREQ=YEARLY;BYWEEKNO=-1;BYDAY=MO'), '2027-12-20', 'FREQ=YEARLY;BYWEEKNO=-2,-1;BYDAY=MO'],
  ['a day of the year counted from the end', allDay('20270101', 'FREQ=YEARLY;BYYEARDAY=-1'), '2027-12-30', 'FREQ=YEARLY;BYYEARDAY=-2,-1'],
  ['a weekday without pushing others out of COUNT', allDay('20270104', 'FREQ=WEEKLY;COUNT=10'), '2027-01-13', 'FREQ=WEEKLY;COUNT=19;BYDAY=MO,WE'],
  ['the month end without pushing others out of COUNT', allDay('20270131', 'FREQ=MONTHLY;COUNT=3'), '2027-02-28', 'FREQ=MONTHLY;COUNT=5;BYMONTHDAY=28,29,30,31;BYSETPOS=-1'],
  ['one of two days of the month, keeping both', allDay('20270130', 'FREQ=MONTHLY;BYMONTHDAY=30,31'), '2027-02-28', 'FREQ=MONTHLY;BYMONTHDAY=28,30,31'],
  ['a short month out of two', allDay('20270131', 'FREQ=YEARLY;BYMONTH=1,2'), '2027-02-28', 'FREQ=YEARLY;BYMONTH=1,2;BYMONTHDAY=28,31'],
  ['a month end that has to be a Friday', allDay('20270101', 'FREQ=MONTHLY;BYDAY=FR;BYMONTHDAY=31'), '2027-04-30', 'FREQ=MONTHLY;BYMONTHDAY=30,31;BYDAY=FR'],
  ['the month end of a rule that had a BYSETPOS', allDay('20270131', 'FREQ=MONTHLY;BYMONTHDAY=31;BYSETPOS=1'), '2027-02-28', 'FREQ=MONTHLY;BYMONTHDAY=28,29,30,31;BYSETPOS=-1'],
  ['a list that counts from both ends', allDay('20270101', 'FREQ=MONTHLY;BYMONTHDAY=1,-1'), '2027-02-27', 'FREQ=MONTHLY;BYMONTHDAY=-1,1,27'],
  ['weekdays with and without a position', allDay('20270101', 'FREQ=MONTHLY;BYDAY=MO,-1FR'), '2027-01-13', 'FREQ=MONTHLY;BYDAY=-1FR,MO,2WE'],
  ['COUNT used up by another fix', allDay('20270104', 'FREQ=WEEKLY;COUNT=2'), '2027-01-19', 'FREQ=WEEKLY;COUNT=6;BYDAY=MO,TU'],
];

for (const [what, text, day, rule] of REPAIRS) {
  test(`repairs ${what}`, () => {
    const result = repair(text, day);
    assert.equal(result.rule, rule);
    assert.equal(explainDay(parseSchedule(result.schedule), day).happens, true);
  });
}

test('UNTIL in a zone is written in UTC', () => {
  const result = repair('DTSTART;TZID=Asia/Seoul:20270101T090000\nRRULE:FREQ=DAILY;UNTIL=20270103T000000Z', '2027-01-09');
  assert.equal(result.rule, 'FREQ=DAILY;UNTIL=20270109T000000Z');
});

test('removing an EXDATE leaves the others', () => {
  const result = repair(allDay('20270101', 'FREQ=DAILY', 'EXDATE:20270102,20270103'), '2027-01-03');
  assert.equal(result.schedule, 'DTSTART;VALUE=DATE:20270101\nRRULE:FREQ=DAILY\nEXDATE;VALUE=DATE:20270102');
});

test('removing an EXDATE works by the local day, not the UTC day', () => {
  const result = repair(
    'DTSTART;TZID=Asia/Seoul:20270101T080000\nRRULE:FREQ=DAILY\nEXDATE;TZID=Asia/Seoul:20270103T080000',
    '2027-01-03',
  );
  assert.doesNotMatch(result.schedule, /EXDATE/);
});

test('reports the other days an edit changes', () => {
  const result = repair(allDay('20270104', 'FREQ=WEEKLY;UNTIL=20270125'), '2027-01-06');
  assert.deepEqual(result.added, ['2027-01-13', '2027-01-20']);
  assert.deepEqual(result.removed, []);
});

test('the month end repair only touches months that were empty', () => {
  const before = new Set(expand(allDay('20270131', 'FREQ=MONTHLY'), 14));
  const { schedule, removed } = repair(allDay('20270131', 'FREQ=MONTHLY'), '2027-02-28');
  assert.deepEqual(removed, []);
  const after = expand(schedule, 24);
  assert.equal(after.length, 24);
  assert.equal(new Set(after.map((day) => day.slice(0, 7))).size, 24, 'once in every month');
  for (const day of before) assert.ok(after.includes(day), day);
});

test('asking about 30 February rescues the last day of February', () => {
  assert.equal(repair(allDay('20270130', 'FREQ=MONTHLY'), '2027-02-30').day, '2027-02-28');
});

test('offers nothing when an edit would make it another schedule', () => {
  assert.equal(repair(allDay('20270104', 'FREQ=WEEKLY;INTERVAL=2'), '2027-01-11'), null, 'INTERVAL');
  assert.equal(repair(allDay('20270104', 'FREQ=WEEKLY'), '2026-12-28'), null, 'DTSTART');
  assert.equal(repair('DTSTART;TZID=Pacific/Apia:20111229T090000\nRRULE:FREQ=DAILY', '2011-12-30'), null, 'TZID');
});

test('offers nothing when the day is already there', () => {
  assert.equal(repair(allDay('20270104', 'FREQ=WEEKLY'), '2027-01-11'), null);
  assert.equal(repair(allDay('20270101', 'FREQ=DAILY'), '2027-02-30'), null, 'the 28th already happens');
});

test('offers nothing when it would need a COUNT over the limit', () => {
  assert.equal(repair(allDay('20270101', 'FREQ=DAILY;COUNT=1'), '2077-01-01'), null);
  const lastAllowed = repair(allDay('20270101', 'FREQ=DAILY;COUNT=1'), '2054-05-18');
  assert.equal(lastAllowed.rule, 'FREQ=DAILY;COUNT=10000');
  assert.equal(repair(allDay('20270101', 'FREQ=DAILY;COUNT=1'), '2054-05-19'), null, 'one more');
});

test('writes every kind of start back the way it was read', () => {
  for (const text of [
    'DTSTART;VALUE=DATE:20270101\nRRULE:FREQ=DAILY\nEXDATE;VALUE=DATE:20270102',
    'DTSTART:20270101T090000\nRRULE:FREQ=DAILY;UNTIL=20270105T090000',
    'DTSTART:20270101T090000Z\nRRULE:FREQ=WEEKLY;INTERVAL=2;COUNT=5;WKST=SU;BYDAY=MO,TU',
    'DTSTART;TZID=Asia/Seoul:20270101T090000\nRRULE:FREQ=MONTHLY;BYSETPOS=-1;BYDAY=-1MO,2TU\nEXDATE:20270105T000000Z',
  ]) {
    assert.equal(formatSchedule(parseSchedule(text)), text);
  }
});

test('days within a range include both ends and leave out EXDATE', () => {
  const schedule = parseSchedule(allDay('20270101', 'FREQ=DAILY', 'EXDATE:20270104'));
  const days = daysWithin(schedule, toDayNumber(2027, 1, 3), toDayNumber(2027, 1, 5));
  assert.deepEqual([...days].map(formatDay), ['2027-01-03', '2027-01-05']);
});
