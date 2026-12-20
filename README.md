# WhyNot

**Recurring events that can explain every date they skip.**

Code Olympics Winter Championship 2026. Discipline: **Precision**.

"Monthly on the 31st" has no meeting in February, April, June, September or November, and no
calendar tells you. WhyNot reads a recurrence rule (RFC 5545, the `RRULE` in every `.ics` file),
and for any day you ask about it names **every** condition that keeps the day out. Then it offers
a rule that includes the day, after running that rule to make sure it does.

Try it: **https://yoo-jaewon.github.io/whynot/**

## Run it

Node.js 20 or newer. There is nothing to install.

```
git clone https://github.com/yoo-jaewon/whynot.git
cd whynot
npm test          # every test, about half a minute
npm run demo      # the web page, at http://localhost:8642
```

On the command line:

```console
$ node bin/whynot.js "DTSTART:20270131" "RRULE:FREQ=MONTHLY" --on 2027-02-28
No, nothing happens on 2027-02-28.
  BYMONTHDAY (from DTSTART): February 2027 has only 28 days. The rule wants the 31st.

Before: SU 2027-01-31
After:  WE 2027-03-31

To include 2027-02-28, checked by running it:
  DTSTART;VALUE=DATE:20270131
  RRULE:FREQ=MONTHLY;BYMONTHDAY=28,29,30,31;BYSETPOS=-1
Other days changed within a year: 5 added, 0 removed.
```

It gives all the reasons, not the first one it meets:

```console
$ node bin/whynot.js "DTSTART:20270104" "RRULE:FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,WE" --on 2027-01-12
No, nothing happens on 2027-01-12.
  INTERVAL: The rule runs every 2 weeks and this week is off. The nearest weeks that are on: the week of 4 January 2027 and the week of 18 January 2027.
  BYDAY: It is a Tuesday. The rule wants Monday or Wednesday.

Before: WE 2027-01-06
After:  MO 2027-01-18
```

Wrong input is refused, with what to write instead:

```console
$ node bin/whynot.js "DTSTART:20270230" "RRULE:FREQ=DAILY"
error: DTSTART has day 30, but 2027-02 has 28 days.
```

Without `--on` it lists the next occurrences and the months it skips silently. `--json` prints
data, `-` reads from standard input, `--help` shows the rest.

## How it works

```
src/calendar.js   dates as plain integers, no JavaScript Date
src/zone.js       wall clock time to real time, including clock changes
src/parse.js      text to schedule, or a RuleError
src/recur.js      when the schedule happens
src/explain.js    why a day is not in it
src/repair.js     a rule that would include the day
bin/ and web/     the command line and the web page, both on top of src/
```

The decisions that matter:

- **One table decides and explains.** Each rule part is one entry in `DAY_FILTERS` in
  `src/recur.js`. The expansion keeps a day when every entry accepts it. The explanation lists the
  entries that did not. There is no second copy of the logic that could disagree.
- **Suggestions are run, not trusted.** A repaired rule is written out, parsed again and expanded
  again. It is shown only if the day is there, together with every other day it changes.
- **"Never" is proven.** The Gregorian calendar repeats every 400 years, weekdays included. A rule
  that finds nothing for that long will never find anything, so "30 February" gets an answer
  in milliseconds and not after a search to the year 9999.
- **Strict reading.** A calendar that guesses puts meetings on the wrong day without telling
  anyone. Anything RFC 5545 does not allow is an error that names the problem.

## How it is tested

`npm test` runs everything below.

| File | What it covers |
| --- | --- |
| `rfc5545.test.js` | The day-level examples printed in RFC 5545 |
| `dateutil.test.js` | Random schedules compared with answers recorded from python-dateutil, an independent implementation |
| `properties.test.js` | Statements that must hold for any schedule: explanation and list agree on every day, each reason is a real cause, each repair works and reports all its side effects, damaged input never crashes, the slowest known rules are explained and repaired within five seconds, also on a slow CI machine |
| `properties-timed.test.js` | The same with times, time zones and `EXDATE`, and that the reasons are complete: take away the conditions they name and the day happens |
| `parse.test.js` | Each kind of wrong input, with the error it must give |
| `zones.test.js` | Clock changes: skipped, repeated and moved times, half-hour jumps, the day Samoa skipped, every zone the runtime knows |
| `explain.test.js`, `repair.test.js` | The exact text of each reason, and each kind of repair |
| `calendar.test.js` | Every day from 1583 to 2500 against the JavaScript Date |
| `cli.test.js`, `readme.test.js` | Exit codes and output, and that the examples in this README are what the program prints |

The tests are tested too. `npm run mutate` breaks the source one small change at a time and checks
that a test fails. On 20 December 2026 it made 469 changes: 443 failed a test, 7 ran until the time
limit, and 19 survived. We read those 19. They are shortcuts and search limits that only save time,
checks that a later check repeats, and comparisons with a value that cannot occur. Earlier
survivors showed missing tests, which are now written, and conditions that did nothing, which are gone.

The random tests earned their place. They found that a question about a day long after `UNTIL`
got the wrong previous occurrence, and that a reason went missing when a time was both before
`DTSTART` and passed over by `BYSETPOS`. Both are fixed and tested.

## Edge cases covered

Months without a 29th, 30th or 31st. Leap years, including 1900 and 2100. Week 53, and days that belong to
a week of the neighbouring year. Weeks that start on any day. Positions counted from the end.
Local times that do not exist or happen twice when clocks change. A moved time that lands on
another occurrence. A whole day missing from a time zone. `UNTIL` compared in real time.
`EXDATE` written in another zone, and still using up `COUNT`. Asking about 30 February.
Folded lines and Windows line ends.

## Limits

These are refused with an error, not ignored:

- `FREQ=HOURLY`, `MINUTELY` and `SECONDLY`. WhyNot explains days.
- `RDATE`, more than one `RRULE`, and any line other than `DTSTART`, `RRULE` and `EXDATE`.
- Leap seconds, years outside 1583 to 9999, `COUNT` above 10000, `INTERVAL` above 100000, more than 96
  times a day, and input over 20000 characters.

Where calendars differ, WhyNot does this:

- If `DTSTART` does not match the rule, it is not an occurrence. RFC 5545 leaves this undefined.
- `BYWEEKNO` without a weekday takes the weekday of `DTSTART`. dateutil uses the whole week.
- `BYSETPOS` in a weekly rule counts from the first day of the week. dateutil counts the first
  week from `DTSTART`.

No repair is offered when `INTERVAL`, `DTSTART` or a clock change is the reason, because the edit
would make it a different schedule. The months marked as skipped are only worked out for monthly and
yearly rules.

## How AI tools were used

Claude Code (Claude Opus 5.5) wrote the design, the code, the tests and this README, all within the
72 hours. Jaewon Yoo set the goal, entered the project and answers for it. Because an AI can write
a test that agrees with its own mistake, the checks lean on sources outside it: the examples in the
RFC, the recorded answers of dateutil, the JavaScript Date, and mutation testing.

## License

MIT
