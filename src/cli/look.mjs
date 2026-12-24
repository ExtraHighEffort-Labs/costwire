// The commands that show something: report, accounts, sources. The figures come from the same
// functions as the dashboard's pages, so the two cannot disagree.

import { existsSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { addDays, dayOf, isDay, maxDay, minDay, monthEnd, monthStart } from '../engine/days.mjs';
import { validOn } from '../engine/attribution.mjs';
import { total } from '../engine/figures.mjs';
import { parseAmount, toFixed } from '../engine/money.mjs';
import { formatAmount, isMoney } from '../engine/units.mjs';
import { providerName } from '../providers/index.mjs';
import { listAccounts } from '../app/accounts-view.mjs';
import { daysText as howLong } from '../app/alerts.mjs';
import { csvCell } from '../app/csv.mjs';
import { UserError } from '../app/errors.mjs';
import { toJson } from '../app/json.mjs';
import { ENVIRONMENT_NAMES, SOURCE_NAMES } from '../app/names.mjs';
import { overview } from '../app/overview.mjs';
import { mapping } from '../app/projects.mjs';
import { ask, longDay, mainUnit, MAX_DAYS, orderUnits, periodTitle } from '../app/query.mjs';
import { chosen, exportReport, missing, report as buildReport, REPORTS } from '../app/reports.mjs';
import { coverage, rowsBy, unconverted } from '../app/spend.mjs';
import { ago, clip, plain, stamp, table, wrap } from './text.mjs';

const AND = new Intl.ListFormat('en', { type: 'conjunction' });
const same = (a, b) => plain(a).toLowerCase() === plain(b).toLowerCase();

/** Turn the names people type into the ids the books use. */
function findAll(what, texts, options) {
  return (texts ?? []).map((text) => {
    const found = options.filter((o) => o.key === text || same(o.name, text));
    if (found.length === 1) return found[0].key;
    if (found.length) throw new UserError(`More than one ${what} is called “${plain(text)}”. Use its ID: ${found.map((o) => o.key).join(', ')}.`);
    throw new UserError(`There is no ${what} called “${plain(text)}”.${options.length ? ` There is: ${options.slice(0, 30).map((o) => plain(o.name)).join(', ')}${options.length > 30 ? ', …' : ''}.` : ''}`);
  });
}

/** The first day there is anything from, for a question that only says where it ends. It goes back as far as a question may. */
function firstDay({ store }, to) {
  const { day } = store.get(`SELECT MIN(day) AS day FROM (SELECT MIN(day) AS day FROM entries UNION ALL SELECT MIN(starts_on) FROM expenses
    UNION ALL SELECT MIN(day) FROM revenue_days UNION ALL SELECT MIN(starts_on) FROM revenue)`);
  return day ? minDay(to, maxDay(day, addDays(to, -MAX_DAYS))) : to;
}

/** What was asked for on the command line, as the parameters every page and report takes. */
export function readQuestion(app, values) {
  const { store } = app;
  const today = dayOf(app.now());
  const params = {};
  if (values.days !== undefined) {
    const n = Number(values.days);
    if (!Number.isInteger(n) || n < 1 || n > 3650) throw new UserError('--days takes a whole number from 1 to 3650.');
    Object.assign(params, { from: addDays(today, 1 - n), to: today });
  }
  for (const key of ['month', 'period', 'from', 'to']) if (values[key] !== undefined) params[key] = values[key];
  // "Up to" a day means everything before it as well.
  if (isDay(params.to) && !params.from) params.from = firstDay(app, params.to);
  const list = (sql) => store.all(sql).map((r) => ({ key: r.uid, name: r.name }));
  const projects = findAll('project', values.project, [{ key: 'none', name: 'Unassigned' }, ...list('SELECT uid, name FROM projects WHERE merged_into IS NULL ORDER BY name')]);
  const providers = findAll('provider', values.provider, store.all('SELECT DISTINCT provider FROM accounts').map((r) => ({ key: r.provider, name: providerName(r.provider) })));
  const accounts = findAll('account', values.account, list('SELECT uid, name FROM accounts ORDER BY name'));
  if (projects.length) params.project = projects;
  if (providers.length) params.provider = providers;
  if (accounts.length) params.account = accounts;
  if (values.currency) params.currency = values.currency;
  return params;
}

/** Print it, or put it in a file. A file that is there already is not replaced without being asked. */
function deliver(io, values, { body, type = 'text' }) {
  if (!values.out) {
    io.print(body.replace(/^\uFEFF/, '').trimEnd());
    return 0;
  }
  const file = path.resolve(values.out);
  if (existsSync(file) && !values.force) throw new UserError(`${file} already exists. Choose another name, or add --force to replace it.`);
  writeFileSync(file, body);
  io.warn(`Saved ${type} to ${file}`);
  return 0;
}

const noData = (app) => !app.store.get('SELECT 1 AS yes FROM entries LIMIT 1') && !app.store.get('SELECT 1 AS yes FROM expenses LIMIT 1') && !app.store.get('SELECT 1 AS yes FROM readings LIMIT 1');

// ---- report ----------------------------------------------------------------------------------

/** What a report can be asked for, and the overview cannot. */
const QUESTION = ['from', 'to', 'days', 'month', 'period', 'project', 'provider', 'account', 'currency', 'gross', 'no-estimates', 'no-incomplete'];

export function report({ app, io, values, positionals: [kind] }) {
  const params = readQuestion(app, values);
  const format = values.json ? 'json' : values.csv ? 'csv' : values.out ? (/\.json$/i.test(values.out) ? 'json' : 'csv') : null;
  // How amounts are counted is a choice the reports have. Where things stand has none.
  const counted = values.gross || values['no-estimates'] || values['no-incomplete'];
  if (kind === undefined && !values.table && !(counted && format === null)) {
    if (noData(app)) {
      io.print(app.store.get('SELECT 1 AS yes FROM accounts') ? 'No cost data yet. Run "costwire sync" first.' : 'No cost data yet. Start the dashboard with "costwire" and connect a provider, or look at "costwire report --demo".');
      return 0;
    }
    if (format === 'json') {
      const extra = QUESTION.find((name) => values[name]);
      if (extra) throw new UserError(`Without the name of a report, --json is where things stand now. It takes no --${extra}. Name a report instead, such as "costwire report summary --json".`);
      return deliver(io, values, { body: `${toJson(overview(app), 2)}\n`, type: 'the overview' });
    }
    if (format === 'csv') {
      const extra = ['currency', 'no-estimates', 'no-incomplete'].find((name) => values[name]);
      if (extra) throw new UserError(`Without the name of a report, --csv is the table of CostWire 0.1.0: dollars before credits, without fixed costs. It takes no --${extra}. Name a report instead, such as "costwire report projects --csv".`);
      return deliver(io, values, { body: byProviderCsv(app, params), type: 'the projects by provider' });
    }
    if (!params.project) return printOverview(app, io, params);
  }
  const wanted = { ...params, ...(values.gross ? { basis: 'gross' } : {}), ...(values['no-estimates'] ? { estimates: '0' } : {}), ...(values['no-incomplete'] ? { incomplete: '0' } : {}) };
  const name = kind ?? 'projects';
  if (!REPORTS[name]) throw new UserError(`There is no report called “${plain(name)}”. Choose one of: ${Object.keys(REPORTS).join(', ')}.`);
  if (format) return deliver(io, values, { ...exportReport(app, name, { ...wanted, format, table: values.table }), type: `the report “${REPORTS[name].name}”` });
  return printReport(buildReport(app, name, wanted), io, values);
}

// The columns of 0.1.0, in its order. What came later stands after them.
const COLUMNS = ['openai', 'anthropic', 'twilio', 'deepseek', 'openrouter', 'elevenlabs', 'minimax', 'inception', 'resend', 'vast'];

/** The table 0.1.0 printed with --csv, unchanged because scripts read it: dollars before credits, without fixed costs. */
function byProviderCsv(app, params) {
  const { rows, providers: found } = byProvider(ask(app, { ...params, currency: 'none' }), (c) => (c.unit === 'USD' && c.kind !== 'fixed' && c.kind !== 'credit' ? c.amount : null));
  const providers = [...COLUMNS.filter((id) => found.includes(id)), ...found.filter((id) => !COLUMNS.includes(id)).sort()];
  const line = (name, amounts) => [csvCell(name, { quoted: true }), ...amounts.map((n) => toFixed(n, 4))].join(',');
  return `${[['project', ...providers.map((id) => csvCell(id)), 'total'].join(','), ...rows.map((r) => line(r.name, [...providers.map((id) => r.parts.get(id) ?? 0n), r.sum]))].join('\n')}\n`;
}

/** Projects down, providers across. `pick` says what a cell counts for, null for not at all. */
function byProvider(q, pick) {
  const projects = new Map();
  const sums = new Map();
  for (const c of q.cells) {
    const amount = pick(c);
    if (amount === null) continue;
    if (!projects.has(c.project)) projects.set(c.project, { name: c.project === null ? 'Unassigned' : q.book.projects.get(c.project).name, parts: new Map(), sum: 0n });
    const row = projects.get(c.project);
    const id = c.provider ?? 'fixed';
    row.parts.set(id, (row.parts.get(id) ?? 0n) + amount);
    row.sum += amount;
    sums.set(id, (sums.get(id) ?? 0n) + amount);
  }
  const descending = (a, b) => (b > a ? 1 : b < a ? -1 : 0);
  return {
    providers: [...sums].filter(([, sum]) => sum !== 0n).sort((a, b) => descending(a[1], b[1]) || a[0].localeCompare(b[0])).map(([id]) => id), sums,
    rows: [...projects.values()].filter((r) => r.sum !== 0n || [...r.parts.values()].some((v) => v !== 0n)).sort((a, b) => descending(a.sum, b.sum) || a.name.localeCompare(b.name)),
  };
}

const onlyText = (filters) => `Only: ${filters.map((f) => `${f.name.toLowerCase()} ${f.values.map((v) => plain(v.name)).join(', ')}`).join('; ')}`;
const noRate = ({ unit, net }) => `${formatAmount(net, unit)} is in no total: there is no exchange rate for it.`;
const noRateAhead = ({ unit, net }) => `${formatAmount(net, unit)} still to come is not expected above: there is no exchange rate for it.`;

function printOverview(app, io, params) {
  const o = overview(app, { currency: params.currency });
  const now = Date.parse(o.now);
  const wide = Math.min(io.columns, 110);
  const section = (title) => io.print(`\n${io.paint('bold', title)}\n`);
  io.print(`${io.paint('bold', 'CostWire')} — ${longDay(o.today)}, ${o.now.slice(11, 16)} UTC${app.demo ? ' (demo: every name and amount is invented)' : ''}\n`);

  // One line per currency, and a second one before credits where there are any.
  const { headline } = o;
  const of = (list, unit) => list.find((u) => u.unit === unit);
  const cameTo = (list, unit, key) => { const u = of(list, unit); return u ? u[key] : 0n; };
  const units = headline.month.filter((u) => u.money).map((u) => u.unit);
  const lines = units.flatMap((unit) => {
    const month = of(headline.month, unit);
    const get = (key) => [cameTo(headline.today, unit, key), cameTo(headline.week, unit, key), month.total[key]];
    const line = (label, key, perDay) => [label, ...get(key).map((n) => written(n, unit)), perDay, month.forecast ? `≈ ${formatAmount(month.forecast[key], unit)}` : '—'];
    const pace = of(headline.perDay, unit);
    const speed = pace ? formatAmount(pace.amount, unit) : '—';
    return month.total.credits || month.forecast?.credits ? [line('After credits', 'net', ''), line('Before credits', 'gross', speed)] : [line('', 'net', speed)];
  });
  if (lines.length) {
    const labels = lines.some((l) => l[0]);
    const columns = [...(labels ? [{ name: '' }] : []), ...['Today', '7 days', 'This month', 'Per day', 'Month-end'].map((name) => ({ name, right: true }))];
    io.print(table(columns, labels ? lines : lines.map((l) => l.slice(1)), { paint: io.paint }));
  } else io.print(o.unconverted.length ? `Nothing this month is in ${o.main}.` : o.coverage.length ? 'Nothing is recorded this month, and not every day could be read.' : 'Nothing was charged this month.');

  const stale = o.accounts.filter((a) => ['stale', 'error', 'never'].includes(a.state));
  // Days that are not in these amounts. The accounts nobody has read yet are named with the late ones.
  const unknown = (accounts) => missing(accounts.filter((a) => !a.never)).map((n) => n.text);
  const say = (text) => io.print(wrap(text, wide, 2));
  const notes = [
    stale.length && `Not up to date: ${stale.map((a) => `${a.name} (${a.lastGoodAt ? `last read ${stamp(a.lastGoodAt)} UTC` : 'never read'})`).join(', ')}`,
    headline.basis.without.length && `Nothing is expected yet from ${AND.format(headline.basis.without)}: no full day has been read.`,
    ...unknown(o.coverage), ...o.unconverted.map(noRate), ...o.unconvertedAhead.map(noRateAhead),
  ].filter(Boolean);
  if (notes.length) io.print();
  notes.forEach(say);

  const accounts = listAccounts(app).filter((a) => !['disconnected', 'file'].includes(a.status) || a.month.some((m) => m.total.gross));
  if (accounts.length) {
    section('Accounts');
    io.print(table(
      [{ name: 'Account' }, { name: 'This month', right: true }, { name: 'Left', right: true }, { name: 'Lasts', right: true }, { name: 'State' }],
      accounts.map((a) => [a.name, a.month.length ? a.month.map((m) => written(m.total.net, m.unit)).join(', ') : '—', leftOf(a), lastsOf(a), stateText(a, now)]),
      { limit: io.columns, paint: io.paint },
    ));
  }

  // One currency, the main one unless there is nothing in it. A project nobody could read stands there as well.
  const q = ask(app, params);
  const spent = total(q.cells);
  const currencies = orderUnits(spent, mainUnit(q)).filter(isMoney);
  const missed = rowsBy(q, 'project').flatMap((row) => row.units.filter((u) => u.money && u.total.net === null).map((u) => ({ name: row.name, unit: u.unit })));
  const unit = currencies[0] ?? missed[0]?.unit ?? mainUnit(q);
  const unread = missed.filter((m) => m.unit === unit);
  const { rows, providers, sums } = byProvider(q, (c) => (c.unit === unit ? c.amount - (c.covered ?? 0n) : null));
  const isAsked = Object.keys(params).length > 0;
  const hasTable = rows.length > 0 || unread.length > 0;
  if (hasTable || isAsked) section(`By project, ${periodTitle(q.period)}`);
  if (q.filtered) io.print(`${onlyText(chosen(app, params))}\n`);
  if (hasTable) {
    // As many providers as fit; the rest together.
    const room = Math.max(1, Math.floor((io.columns - 40) / 14));
    const shown = providers.length > room ? providers.slice(0, room - 1) : providers;
    const rest = providers.slice(shown.length);
    const cells = (parts, sum) => [...shown.map((id) => parts.get(id) ?? 0n), ...(rest.length ? [rest.reduce((n, id) => n + (parts.get(id) ?? 0n), 0n)] : []), sum].map((n) => (n === 0n ? '—' : formatAmount(n, unit)));
    io.print(table(
      [{ name: 'Project' }, ...shown.map((id) => ({ name: id === 'fixed' ? 'Fixed costs' : providerName(id), right: true })), ...(rest.length ? [{ name: `${rest.length} more`, right: true }] : []), { name: 'Total', right: true }],
      [...rows.map((r) => [r.name, ...cells(r.parts, r.sum)]), ...unread.map((m) => [m.name, ...shown.map(() => '—'), ...(rest.length ? ['—'] : []), 'unknown'])],
      { totals: [['All projects', ...(rows.length ? cells(sums, rows.reduce((n, r) => n + r.sum, 0n)) : ['unknown'])]], limit: io.columns, paint: io.paint },
    ));
    const others = currencies.filter((u) => u !== unit && spent.units.get(u).net !== 0n).map((u) => formatAmount(spent.units.get(u).net, u));
    if (others.length) io.print(`\nAlso, in other currencies: ${AND.format(others)}.`);
  }
  const loose = unconverted(q);
  const gaps = coverage(q);
  if (!hasTable && isAsked) io.print(loose.length ? `Nothing of it is in ${unit}.` : gaps.length ? 'Nothing is recorded, and not every day could be read.' : 'Nothing in this period.');
  // This month has said it already, above, unless it is about a part of it.
  const isThisMonth = q.period.from === monthStart(o.today) && q.period.to === monthEnd(o.today);
  const apart = [...(isThisMonth ? [] : unknown(gaps)), ...(isThisMonth && !q.filtered ? [] : loose.map(noRate))];
  if (apart.length) io.print();
  for (const text of apart) say(text);

  if (o.alerts.length) {
    section('Alerts');
    const colors = { critical: 'red', warning: 'yellow', info: 'dim' };
    for (const a of o.alerts) io.print(`${io.paint(colors[a.severity], a.severity.padEnd(8))}  ${wrap(`${plain(a.title)} — ${plain(a.detail)}`, wide - 10, 0).replaceAll('\n', `\n${' '.repeat(10)}`)}`);
  }
  return 0;
}

/** What something came to. Nothing is known of days that could not be read, which is not the same as nothing. */
const written = (n, unit) => (n === null ? 'unknown' : formatAmount(n, unit));

const leftOf = (a) => [
  ...a.balances.filter((b) => b.current && b.amount !== null).map((b) => formatAmount(b.amount, b.unit)),
  ...a.quotas.map((q) => `${Math.max(0, Math.floor((1 - q.used / q.limit) * 100))}% of ${formatAmount(parseAmount(q.limit, { sum: true }), q.unit)}`),
].join(', ') || '—';

function lastsOf(a) {
  const days = [...a.balances, ...a.quotas].map((x) => x.runway?.days).filter((d) => d !== undefined && d !== null);
  if (!days.length) return '—';
  return Math.min(...days) > 365 ? 'over a year' : howLong(Math.min(...days)).replace('about ', '');
}

function stateText(a, now) {
  const last = a.lastGoodAt ? ago(a.lastGoodAt, now) : null;
  return {
    ok: `read ${last}`, stale: `old: read ${last}`, error: last ? `failing, read ${last}` : 'failing, never read', never: 'not read yet', paused: 'paused', disconnected: 'disconnected', archived: 'archived',
    file: `from files${a.files ? `, up to ${a.files.to}` : ''}`,
  }[a.state];
}

// ---- One report as text ----------------------------------------------------------------------

const MOST_ROWS = 200;

function printReport(doc, io, values) {
  const show = (value, { type, unit }, row, none = '') => {
    if (value === null || value === undefined || value === '') return none;
    if (type === 'money') return formatAmount(value, row[unit ?? 'unit']);
    if (type === 'percent') return `${value}%`;
    if (type === 'number') return value.toLocaleString('en-US');
    return type === 'time' ? `${stamp(value)} UTC` : String(value);
  };
  io.print(`${io.paint('bold', plain(doc.title))}\n${plain(doc.about)}`);
  const { filters } = doc.options;
  if (filters.length) io.print(onlyText(filters));
  if (doc.figures.length) {
    io.print();
    io.print(table([{ name: '' }, { name: '', right: true }, { name: '' }], doc.figures.map((f) => [f.name, show(f.value, { type: f.type }, f, 'unknown'), f.note ?? '']), { limit: io.columns }).split('\n').slice(2).join('\n'));
  }
  const tables = values.table ? doc.tables.filter((t) => t.id === values.table) : doc.tables;
  const hasGaps = doc.tables.some((t) => t.id === 'sources' && t.rows.some((row) => row.unknown));
  if (!tables.length && values.table) throw new UserError(`This report has no table “${plain(values.table)}”. It has: ${doc.tables.map((t) => t.id).join(', ')}.`);
  for (const t of tables) {
    io.print(`\n${io.paint('bold', plain(t.name))}`);
    if (!t.rows.length) {
      io.print(hasGaps ? 'Nothing is recorded, and not every day could be read.' : 'Nothing in this period.');
      continue;
    }
    // Amounts carry their currency, and a column nobody filled in only takes up room.
    const cell = (row, c) => show(row[c.id], c, row, c.unknown && row[c.id] === null ? 'unknown' : '');
    const columns = t.columns.filter((c) => c.type !== 'unit' && t.rows.some((r) => cell(r, c) !== ''));
    const rows = io.interactive ? t.rows.slice(0, MOST_ROWS) : t.rows;
    io.print();
    io.print(table(
      columns.map((c) => ({ name: c.name, right: ['money', 'percent', 'number'].includes(c.type) })),
      rows.map((r) => columns.map((c) => cell(r, c))),
      { totals: t.totals.map((sum) => columns.map((c, i) => (i === 0 ? 'Total' : cell(sum, c)))), limit: io.columns, paint: io.paint },
    ));
    if (rows.length < t.rows.length) io.print(`… and ${(t.rows.length - rows.length).toLocaleString('en-US')} more. Add --csv --out FILE for all of them.`);
    if (t.note) io.print(wrap(t.note, Math.min(io.columns, 110)));
  }
  if (doc.notes.length) {
    io.print();
    for (const n of doc.notes) io.print(wrap(`${n.tone === 'warning' ? '! ' : '- '}${n.text}`, Math.min(io.columns, 110), 2));
  }
  return 0;
}

// ---- accounts and sources --------------------------------------------------------------------

const SHORT = { ok: 'ok', stale: 'old', error: 'failing', never: 'not read', paused: 'paused', disconnected: 'disconnected', archived: 'archived', file: 'from files' };

function printAccounts(app, io) {
  const accounts = listAccounts(app, { archived: true });
  if (!accounts.length) {
    io.print('No accounts yet. Start the dashboard with "costwire" to connect one.');
    return false;
  }
  io.print(table(
    ['Provider', 'Account', 'Key', 'State', 'Last read (UTC)', 'Last try (UTC)', 'Detail'].map((name) => ({ name })),
    accounts.map((a) => [
      a.providerName, a.name === a.providerName ? '' : a.name, a.credential ? (a.credential.store === 'env' ? 'environment' : a.credential.encrypted ? 'encrypted' : a.credential.store === 'file' ? 'plain text' : 'memory') : '—',
      SHORT[a.state], stamp(a.lastGoodAt), stamp(a.lastAttemptAt), clip(plain(a.error ?? a.retired ?? ''), 90),
    ]),
    { limit: io.columns, paint: io.paint },
  ));
  return true;
}

export function accounts({ app, io, values }) {
  if (values.json) io.print(toJson(listAccounts(app, { archived: true }), 2));
  else printAccounts(app, io);
  return 0;
}

/** What every bill is split by, and which project each part counts toward. */
export function sources({ app, io, values }) {
  const map = mapping(app);
  if (values.json) {
    io.print(toJson(map, 2));
    return 0;
  }
  if (!printAccounts(app, io)) return 0;
  io.print();
  if (!map.sources.length) {
    io.print('No sources read yet.');
    return 0;
  }
  const accountsBy = new Map(map.accounts.map((a) => [a.uid, a]));
  const today = dayOf(app.now());
  const goesTo = (list) => validOn(list, today).map((p) => `${plain(p.name)}${p.share === 1_000_000 ? '' : ` ${p.share / 10_000}%`}${p.environment ? ` (${ENVIRONMENT_NAMES[p.environment].toLowerCase()})` : ''}`).join(', ');
  io.print(table(
    ['Provider', 'Account', 'Type', 'Name', 'ID', 'Counts toward'].map((name) => ({ name })),
    map.sources.map((s) => [
      s.providerName, s.accountName === s.providerName ? '' : s.accountName, SOURCE_NAMES[s.kind] ?? s.kind, s.kind === 'none' ? '' : s.name, s.ref,
      goesTo(s.inherits ? accountsBy.get(s.account)?.assigned : s.assigned) || 'Unassigned',
    ]),
    { limit: io.columns, paint: io.paint },
  ));
  return 0;
}
