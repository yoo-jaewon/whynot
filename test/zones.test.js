import assert from 'node:assert/strict';
import { test } from 'node:test';
import { explainDay, listOccurrences, parseSchedule } from '../src/index.js';
import { formatSeconds } from '../src/calendar.js';
import { offsetAt, wallToInstant } from '../src/zone.js';

function zoned(zone, start, rule, limit = 10, extra = '') {
  return listOccurrences(parseSchedule(`DTSTART;TZID=${zone}:${start}\nRRULE:${rule}${extra}`), limit);
}
const local = (list) => list.map(({ wall }) => formatSeconds(wall));
const utc = (list) => list.map(({ key }) => `${formatSeconds(key)}Z`);

test('09:00 stays 09:00 when the clocks change, so the UTC time moves', () => {
  const list = zoned('America/New_York', '20270313T090000', 'FREQ=DAILY;COUNT=3');
  assert.deepEqual(local(list), ['2027-03-13T09:00:00', '2027-03-14T09:00:00', '2027-03-15T09:00:00']);
  assert.deepEqual(utc(list), ['2027-03-13T14:00:00Z', '2027-03-14T13:00:00Z', '2027-03-15T13:00:00Z']);
});

test('a time the clocks skip moves later by the size of the jump', () => {
  const list = zoned('America/New_York', '20270313T023000', 'FREQ=DAILY;COUNT=3');
  assert.deepEqual(local(list), ['2027-03-13T02:30:00', '2027-03-14T03:30:00', '2027-03-15T02:30:00']);
  assert.deepEqual(list.map(({ clock }) => clock), ['normal', 'skipped', 'normal']);
});

test('a jump of half an hour moves the time by half an hour', () => {
  const [only] = zoned('Australia/Lord_Howe', '20271003T021500', 'FREQ=DAILY;COUNT=1');
  assert.equal(formatSeconds(only.wall), '2027-10-03T02:45:00');
});

test('a time that happens twice means the first one', () => {
  const [only] = zoned('America/New_York', '20271107T013000', 'FREQ=DAILY;COUNT=1');
  assert.equal(only.clock, 'repeated');
  assert.equal(formatSeconds(only.key), '2027-11-07T05:30:00', 'still summer time, four hours behind UTC');
});

test('the edges of a clock change are ordinary times', () => {
  const clockAt = (time) => zoned('America/New_York', time, 'FREQ=DAILY;COUNT=1')[0].clock;
  assert.equal(clockAt('20270314T015959'), 'normal');
  assert.equal(clockAt('20270314T020000'), 'skipped');
  assert.equal(clockAt('20270314T025959'), 'skipped');
  assert.equal(clockAt('20270314T030000'), 'normal');
  assert.equal(clockAt('20271107T005959'), 'normal');
  assert.equal(clockAt('20271107T010000'), 'repeated');
  assert.equal(clockAt('20271107T015959'), 'repeated');
  assert.equal(clockAt('20271107T020000'), 'normal');
});

test('a moved time that lands on a planned time counts once', () => {
  const list = zoned('America/New_York', '20270314T023000', 'FREQ=DAILY;BYHOUR=2,3;COUNT=3');
  assert.deepEqual(local(list), ['2027-03-14T03:30:00', '2027-03-15T02:30:00', '2027-03-15T03:30:00']);
  assert.equal(list[0].clock, 'normal', 'the planned 03:30 is the one that is kept');
});

test('a moved time can end up after a later planned time, and is sorted', () => {
  const list = zoned('America/New_York', '20270314T000000', 'FREQ=DAILY;BYHOUR=2,3;BYMINUTE=0,30;COUNT=3');
  assert.deepEqual(local(list), ['2027-03-14T03:00:00', '2027-03-14T03:30:00', '2027-03-15T02:00:00']);
});

test('Samoa had no 30 December 2011', () => {
  const list = zoned('Pacific/Apia', '20111229T090000', 'FREQ=DAILY;COUNT=3');
  assert.deepEqual(local(list), ['2011-12-29T09:00:00', '2011-12-31T09:00:00', '2012-01-01T09:00:00']);

  const schedule = parseSchedule('DTSTART;TZID=Pacific/Apia:20111229T090000\nRRULE:FREQ=DAILY');
  const { happens, reasons, previous, next } = explainDay(schedule, '2011-12-30');
  assert.equal(happens, false);
  assert.deepEqual(reasons.map(({ part }) => part), ['TZID']);
  assert.match(reasons[0].text, /Pacific\/Apia.*2011-12-31 09:00:00/);
  assert.equal(formatSeconds(previous.wall), '2011-12-29T09:00:00');
  assert.equal(formatSeconds(next.wall), '2011-12-31T09:00:00');
});

