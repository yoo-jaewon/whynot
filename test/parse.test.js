import assert from 'node:assert/strict';
import { test } from 'node:test';
import { RuleError, parseSchedule } from '../src/index.js';
import { allDay, expand } from '../support/helpers.js';

const DAILY = 'RRULE:FREQ=DAILY';
const timed = (rule) => `DTSTART:20270101T090000\nRRULE:${rule}`;
const zoned = (rule) => `DTSTART;TZID=Asia/Seoul:20270101T090000\nRRULE:${rule}`;

/** [what is wrong, input, error code, something the message must mention] */
const REFUSED = [
  ['nothing at all', '', 'empty', /DTSTART/],
  ['only spaces and newlines', ' \n\t\n ', 'empty', /DTSTART/],
  ['not a string', null, 'empty', /DTSTART/],
  ['a huge input', 'X'.repeat(20001), 'too-long', /20000/],
  ['plain words', 'every second tuesday', 'bad-line', /FREQ=DAILY/],
  ['a null byte', 'DTSTART:2027\u00000101\n' + DAILY, 'bad-date', /DTSTART/],
  ['digits from another script', 'DTSTART:٢٠٢٧٠١٠١\n' + DAILY, 'bad-date', /DTSTART/],
  ['a property we do not know', `${allDay('20270101', 'FREQ=DAILY')}\nRDATE:20270105`, 'unsupported-line', /RDATE/],

  ['no DTSTART', DAILY, 'missing', /DTSTART/],
  ['no RRULE', 'DTSTART:20270101', 'missing', /RRULE/],
  ['two DTSTART lines', `DTSTART:20270101\nDTSTART:20270102\n${DAILY}`, 'repeated', /2 DTSTART/],
  ['two RRULE lines', `DTSTART:20270101\n${DAILY}\n${DAILY}`, 'repeated', /2 RRULE/],

  ['30 February', allDay('20270230', 'FREQ=DAILY'), 'bad-date', /28 days/],
  ['29 February outside a leap year', allDay('21000229', 'FREQ=DAILY'), 'bad-date', /28 days/],
  ['month 13', allDay('20271301', 'FREQ=DAILY'), 'bad-date', /month 13/],
  ['month 0', allDay('20270001', 'FREQ=DAILY'), 'bad-date', /month 0/],
  ['day 0', allDay('20270100', 'FREQ=DAILY'), 'bad-date', /day 0/],
  ['dashes in the date', allDay('2027-01-01', 'FREQ=DAILY'), 'bad-date', /20270131/],
  ['a year before the calendar', allDay('15821231', 'FREQ=DAILY'), 'year-range', /1583/],
  ['hour 24', `DTSTART:20270101T240000\n${DAILY}`, 'bad-time', /24:00:00/],
  ['minute 60', `DTSTART:20270101T096000\n${DAILY}`, 'bad-time', /09:60:00/],
  ['a leap second', `DTSTART:20270101T235960\n${DAILY}`, 'bad-time', /[Ll]eap seconds/],

  ['an unknown zone', `DTSTART;TZID=Mars/Base:20270101T090000\n${DAILY}`, 'unknown-zone', /Mars/],
  ['an offset instead of a zone', `DTSTART;TZID="+09:00":20270101T090000\n${DAILY}`, 'unknown-zone', /not an offset/],
  ['an empty zone', `DTSTART;TZID=:20270101T090000\n${DAILY}`, 'unknown-zone', /IANA/],
  ['a zone on a UTC time', `DTSTART;TZID=Asia/Seoul:20270101T090000Z\n${DAILY}`, 'bad-param', /local time/],
  ['a zone on a date', `DTSTART;TZID=Asia/Seoul:20270101\n${DAILY}`, 'bad-param', /local time/],
  ['VALUE=DATE on a time', `DTSTART;VALUE=DATE:20270101T090000\n${DAILY}`, 'bad-param', /VALUE=DATE/],
  ['VALUE=DATE-TIME on a date', `DTSTART;VALUE=DATE-TIME:20270101\n${DAILY}`, 'bad-param', /DATE-TIME/],
  ['a VALUE we do not know', `DTSTART;VALUE=PERIOD:20270101\n${DAILY}`, 'bad-param', /PERIOD/],
  ['a parameter twice', `DTSTART;VALUE=DATE;VALUE=DATE:20270101\n${DAILY}`, 'bad-param', /repeats/],
  ['an unknown parameter', `DTSTART;X=1:20270101\n${DAILY}`, 'bad-param', /does not take X/],
  ['a parameter on RRULE', 'DTSTART:20270101\nRRULE;X=1:FREQ=DAILY', 'bad-param', /no parameters/],

  ['an empty rule', allDay('20270101', ''), 'empty-rule', /FREQ/],
  ['no FREQ', allDay('20270101', 'COUNT=3'), 'missing-freq', /FREQ/],
  ['a misspelled FREQ', allDay('20270101', 'FREQ=MONTHLLY'), 'bad-freq', /MONTHLY/],
  ['FREQ=HOURLY', timed('FREQ=HOURLY'), 'unsupported-freq', /HOURLY/],
  ['an unknown part', allDay('20270101', 'FREQ=DAILY;BYEASTER=1'), 'unknown-part', /BYEASTER/],
  ['a part twice', allDay('20270101', 'FREQ=DAILY;COUNT=1;COUNT=2'), 'repeated-part', /COUNT/],
  ['a part without a value', allDay('20270101', 'FREQ=DAILY;COUNT='), 'bad-part', /COUNT/],
  ['a semicolon at the end', allDay('20270101', 'FREQ=DAILY;'), 'bad-part', /FREQ=DAILY/],

  ['COUNT=0', allDay('20270101', 'FREQ=DAILY;COUNT=0'), 'bad-number', /from 1/],
  ['a negative COUNT', allDay('20270101', 'FREQ=DAILY;COUNT=-1'), 'bad-number', /from 1/],
  ['a COUNT over the limit', allDay('20270101', 'FREQ=DAILY;COUNT=10001'), 'bad-number', /10000/],
  ['a COUNT with 30 digits', allDay('20270101', `FREQ=DAILY;COUNT=${'9'.repeat(30)}`), 'bad-number', /10000/],
  ['INTERVAL=0', allDay('20270101', 'FREQ=DAILY;INTERVAL=0'), 'bad-number', /from 1/],
  ['an INTERVAL with a decimal', allDay('20270101', 'FREQ=DAILY;INTERVAL=1.5'), 'bad-number', /whole/],
  ['an INTERVAL in hex', allDay('20270101', 'FREQ=DAILY;INTERVAL=0x2'), 'bad-number', /whole/],
  ['BYMONTH=13', allDay('20270101', 'FREQ=DAILY;BYMONTH=13'), 'bad-number', /1 to 12/],
  ['a negative BYMONTH', allDay('20270101', 'FREQ=DAILY;BYMONTH=-1'), 'bad-number', /1 to 12/],
  ['BYMONTHDAY=0', allDay('20270101', 'FREQ=MONTHLY;BYMONTHDAY=0'), 'bad-number', /-31/],
  ['BYMONTHDAY=32', allDay('20270101', 'FREQ=MONTHLY;BYMONTHDAY=32'), 'bad-number', /31/],
  ['BYYEARDAY=-367', allDay('20270101', 'FREQ=YEARLY;BYYEARDAY=-367'), 'bad-number', /366/],
  ['BYWEEKNO=54', allDay('20270101', 'FREQ=YEARLY;BYWEEKNO=54'), 'bad-number', /53/],
  ['BYSETPOS=0', allDay('20270101', 'FREQ=MONTHLY;BYDAY=MO;BYSETPOS=0'), 'bad-number', /366/],
  ['BYHOUR=24', timed('FREQ=DAILY;BYHOUR=24'), 'bad-number', /0 to 23/],
  ['a list with a hole', allDay('20270101', 'FREQ=MONTHLY;BYMONTHDAY=1,,2'), 'bad-number', /""/],
  ['an unknown weekday', allDay('20270101', 'FREQ=WEEKLY;BYDAY=XX'), 'bad-weekday', /MO, TU/],
  ['position 0', allDay('20270101', 'FREQ=MONTHLY;BYDAY=0MO'), 'bad-number', /1 to 53/],
  ['position 54', allDay('20270101', 'FREQ=YEARLY;BYDAY=54MO'), 'bad-number', /1 to 53/],
  ['a week starting on a number', allDay('20270101', 'FREQ=WEEKLY;WKST=1'), 'bad-weekday', /WKST/],

  ['COUNT together with UNTIL', allDay('20270101', 'FREQ=DAILY;COUNT=2;UNTIL=20270201'), 'bad-combination', /not both/],
  ['BYWEEKNO in a monthly rule', allDay('20270101', 'FREQ=MONTHLY;BYWEEKNO=2'), 'bad-combination', /YEARLY/],
  ['BYYEARDAY in a monthly rule', allDay('20270101', 'FREQ=MONTHLY;BYYEARDAY=2'), 'bad-combination', /YEARLY/],
  ['BYMONTHDAY in a weekly rule', allDay('20270101', 'FREQ=WEEKLY;BYMONTHDAY=2'), 'bad-combination', /WEEKLY/],
  ['2MO in a weekly rule', allDay('20270101', 'FREQ=WEEKLY;BYDAY=2MO'), 'bad-combination', /2MO/],
  ['2MO with BYWEEKNO', allDay('20270101', 'FREQ=YEARLY;BYWEEKNO=2;BYDAY=2MO'), 'bad-combination', /BYWEEKNO/],
  ['BYHOUR on an all-day event', allDay('20270101', 'FREQ=DAILY;BYHOUR=9'), 'bad-combination', /time/],
  ['BYSETPOS alone', allDay('20270101', 'FREQ=MONTHLY;BYSETPOS=1'), 'bad-combination', /at least one/],
  [
    'more than 96 times a day',
    timed(`FREQ=DAILY;BYHOUR=1,2,3,4,5;BYMINUTE=${Array.from({ length: 20 }, (_, i) => i)}`),
    'too-many-times',
    /100 times/,
  ],

  ['a local UNTIL for a zoned event', zoned('FREQ=DAILY;UNTIL=20270201T090000'), 'until-type', /UTC time/],
  ['a date UNTIL for a timed event', timed('FREQ=DAILY;UNTIL=20270201'), 'until-type', /local time/],
  ['a timed UNTIL for an all-day event', allDay('20270101', 'FREQ=DAILY;UNTIL=20270201T000000Z'), 'until-type', /a date/],
  ['an UNTIL that is not a date', allDay('20270101', 'FREQ=DAILY;UNTIL=20270230'), 'bad-date', /UNTIL/],
  ['an EXDATE of another type', allDay('20270101', 'FREQ=DAILY', 'EXDATE:20270102T090000'), 'exdate-type', /must match/],
  ['an empty EXDATE', allDay('20270101', 'FREQ=DAILY', 'EXDATE:'), 'bad-date', /EXDATE/],
];

