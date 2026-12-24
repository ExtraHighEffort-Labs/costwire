import test from 'node:test';
import assert from 'node:assert/strict';
import { demoBox } from '../../src/demo/demo.mjs';
import { testApp } from '../helpers/app.mjs';
import { serveApp } from '../helpers/server.mjs';

const NOW = '2026-12-23T15:20:00Z';

async function serving(t, app, options = {}) {
  const box = demoBox({ now: NOW, readOnly: options.readOnly });
  const s = await serveApp(app, { demo: box });
  t.after(async () => {
    await s.close();
    await box.close();
    await app?.close();
    assert.deepEqual(s.errors, []);
  });
  return { get: async (target) => (await s.send('GET', target)).json, post: (target, body = {}) => s.send('POST', target, { body }) };
}

test('the demo is shown next to the real thing, and neither sees the other', async (t) => {
  const s = await serving(t, testApp());
  const [own, demo] = [await s.get('/api/v1/state'), await s.get('/demo/api/v1/state')];
  assert.deepEqual([own.demo, own.empty, demo.demo, demo.empty, demo.now], [false, true, true, false, '2026-12-23T15:20:00.000Z']);

  assert.equal((await s.post('/demo/api/v1/projects', { name: 'Mine' })).status, 200);
  const names = async (base) => (await s.get(`${base}/api/v1/projects`)).projects.map((p) => p.name);
  assert.ok((await names('/demo')).includes('Mine'));
  assert.deepEqual(await names(''), []);

  assert.equal((await s.post('/demo/api/v1/demo/reset')).status, 200);
  assert.ok(!(await names('/demo')).includes('Mine'), 'started again');
  assert.equal((await s.post('/api/v1/demo/reset')).status, 404, 'there is nothing to start again in the real one');
});

test('on its own, the demo is at the root and never reads a provider', async (t) => {
  const s = await serving(t, null);
  assert.equal((await s.get('/api/v1/state')).demo, true);
  assert.equal((await s.get('/api/overview')).headline.currency, 'USD', 'the old address works too');
  for (const target of ['/api/v1/sync', '/api/sync']) {
    const { status, json } = await s.post(target);
    assert.deepEqual([status, json.code], [403, 'demo'], target);
  }
  const refused = await s.post('/api/v1/accounts', { provider: 'openai', values: { key: 'sk-admin-not-a-real-key-000000000000' } });
  assert.deepEqual([refused.status, refused.json.code], [403, 'demo']);
  assert.equal((await s.post('/api/v1/demo/reset')).status, 200);
});

test('a demo that is only to be looked at refuses every change', async (t) => {
  const s = await serving(t, null, { readOnly: true });
  assert.equal((await s.get('/api/v1/state')).readOnly, true);
  for (const target of ['/api/v1/projects', '/api/v1/demo/reset', '/api/v1/settings', '/api/v1/nothing']) {
    const res = await s.post(target, { name: 'Mine' });
    assert.deepEqual([res.status, res.json], [403, { error: 'This CostWire is read-only.' }], target);
  }
});
