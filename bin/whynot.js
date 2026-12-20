#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import {
  RuleError,
  explainDay,
  findGaps,
  formatMoment,
  listOccurrences,
  parseSchedule,
  suggestRepair,
} from '../src/index.js';
import { formatSeconds } from '../src/calendar.js';

const MAX_LISTED = 1000;
const GAP_PERIODS = 24;

const HELP = `whynot: recurring events that can explain every date they skip

Usage
  whynot "DTSTART:20270131" "RRULE:FREQ=MONTHLY"             list the next 10
  whynot "DTSTART:20270131" "RRULE:FREQ=MONTHLY" --on 2027-02-28   explain one day
  whynot - < event.txt                                       read the lines from stdin

Options
  --on DATE    explain why this day is or is not in the schedule
  --limit N    how many to list, 1 to ${MAX_LISTED} (default 10)
  --json       print the result as JSON
  --help       show this text

Exit codes: 0 listed or the day is in the schedule, 1 the day is not, 2 bad input`;

const CLOCK_NOTES = {
  normal: '',
  skipped: '  (clocks skipped the planned time, so it moves later)',
  repeated: '  (this time happens twice that day, this is the first)',
};

const line = (occurrence, start) =>
  `${formatMoment(occurrence.wall, start)}${CLOCK_NOTES[occurrence.clock]}`;

function toJson(occurrence, start) {
  const local = formatSeconds(occurrence.wall);
  return {
    local: start.form === 'date' ? local.slice(0, 10) : local,
    utc: start.form === 'zoned' || start.form === 'utc' ? `${formatSeconds(occurrence.key)}Z` : null,
    clock: occurrence.clock,
  };
}

function printDay(schedule, day, asJson) {
  const { start } = schedule;
  const result = explainDay(schedule, day);
  const repair = suggestRepair(schedule, day);
  if (asJson) {
    const convert = (occurrence) => occurrence && toJson(occurrence, start);
    console.log(JSON.stringify({
      ...result,
      occurrences: result.occurrences.map(convert),
      previous: convert(result.previous),
      next: convert(result.next),
      repair,
    }, null, 2));
    return result.happens ? 0 : 1;
  }

  console.log(result.happens ? `Yes, it happens on ${result.day}.` : `No, nothing happens on ${result.day}.`);
  for (const occurrence of result.occurrences) console.log(`  ${line(occurrence, start)}`);
  for (const { part, implied, text } of result.reasons) {
    console.log(`  ${implied ? `${part} (from DTSTART)` : part}: ${text}`);
  }
  console.log(`\nBefore: ${result.previous ? line(result.previous, start) : 'nothing'}`);
  console.log(`After:  ${result.next ? line(result.next, start) : 'nothing'}`);
  if (repair) {
    console.log(`\nTo include ${repair.day}, checked by running it:\n  ${repair.schedule.replaceAll('\n', '\n  ')}`);
    console.log(`Other days changed within a year: ${repair.added.length} added, ${repair.removed.length} removed.`);
  }
  return result.happens ? 0 : 1;
}

function printList(schedule, limit, asJson) {
  const occurrences = listOccurrences(schedule, limit);
  const gaps = findGaps(schedule, GAP_PERIODS);
  if (asJson) {
    console.log(JSON.stringify({ occurrences: occurrences.map((o) => toJson(o, schedule.start)), gaps }, null, 2));
    return 0;
  }
  if (occurrences.length === 0) console.log('This rule never happens.');
  for (const occurrence of occurrences) console.log(line(occurrence, schedule.start));
  if (occurrences.length > 0 && gaps.length > 0) {
    console.log(`\nSilently skipped: ${gaps.map(({ label }) => label).join(', ')}.`);
    console.log(`Ask why with --on ${gaps[0].lastDay}`);
  }
  return 0;
}

function readStandardInput(positionals) {
  if (positionals.length > 1) {
    throw new RuleError('bad-argument', 'Use - alone, or give the lines as arguments, not both.');
  }
  try {
    return readFileSync(0, 'utf8');
  } catch (error) {
    throw new RuleError('unreadable', `Cannot read standard input (${error.code}).`);
  }
}

function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      on: { type: 'string' },
      limit: { type: 'string', default: '10' },
      json: { type: 'boolean', default: false },
      help: { type: 'boolean', default: false },
    },
  });
  if (values.help || positionals.length === 0) {
    console.log(HELP);
    return values.help ? 0 : 2;
  }
  const limit = /^\d{1,4}$/.test(values.limit) ? Number(values.limit) : 0;
  if (limit < 1 || limit > MAX_LISTED) {
    throw new RuleError('bad-limit', `--limit must be a whole number from 1 to ${MAX_LISTED}.`);
  }
  const text = positionals.includes('-') ? readStandardInput(positionals) : positionals.join('\n');
  const schedule = parseSchedule(text);
  return values.on === undefined
    ? printList(schedule, limit, values.json)
    : printDay(schedule, values.on, values.json);
}

try {
  process.exitCode = main();
} catch (error) {
  const isUserMistake = error instanceof RuleError || error.code?.startsWith('ERR_PARSE_ARGS');
  if (!isUserMistake) throw error;
  console.error(`error: ${error.message}`);
  process.exitCode = 2;
}
