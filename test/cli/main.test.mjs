import test from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileProblem } from '../../src/app/errors.mjs';
import { VERSION } from '../../src/app/version.mjs';
import { costwire, folder } from '../helpers/cli.mjs';

test('scenario JSON works with no data folder and retains fractions of a cent', async (t) => {
  const dir = folder(t, 'finance');
  const input = path.join(dir, 'scenario.json');
  writeFileSync(input, JSON.stringify({ currency: 'USD', provider: 'Orbit', model: 'Small',
    tiers: [{ name: 'Plan', price: '1', customers: 1, usage: 3 }], rate: '0.000000001', fee: '0',
    hosting: '0', overhead: '0', upgrade: '0', free: 0, freeUsage: 0, limit: 5, growth: '0', churn: '0', target: '0', perPayment: '0' }));
  const result = await costwire(['finance', 'simulate', '--input', input], { dir });
  assert.equal(result.code, 0, result.err);
  assert.equal(JSON.parse(result.out).annual.profit, '11.999999964');
});

test('help lists every command, and each command its options', async () => {
  const { code, out } = await costwire(['help']);
  assert.equal(code, 0);
  const names = [...out.matchAll(/^ {2}(\w+) {2,}\S/gm)].map((m) => m[1]);
  assert.deepEqual(names, ['start', 'stop', 'demo', 'autostart', 'report', 'finance', 'mcp', 'why', 'accounts', 'sources', 'sync', 'import', 'backup', 'restore', 'doctor']);
  assert.deepEqual([(await costwire(['--help'])).out, (await costwire(['-h'])).out], [out, out]);
  for (const name of names) {
    const about = await costwire(['help', name]);
    assert.match(about.out, new RegExp(`^Usage: costwire ${name}`));
    assert.equal((await costwire([name, '--help'])).out, about.out, `${name} --help does not run it`);
    // Every line fits a terminal, so nothing has to be wrapped by hand.
    for (const line of about.out.split('\n')) assert.ok(line.length <= 130, line);
  }
  for (const flag of ['--version', '-v', 'version']) assert.equal((await costwire([flag])).out, `${VERSION}\n`);
});

test('a word typed wrong is answered with what was probably meant', async () => {
  const cases = [
    [['reprot'], /^There is no command “reprot”\. Did you mean "costwire report"\?/],
    [['constructor'], /^There is no command “constructor”\. "costwire help" lists them\./],
    [['help', 'synk'], /Did you mean "costwire sync"\?/],
    [['report', '--moth', '2026-12'], /has no option --moth\. Did you mean --month\?/],
    [['report', '--month'], /^Option '--month <value>' argument missing\. "costwire help report"/],
    [['doctor', 'now'], /^"costwire doctor" does not know what to do with “now”\./],
    [['import'], /^Usage: costwire import PATH$/m],
    [['\u001b[2Jx'], /^There is no command “\[2Jx”\./],
  ];
  for (const [argv, text] of cases) {
    const { code, out, err } = await costwire(argv);
    assert.equal(code, 2, argv.join(' '));
    assert.equal(out, '');
    assert.match(err, text);
  }
});

test('trouble with a file is said in words, not reported as a mistake of CostWire', async (t) => {
  const dir = folder(t, 'main');
  const file = path.join(dir, 'notes.txt');
  writeFileSync(file, 'no folder');
  const said = async (argv, options) => { const { code, err } = await costwire(argv, options); return [code, err.trim().replaceAll(dir, '…')]; };
  assert.deepEqual(await said(['sync'], { dir: file }), [1, `…${path.sep}notes.txt is a file, not a folder.`]);
  assert.deepEqual(await said(['sync'], { dir: path.join(file, 'deeper') }), [1, `…${path.sep}notes.txt${path.sep}deeper cannot be used: a part of it is a file, not a folder.`]);
  const to = path.join(dir, 'nowhere', 'x.csv');
  assert.deepEqual(await said(['report', '--demo', '--now', '2026-12-18T15:30:00Z', '--out', to]), [1, `…${path.sep}nowhere${path.sep}x.csv cannot be found, or a folder on the way to it is missing.`]);

  const problem = (code, syscall) => fileProblem(Object.assign(new Error('x'), { code, syscall, path: '/home/jane/x.csv' }));
  assert.match(problem('EBUSY', 'open'), /x\.csv is open in another program/);
  assert.match(fileProblem(Object.assign(new Error('x'), { code: 'EACCES', syscall: 'open', path: '/home/jane/x' }), 'A file'), /^A file cannot be opened/, 'without the path where others may read it');
  assert.equal(problem('EACCES', 'listen'), null, 'a port is no file');
  assert.equal(problem('ECONNREFUSED', 'connect'), null);
});

test('a mistake inside CostWire is said without a key in it', async (t) => {
  const { mkdtempSync, rmSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const dir = mkdtempSync(`${tmpdir()}/costwire-cli-`);
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5 }));
  const key = 'sk-admin-this-is-not-a-real-key-0000';
  const secrets = { inEnvironment: () => { throw new Error(`cannot use ${key}`); } };
  const { code, err } = await costwire(['sync'], { dir, env: { OPENAI_ADMIN_KEY: key }, secrets });
  assert.equal(code, 1);
  assert.match(err, /^Something went wrong inside CostWire\. Please report it at https:\/\/github\.com\//);
  assert.ok(!err.includes(key), err);
});
