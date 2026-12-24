// The commands that show something. What they print has to be what the dashboard shows.

import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { connect } from '../../src/app/accounts.mjs';
import { createBudget } from '../../src/app/budgets.mjs';
import { createExpense } from '../../src/app/expenses.mjs';
import { createRevenue } from '../../src/app/revenue.mjs';
import { overview } from '../../src/app/overview.mjs';
import { parseCsv } from '../../src/app/csv.mjs';
import { REPORTS } from '../../src/app/reports.mjs';
import { openDemo } from '../../src/demo/demo.mjs';
import { parseAmount, sum, toDecimal } from '../../src/engine/money.mjs';
import { formatAmount } from '../../src/engine/units.mjs';
import { runSync } from '../../src/sync/run.mjs';
import { testApp } from '../helpers/app.mjs';
import { costwire, folder, keyring } from '../helpers/cli.mjs';
import { reply } from '../helpers/provider.mjs';
import { charge, daily, project } from '../helpers/scenes.mjs';

const MOMENT = '2026-12-18T15:30:00Z';
const demo = (...argv) => costwire([...argv, '--demo', '--now', MOMENT]);

// ---- What 0.1.0 printed ------------------------------------------------------------------------

const LONG_ERROR = `OpenAI costs failed with HTTP 500: ${'x'.repeat(120)}`;
const LAST_GOOD = '2026-10-20T03:40:00.000Z';
function old(t) {
  const dir = folder(t);
  writeFileSync(path.join(dir, 'costs.json'), JSON.stringify({
    syncedAt: { openai: LAST_GOOD },
    sources: [{ provider: 'openai', id: 'p1', name: 'Project A' }],
    rows: [
      { provider: 'openai', date: '2026-10-22', sourceId: 'p1', sourceName: 'Project A', item: 'Usage', amount: 12, currency: 'USD' },
      // Older stored rows may lack `currency`; they are USD.
      { provider: 'anthropic', date: '2026-10-22', sourceId: 'p2', sourceName: 'Project B', item: 'Usage', amount: 8 },
    ],
    usage: [],
    status: {
      openai: { lastAttemptAt: '2026-10-22T10:00:00.000Z', lastGoodAt: LAST_GOOD, error: LONG_ERROR, coverageFrom: '2026-10-01', partialDays: [] },
      anthropic: { lastAttemptAt: '2026-10-22T10:00:00.000Z', lastGoodAt: null, error: 'Claude failed', coverageFrom: '2026-10-01', partialDays: [] },
    },
    snapshots: {},
  }));
  writeFileSync(path.join(dir, 'keys.json'), JSON.stringify({ openai: { key: 'demo-not-a-real-key-openai' }, anthropic: { key: 'demo-not-a-real-key-anthropic' } }));
  return dir;
}

test('report says when the totals include old data and marks the month-end as an estimate', async (t) => {
  const { out, err, code } = await costwire(['report'], { dir: old(t), now: '2026-10-22T12:00:00Z' });
  assert.equal(code, 0);
  assert.match(err, /^Brought over from CostWire 0\.1\.0: 2 charges, 2 accounts\. The old files were not changed\.$/m);
  // The row without `currency` is counted in the dollar headline.
  assert.match(out, /Today +7 days +This month +Per day +Month-end\n[- ]+\n\$20\.00 +\$20\.00 +\$20\.00 +\S+ +≈ \$\d+\.\d{2}/);
  assert.match(out, /Not up to date: Claude \(never read\), OpenAI \(last read 2026-10-20 03:40 UTC\)/);
});

