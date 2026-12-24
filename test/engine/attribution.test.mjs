import test from 'node:test';
import assert from 'node:assert/strict';
import { autoAssign, isGeneric, looseKey, matchKey, sharesOn, validOn, splitEnvironment, suggestions } from '../../src/engine/attribution.mjs';

const source = (id, provider, name, more = {}) => ({ id, account: id, provider, name, ref: `ref_${id}`, placeholder: false, ...more });

test('names in any script, and names made of symbols, stay apart', () => {
  // The old app reduced every one of these pairs to the same project.
  for (const [a, b] of [['東京', '大阪'], ['A+B', 'AB'], ['Café', 'Caf'], ['Проект', 'Сервис'], ['🚀', '🔥'], ['C++', 'C#'], ['C++', 'C'], ['مشروع', 'خدمة'], ['Harbor 1', 'Harbor 2'], ['a.b', 'ab']]) {
    assert.notEqual(matchKey(a), matchKey(b), `${a} and ${b}`);
  }
});

test('capitals, separators and ways of typing an accent do not matter', () => {
  assert.equal(matchKey('Support-Bot'), matchKey('support bot'));
  assert.equal(matchKey('support_bot'), matchKey('SUPPORT  BOT'));
  assert.equal(matchKey('Café'), matchKey('Cafe\u0301'));
  assert.equal(matchKey('Har\u200bbor'), matchKey('Harbor'));
  assert.equal(matchKey('Straße'), matchKey('STRASSE'));
  assert.equal(looseKey('SupportBot'), looseKey('support-bot'));
  assert.equal(matchKey(null), '');
});

test('environments are read from the name, as a suggestion', () => {
  assert.deepEqual(splitEnvironment('Acme-Staging'), { base: 'Acme', environment: 'staging' });
  assert.deepEqual(splitEnvironment('Harbor (dev)'), { base: 'Harbor', environment: 'development' });
  assert.deepEqual(splitEnvironment('prod-harbor'), { base: 'harbor', environment: 'production' });
  assert.equal(splitEnvironment('Acme-Production-2'), null);
  assert.equal(splitEnvironment('Devon'), null);
  assert.equal(splitEnvironment('Staging'), null);
  const start = Date.now();
  for (const long of [`a${' '.repeat(200_000)}b`, '-'.repeat(200_000), `${'a-'.repeat(100_000)}staging`]) assert.equal(splitEnvironment(long), null);
  assert.ok(Date.now() - start < 2000, 'a name nobody gave an app is not read at length');
});

test('names that say nothing are not turned into projects', () => {
  for (const name of ['Default', 'default project', 'Production', 'dev', 'API key', '', '  ', '12345', '3f2504e0-4f89-11d3-9a0c-0305e82c3301', 'Instance 8812', '...', '(!)']) assert.equal(isGeneric(name), true, name);
  for (const name of ['Harbor', '東京', 'C++', '🚀', 'Default Studio']) assert.equal(isGeneric(name), false, name);
  assert.equal(isGeneric('proj_abc', { ref: 'proj_abc' }), true);
  assert.equal(isGeneric('OpenAI', { providerName: 'OpenAI' }), true);
});

test('one clear name across providers becomes one project', () => {
  const list = [source(1, 'openai', 'Harbor'), source(2, 'anthropic', 'harbor'), source(3, 'twilio', 'HARBOR'), source(4, 'openai', 'Papercrane')];
  assert.deepEqual(autoAssign(list, [], new Set()), {
    assign: [],
    create: [{ name: 'Harbor', sources: [1, 2, 3] }, { name: 'Papercrane', sources: [4] }],
  });
  // The project is written the way most of them write it.
  const mostly = [source(1, 'openai', 'HARBOR'), source(2, 'anthropic', 'harbor'), source(3, 'twilio', 'Harbor'), source(4, 'resend', 'harbor')];
  assert.equal(autoAssign(mostly, [], new Set()).create[0].name, 'harbor');
});