for (const [what, input, code, message] of REFUSED) {
  test(`refuses ${what}`, () => {
    assert.throws(() => parseSchedule(input), (error) => {
      assert.ok(error instanceof RuleError, `expected a RuleError, got ${error}`);
      assert.equal(error.code, code, error.message);
      assert.match(error.message, message);
      return true;
    });
  });
}

test('error messages shorten long input instead of echoing it', () => {
  assert.throws(() => parseSchedule(`DTSTART:${'1'.repeat(5000)}\n${DAILY}`), (error) => error.message.length < 200);
});

test('reads lines in any order, with Windows line ends, folds and lower case names', () => {
  const tidy = expand(allDay('20270104', 'FREQ=WEEKLY;BYDAY=MO,WE;COUNT=4'));
  assert.deepEqual(expand('rrule:freq=weekly;byday=mo,we;count=4\r\ndtstart:20270104\r\n'), tidy);
  assert.deepEqual(expand('DTSTART:2027\r\n 0104\r\nRRULE:FREQ=WEEKLY;BYD\r\n\tAY=MO,WE;COUNT=4'), tidy);
});

test('repeated and unsorted list values change nothing', () => {
  assert.deepEqual(
    expand(allDay('20270101', 'FREQ=MONTHLY;BYMONTHDAY=20,5,20,+5')),
    expand(allDay('20270101', 'FREQ=MONTHLY;BYMONTHDAY=5,20')),
  );
});