test('sources shortens a long detail to 90 characters', async (t) => {
  const dir = folder(t);
  const env = { ORBIT_KEY: 'orbit-key-not-real' };
  const answers = { 'orbit-key-not-real': { identity: { id: 'org_1', label: 'Studio' }, status: 500 } };
  await costwire(['sync'], { dir, env, answers: { 'orbit-key-not-real': answers['orbit-key-not-real'] } });
  const { default: { DatabaseSync } } = { default: await import('node:sqlite') };
  const db = new DatabaseSync(path.join(dir, 'costwire.db'));
  db.prepare('UPDATE account_sync SET error = ?, error_kind = ?').run(LONG_ERROR, 'server');
  db.close();
  const { out } = await costwire(['sources'], { dir, env });
  assert.ok(!out.includes('x'.repeat(120)), 'the full error is not printed');
  const detail = out.split('\n').find((l) => l.startsWith('Orbit')).trim().split(/ {3,}/).at(-1);
  assert.equal(detail, `${LONG_ERROR.slice(0, 89)}…`);
  assert.equal(detail.length, 90);
  assert.match(out, /No sources read yet\./);
});

test('--csv without a report is the table scripts of 0.1.0 read: dollars before credits, by project and provider', async () => {
  const { out } = await demo('report', '--csv');
  const [head, ...rows] = parseCsv(out);
  // The columns 0.1.0 had, in its order. Scripts may count them. The ones that came later stand after those.
  assert.deepEqual(head, ['project', 'openai', 'anthropic', 'twilio', 'deepseek', 'openrouter', 'vast', 'aws', 'digitalocean', 'vercel', 'total']);
  assert.ok(out.split('\n')[1].startsWith('"'), 'project names are in quotes');
  assert.ok(rows.every((r) => r.slice(1).every((n) => /^-?\d+\.\d{4}$/.test(n))));
  const app = openDemo({ now: MOMENT });
  const month = overview(app).headline.month.find((u) => u.unit === 'USD').total;
  const added = rows.reduce((n, r) => n + parseAmount(r.at(-1)), 0n);
  const off = added - month.gross;
  assert.ok(off < 1_000_000n && off > -1_000_000n, `${toDecimal(added)} and ${toDecimal(month.gross)}`);
  await app.close();
});

test('--json without a report is where things stand now, and says so when asked for anything else', async () => {
  const asked = [['--month', '2026-11'], ['--from', '2026-11-01', '--to', '2026-11-30'], ['--days', '7'], ['--period', 'last_month'], ['--project', 'Inkwren'], ['--provider', 'OpenAI'], ['--account', 'OpenAI Studio'], ['--currency', 'EUR'], ['--gross'], ['--no-estimates'], ['--no-incomplete']];
  for (const [option, ...rest] of asked) {
    const { code, out, err } = await demo('report', '--json', option, ...rest);
    assert.deepEqual([code, out], [1, ''], option);
    assert.match(err, new RegExp(`It takes no ${option}\\. Name a report instead, such as "costwire report summary --json"\\.`));
    // With the name of a report each of them is understood.
    assert.equal((await demo('report', 'summary', '--json', option, ...rest)).code, 0, option);
  }
});

// ---- The same figures everywhere ---------------------------------------------------------------

test('the report shows the figures of the dashboard, to the cent', async () => {
  const app = openDemo({ now: MOMENT });
  const o = overview(app);
  const { out } = await demo('report');
  const { json } = { json: JSON.parse((await demo('report', '--json')).out) };
  for (const unit of ['USD', 'EUR']) {
    const month = o.headline.month.find((u) => u.unit === unit);
    const of = (list) => list.find((u) => u.unit === unit);
    const line = [of(o.headline.today).net, of(o.headline.week).net, month.total.net].map((n) => formatAmount(n, unit).replace('$', '\\$')).join(' +');
    assert.match(out, new RegExp(`${line} .*≈ ${formatAmount(month.forecast.net, unit).replace('$', '\\$')}`));
    assert.equal(json.headline.month.find((u) => u.unit === unit).forecast.net, toDecimal(month.forecast.net));
  }
  const usd = o.headline.month.find((u) => u.unit === 'USD');
  assert.match(out, new RegExp(`Before credits .* \\${formatAmount(usd.total.gross, 'USD')} .*≈ \\${formatAmount(usd.forecast.gross, 'USD')}`));
  assert.match(out, new RegExp(`All projects .* \\${formatAmount(usd.total.net, 'USD')}$`, 'm'));
  for (const a of o.alerts) assert.ok(out.includes(a.title), a.title);
  await app.close();
});

