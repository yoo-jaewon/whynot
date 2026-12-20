/** Runs every example in the README and compares what it prints with what the README shows. */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const examples = [...readme.matchAll(/```console\n\$ node (.+)\n([\s\S]*?)```/g)];

test('the README has examples', () => assert.equal(examples.length, 3));

for (const [, command, shown] of examples) {
  test(`README example: ${command}`, () => {
    const args = [...command.matchAll(/"([^"]*)"|(\S+)/g)].map(([, quoted, plain]) => quoted ?? plain);
    const { stdout, stderr } = spawnSync(process.execPath, args, { cwd: root, encoding: 'utf8' });
    assert.equal(stdout + stderr, shown);
  });
}

test('the README names every test file', () => {
  for (const file of readdirSync(new URL('.', import.meta.url)).filter((name) => name.endsWith('.test.js'))) {
    assert.ok(readme.includes(file), file);
  }
});
