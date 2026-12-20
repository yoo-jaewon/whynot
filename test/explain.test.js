import assert from 'node:assert/strict';
import { test } from 'node:test';
import { RuleError, explainDay, findGaps, parseSchedule } from '../src/index.js';
import { formatSeconds } from '../src/calendar.js';
import { allDay } from '../support/helpers.js';

const ask = (text, day) => explainDay(parseSchedule(text), day);
const parts = ({ reasons }) => reasons.map(({ part }) => part);
const dayOf = (occurrence) => occurrence && formatSeconds(occurrence.wall).slice(0, 10);

/** [rule part, schedule, day, what the reason must say] */
const SINGLE_REASONS = [
  ['DTSTART', allDay('20270105', 'FREQ=DAILY'), '2027-01-04', 'The schedule starts later, on TU 2027-01-05.'],
  ['UNTIL', allDay('20270105', 'FREQ=DAILY;UNTIL=20270110'), '2027-01-11', 'The schedule ended before that. UNTIL is SU 2027-01-10.'],
  ['COUNT', allDay('20270105', 'FREQ=DAILY;COUNT=1'), '2027-01-06', 'The schedule was already over. COUNT stops it after 1 occurrence.'],
  ['INTERVAL', allDay('20270104', 'FREQ=WEEKLY;INTERVAL=2'), '2027-01-11', 'The rule runs every 2 weeks and this week is off. The nearest weeks that are on: the week of 4 January 2027 and the week of 18 January 2027.'],
  ['INTERVAL', allDay('20270104', 'FREQ=DAILY;INTERVAL=3'), '2027-01-08', 'The rule runs every 3 days and this day is off. The nearest days that are on: 7 January 2027 and 10 January 2027.'],
  ['INTERVAL', allDay('20270104', 'FREQ=MONTHLY;INTERVAL=6'), '2027-12-04', 'The rule runs every 6 months and this month is off. The nearest months that are on: July 2027 and January 2028.'],
  ['INTERVAL', allDay('20270104', 'FREQ=YEARLY;INTERVAL=4'), '2030-01-04', 'The rule runs every 4 years and this year is off. The nearest years that are on: 2027 and 2031.'],
  ['BYMONTH', allDay('20270104', 'FREQ=DAILY;BYMONTH=1,2,3'), '2027-04-01', 'It is in April. The rule only covers January, February or March.'],
  ['BYWEEKNO', allDay('20270104', 'FREQ=YEARLY;BYWEEKNO=2,-1;BYDAY=MO'), '2027-01-25', 'It is in week 4 of 52. The rule wants the last week or week 2.'],
  ['BYYEARDAY', allDay('20270101', 'FREQ=YEARLY;BYYEARDAY=1,100'), '2027-04-11', 'It is day 101 of 365. The rule wants day 1 or day 100 of the year.'],
  ['BYMONTHDAY', allDay('20270101', 'FREQ=MONTHLY;BYMONTHDAY=22,23'), '2027-02-21', 'It is the 21st. The rule wants the 22nd or 23rd.'],
  ['BYMONTHDAY', allDay('20270101', 'FREQ=MONTHLY;BYMONTHDAY=-2'), '2027-02-28', 'It is the 28th. The rule wants the 2nd last day.'],
  ['BYMONTHDAY', allDay('20270131', 'FREQ=MONTHLY'), '2027-02-28', 'February 2027 has only 28 days. The rule wants the 31st.'],
  ['BYMONTHDAY', allDay('20270113', 'FREQ=MONTHLY'), '2027-02-12', 'It is the 12th. The rule wants the 13th.'],
  ['BYMONTHDAY', allDay('20270128', 'FREQ=MONTHLY'), '2027-02-27', 'It is the 27th. The rule wants the 28th.'],
  ['BYMONTHDAY', allDay('20270101', 'FREQ=MONTHLY;BYMONTHDAY=20,31'), '2027-02-10', 'It is the 10th. The rule wants the 20th or 31st.'],
  ['BYDAY', allDay('20270101', 'FREQ=MONTHLY;BYDAY=MO,2TU'), '2027-01-19', 'It is the 3rd Tuesday of the month. The rule wants Monday or the 2nd Tuesday.'],
  ['BYDAY', allDay('20270104', 'FREQ=WEEKLY;UNTIL=20270112'), '2027-01-12', 'It is a Tuesday. The rule wants Monday.'],
  ['BYDAY', 'DTSTART:20270104T120000\nRRULE:FREQ=WEEKLY;BYDAY=TU;BYHOUR=9,15', '2027-01-04', 'It is a Monday. The rule wants Tuesday.'],
  ['EXDATE', allDay('20270101', 'FREQ=DAILY;COUNT=2', 'EXDATE:20270102'), '2027-01-02', 'The rule covers this day, but EXDATE removes it.'],
  ['BYDAY', allDay('20270104', 'FREQ=WEEKLY;BYDAY=MO,FR'), '2027-01-12', 'It is a Tuesday. The rule wants Monday or Friday.'],
  ['BYDAY', allDay('20270101', 'FREQ=MONTHLY;BYDAY=2TU,-1TU'), '2027-01-19', 'It is the 3rd Tuesday of the month. The rule wants the last Tuesday or the 2nd Tuesday.'],
  ['BYDAY', allDay('20270101', 'FREQ=MONTHLY;BYDAY=5TU'), '2027-02-23', 'It is the 4th and the last Tuesday of the month. The rule wants the 5th Tuesday.'],
  ['BYDAY', allDay('20270101', 'FREQ=YEARLY;BYDAY=11MO'), '2027-03-22', 'It is the 12th Monday of the year. The rule wants the 11th Monday.'],
  ['BYSETPOS', allDay('20270101', 'FREQ=MONTHLY;BYDAY=MO,TU,WE,TH,FR;BYSETPOS=-1'), '2027-01-28', 'It is match 20 of 21 in this month. BYSETPOS keeps only the last.'],
  ['EXDATE', allDay('20270104', 'FREQ=DAILY', 'EXDATE:20270106'), '2027-01-06', 'The rule covers this day, but EXDATE removes it.'],
  ['CALENDAR', allDay('20270101', 'FREQ=MONTHLY;BYMONTHDAY=31'), '2027-04-31', 'April 2027 has only 30 days, so this date does not exist.'],
];