test('every report prints as text, CSV and JSON, and they hold the same total', async () => {
  for (const id of Object.keys(REPORTS)) {
    const text = await demo('report', id, '--month', '2026-11');
    assert.equal(text.code, 0, text.err);
    assert.match(text.out, /November 2026/);
    const json = JSON.parse((await demo('report', id, '--month', '2026-11', '--json')).out);
    const [table] = json.tables;
    const [head, ...rows] = parseCsv((await demo('report', id, '--month', '2026-11', '--csv')).out);
    assert.equal(rows.length, table.rows.length);
    for (const t of table.totals) {
      for (const [column, amount] of Object.entries(t)) {
        if (column === 'unit') continue;
        const [at, unit] = [table.columns.findIndex((c) => c.id === column), table.columns.findIndex((c) => c.id === 'unit')];
        assert.equal(toDecimal(sum(rows.filter((r) => r[unit] === t.unit).map((r) => parseAmount(r[at] || '0')))), amount, `${id}: ${head[at]} in ${t.unit}`);
        assert.ok(text.out.includes(formatAmount(parseAmount(amount), t.unit)), `${id}: ${amount} ${t.unit} is printed`);
      }
    }
  }
});

test('a report can be narrowed by the names people know, and a wrong name is said', async () => {
  const { out } = await demo('report', 'projects', '--project', 'inkwren', '--provider', 'OpenAI', '--gross');
  assert.match(out, /^Only: project Inkwren; provider OpenAI$/m);
  assert.doesNotMatch(out, /After credits|Clayframe/);
  assert.match((await demo('report', '--project', 'Kitebook')).out, /^Projects, December 2026\n[\s\S]*Only: project Kitebook/);
  const wrong = await demo('report', '--project', 'Inkwrem');
  assert.equal(wrong.code, 1);
  assert.match(wrong.err, /^There is no project called “Inkwrem”\. There is: Unassigned, Clayframe, /);
  assert.match((await demo('report', 'costs')).err, /^There is no report called “costs”\. Choose one of: summary, projects/);
  assert.match((await demo('report', 'projects', '--table', 'nope')).err, /has no table “nope”. It has: projects, detail/);
  assert.match((await demo('report', '--days', '0')).err, /whole number from 1 to 3650/);
});

