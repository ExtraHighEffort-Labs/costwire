// Tries the image the way docs/installation.md tells people to use it: the demo, a start without a
// token, and compose.yaml with one. It works in a temporary folder with names of its own, so a
// CostWire that already runs in Docker is left alone.
//
//   docker build --tag costwire . && node scripts/check-container.mjs

import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import os from 'node:os';
import path from 'node:path';

const TOKEN = 'only-for-this-check-0123456789';
const DEMO = 'costwire-check-demo';
const folder = mkdtempSync(path.join(os.tmpdir(), 'costwire-check-'));
// A token of this shell would win over the one in the .env file below.
const { COSTWIRE_ACCESS_TOKEN: _, ...env } = process.env;

const docker = (...args) => {
  const done = spawnSync('docker', args, { encoding: 'utf8', timeout: 90_000, env });
  if (done.error) throw done.error;
  return done;
};
const compose = (...args) => docker('compose', '--project-name', 'costwire-check', '--project-directory', folder, '--file', path.join(folder, 'compose.yaml'), ...args);

function must(good, text, detail = '') {
  if (!good) throw new Error(`${text}${detail ? `\n${String(detail).slice(0, 2000)}` : ''}`);
  console.log(`ok   ${text}`);
}

/** Not with fetch, because that does not let us say which host we mean. */
const ask = (port, target, { method = 'GET', headers = {}, body } = {}) => new Promise((done, fail) => {
  const req = request({ host: '127.0.0.1', port, path: target, method, timeout: 5000, headers: { host: `localhost:${port}`, ...(body ? { 'content-type': 'application/json', origin: `http://localhost:${port}` } : {}), ...headers } }, (res) => {
    let text = '';
    res.setEncoding('utf8').on('data', (part) => { text += part; }).on('end', () => done({ status: res.statusCode, headers: res.headers, text }));
  });
  req.on('error', fail).on('timeout', () => req.destroy(new Error('no answer')));
  req.end(body && JSON.stringify(body));
});

async function up(port) {
  for (let tries = 0; tries < 60; tries++) {
    const answer = await ask(port, '/api/v1/session').catch(() => null);
    if (answer?.status === 200) return;
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`Nothing answers on port ${port}.\n${docker('logs', DEMO).stderr}${compose('logs').stdout}`);
}

try {
  must(docker('run', '--detach', '--name', DEMO, '--publish', '127.0.0.1:4322:4322', 'costwire', 'demo', '--no-open').status === 0, 'the demo starts');
  await up(4322);
  must(JSON.parse((await ask(4322, '/api/v1/overview')).text).projects.length > 3, 'and has its projects');
  must(docker('exec', DEMO, 'id', '-u').stdout.trim() === '1000', 'it does not run as root');
  const began = Date.now();
  docker('stop', DEMO);
  must(docker('inspect', '--format', '{{.State.ExitCode}}', DEMO).stdout.trim() === '0' && Date.now() - began < 9000, 'it stops when it is asked to');

  const refused = docker('run', '--rm', 'costwire');
  must(refused.status !== 0 && refused.stderr.includes('COSTWIRE_ACCESS_TOKEN'), 'without a token it does not start', refused.stdout + refused.stderr);

  copyFileSync(new URL('../compose.yaml', import.meta.url), path.join(folder, 'compose.yaml'));
  writeFileSync(path.join(folder, '.env'), `COSTWIRE_ACCESS_TOKEN=${TOKEN}\nSYNC_INTERVAL_MINUTES=0\n`);
  const started = compose('up', '--detach', '--no-build');
  must(started.status === 0, 'compose starts it', started.stderr);
  await up(4321);
  must(compose('port', 'costwire', '4321').stdout.trim() === '127.0.0.1:4321', 'only this computer reaches it');
  must((await ask(4321, '/api/v1/overview')).status === 401, 'it shows nothing without the token');
  must((await ask(4321, '/api/v1/session', { headers: { host: 'costwire.example' } })).status === 403, 'it does not answer to another name');
  const entered = await ask(4321, '/api/v1/session', { method: 'POST', body: { token: TOKEN } });
  must(entered.status < 300 && entered.headers['set-cookie'], 'the token lets you in', entered.text);
  const cookieOf = (answer) => answer.headers['set-cookie'][0].split(';')[0];
  const cookie = cookieOf(entered);
  must((await ask(4321, '/api/v1/overview', { headers: { cookie } })).status === 200, 'and then it shows everything');
  const added = await ask(4321, '/api/v1/expenses', { method: 'POST', headers: { cookie }, body: { name: 'Domain', amount: '12.50', currency: 'USD', period: 'month', startsOn: '2026-01-05' } });
  must(added.status < 300, 'something can be entered', added.text);
  must(compose('exec', '--no-TTY', 'costwire', 'sh', '-c', 'touch /app/x').status !== 0, 'its own files cannot be changed');
  const [, ...check] = JSON.parse(docker('image', 'inspect', '--format', '{{json .Config.Healthcheck.Test}}', 'costwire').stdout);
  must(compose('exec', '--no-TTY', 'costwire', ...check).status === 0, 'its health check passes');
  const report = compose('exec', '--no-TTY', 'costwire', 'node', 'bin/costwire.mjs', 'report');
  must(report.status === 0, 'commands work inside', report.stdout + report.stderr);

  must(compose('up', '--detach', '--no-build', '--force-recreate').status === 0, 'a new container takes its place');
  await up(4321);
  const again = cookieOf(await ask(4321, '/api/v1/session', { method: 'POST', body: { token: TOKEN } }));
  must((await ask(4321, '/api/v1/expenses', { headers: { cookie: again } })).text.includes('Domain'), 'and has what was entered');
  console.log('\nThe image works.');
} catch (err) {
  console.error(`\nIt does not work: ${err.message}`);
  process.exitCode = 1;
} finally {
  docker('rm', '--force', DEMO);
  compose('down', '--volumes', '--remove-orphans');
  rmSync(folder, { recursive: true, force: true });
}
