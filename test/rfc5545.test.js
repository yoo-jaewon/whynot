/**
 * The examples printed in RFC 5545 section 3.8.5.3, apart from the hourly and
 * minutely ones. All of them start at 09:00 in New York on 2 September 1997
 * unless they say otherwise.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { expand } from '../support/helpers.js';

const EXAMPLES = [
  ['daily for 10 occurrences', 'FREQ=DAILY;COUNT=10', '1997-09-02 09-03 09-04 09-05 09-06 09-07 09-08 09-09 09-10 09-11'],
  ['every other day', 'FREQ=DAILY;INTERVAL=2', '1997-09-02 09-04 09-06 09-08 09-10'],
  ['every 10 days, 5 occurrences', 'FREQ=DAILY;INTERVAL=10;COUNT=5', '1997-09-02 09-12 09-22 10-02 10-12'],
  ['weekly for 10 occurrences', 'FREQ=WEEKLY;COUNT=10', '1997-09-02 09-09 09-16 09-23 09-30 10-07 10-14 10-21 10-28 11-04'],
  ['every other week', 'FREQ=WEEKLY;INTERVAL=2;WKST=SU', '1997-09-02 09-16 09-30 10-14 10-28 11-11 11-25 12-09 12-23 1998-01-06'],
  ['Tuesday and Thursday for five weeks', 'FREQ=WEEKLY;UNTIL=19971007T000000Z;WKST=SU;BYDAY=TU,TH', '1997-09-02 09-04 09-09 09-11 09-16 09-18 09-23 09-25 09-30 10-02'],
  ['every other week on Tuesday and Thursday', 'FREQ=WEEKLY;INTERVAL=2;COUNT=8;WKST=SU;BYDAY=TU,TH', '1997-09-02 09-04 09-16 09-18 09-30 10-02 10-14 10-16'],
  ['first Friday of the month', 'FREQ=MONTHLY;COUNT=10;BYDAY=1FR', '1997-09-05 10-03 11-07 12-05 1998-01-02 02-06 03-06 04-03 05-01 06-05', '19970905'],
  ['first and last Sunday every other month', 'FREQ=MONTHLY;INTERVAL=2;COUNT=10;BYDAY=1SU,-1SU', '1997-09-07 09-28 11-02 11-30 1998-01-04 01-25 03-01 03-29 05-03 05-31', '19970907'],
  ['second to last Monday', 'FREQ=MONTHLY;COUNT=6;BYDAY=-2MO', '1997-09-22 10-20 11-17 12-22 1998-01-19 02-16', '19970922'],
  ['third to last day of the month', 'FREQ=MONTHLY;BYMONTHDAY=-3', '1997-09-28 10-29 11-28 12-29 1998-01-29 02-26', '19970928'],
  ['the 2nd and 15th', 'FREQ=MONTHLY;COUNT=10;BYMONTHDAY=2,15', '1997-09-02 09-15 10-02 10-15 11-02 11-15 12-02 12-15 1998-01-02 01-15'],
  ['first and last day of the month', 'FREQ=MONTHLY;COUNT=10;BYMONTHDAY=1,-1', '1997-09-30 10-01 10-31 11-01 11-30 12-01 12-31 1998-01-01 01-31 02-01', '19970930'],
  ['the 10th to 15th every 18 months', 'FREQ=MONTHLY;INTERVAL=18;COUNT=10;BYMONTHDAY=10,11,12,13,14,15', '1997-09-10 09-11 09-12 09-13 09-14 09-15 1999-03-10 03-11 03-12 03-13', '19970910'],
  ['every Tuesday, every other month', 'FREQ=MONTHLY;INTERVAL=2;BYDAY=TU', '1997-09-02 09-09 09-16 09-23 09-30 11-04 11-11 11-18 11-25 1998-01-06'],
  ['June and July', 'FREQ=YEARLY;COUNT=10;BYMONTH=6,7', '1997-06-10 07-10 1998-06-10 07-10 1999-06-10 07-10 2000-06-10 07-10 2001-06-10 07-10', '19970610'],
  ['every other year in January, February and March', 'FREQ=YEARLY;INTERVAL=2;COUNT=10;BYMONTH=1,2,3', '1997-03-10 1999-01-10 02-10 03-10 2001-01-10 02-10 03-10 2003-01-10 02-10 03-10', '19970310'],
  ['days 1, 100 and 200 every third year', 'FREQ=YEARLY;INTERVAL=3;COUNT=10;BYYEARDAY=1,100,200', '1997-01-01 04-10 07-19 2000-01-01 04-09 07-18 2003-01-01 04-10 07-19 2006-01-01', '19970101'],
  ['20th Monday of the year', 'FREQ=YEARLY;BYDAY=20MO', '1997-05-19 1998-05-18 1999-05-17', '19970519'],
  ['Monday of week 20', 'FREQ=YEARLY;BYWEEKNO=20;BYDAY=MO', '1997-05-12 1998-05-11 1999-05-17', '19970512'],
  ['every Thursday in March', 'FREQ=YEARLY;BYMONTH=3;BYDAY=TH', '1997-03-13 03-20 03-27 1998-03-05 03-12 03-19 03-26 1999-03-04', '19970313'],
  ['every Thursday from June to August', 'FREQ=YEARLY;BYDAY=TH;BYMONTH=6,7,8', '1997-06-05 06-12 06-19 06-26 07-03 07-10', '19970605'],
  ['every Friday the 13th', 'FREQ=MONTHLY;BYDAY=FR;BYMONTHDAY=13', '1998-02-13 03-13 11-13 1999-08-13 2000-10-13'],
  ['first Saturday after the first Sunday', 'FREQ=MONTHLY;BYDAY=SA;BYMONTHDAY=7,8,9,10,11,12,13', '1997-09-13 10-11 11-08 12-13 1998-01-10 02-07', '19970913'],
  ['US presidential election day', 'FREQ=YEARLY;INTERVAL=4;BYMONTH=11;BYDAY=TU;BYMONTHDAY=2,3,4,5,6,7,8', '1996-11-05 2000-11-07 2004-11-02', '19961105'],
  ['third Tuesday, Wednesday or Thursday', 'FREQ=MONTHLY;COUNT=3;BYDAY=TU,WE,TH;BYSETPOS=3', '1997-09-04 10-07 11-06', '19970904'],
  ['second to last weekday', 'FREQ=MONTHLY;BYDAY=MO,TU,WE,TH,FR;BYSETPOS=-2', '1997-09-29 10-30 11-27 12-30 1998-01-29 02-26 03-30', '19970929'],
  ['WKST=MO changes the answer', 'FREQ=WEEKLY;INTERVAL=2;COUNT=4;BYDAY=TU,SU;WKST=MO', '1997-08-05 08-10 08-19 08-24', '19970805'],
  ['WKST=SU changes the answer', 'FREQ=WEEKLY;INTERVAL=2;COUNT=4;BYDAY=TU,SU;WKST=SU', '1997-08-05 08-17 08-19 08-31', '19970805'],
  ['30 February is ignored', 'FREQ=MONTHLY;BYMONTHDAY=15,30;COUNT=5', '2007-01-15 01-30 02-15 03-15 03-30', '20070115'],
];

/** "1997-09-02 09-03" to full dates: the year carries over until a new one is given. */
function readDays(text) {
  let year;
  return text.split(' ').map((item) => {
    if (item.length === 10) year = item.slice(0, 4);
    return item.length === 10 ? item : `${year}-${item}`;
  });
}

for (const [name, rule, days, start = '19970902'] of EXAMPLES) {
  test(`RFC 5545: ${name}`, () => {
    const expected = readDays(days).map((day) => `${day}T09:00:00`);
    const found = expand(`DTSTART;TZID=America/New_York:${start}T090000\nRRULE:${rule}`, expected.length);
    assert.deepEqual(found, expected);
  });
}