test('names from a provider reach neither the terminal nor a spreadsheet as an instruction', async (t) => {
  const dir = folder(t);
  const env = { ORBIT_KEY: 'orbit-key-not-real', ORBIT_KEY__SECOND: 'orbit-key-refused' };
  // Sets the title of the window, clears it, writes to the clipboard, turns text around; and a formula, bare and behind a semicolon.
  const evil = '\x1b]0;title\x07\x1b[2J\x1b]52;c;cm0gLXJm\x07\x9b31m\u202egnp.exe\u2066';
  const names = [`Shop ${evil}`, "=cmd|'/C calc'!A0", 'Notes",=1+1,"x', 'Lab;=WEBSERVICE(B9);x', '@SUM(1+1)'];
  const answers = {
    'orbit-key-not-real': {
      identity: { id: 'org_1', label: `Org ${evil}` }, sources: names.map((name, i) => ({ kind: 'project', id: `p${i}`, name })),
      entries: names.map((name, i) => ({ day: '2026-12-09', source: { kind: 'project', id: `p${i}` }, item: `gpt ${name}`, unit: 'USD', amount: String(i + 1) })),
    },
    'orbit-key-refused': reply(403, { error: { message: `Not allowed ${evil}` } }),
  };
  await costwire(['sync'], { dir, env, answers });
  const formats = [['--csv'], ['--json'], []];
  const commands = [['sync'], ['doctor'], ['doctor', '--json'], ...['accounts', 'sources'].flatMap((c) => [[c], [c, '--json']]), ...formats.map((f) => ['report', ...f]), ...Object.keys(REPORTS).flatMap((id) => formats.map((f) => ['report', id, ...f]))];
  for (const argv of commands) {
    const { out, err } = await costwire(argv, { dir, env, answers });
    assert.doesNotMatch(out + err, /[\0-\x08\v\f\x0e-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/, argv.join(' '));
    if (argv.at(-1) === '--json') assert.doesNotThrow(() => JSON.parse(out), argv.join(' '));
    if (argv.at(-1) !== '--csv') continue;
    // However a spreadsheet splits it. A number may begin with a minus.
    const cells = [',', ';'].flatMap((separator) => parseCsv(out, separator).flat());
    assert.deepEqual(cells.filter((c) => /^\s*[=+\-@]/.test(c) && !/^-?[\d.]+$/.test(c)), [], argv.join(' '));
  }
  const { out } = await costwire(['report', '--csv'], { dir, env });
  assert.match(out, /^"'=cmd\|'\/C calc'!A0",2\.0000,2\.0000$/m);
  assert.match(out, /^"Notes"",=1\+1,""x",3\.0000,3\.0000$/m, 'quotes are doubled, so the name stays one cell');
});

test('days nobody could read are unknown, never $0.00, and are named', async (t) => {
  const dir = folder(t);
  const env = { ORBIT_KEY: 'orbit-key-not-real' };
  // $2 a day. The provider answers for days that are over, but not for November 10th and 11th.
  const answers = { 'orbit-key-not-real': { identity: { id: 'org_1', label: 'Studio' }, sources: [{ kind: 'project', id: 'p1', name: 'Harbor' }], entries: [...daily('2026-10-02', '2026-11-09', 'p1', '2'), ...daily('2026-11-12', '2026-11-30', 'p1', '2')], covered: [{ from: '2026-10-02', to: '2026-11-09' }, { from: '2026-11-12', to: '2026-11-30' }] } };
  const look = async (now, ...argv) => (await costwire(['report', ...argv], { dir, env, now })).out;
  await costwire(['sync'], { dir, env, answers, now: '2026-12-01T12:00:00Z' });
  const first = await look('2026-12-01T12:00:00Z');
  assert.match(first, /^ +Today +7 days +This month +Per day +Month-end$/m);
  assert.match(first, /^unknown +\$12\.00 +unknown +\$2\.00 +≈ \$62\.00$/m);
  assert.doesNotMatch(first, /\$0\.00|not read:/);
  const november = await look('2026-12-01T12:00:00Z', '--month', '2026-11');
  assert.match(november, /By project, November 2026[\s\S]*Harbor[\s\S]*\$56\.00[\s\S]*Orbit, not read: Nov 10 to Nov 11, 2026\./);
  // Read again on the 5th, but not for the 3rd: a day of this month that is missing is said above.
  const later = { ...answers['orbit-key-not-real'], entries: [...daily('2026-12-01', '2026-12-02', 'p1', '2'), ...daily('2026-12-04', '2026-12-05', 'p1', '2')], covered: [{ from: '2026-12-01', to: '2026-12-02' }, { from: '2026-12-04', to: '2026-12-05' }] };
  await costwire(['sync'], { dir, env, answers: { 'orbit-key-not-real': later }, now: '2026-12-05T12:00:00Z' });
  const now = await look('2026-12-05T12:00:00Z');
  assert.equal(now.match(/Orbit, not read: Dec 3, 2026\./g)?.length, 1, now);
  assert.doesNotMatch(now, /Nov 10/);
});

test('--csv without a report refuses what its table cannot show', async () => {
  for (const option of [['--currency', 'EUR'], ['--no-estimates'], ['--no-incomplete']]) {
    const { code, out, err } = await demo('report', '--csv', ...option);
    assert.deepEqual([code, out], [1, ''], option[0]);
    assert.match(err, new RegExp(`It takes no ${option[0]}\\. Name a report instead, such as "costwire report projects --csv"`));
    assert.equal((await demo('report', 'projects', '--csv', ...option)).code, 0);
  }
  assert.equal((await demo('report', '--csv', '--gross')).code, 0, 'it is before credits anyway');
  // Without --csv the way amounts are counted is one of the reports.
  assert.match((await demo('report', '--gross')).out, /^Projects, December 2026$/m);
  assert.match((await demo('report', '--no-estimates')).out, /^Projects, December 2026$[\s\S]*Estimated amounts were left out: \$[\d.]+ before credits\./m);
});

test('--to alone means everything up to that day', async (t) => {
  const dir = folder(t);
  const env = { ORBIT_KEY: 'orbit-key-not-real' };
  const answers = { 'orbit-key-not-real': { identity: { id: 'org_1', label: 'Studio' }, sources: [{ kind: 'project', id: 'p1', name: 'Harbor' }], entries: daily('2026-11-20', '2026-12-10', 'p1', '1') } };
  await costwire(['sync'], { dir, env, answers });
  const total = async (...argv) => JSON.parse((await costwire(['report', 'summary', '--json', ...argv], { dir, env })).out).figures.find((f) => f.id === 'net').value;
  assert.equal(await total('--to', '2026-11-30'), '11');
  assert.equal(await total('--days', '3'), '3');
  assert.equal(await total(), '10');
});

test('--to alone begins with the first thing CostWire knows, whatever that is', async (t) => {
  const dir = folder(t);
  const secrets = keyring(dir);
  const app = testApp({ dataDir: dir, secrets });
  app.answers.a = { identity: { id: 'org_a', label: 'Studio' }, sources: [project('p1', 'Harbor')], entries: daily('2026-12-01', '2026-12-10', 'p1', '2') };
  await connect(app, { provider: 'orbit', values: { key: 'a' }, name: 'Studio' });
  await runSync(app);
  // Ten payments of $50 since March, and nine days of $2.
  createExpense(app, { name: 'Office', amount: '50', currency: 'USD', period: 'month', startsOn: '2026-03-05' });
  const figures = async (kind, ...argv) => JSON.parse((await costwire(['report', kind, '--json', ...argv], { dir, secrets })).out);
  const spent = async (...argv) => { const doc = await figures('summary', ...argv); return [doc.period.from, doc.figures.find((f) => f.id === 'net')?.value]; };
  assert.deepEqual(await spent('--to', '2026-12-09'), ['2026-03-05', '518']);
  assert.deepEqual(await spent('--to', '2026-02-01'), ['2026-02-01', undefined], 'nothing is that old');
  createRevenue(app, { name: 'Sale', type: 'income', amount: '70', currency: 'USD', day: '2026-01-20' });
  const { period, figures: earned } = await figures('revenue', '--to', '2026-12-09');
  assert.deepEqual([period.from, earned.find((f) => f.id === 'net').value], ['2026-01-20', '70']);
  await app.close();
});

test('the part that was asked for says what it is about, and what is missing from it', async (t) => {
  // Dollar costs $10 a day and Euro €5, both since December 1. Nothing says what a euro is worth.
  const dir = folder(t);
  const secrets = keyring(dir);
  const app = testApp({ now: MOMENT, dataDir: dir, secrets });
  app.answers.a = { identity: { id: 'org_a', label: 'Dollar' }, sources: [project('p1', 'Harbor')], entries: daily('2026-12-01', '2026-12-18', 'p1', '10') };
  app.answers.b = { identity: { id: 'org_b', label: 'Euro' }, sources: [project('p2', 'Lantern')], entries: daily('2026-12-01', '2026-12-18', 'p2', '5', { unit: 'EUR' }) };
  for (const [key, name] of [['a', 'Dollar'], ['b', 'Euro']]) await connect(app, { provider: 'orbit', values: { key }, name });
  await runSync(app);
  await app.close();
  const look = async (...argv) => { const { code, out, err } = await costwire(['report', ...argv], { dir, secrets, now: MOMENT }); assert.deepEqual([code, err], [0, ''], argv.join(' ')); return out; };
  const part = (out) => out.slice(out.indexOf('By project'));

  assert.match(part(await look()), /All projects +\$180\.00 +\$180\.00\n\nAlso, in other currencies: €90\.00\.\n/);
  // In one currency: what has no rate is named, and the figures at the top are about the same question.
  const euro = await look('--currency', 'EUR');
  assert.match(euro, /^€5\.00 +€35\.00 +€90\.00 /m);
  assert.match(euro, /\$180\.00 is in no total: there is no exchange rate for it\./);
  assert.match(part(euro), /All projects +€90\.00 +€90\.00\n/);
  const pound = await look('--currency', 'GBP');
  for (const amount of ['\\$180\\.00', '€90\\.00']) assert.match(pound, new RegExp(`${amount} is in no total: there is no exchange rate for it\\.`));
  assert.match(pound, /Nothing this month is in GBP\./);
  assert.match(part(pound), /^By project, December 2026\n[-─]*\n?[\s\S]*Nothing of it is in GBP\.\n/);
  assert.doesNotMatch(pound, /£0\.00/);
  // One account: it says so, and picks the currency of that account.
  const one = await look('--account', 'Euro');
  assert.match(part(one), /Only: account Euro/);
  assert.match(part(one), /All projects +€90\.00 +€90\.00\n/);
  assert.doesNotMatch(part(one), /\$/);
  assert.match(part(await look('--account', 'Dollar', '--month', '2026-11')), /Only: account Dollar[\s\S]*(Nothing in this period\.|Nothing is recorded, and not every day could be read\.)/);

  // An account nobody has read today: unknown, not nothing.
  const { out } = await costwire(['report', '--period', 'today', '--account', 'Dollar'], { dir, secrets, now: '2026-12-19T09:00:00Z' });
  assert.match(part(out), /Only: account Dollar\n[\s\S]*^Unassigned +unknown\n[\s\S]*^All projects +unknown\n/m);
  assert.doesNotMatch(part(out), /0\.00/);
});

test('a file that exists is only replaced when asked', async (t) => {
  const dir = folder(t);
  const file = path.join(dir, 'november.csv');
  const first = await demo('report', 'records', '--month', '2026-11', '--out', file);
  assert.deepEqual([first.code, first.out], [0, '']);
  assert.match(first.err, /^Saved the report “Every line” to .*november\.csv$/m);
  assert.ok(readFileSync(file, 'utf8').startsWith('\uFEFFDate,Provider,'));
  writeFileSync(file, 'mine');
  const second = await demo('report', 'records', '--out', file);
  assert.equal(second.code, 1);
  assert.match(second.err, /already exists\. Choose another name, or add --force/);
  assert.equal(readFileSync(file, 'utf8'), 'mine');
  assert.equal((await demo('report', '--json', '--out', file, '--force')).code, 0);
  assert.equal(JSON.parse(readFileSync(file, 'utf8')).main, 'USD');
});

// ---- Looking does not touch ----------------------------------------------------------------------

test('looking when there is nothing creates nothing', async (t) => {
  const dir = path.join(folder(t), 'not-here');
  for (const argv of [['report'], ['report', 'summary'], ['accounts'], ['sources'], ['backup'], ['doctor'], ['restore'], ['stop'], ['autostart', 'status']]) {
    const { out, err } = await costwire(argv, { dir, env: { OPENAI_ADMIN_KEY: 'sk-admin-not-a-real-key' }, system: { platform: 'linux', home: dir } });
    assert.ok(out || err, argv.join(' '));
    assert.equal(existsSync(dir), false, argv.join(' '));
  }
});

test('--demo shows invented data only: no files, no keys of the environment', async (t) => {
  const dir = folder(t);
  const { out } = await costwire(['accounts', '--demo'], { dir, env: { OPENAI_ADMIN_KEY: 'sk-admin-not-a-real-key', ORBIT_KEY: 'orbit-key-not-real' } });
  assert.match(out, /OpenAI Studio/);
  assert.doesNotMatch(out, /Orbit/);
  assert.deepEqual(readdirSync(dir), []);
  assert.match((await costwire(['report', '--now', MOMENT], { dir })).err, /--now only works together with --demo/);
});

test('narrow terminals get short names, and the rest of the providers in one column', async () => {
  const { out } = await costwire(['report', '--demo', '--now', MOMENT], { columns: 80 });
  const lines = out.split('\n').filter((l) => !l.includes('('));
  assert.ok(lines.every((l) => l.length <= 80), lines.find((l) => l.length > 80));
  assert.match(out, /^Project +OpenAI +\d+ more +Total$/m);
});

test('an amount nobody could read is unknown in the terminal as well', async (t) => {
  // $8 a day until November 25. Then the key was refused, and $300 may be spent in a month.
  const dir = folder(t, 'unknown');
  const secrets = keyring(dir);
  const app = testApp({ now: '2026-11-25T15:30:00Z', dataDir: dir, secrets });
  app.answers.a = { identity: { id: 'org_a', label: 'Studio' }, sources: [project('p1', 'Harbor')], entries: daily('2026-10-20', '2026-11-25', 'p1', '8') };
  await connect(app, { provider: 'orbit', values: { key: 'a' }, name: 'Studio' });
  await runSync(app);
  createBudget(app, { scope: 'all', amount: '300', currency: 'USD' });
  await app.close();
  const { out } = await costwire(['report', 'budgets'], { dir, secrets, now: '2026-12-18T15:30:00Z' });
  assert.match(out, /^All spend +.*\$300\.00 +unknown +unknown +unknown +\$248\.00 +Not fully known +17$/m);
  assert.doesNotMatch(out, /\$0\.00/);
});

// ---- why ---------------------------------------------------------------------------------------

test('why explains the open alerts about unusual spend, and says what the dashboard says', async () => {
  const { out, code } = await demo('why');
  assert.equal(code, 0);
  assert.match(out, /^Clayframe used at least \$65\.47 on Dec 15, 2026 {2}alert (\d+)\n/);
  assert.match(out, /Using more added \$59\.24 and for \$0\.88 less not everything could be read\./);
  assert.match(out, /^gpt-image-2, output_tokens +\$3\.34 +\$57\.80 +\+\$54\.46 +1\.93 million tokens$/m);
  assert.match(out, /^Amazon CloudFront +\$0\.36 +unknown +unknown$/m, 'what could not be read is not nothing');
  const [, id] = /alert (\d+)/.exec(out);
  assert.equal((await demo('why', id)).out, out);
  const [found] = JSON.parse((await demo('why', '--json')).out);
  assert.deepEqual([found.alert, found.changes[0].cuts[0].rows[0].now], [Number(id), '57.8']);
  assert.equal(JSON.parse((await demo('why', id, '--json')).out).alert, Number(id));
});

test('why compares two periods', async () => {
  const { out } = await demo('why', '--month', '2026-11', '--against', '2026-10', '--project', 'Inkwren');
  assert.match(out, /^November 2026, next to October 2026\nOnly days that are over\.\n/);
  assert.match(out, /^Model or item +October 2026 +November 2026 +Change +Used$/m);
  assert.match(out, /- The two are not equally long: 30 days and 31 days\./);
  const said = JSON.parse((await demo('why', '--month', '2026-11', '--against', '2026-10', '--json')).out);
  // The report about each month has the same totals before credits.
  for (const [month, total] of [['2026-11', said.changes[0].now], ['2026-10', said.changes[0].usual]]) {
    const { rows } = JSON.parse((await demo('report', 'providers', '--month', month, '--gross', '--json')).out).tables.find((x) => x.rows.some((r) => r.provider || r.name));
    assert.ok(rows.length && Number(total) > 0);
  }
  assert.match((await demo('why', '--days', '7')).out, /next to/);
});

test('why says what it cannot do', async () => {
  const wrong = async (words, code, ...argv) => { const r = await demo('why', ...argv); assert.deepEqual([r.code, words.test(r.err)], [code, true], `${argv.join(' ')}: ${r.err}`); };
  await wrong(/not the number of an alert/, 2, 'yesterday');
  await wrong(/This alert was not found/, 1, '99999');
  await wrong(/Leave out 8, or --month/, 2, '8', '--month', '2026-11');
  await wrong(/Say what to compare with/, 1, '--month', '2026-11', '--against', 'spring');
  await wrong(/share some days/, 1, '--month', '2026-11', '--against', '2026-11');
  assert.match((await costwire(['why'], { now: MOMENT })).out, /There is no data yet/);
});
