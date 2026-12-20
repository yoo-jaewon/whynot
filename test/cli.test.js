import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { closeSync, openSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const program = fileURLToPath(new URL('../bin/whynot.js', import.meta.url));

function whynot(args, input = '') {
  const { status, stdout, stderr } = spawnSync(process.execPath, [program, ...args], { input, encoding: 'utf8', timeout: 20_000 });
  return { status, stdout, stderr };
}
const MONTHLY = ['DTSTART:20270131', 'RRULE:FREQ=MONTHLY'];

test('lists, and points out the months that were skipped', () => {
  const { status, stdout } = whynot([...MONTHLY, '--limit', '2']);
  assert.equal(status, 0);
  assert.match(stdout, /^SU 2027-01-31\nWE 2027-03-31\n\nSilently skipped: February 2027, /);
});

test('exit code says whether the day is in the schedule', () => {
  assert.equal(whynot([...MONTHLY, '--on', '2027-01-31']).status, 0);
  assert.equal(whynot([...MONTHLY, '--on', '2027-02-28']).status, 1);
});

test('reads standard input', () => {
  const { status, stdout } = whynot(['-', '--limit', '1'], MONTHLY.join('\r\n'));
  assert.equal(status, 0);
  assert.match(stdout, /^SU 2027-01-31\n/);
});

test('JSON carries local time, UTC and the repair', () => {
  const zoned = ['DTSTART;TZID=Asia/Seoul:20270131T090000', 'RRULE:FREQ=MONTHLY'];
  assert.deepEqual(JSON.parse(whynot([...zoned, '--json', '--limit', '1']).stdout).occurrences, [
    { local: '2027-01-31T09:00:00', utc: '2027-01-31T00:00:00Z', clock: 'normal' },
  ]);
  const answer = JSON.parse(whynot([...zoned, '--json', '--on', '2027-02-28']).stdout);
  assert.equal(answer.happens, false);
  assert.equal(answer.next.local, '2027-03-31T09:00:00');
  assert.equal(answer.repair.rule, 'FREQ=MONTHLY;BYMONTHDAY=28,29,30,31;BYSETPOS=-1');
});

test('marks times the clocks skipped', () => {
  const { stdout } = whynot(['DTSTART;TZID=America/New_York:20270314T023000', 'RRULE:FREQ=DAILY', '--limit', '1']);
  assert.match(stdout, /03:30:00 {2}\(clocks skipped the planned time/);
});

test('says so when a rule never happens', () => {
  assert.match(whynot(['DTSTART:20270101', 'RRULE:FREQ=YEARLY;BYMONTH=2;BYMONTHDAY=30']).stdout, /never happens/);
});

for (const [what, args] of [
  ['a broken rule', ['DTSTART:20270230', 'RRULE:FREQ=DAILY']],
  ['an unknown option', [...MONTHLY, '--when', 'now']],
  ['a limit of zero', [...MONTHLY, '--limit', '0']],
  ['a limit over 1000', [...MONTHLY, '--limit', '1001']],
  ['a day that cannot be read', [...MONTHLY, '--on', 'soon']],
  ['empty standard input', ['-']],
  ['lines both as arguments and from standard input', ['-', 'EXDATE:20270102']],
]) {
  test(`${what} gives exit code 2, one line on stderr and no stack trace`, () => {
    const { status, stdout, stderr } = whynot(args);
    assert.equal(status, 2);
    assert.equal(stdout, '');
    assert.match(stderr, /^error: [^\n]+\n$/);
  });
}

test('standard input that cannot be read gives an error, not a stack trace', { skip: process.platform === 'win32' }, () => {
  const folder = openSync(tmpdir(), 'r');
  const { status, stderr } = spawnSync(process.execPath, [program, '-'], { stdio: [folder, 'pipe', 'pipe'], encoding: 'utf8' });
  closeSync(folder);
  assert.equal(status, 2);
  assert.match(stderr, /^error: Cannot read standard input \(EISDIR\)\.\n$/);
});

test('shows help without arguments and with --help', () => {
  assert.equal(whynot([]).status, 2);
  const help = whynot(['--help']);
  assert.equal(help.status, 0);
  assert.match(help.stdout, /--on DATE/);
});
