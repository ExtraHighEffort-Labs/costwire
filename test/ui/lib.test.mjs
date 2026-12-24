// The small parts every page is made of: how amounts, dates and changes are written, how addresses
// are read, and which color stands for what.

import test from 'node:test';
import assert from 'node:assert/strict';
import { PROVIDERS, RETIRED } from '../../src/providers/index.mjs';
import { use } from '../helpers/browser.mjs';

const f = await use('lib/format.js');
const { address } = await use('lib/api.js');
const { beside, fits, href } = await use('lib/router.js');
const { partsOf } = await use('lib/colors.js');
const { fit } = await use('ui/find.js');
const { lettersOf, Mark } = await use('ui/icon.js');
const { default: logos } = await use('ui/logos.js');

const each = (run, cases) => { for (const [input, want] of cases) assert.equal(run(...[].concat(input)), want, JSON.stringify(input)); };

test('no two providers wear the same letters, and services from files get theirs from their name', () => {
  const letters = [...PROVIDERS.keys()].map((id) => [lettersOf(id), id]);
  assert.deepEqual(letters.filter(([mark], at) => letters.findIndex(([other]) => other === mark) !== at), []);
  assert.ok(letters.every(([mark]) => mark.length === 2));
  each(lettersOf, [[['own:Google Ads'], 'GA'], [['own:hetzner'], 'He'], [['own:1Password'], '1'], [['own:さくら'], 'さ'], [['own:Яндекс Облако'], 'Я'], [[''], '?'], [[undefined], '?']]);
});

