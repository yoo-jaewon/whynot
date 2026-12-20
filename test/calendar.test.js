import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  daysInMonth,
  formatDay,
  fromDayNumber,
  isLeapYear,
  startOfWeek,
  toDayNumber,
  weekOf,
  weekdayOf,
} from '../src/calendar.js';

test('day numbers agree with the JavaScript Date for every day from 1583 to 2500', () => {
  const first = toDayNumber(1583, 1, 1);
  const last = toDayNumber(2500, 12, 31);
  for (let day = first; day <= last; day += 1) {
    const date = new Date(day * 86400000);
    const { year, month, day: dayOfMonth } = fromDayNumber(day);
    if (
      year !== date.getUTCFullYear() ||
      month !== date.getUTCMonth() + 1 ||
      dayOfMonth !== date.getUTCDate() ||
      weekdayOf(day) !== (date.getUTCDay() + 6) % 7 ||
      toDayNumber(year, month, dayOfMonth) !== day
    ) {
      assert.fail(`wrong at ${formatDay(day)}`);
    }
  }
});

test('century years are leap years only when divisible by 400', () => {
  assert.deepEqual([1900, 2000, 2024, 2027, 2100, 2400].map(isLeapYear), [false, true, true, false, false, true]);
  assert.equal(daysInMonth(2100, 2), 28);
  assert.equal(daysInMonth(2000, 2), 29);
});

test('the calendar repeats after 400 years, weekdays included', () => {
  assert.equal(toDayNumber(2427, 3, 1) - toDayNumber(2027, 3, 1), 146097);
  assert.equal(146097 % 7, 0);
});

test('weeks at the edges of a year belong to the right year', () => {
  const week = (year, month, day, weekStart = 0) => Object.values(weekOf(toDayNumber(year, month, day), weekStart));
  assert.deepEqual(week(2027, 1, 1), [53, 53], 'Friday 1 January is still in the last week of 2026');
  assert.deepEqual(week(2024, 12, 30), [1, 52], 'Monday 30 December is already in week 1 of 2025');
  assert.deepEqual(week(2039, 1, 1), [52, 52], 'same as Python date(2039, 1, 1).isocalendar()');
  assert.deepEqual(week(2027, 1, 3, 6), [1, 52], 'with weeks starting on Sunday');
});

test('a week start is the same day or up to six days earlier', () => {
  const wednesday = toDayNumber(2027, 1, 6);
  assert.equal(formatDay(startOfWeek(wednesday, 0)), '2027-01-04');
  assert.equal(formatDay(startOfWeek(wednesday, 2)), '2027-01-06');
  assert.equal(formatDay(startOfWeek(wednesday, 3)), '2026-12-31');
});
