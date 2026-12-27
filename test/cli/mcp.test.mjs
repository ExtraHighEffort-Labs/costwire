// Real stdio framing against an invented database. No user environment or provider startup.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { createProject } from '../../src/app/projects.mjs';
import { createExpense } from '../../src/app/expenses.mjs';
import { folder } from '../helpers/cli.mjs';
import { testApp } from '../helpers/app.mjs';

test('a process negotiates, scopes, rejects unknown operations and never starts provider reads', async (t) => {
  const dataDir = folder(t, 'mcp');
  const app = testApp({ dataDir });
  const { project } = createProject(app, { name: 'Local', color: 'blue', icon: 'box' });
  createExpense(app, { name: 'Service', amount: '3.01', currency: 'USD', startsOn: '2020-03-01', shares: [{ project }] });
  const revision = app.store.revision;
  await app.close();
  writeFileSync(path.join(dataDir, '.env'), 'COSTWIRE_PORT=invalid\nFAKE_SAMPLE=secret-never-read');
  const grants = path.join(dataDir, 'grants.json');
  writeFileSync(grants, JSON.stringify({ [project]: ['expenses'] }));
  const input = [
    { id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18' } },
    { method: 'notifications/initialized' },
    { id: 2, method: 'tools/list' },
    { id: 3, method: 'tools/call', params: { name: 'expenses', arguments: { project, from: '2020-03-01', to: '2020-03-02' } } },
    { id: 4, method: 'sync' },
  ].map((r) => JSON.stringify({ jsonrpc: '2.0', ...r })).join('\n') + '\n';
  const result = spawnSync(process.execPath, ['bin/costwire.mjs', 'mcp', '--data', dataDir, '--permissions', grants],
    { input, timeout: 10000, windowsHide: true, encoding: 'utf8', env: { SystemRoot: process.env.SystemRoot } });
  assert.equal(result.status, 0, result.stderr);
  const messages = result.stdout.trim().split('\n').map((s) => JSON.parse(s));
  assert.equal(messages.length, 4);
  assert.equal(messages[1].result.tools[0].name, 'expenses');
  assert.equal(JSON.parse(messages[2].result.content[0].text)[0].cost, '3.01');
  assert.equal(messages[3].error.code, -32601);
  assert.doesNotMatch(result.stdout + result.stderr, /secret-never-read|Service/);
  const read = testApp({ dataDir, readOnly: true });
  assert.equal(read.store.revision, revision);
  await read.close();
});
