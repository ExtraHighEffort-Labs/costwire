// Why spending changed, in the terminal: what is behind the alerts about unusual spend, or what
// changed between two periods. The answers are the ones the dashboard shows.

import { openAlerts } from '../app/alerts.mjs';
import { comparePeriods } from '../app/change.mjs';
import { UserError } from '../app/errors.mjs';
import { INVESTIGATED, investigate } from '../app/investigate.mjs';
import { toJson } from '../app/json.mjs';
import { counted, formatAmount } from '../engine/units.mjs';
import { readQuestion } from './look.mjs';
import { plain, table, wrap } from './text.mjs';

const PERIOD = ['month', 'from', 'to', 'days', 'period', 'against'];
const COLUMN = { project: 'Project', item: 'Model or item', source: 'Key', account: 'Account' };

export function why({ app, io, values, positionals: [id] }) {
  const asked = [...PERIOD, 'project', 'provider', 'account', 'currency'].find((name) => values[name] !== undefined);
  if (asked) {
    if (id !== undefined) throw new UserError(`An alert has its own days and amounts. Leave out ${plain(id)}, or --${asked}.`, { code: 'usage' });
    const found = comparePeriods(app, { ...readQuestion(app, values), against: values.against });
    if (values.json) io.print(toJson(found, 2));
    else printComparison(io, found);
    return 0;
  }
  const open = openAlerts(app).filter((a) => INVESTIGATED.includes(a.kind));
  if (id !== undefined && !/^\d{1,15}$/.test(id)) throw new UserError(`“${plain(id)}” is not the number of an alert. "costwire why" lists them.`, { code: 'usage' });
  const alerts = id === undefined ? open : [openAlerts(app).find((a) => a.id === Number(id)) ?? { id: Number(id) }];
  const found = alerts.map((a) => ({ title: a.title, detail: a.detail, ...investigate(app, a.id) }));
  if (values.json) {
    io.print(toJson(id === undefined ? found : found[0], 2));
    return 0;
  }
  if (!found.length) io.print('No open alert is about unusual spend. To compare two months: costwire why --month 2026-12 --against 2026-11');
  found.forEach((f, i) => {
    if (i) io.print();
    io.print(`${io.paint('bold', plain(f.title ?? 'What went up'))}  ${io.paint('dim', `alert ${f.alert}`)}`);
    if (f.detail) io.print(wrap(f.detail, widthOf(io)));
    printChanges(io, f, 'More');
  });
  return 0;
}

const widthOf = (io) => Math.min(io.columns, 110);

function printComparison(io, found) {
  io.print(`${io.paint('bold', `${found.labels.now}, next to ${found.labels.usual}`)}\nOnly days that are over.`);
  if (!found.changes.length) io.print('\nNothing was charged in either of the two, or no account was read on all of these days.');
  printChanges(io, found, 'Change');
}

function printChanges(io, { changes, labels, certainty }, more) {
  const amount = (value, unit, least = false, sign = '') => (value === null ? 'unknown' : `${least ? 'at least ' : ''}${value > 0n ? sign : ''}${formatAmount(value, unit)}`);
  for (const { unit, summary, cuts: [cut] } of changes) {
    io.print();
    for (const text of summary) io.print(wrap(text, widthOf(io)));
    const row = (name, r) => [
      name, r.isNew ? 'new' : amount(r.usual, unit), amount(r.now, unit, r.least), amount(r.extra, unit, r.least, '+'), r.used?.now ? counted(r.used.now.quantity, r.used.measure) : '',
    ];
    const rows = [...cut.rows.map((r) => row(cut.by === 'source' && r.accountName ? `${r.name} (${r.accountName})` : r.name, r)), ...(cut.rest ? [row(`${cut.rest.count} more`, cut.rest)] : [])];
    const hasUse = rows.some((r) => r[4]);
    io.print();
    io.print(table(
      [{ name: COLUMN[cut.by] }, { name: labels.usual, right: true }, { name: labels.now, right: true }, { name: more, right: true }, ...(hasUse ? [{ name: 'Used', right: true }] : [])],
      rows.map((r) => (hasUse ? r : r.slice(0, 4))), { limit: io.columns, paint: io.paint },
    ));
  }
  io.print();
  for (const text of certainty) io.print(wrap(`- ${text}`, widthOf(io), 2));
}
