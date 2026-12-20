/**
 * Mutation testing: breaks the program on purpose, one small change at a time,
 * and checks that the tests notice. A change nobody notices is a missing test.
 *
 *   npm run mutate            every mutation, a few minutes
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

function testsFail(folder, files, timeout) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, ['--test', ...files], {
      cwd: folder,
      stdio: 'ignore',
      env: { ...process.env, WHYNOT_EFFORT: '0.3' },
    });
    // A mutant that loops forever has been noticed too.
    const timer = setTimeout(() => child.kill('SIGKILL'), timeout);
    child.on('exit', (code) => {
      clearTimeout(timer);
      resolve(code !== 0);
    });
  });
}

const SLOW = ['dateutil.test.js', 'properties.test.js'];
const testFiles = readdirSync(join(ROOT, 'test')).filter((name) => name.endsWith('.test.js'));
const inTest = (names) => names.map((name) => join('test', name));
// The README is about the program as it is, so its test is left out here.
const quick = inTest(testFiles.filter((name) => !SLOW.includes(name) && name !== 'readme.test.js'));

const filter = process.argv[2] ?? '';
const mutants = FILES.filter((file) => file.includes(filter)).flatMap(findMutants);
const survivors = [];
let next = 0;

async function work() {
  const folder = mkdtempSync(join(tmpdir(), 'whynot-mutant-'));
  for (const name of ['src', 'test', 'support', 'bin', 'package.json']) {
    cpSync(join(ROOT, name), join(folder, name), { recursive: true });
  }
  while (next < mutants.length) {
    const mutant = mutants[next];
    next += 1;
    const target = join(folder, 'src', mutant.file);
    const original = readFileSync(target, 'utf8');
    writeFileSync(target, mutant.source);
    const isCaught = 
      (await testsFail(folder, quick, QUICK_TIMEOUT_MS)) ||
      (await testsFail(folder, inTest(SLOW), SLOW_TIMEOUT_MS));
    writeFileSync(target, original);
    if (!isCaught) survivors.push(mutant);
    process.stderr.write(`\r${next} of ${mutants.length}`);
  }
  rmSync(folder, { recursive: true });
}

await Promise.all(Array.from({ length: Math.max(1, Math.floor(availableParallelism() / 3)) }, work));

survivors.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line);
for (const { file, line, change, code } of survivors) console.log(`survived: src/${file}:${line}  ${change}\n    ${code}`);
const caught = mutants.length - survivors.length;
console.log(`${caught} of ${mutants.length} mutants caught (${((100 * caught) / mutants.length).toFixed(1)}%)`);