test('accepts the limits themselves', () => {
  assert.equal(expand(allDay('20270101', 'FREQ=DAILY;COUNT=10000'), 20000).length, 10000);
  assert.deepEqual(expand(allDay('99991230', 'FREQ=DAILY')), ['9999-12-30', '9999-12-31']);
  assert.deepEqual(expand(allDay('15830101', 'FREQ=DAILY;COUNT=1')), ['1583-01-01']);
  assert.deepEqual(expand(allDay('20270101', 'FREQ=YEARLY;INTERVAL=100000')), ['2027-01-01']);
});

test('reads and repeats the seconds of a start time', () => {
  assert.deepEqual(expand('DTSTART:20270101T091530\nRRULE:FREQ=DAILY;COUNT=2'), ['2027-01-01T09:15:30', '2027-01-02T09:15:30']);
});

test('the limit on times a day counts seconds too', () => {
  const rule = (seconds) => timed(`FREQ=DAILY;BYHOUR=1,2,3,4;BYMINUTE=0,10,20,30,40,50;BYSECOND=${seconds}`);
  assert.equal(parseSchedule(rule('0,1,2,3')).rule.BYSECOND.length, 4, '96 times is allowed');
  assert.throws(() => parseSchedule(rule('0,1,2,3,4')), /120 times/);
});

