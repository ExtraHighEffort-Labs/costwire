// A small, explicit allowlist. No generic API forwarding, SQL, filesystem tools, raw records or account details.
import { diffDays, dayOf, isDay } from '../engine/days.mjs';
import { isMoney } from '../engine/units.mjs';
import { financials, comparison } from '../app/financials.mjs';
import { scenario } from '../app/planning.mjs';
import { opportunities } from '../app/savings.mjs';
import { ask } from '../app/query.mjs';
import { toJson } from '../app/json.mjs';
import { VERSION } from '../app/version.mjs';
import { PROVIDERS } from '../providers/index.mjs';

const tools = new Map([
  ['expenses', ['Recorded expenses by native currency', []]],
  ['revenue', ['Sales and payment fees by native currency', []]],
  ['profitability', ['Contribution and margin by native currency', ['expenses', 'revenue']]],
  ['investigate', ['Explain a cost change by provider, using two periods', ['expenses']]],
  ['compare', ['Sales, expense and contribution changes over two periods', ['profitability', 'expenses', 'revenue']]],
  ['savings', ['Estimated savings on exclusively assigned recurring costs', ['expenses']]],
  ['simulate', ['Evaluate a hypothetical subscription model without saving or reading actuals', []]],
  ['report', ['Generate a project financial report in memory', ['profitability', 'expenses', 'revenue']]],
]);
const versions = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
const fields = (name) => name === 'simulate' ? ['project', 'input'] : name === 'savings' ? ['project']
  : ['project', 'from', 'to', ...(['compare', 'investigate'].includes(name) ? ['priorFrom', 'priorTo'] : [])];
const object = (o) => o !== null && typeof o === 'object' && !Array.isArray(o);
const denied = () => { throw new Error('Unavailable'); };
const granted = (list, name) => [name, ...tools.get(name)[1]].every((k) => list.includes(k));

function check(app, project) {
  if (typeof project !== 'string' || !project || project === 'none' || !app.store.get('SELECT 1 FROM projects WHERE uid = ? AND merged_into IS NULL', project)) denied();
}
function period(app, from, to) {
  if (!isDay(from) || !isDay(to) || from > to || to > dayOf(app.now()) || diffDays(from, to) > 365) denied();
  return { from, to };
}

function byProvider(app, range, project) {
  const q = ask(app, { ...range, project, currency: 'none' });
  const by = new Map();
  for (const c of q.cells) {
    if (!isMoney(c.unit)) continue;
    // Only public catalog IDs. A custom provider name may itself be private.
    const provider = c.kind === 'fixed' ? 'fixed' : PROVIDERS.has(c.provider) ? c.provider : 'other';
    const key = provider + '/' + c.unit;
    by.set(key, (by.get(key) ?? 0n) + c.amount - c.covered);
  }
  return by;
}

function result(app, name, args) {
  const { project, input } = args;
  check(app, project);
  if (name === 'simulate') return scenario(input);
  if (name === 'savings') return opportunities(app).ideas.filter((i) =>
    i.reason !== 'duplicate' && i.shares.length === 1 && i.shares[0].project === project && i.shares[0].share === 1_000_000)
    .map(({ title, unit, monthly, annual, confidence, steps, tradeoff }) => ({ title, unit, monthly, annual, confidence, steps, tradeoff, basis: 'estimate' }));
  const range = period(app, args.from, args.to);
  const now = financials(app, range, project);
  if (name === 'expenses') return now.filter((r) => r.recorded !== null).map(({ unit, cost, recorded, partial, classes }) => ({ unit, cost, recorded, partial, classes }));
  if (name === 'revenue') return now.filter((r) => r.revenue !== null).map(({ unit, revenue, fees }) => ({ unit, revenue, fees }));
  if (name === 'profitability') return now;
  if (name === 'report') return { project, period: range, units: now, basis: 'Contribution after recorded costs and payment fees. Missing amounts are unknown.' };
  const prior = period(app, args.priorFrom, args.priorTo);
  const before = financials(app, prior, project);
  if (name === 'compare') return { period: range, prior, units: comparison(now, before), previous: before };
  const a = byProvider(app, range, project);
  const b = byProvider(app, prior, project);
  return [...new Set([...a.keys(), ...b.keys()])].map((key) => {
    const [provider, unit] = key.split('/');
    const complete = (list) => list.find((r) => r.unit === unit)?.cost != null;
    const current = complete(now) ? a.get(key) ?? null : null;
    const earlier = complete(before) ? b.get(key) ?? null : null;
    return { provider, unit, current, earlier, change: current == null || earlier == null ? null : current - earlier };
  });
}