for (const [part, text, day, message] of SINGLE_REASONS) {
  test(`${part} explains ${day} for ${text.split('\n')[1]}`, () => {
    const result = ask(text, day);
    assert.equal(result.happens, false);
    assert.deepEqual(result.reasons.map((reason) => [reason.part, reason.text]), [[part, message]]);
  });
}

test('gives every reason, not only the first', () => {
  const result = ask(allDay('20270104', 'FREQ=WEEKLY;INTERVAL=2;BYDAY=MO;UNTIL=20270301;BYMONTH=1,2'), '2027-03-09');
  assert.deepEqual(parts(result), ['UNTIL', 'INTERVAL', 'BYMONTH', 'BYDAY']);
});

test('says when a condition came from DTSTART and not from the rule', () => {
  const day = '2027-02-28';
  assert.equal(ask(allDay('20270131', 'FREQ=MONTHLY'), day).reasons[0].implied, true);
  assert.equal(ask(allDay('20270131', 'FREQ=MONTHLY;BYMONTHDAY=31'), day).reasons[0].implied, false);
});

test('a day in the schedule has occurrences and no reasons', () => {
  const result = ask('DTSTART:20270104T090000\nRRULE:FREQ=DAILY;BYHOUR=9,17', '2027-01-05');
  assert.equal(result.happens, true);
  assert.deepEqual(result.reasons, []);
  assert.deepEqual(result.occurrences.map(({ wall }) => formatSeconds(wall)), ['2027-01-05T09:00:00', '2027-01-05T17:00:00']);
});

test('finds the nearest real occurrences on both sides, passing over EXDATE', () => {
  const result = ask(allDay('20270104', 'FREQ=WEEKLY', 'EXDATE:20270111,20270118'), '2027-01-14');
  assert.equal(dayOf(result.previous), '2027-01-04');
  assert.equal(dayOf(result.next), '2027-01-25');
});