test('UNTIL is compared in real time, not by the date it shows', () => {
  // 09:00 on 5 January in Seoul is midnight UTC.
  assert.equal(zoned('Asia/Seoul', '20270101T090000', 'FREQ=DAILY;UNTIL=20270105T000000Z').length, 5);
  assert.equal(zoned('Asia/Seoul', '20270101T090000', 'FREQ=DAILY;UNTIL=20270104T235959Z').length, 4);
});

test('EXDATE in UTC or in another zone removes the same moment', () => {
  for (const exdate of ['EXDATE:20270102T000000Z', 'EXDATE;TZID=Europe/London:20270102T000000']) {
    const list = zoned('Asia/Seoul', '20270101T090000', 'FREQ=DAILY;COUNT=3', 10, `\n${exdate}`);
    assert.deepEqual(local(list), ['2027-01-01T09:00:00', '2027-01-03T09:00:00'], exdate);
  }
});

test('UTC and floating times ignore clock changes', () => {
  for (const suffix of ['', 'Z']) {
    const list = listOccurrences(parseSchedule(`DTSTART:20270313T023000${suffix}\nRRULE:FREQ=DAILY;COUNT=2`), 5);
    assert.deepEqual(local(list), ['2027-03-13T02:30:00', '2027-03-14T02:30:00']);
  }
});

test('every zone maps a wall time to the moment its clocks show that time', () => {
  for (const zone of Intl.supportedValuesOf('timeZone')) {
    const format = new Intl.DateTimeFormat('sv-SE', { timeZone: zone, dateStyle: 'short', timeStyle: 'medium' });
    for (let month = 1; month <= 12; month += 1) {
      const text = `2027-${String(month).padStart(2, '0')}-15T12:34:56`;
      const { instant, clock } = wallToInstant(zone, Date.parse(`${text}Z`) / 1000);
      assert.equal(format.format(instant * 1000), text.replace('T', ' '), zone);
      assert.equal(clock, 'normal', zone);
    }
  }
});

test('no zone changes its clocks twice within three days, which wallToInstant relies on', () => {
  const DAY = 86400;
  for (const zone of Intl.supportedValuesOf('timeZone')) {
    // Looking every second day, so changes seen 6 days apart are more than 4 apart.
    let lastChange = -Infinity;
    let offset = offsetAt(zone, Date.UTC(1970, 0, 1) / 1000);
    for (let day = 0; day < 366 * 70; day += 2) {
      const now = offsetAt(zone, day * DAY);
      if (now === offset) continue;
      assert.ok(day - lastChange > 4, `${zone} near ${formatSeconds(day * DAY)}`);
      lastChange = day;
      offset = now;
    }
  }
});

test('times that a clock change puts out of order are sorted by real time', () => {
  // 02:30 moves to 03:30, past the 03:00 that was planned after it.
  const list = zoned('America/New_York', '20270314T000000', 'FREQ=DAILY;COUNT=2;BYHOUR=2,3;BYMINUTE=0,30;BYSETPOS=2,3');
  assert.deepEqual(local(list), ['2027-03-14T03:00:00', '2027-03-14T03:30:00']);
});

test('a time moved into the next week falls in between the times of that week', () => {
  // Samoa skipped Friday 30 December 2011, the last day of a week that starts on Saturday.
  const list = zoned('Pacific/Apia', '20111224T090000', 'FREQ=WEEKLY;COUNT=4;WKST=SA;BYDAY=FR,SA;BYHOUR=9,15;BYSETPOS=1,4');
  assert.deepEqual(local(list), ['2011-12-24T09:00:00', '2011-12-31T09:00:00', '2011-12-31T15:00:00', '2012-01-06T15:00:00']);
});

test('a limit of zero lists nothing', () => {
  assert.deepEqual(zoned('Asia/Seoul', '20270101T090000', 'FREQ=DAILY;COUNT=3', 0), []);
});