const model = { type: 'object', description: 'Scenario. Decimal amounts and percentages must be strings. Counts are whole numbers.',
  properties: {
    ...Object.fromEntries(['currency', 'provider', 'model', 'rate', 'hosting', 'overhead', 'upgrade', 'perPayment', 'fee', 'growth', 'churn', 'target'].map((k) => [k, { type: 'string' }])),
    ...Object.fromEntries(['free', 'freeUsage', 'limit'].map((k) => [k, { type: 'integer', minimum: 0 }])),
    tiers: { type: 'array', minItems: 1, maxItems: 12, items: { type: 'object', required: ['name', 'price', 'customers', 'usage'],
      properties: { name: { type: 'string' }, price: { type: 'string' }, customers: { type: 'integer' }, usage: { type: 'integer' } } } },
  } };
model.required = Object.keys(model.properties);
model.properties.steps = { type: 'array', maxItems: 11, items: { type: 'object', required: ['limit', 'upgrade'],
  properties: { limit: { type: 'integer', minimum: 0 }, upgrade: { type: 'string' } } } };

// A project grant is checked again on every call, including after a merge.
export function session(app, grants) {
  if (!object(grants) || !Object.keys(grants).length) denied();
  const permissions = new Map();
  for (const [project, list] of Object.entries(grants)) {
    check(app, project);
    if (!Array.isArray(list) || !list.length || !list.every((k) => tools.has(k) && granted(list, k))) denied();
    permissions.set(project, [...list]);
  }
  const catalog = [];
  for (const [name, [description]] of tools) {
    const projects = [...permissions].filter(([, list]) => granted(list, name)).map(([key]) => key);
    if (!projects.length) continue;
    const required = fields(name);
    const properties = Object.fromEntries(required.map((k) => [k, k === 'project' ? { type: 'string', enum: projects } : k === 'input' ? model : { type: 'string', format: 'date' }]));
    catalog.push({ name, description, inputSchema: { type: 'object', properties, required, additionalProperties: false },
      annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false } });
  }
  let state = 'new';
  return (request) => {
    const id = request?.id;
    const error = (code, message) => ({ jsonrpc: '2.0', id: typeof id === 'string' || Number.isSafeInteger(id) ? id : null, error: { code, message } });
    const ok = (result) => ({ jsonrpc: '2.0', id, result });
    if (!object(request) || request.jsonrpc !== '2.0' || typeof request.method !== 'string') return error(-32600, 'Invalid request');
    const { method, params } = request;
    if (id === undefined) {
      if (method === 'notifications/initialized' && state === 'initializing') state = 'ready';
      return undefined;
    }
    if (typeof id !== 'string' && !Number.isSafeInteger(id)) return error(-32600, 'Invalid request');
    if (method === 'ping') return ok({});
    if (method === 'initialize' && state === 'new') {
      if (typeof params?.protocolVersion !== 'string') return error(-32602, 'Protocol version required');
      state = 'initializing';
      return ok({ protocolVersion: versions.includes(params.protocolVersion) ? params.protocolVersion : versions[0],
        capabilities: { tools: {} }, serverInfo: { name: 'costwire', version: VERSION } });
    }
    if (state !== 'ready') return error(-32600, 'Initialize first');
    if (method === 'tools/list') return ok({ tools: catalog });
    if (method !== 'tools/call') return error(-32601, 'Method unavailable');
    const name = params?.name;
    const args = params?.arguments;
    if (!catalog.some((t) => t.name === name)) return error(-32602, 'Tool unavailable');
    try {
      const allowed = fields(name);
      if (!object(args) || !permissions.get(args.project)?.includes(name) || Object.keys(args).length !== allowed.length || !allowed.every((k) => Object.hasOwn(args, k))) denied();
      const text = toJson(result(app, name, args));
      return ok({ content: [{ type: 'text', text }], isError: false });
    } catch {
      return ok({ isError: true, content: [{ type: 'text', text: 'Access unavailable or invalid input. Check the tool schema, project and dates.' }] });
    }
  };
}