test('long after UNTIL, the previous occurrence is the last one before UNTIL', () => {
  // Found by the random tests: the search used to stop at a match after UNTIL.
  const result = ask(allDay('20320410', 'FREQ=MONTHLY;UNTIL=20330224;BYMONTHDAY=29;BYDAY=MO'), '2033-10-14');
  assert.equal(dayOf(result.previous), '2032-11-29');
  assert.equal(result.next, null);
});

test('looks back over gaps of many years', () => {
  const result = ask(allDay('18960229', 'FREQ=YEARLY'), '1903-06-01');
  assert.equal(dayOf(result.previous), '1896-02-29');
  assert.equal(dayOf(result.next), '1904-02-29', '1900 was not a leap year');
});

test('when times of one day fail for different reasons, each is named', () => {
  const reasons = (rule, day) =>
    ask(`DTSTART:20270104T100000\nRRULE:${rule}`, day).reasons.map(({ part, text }) => [part, text]);
  assert.deepEqual(reasons('FREQ=DAILY;BYHOUR=8,12;BYSETPOS=1', '2027-01-04'), [
    ['DTSTART', 'Planned for 08:00:00: The schedule starts later, on MO 2027-01-04 10:00:00.'],
    ['BYSETPOS', 'Planned for 12:00:00: It is match 2 of 2 in this day. BYSETPOS keeps only the 1st.'],
  ]);
  assert.deepEqual(reasons('FREQ=DAILY;BYHOUR=8,12;BYSETPOS=-1;UNTIL=20270106T100000', '2027-01-06'), [
    ['BYSETPOS', 'Planned for 08:00:00: It is match 1 of 2 in this day. BYSETPOS keeps only the last.'],
    ['UNTIL', 'Planned for 12:00:00: The schedule ended before that. UNTIL is WE 2027-01-06 10:00:00.'],
  ]);
});

test('a clock change is reported with the time that moved', () => {
  // Nuuk goes from 22:59 to midnight on 27 March 2027.
  const { reasons } = ask('DTSTART;TZID=America/Nuuk:20270327T100000\nRRULE:FREQ=DAILY;BYHOUR=8,23;BYMINUTE=30', '2027-03-27');
  assert.deepEqual(reasons.map(({ part, text }) => [part, text]), [
    ['DTSTART', 'Planned for 08:30:00: The schedule starts later, on SA 2027-03-27 10:00:00.'],
    ['TZID', 'Planned for 23:30:00: Clocks in America/Nuuk skipped the planned time, which moved it to 2027-03-28 00:30:00.'],
  ]);
});

test('COUNT is not blamed while an occurrence removed by EXDATE is still to come', () => {
  const result = ask(allDay('20270104', 'FREQ=WEEKLY;COUNT=3', 'EXDATE:20270118'), '2027-01-13');
  assert.deepEqual(parts(result), ['BYDAY']);
});

test('asking about 30 February passes over an EXDATE on the 28th', () => {
  const result = ask(allDay('20270101', 'FREQ=DAILY', 'EXDATE:20270228'), '2027-02-30');
  assert.equal(dayOf(result.previous), '2027-02-27');
  assert.equal(dayOf(result.next), '2027-03-01');
});

test('a date that does not exist is a reason of its own, not one from DTSTART', () => {
  assert.deepEqual(ask(allDay('20270131', 'FREQ=MONTHLY'), '2027-02-30').reasons, [
    { part: 'CALENDAR', implied: false, text: 'February 2027 has only 28 days, so this date does not exist.' },
  ]);
});

test('COUNT is not blamed for a rule that never happened at all', () => {
  const result = ask(allDay('20270101', 'FREQ=YEARLY;BYMONTH=2;BYMONTHDAY=30;COUNT=5'), '2027-02-28');
  assert.deepEqual(parts(result), ['BYMONTHDAY']);
  assert.deepEqual([result.previous, result.next], [null, null]);
});