test('a name used twice on one provider is left for a person to decide', () => {
  const list = [source(1, 'openai', 'Harbor'), source(2, 'openai', 'harbor'), source(3, 'anthropic', 'Harbor')];
  assert.deepEqual(autoAssign(list, [{ id: 9, name: 'Harbor' }], new Set()), { assign: [{ source: 3, project: 9 }], create: [] });
  const hints = suggestions(list, [{ id: 9, name: 'Harbor' }], new Map([[3, 9]]));
  assert.deepEqual(hints.map((h) => [h.kind, h.source, h.others]), [['duplicate_name', 1, [2]], ['duplicate_name', 2, [1]]]);
  assert.deepEqual(autoAssign(list.slice(0, 2), [], new Set()), { assign: [], create: [] }, 'nor does it become a project of its own');
  // What an account has no name for is no second source of that name.
  const alone = suggestions([source(1, 'openai', 'Harbor'), source(2, 'openai', 'Harbor', { placeholder: true })], [{ id: 9, name: 'Harbor' }], new Map());
  assert.deepEqual(alone.map((h) => [h.kind, h.source, h.others]), [['same_name', 1, undefined]]);
});

test('what someone decided is never changed', () => {
  assert.deepEqual(autoAssign([source(1, 'openai', 'Harbor')], [{ id: 9, name: 'Harbor' }], new Set([1])), { assign: [], create: [] });
});

test('a name two projects share matches neither', () => {
  assert.deepEqual(autoAssign([source(1, 'openai', 'Harbor')], [{ id: 8, name: 'Harbor' }, { id: 9, name: 'Dock', aliases: ['harbor'] }], new Set()), { assign: [], create: [] });
});

test('spacing and environment variants are suggested, not combined', () => {
  const list = [source(1, 'openai', 'SupportBot'), source(2, 'openai', 'support-bot staging'), source(3, 'openai', 'Unrelated')];
  const projects = [{ id: 5, name: 'Support Bot' }];
  assert.deepEqual(autoAssign(list, projects, new Set()).assign, []);
  assert.deepEqual(suggestions(list, projects, new Map()).map((h) => [h.kind, h.source, h.project, h.environment]), [
    ['similar_name', 1, 5, undefined], ['environment', 2, 5, 'staging'],
  ]);
  const about = (name, assigned = []) => suggestions([source(1, 'openai', name)], projects, new Map(assigned.map((id) => [1, id]))).map((h) => h.kind);
  assert.deepEqual(about('SupportBot-staging'), ['environment'], 'both at once');
  assert.deepEqual(about('Dock staging'), [], 'there is no Dock');
  assert.deepEqual([about('Support Bot staging', [5]), about('SupportBot', [5])], [[], []], 'it is there already');
  assert.deepEqual(about('Support Bot', [6]), [], 'somebody put it elsewhere, whatever its name');
  assert.deepEqual(suggestions([source(1, 'openai', 'my project')], [{ id: 7, name: 'MyProject' }], new Map()), [], 'a name that says nothing is like no other');
});

test('an assignment is valid from its first day, and no longer on the day in `until`', () => {
  const list = [{ project: 1, until: '2026-12-05' }, { project: 2, from: '2026-12-05', until: '2026-12-08' }, { project: 3, from: '2026-12-10' }];
  const on = (day) => validOn(list, day).map((a) => a.project);
  assert.deepEqual(['2026-12-04', '2026-12-05', '2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10', '2027-01-01'].map(on), [[1], [2], [2], [], [], [3], [3]]);
  assert.deepEqual([validOn(undefined, '2026-12-05'), validOn([], '2026-12-05')], [[], []]);
});

test('shares of a source, with dates and a rest that stays unassigned', () => {
  const half = { project: 1, share: 500_000, origin: 'manual' };
  const third = { project: 2, share: 300_000, origin: 'manual', from: '2026-12-10', until: '2026-12-20' };
  const simple = (day, own, inherited = []) => sharesOn(day, own, inherited).map((s) => [s.project, s.share]);
  assert.deepEqual(simple('2026-12-01', [half, third]), [[1, 500_000], [null, 500_000]]);
  assert.deepEqual(simple('2026-12-10', [half, third]), [[1, 500_000], [2, 300_000], [null, 200_000]]);
  assert.deepEqual(simple('2026-12-20', [half, third]), [[1, 500_000], [null, 500_000]]);
  assert.deepEqual(simple('2026-12-01', []), [[null, 1_000_000]]);
  const whole = { project: 7, share: 1_000_000, origin: 'manual' };
  assert.deepEqual(simple('2026-12-01', [], [whole]), [[7, 1_000_000]]);
  assert.deepEqual(simple('2026-12-01', [half], [whole]), [[1, 500_000], [null, 500_000]], 'the source decides over its account');
  assert.deepEqual(simple('2026-12-01', [{ project: null, share: 1_000_000, origin: 'manual' }], [whole]), [[null, 1_000_000]], 'left out on purpose');
});