test('every provider wears its logo, and nothing else is taken for one', () => {
  assert.deepEqual(Object.keys(logos).sort(), [...PROVIDERS.keys(), ...RETIRED.keys()].sort());
  for (const [id, [size, ...parts]] of Object.entries(logos)) {
    assert.ok(size > 0.7 && size < 1.1, `${id}: drawn at ${size}`); // it may not run into the name next to it
    assert.ok(parts.length && JSON.stringify(parts).length < 2500, `${id}: ${JSON.stringify(parts).length} bytes`);
    for (const [path, ...colors] of parts) {
      assert.match(path, /^M[\d.\s,\-MLHVCSQTAZmlhvcsqtaz]+$/, `${id}: only a shape`);
      assert.ok(colors.length < 3 && colors.every((c) => /^#([\da-f]{3}|[\da-f]{6})$/.test(c)), `${id}: ${colors}`);
    }
  }
  const drawn = (provider) => Mark({ provider }).props.class;
  assert.equal(drawn('openai'), 'mark logo');
  for (const other of ['own:OpenAI', 'fixed', 'constructor', '__proto__', '', undefined]) assert.equal(drawn(other), 'mark', String(other));
});

test('amounts: exact, with the digits of their currency, and never without a sign that matters', () => {
  each(f.money, [
    [['1234.5', 'USD'], '$1,234.50'], [['-0.5', 'USD'], '−$0.50'], [['0', 'EUR'], '€0.00'], [['1500', 'JPY'], '1,500 JPY'], [[null, 'USD'], '—'],
    [['12', 'USD', { sign: true }], '+$12.00'], [['0', 'USD', { sign: true }], '$0.00'], [['9007199254.99', 'USD'], '$9,007,199,254.99'],
  ]);
  assert.equal(f.money(f.add('0.1', '0.2'), 'USD'), '$0.30');
  each(f.rough, [[['12.345', 'USD'], '≈ $12.35'], [['1234.6', 'emails'], '≈ 1,235 emails'], [[null, 'USD'], '—']]);
  // Axes have no room for cents.
  each(f.shortMoney, [[[0, 'USD'], '$0'], [[250, 'USD'], '$250'], [[12_500, 'USD'], '$12.5K'], [[2_000_000, 'EUR'], '€2M'], [[-40, 'USD'], '−$40'], [[15_000, 'emails'], '15K']]);
});

test('shares never say none of something, or all of a part', () => {
  each(f.share, [[[0, 100], '0%'], [[0.1, 100], '<1%'], [[50, 100], '50%'], [[99.9, 100], '>99%'], [[100, 100], '100%'], [[5, 0], '']]);
  each(f.percent, [[[0.123], '12%'], [[0.123, 1], '12.3%'], [[null], '—'], [[Infinity], '—'], [[-0.25], '−25%'], [[-0.0004], '0%']]);
  // How much of a limit is used is rounded down, in every place: 99.9% used is not used up.
  each(f.usedPart, [[[0], '0%'], [[0.4351915], '43%'], [[0.83001], '83%'], [[0.999], '99%'], [[1], '100%'], [[1.128], '112%'], [[0.29], '29%'], [[-0.001], '0%'], [[-0.129], '−12%']]);
});

test('an amount nobody knows is a word, and so is one that is only expected', () => {
  const amount = (unit, net, ahead = null) => ({ unit, total: { net }, forecast: ahead === null ? null : { net: ahead } });
  each((u) => f.cameTo(u), [[amount('USD', null), 'unknown'], [amount('USD', '0'), '$0.00'], [amount('USD', '12.5'), '$12.50']]);
  each((u) => f.alsoCameTo(u), [
    [amount('EUR', null, '3'), 'unknown in EUR'], [amount('EUR', '0', '3'), '≈ €3.00 expected'], [amount('EUR', '2', '3'), '€2.00'], [amount('EUR', '-2'), '−€2.00'],
  ]);
  assert.deepEqual([amount('EUR', null), amount('EUR', '0', '3'), amount('EUR', '-1'), amount('EUR', '0', '0')].map((u) => [f.isUnknown(u), f.isSome(u), f.isAny(u)]),
    [[true, true, true], [false, false, true], [false, true, true], [false, false, false]]);
  each((...names) => f.listed(names), [[['AWS'], 'AWS'], [['AWS', 'Fal'], 'AWS and Fal'], [['AWS', 'Fal', 'xAI'], 'AWS, Fal, and xAI']]);
});

test('a change is said in words that hold: new, the same, percent, or times', () => {
  const change = (now, before) => { const c = f.change({ now, before }); return c && [c.up, c.text]; };
  assert.deepEqual(change('12', '10'), [true, '20%']);
  assert.deepEqual(change('5', '10'), [false, '50%']);
  assert.deepEqual(change('10.01', '10'), [null, 'same']);
  assert.deepEqual(change('10', '0'), [true, 'new']);
  assert.equal(change('0', '0'), null);
  assert.equal(change('10', '-3'), null, 'nobody can say how much more than less than nothing that is');
  assert.deepEqual(change('300', '10'), [true, '30×']);
  assert.equal(f.change(null), null);
});

test('days, spans and moments', () => {
  const today = '2026-12-18';
  each((from, to) => f.range(from, to, { today }), [
    [['2026-12-01', '2026-12-18'], 'Dec 1 to 18'], [['2026-11-20', '2026-12-18'], 'Nov 20 to Dec 18'], [['2026-12-01', '2026-12-31'], 'December 2026'], [['2025-01-01', '2025-12-31'], '2025'],
    [['2025-12-20', '2026-01-05'], 'Dec 20, 2025 to Jan 5, 2026'], [['2026-12-05', '2026-12-05'], 'Dec 5, 2026'], [['2025-03-02', '2025-03-09'], 'Mar 2 to 9, 2025'], [['2028-02-01', '2028-02-29'], 'February 2028'],
  ]);
  each((day) => f.inDays(day, today), [['2026-12-18', 'today'], ['2026-12-19', 'tomorrow'], ['2026-12-17', 'yesterday'], ['2026-12-25', 'in 7 days'], ['2026-12-08', '10 days ago']]);
  each((day) => f.nearDay(day, today), [['2026-01-05', 'Jan 5'], ['2025-12-31', 'Dec 31, 2025']]);
  each((iso) => f.ago(iso, '2026-12-18T15:30:00Z'), [['2026-12-18T15:29:00Z', 'just now'], ['2026-12-18T15:10:00Z', '20 min ago'], ['2026-12-18T09:30:00Z', '6 h ago'], ['2026-12-15T15:30:00Z', '3 days ago'], [[null], 'never']]);
  assert.equal(f.moment('2026-12-18T15:30:00Z'), 'Dec 18, 2026, 15:30 UTC');
  // How long a balance lasts is rounded down: too short is a nuisance, too long is an empty account.
  each(f.lasts, [[[null], '—'], [[0.01], 'less than an hour'], [[0.5], '12 hours'], [[1.9], 'about a day'], [[2.99], '2.9 days'], [[17.9], '17 days'], [[100], '3 months'], [[800], 'over 2 years']]);
  each(f.bytes, [[[0], '0 bytes'], [[999], '999 bytes'], [[4100], '4 KB'], [[4_120_000], '4.1 MB'], [[2_500_000_000], '2.5 GB']]);
});

test('addresses: what is asked for goes in, and nothing else gets through', () => {
  assert.equal(address('/spend', { project: ['a', 'b'], from: null, group: '', day: undefined, offset: 0 }), '/spend?project=a&project=b&offset=0');
  assert.equal(href('/spend', { item: 'gpt-5 & more' }), '/spend?item=gpt-5+%26+more');
  assert.deepEqual(fits('/projects/:id', '/projects/prj_1'), { id: 'prj_1' });
  assert.deepEqual(fits('/accounts/connect', '/accounts/connect'), {});
  assert.equal(fits('/projects/:id', '/projects'), null);
  assert.equal(fits('/projects/:id', '/projects/a/b'), null);
  assert.equal(fits('/projects/:id', '/projects/%E0%A4%A'), null, 'a broken code is no address');
  assert.ok(beside('/costs', '/costs/exp_1') && beside('/alerts/3', '/alerts/4'), 'a sheet next to its list');
  assert.ok(!beside('/costs/exp_1', '/budgets/bud_1') && !beside('/projects', '/projects/prj_1'));
});

test('names are found the way people type them', () => {
  const best = (typed, names) => names.map((name) => [name, fit(name, typed)]).filter(([, rate]) => rate !== null).sort((a, b) => a[1] - b[1]).map(([name]) => name);
  assert.deepEqual(best('open', ['Reopened', 'OpenAI Studio', 'The open one', 'Vercel']), ['OpenAI Studio', 'The open one', 'Reopened']);
  assert.deepEqual(best('cafe', ['Café Zürich']), ['Café Zürich'], 'accents do not matter');
  assert.deepEqual(best('zurich cafe', ['Café Zürich', 'Zürich']), ['Café Zürich'], 'nor does the order');
  assert.deepEqual(best('東京', ['東京アプリ', '大阪']), ['東京アプリ']);
  assert.equal(fit('Anything', '   '), 0);
});

test('one color, one thing: a provider keeps its own, and two never share', () => {
  const parts = (group, rows) => partsOf(group, { parts: rows.map((row) => row.key) }, rows.toReversed());
  const colors = (...keys) => Object.fromEntries(parts('provider', keys.map((key) => ({ key, name: key }))).map((p) => [p.key, p.color]));
  const wide = colors('openai', 'vercel', 'anthropic', 'twilio', 'resend');
  const narrow = colors('anthropic', 'openai');
  assert.deepEqual([narrow.openai, narrow.anthropic], [wide.openai, wide.anthropic]);
  assert.equal(new Set(Object.values(wide)).size, 5);
  // Two projects with the same color are told apart in one chart.
  const same = parts('project', [{ key: 'a', name: 'A', color: 'teal' }, { key: 'b', name: 'B', color: 'teal' }, { key: 'none', name: 'Unassigned' }]);
  assert.equal(same[0].color, 'var(--c-teal)');
  assert.equal(new Set(same.map((p) => p.color)).size, 3);
  assert.equal(same[2].color, 'var(--c-gray)', 'what belongs to nobody is gray');
  assert.deepEqual(same.map((p) => p.name), ['A', 'B', 'Unassigned'], 'in the order of the series');
  // Bars of one thing are not split.
  for (const series of [{}, { parts: [] }, { parts: ['a'] }]) assert.equal(partsOf('source', series, [{ key: 'a', name: 'A' }]), null);
});