test('EXDATE still uses up COUNT', () => {
  const result = ask(allDay('20270104', 'FREQ=DAILY;COUNT=3', 'EXDATE:20270105'), '2027-01-07');
  assert.deepEqual(parts(result), ['COUNT']);
});

test('a start time later on the same day still counts as that day', () => {
  const result = ask('DTSTART:20270104T120000\nRRULE:FREQ=DAILY;BYHOUR=9,17', '2027-01-04');
  assert.deepEqual(result.occurrences.map(({ wall }) => formatSeconds(wall)), ['2027-01-04T17:00:00']);
});

test('DTSTART is not an occurrence when the rule does not match it', () => {
  const result = ask(allDay('20270101', 'FREQ=WEEKLY;BYDAY=MO'), '2027-01-01');
  assert.deepEqual(parts(result), ['BYDAY']);
});

test('refuses questions that are not about a day', () => {
  const schedule = parseSchedule(allDay('20270101', 'FREQ=DAILY'));
  for (const day of ['', 'tomorrow', '2027-1-1', '2027-13-01', '2027-00-01', '2027-01-32', '2027-01-00', '1582-01-01', undefined]) {
    assert.throws(() => explainDay(schedule, day), RuleError, String(day));
  }
});

test('a day before the start can be passed over by BYSETPOS as well', () => {
  const schedule = allDay('20270201', 'FREQ=MONTHLY;BYDAY=MO,TU,WE,TH,FR;BYSETPOS=-1');
  assert.deepEqual(parts(ask(schedule, '2027-01-28')), ['DTSTART', 'BYSETPOS']);
  assert.deepEqual(parts(ask(schedule, '2027-01-29')), ['DTSTART']);
});

test('the first and last year can be asked about, the years outside cannot', () => {
  const schedule = parseSchedule(allDay('20270101', 'FREQ=DAILY'));
  assert.equal(explainDay(schedule, '1583-01-01').happens, false);
  assert.equal(explainDay(schedule, '9999-12-31').happens, true);
  assert.throws(() => explainDay(schedule, '1582-12-31'), RuleError);
});

test('gaps are the months a rule skips without saying so', () => {
  const gaps = (rule, periods = 12) => findGaps(parseSchedule(allDay('20270131', rule)), periods).map(({ label }) => label);
  assert.deepEqual(gaps('FREQ=MONTHLY'), ['February 2027', 'April 2027', 'June 2027', 'September 2027', 'November 2027']);
  assert.deepEqual(gaps('FREQ=MONTHLY;BYMONTHDAY=-1'), []);
  assert.deepEqual(gaps('FREQ=MONTHLY;BYMONTH=1,2,3;BYMONTHDAY=31'), ['February 2027'], 'April is left out on purpose');
  assert.deepEqual(gaps('FREQ=MONTHLY;UNTIL=20270430'), ['February 2027', 'April 2027']);
  assert.deepEqual(gaps('FREQ=MONTHLY;UNTIL=20270201'), ['February 2027'], 'a month counts if the schedule reaches its first day');
  assert.deepEqual(gaps('FREQ=MONTHLY;COUNT=2'), ['February 2027'], 'nothing is skipped after the end');
  assert.deepEqual(gaps('FREQ=MONTHLY;COUNT=1'), []);
  assert.deepEqual(gaps('FREQ=YEARLY;BYMONTH=2;BYMONTHDAY=29', 4), ['2027', '2029', '2030']);
  assert.deepEqual(gaps('FREQ=DAILY'), []);
  assert.deepEqual(gaps('FREQ=MONTHLY;INTERVAL=3', 4), ['April 2027']);
  const gapsFrom = (date, rule) => findGaps(parseSchedule(allDay(date, rule)), 4).map(({ label }) => label);
  assert.deepEqual(gapsFrom('20270228', 'FREQ=MONTHLY;BYMONTHDAY=30'), [], 'February ends on the day it starts');
  assert.deepEqual(gapsFrom('99991031', 'FREQ=MONTHLY'), ['November 9999'], 'the last year counts, the next does not');
});