test('BYHOUR, BYMINUTE and BYSECOND are each refused on a date', () => {
  for (const part of ['BYHOUR', 'BYMINUTE', 'BYSECOND']) {
    assert.throws(() => parseSchedule(allDay('20270101', `FREQ=DAILY;${part}=1`)), { code: 'bad-combination' }, part);
  }
});

test('an UNTIL of the wrong kind says what it must match', () => {
  assert.throws(() => parseSchedule(zoned('FREQ=DAILY;UNTIL=20270105')), /because DTSTART has a time zone\.$/);
  assert.throws(() => parseSchedule(timed('FREQ=DAILY;UNTIL=20270105')), /to match DTSTART\.$/);
});

test('input and quotes are only cut when they are over the limit', () => {
  const start = 'DTSTART:20270101\nRRULE:FREQ=DAILY';
  assert.equal(parseSchedule(start + ' '.repeat(20000 - start.length)).rule.freq, 'DAILY');
  assert.throws(() => parseSchedule(allDay('20270101', `FREQ=${'X'.repeat(60)}`)), new RegExp(`"X{60}"`));
  assert.throws(() => parseSchedule(allDay('20270101', `FREQ=${'X'.repeat(61)}`)), /"X{57}\.\.\."/);
});

test('EXDATE has to be the same kind of value as DTSTART, in both directions', () => {
  const refused = { code: 'exdate-type' };
  assert.throws(() => parseSchedule(`${zoned('FREQ=DAILY')}\nEXDATE:20270102`), refused, 'a date for a zoned time');
  assert.throws(() => parseSchedule(`${allDay('20270101', 'FREQ=DAILY')}\nEXDATE:20270102T000000Z`), refused, 'UTC for a date');
});

test('a year can have a 53rd weekday, from either end', () => {
  // 2027 starts on a Friday and has 53 of them.
  assert.deepEqual(expand(allDay('20270101', 'FREQ=YEARLY;BYDAY=53FR'), 1), ['2027-12-31']);
  assert.deepEqual(expand(allDay('20270101', 'FREQ=YEARLY;BYDAY=-53FR'), 1), ['2027-01-01']);
});
