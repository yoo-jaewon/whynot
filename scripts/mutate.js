/**
 * Mutation testing: breaks the program on purpose, one small change at a time,
 * and checks that the tests notice. A change nobody notices is a missing test.
 *
 * Needs macOS or Linux, because it stops whole process groups.
 *
 *   npm run mutate            every mutation, 10 to 20 minutes
 *   npm run mutate -- zone    only files whose name contains "zone"
 */
import { spawn } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { availableParallelism, tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const FILES = ['calendar.js', 'zone.js', 'parse.js', 'recur.js', 'explain.js', 'repair.js'];
const QUICK_TIMEOUT_MS = 15_000;
const SLOW_TIMEOUT_MS = 60_000;

const SWAPS = [
  [/===/g, '!=='],
  [/!==/g, '==='],
  [/ < /g, ' <= '],
  [/ <= /g, ' < '],
  [/ > /g, ' >= '],
  [/ >= /g, ' > '],
  [/&&/g, '||'],
  [/\|\|/g, '&&'],
  [/ \+ /g, ' - '],
  [/ - /g, ' + '],
  [/ \* /g, ' / '],
  [/ % /g, ' * '],
  [/\btrue\b/g, 'false'],
  [/\bfalse\b/g, 'true'],
  [/Math\.min/g, 'Math.max'],
  [/Math\.max/g, 'Math.min'],
  [/\.some\(/g, '.every('],
  [/\.every\(/g, '.some('],
];

/** Blanks out comments and plain strings, keeping every position the same. */
function maskText(source) {
  const blank = (text) => text.replace(/[^\n]/g, ' ');
  return source.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*|'(?:\\.|[^'\\\n])*'/g, blank);
}

function findMutants(file) {
  const source = readFileSync(join(ROOT, 'src', file), 'utf8');
  const masked = maskText(source);
  return SWAPS.flatMap(([pattern, replacement]) =>
    [...masked.matchAll(pattern)].map(({ 0: found, index }) => ({
      file,
      line: source.slice(0, index).split('\n').length,
      change: `${found.trim()} to ${replacement.trim()}`,
      code: source.slice(source.lastIndexOf('\n', index) + 1, source.indexOf('\n', index)).trim(),
      source: source.slice(0, index) + replacement + source.slice(index + found.length),
    })),
  );
}

/** Runs one test file. Answers 'pass', 'fail' or 'timeout'. */
function runTest(folder, file, timeout) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, ['--test', file], {
      cwd: folder,
      stdio: 'ignore',
      env: { ...process.env, WHYNOT_EFFORT: '0.3' },
      detached: true,
    });
    let isTimeout = false;
    const timer = setTimeout(() => {
      isTimeout = true;
      // The whole group: a test file stuck in a loop would outlive its parent
      // and slow down every mutant after it.
      process.kill(-child.pid, 'SIGKILL');
    }, timeout);
    child.on('exit', (code) => {
      clearTimeout(timer);
      if (isTimeout) resolve('timeout');
      else resolve(code === 0 ? 'pass' : 'fail');
    });
  });
}

/** Runs test files one by one and stops at the first that does not pass. */
async function runTests(folder, files, timeout) {
  let outcome = 'pass';
  for (const file of files) {
    outcome = await runTest(folder, file, timeout);
    if (outcome !== 'pass') break;
  }
  return outcome;
}

const SLOW = ['properties-timed.test.js', 'properties.test.js', 'dateutil.test.js'];
const testFiles = readdirSync(join(ROOT, 'test')).filter((name) => name.endsWith('.test.js'));
const inTest = (names) => names.map((name) => join('test', name));
// The README is about the program as it is, so its test is left out here.
const quick = inTest(testFiles.filter((name) => !SLOW.includes(name) && name !== 'readme.test.js'));

const filter = process.argv[2] ?? '';
const mutants = FILES.filter((file) => file.includes(filter)).flatMap(findMutants);
const outcomes = { fail: [], timeout: [], pass: [] };
let next = 0;

function copyProject() {
  const folder = mkdtempSync(join(tmpdir(), 'whynot-mutant-'));
  for (const name of ['src', 'test', 'support', 'bin', 'package.json']) {
    cpSync(join(ROOT, name), join(folder, name), { recursive: true });
  }
  return folder;
}

/** If the untouched copy failed, every mutant would count as caught. */
async function assertCopyPasses() {
  const folder = copyProject();
  const result = await runTests(folder, [...quick, ...inTest(SLOW)], SLOW_TIMEOUT_MS);
  rmSync(folder, { recursive: true });
  if (result !== 'pass') throw new Error(`Without any mutation the tests give: ${result}. Fix that first.`);
}

async function work() {
  const folder = copyProject();
  while (next < mutants.length) {
    const mutant = mutants[next];
    next += 1;
    const target = join(folder, 'src', mutant.file);
    const original = readFileSync(target, 'utf8');
    writeFileSync(target, mutant.source);
    // The file named after the source is the one most likely to notice.
    const ownTest = join('test', mutant.file.replace('.js', '.test.js'));
    const ordered = [...quick].sort((a, b) => (b === ownTest) - (a === ownTest));
    let outcome = await runTests(folder, ordered, QUICK_TIMEOUT_MS);
    if (outcome === 'pass') outcome = await runTests(folder, inTest(SLOW), SLOW_TIMEOUT_MS);
    writeFileSync(target, original);
    outcomes[outcome].push(mutant);
    process.stderr.write(`\r${next} of ${mutants.length}`);
  }
  rmSync(folder, { recursive: true });
}

await assertCopyPasses();
await Promise.all(Array.from({ length: Math.max(1, Math.floor(availableParallelism() / 3)) }, work));

const print = (title, list) => {
  list.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line);
  for (const { file, line, change, code } of list) console.log(`${title}: src/${file}:${line}  ${change}\n    ${code}`);
};
print('timed out', outcomes.timeout);
print('survived', outcomes.pass);
console.log(
  `${mutants.length} mutants: ${outcomes.fail.length} failed a test, ` +
    `${outcomes.timeout.length} timed out, ${outcomes.pass.length} survived`,
);
