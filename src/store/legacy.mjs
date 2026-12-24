// Bringing in data from CostWire 0.1.0.
//
// 0.1.0 kept everything in JSON files: costs.json (charges and balance readings), settings.json
// (credits and warning levels), keys.json (keys added in the dashboard) and projects.json (the
// project map, next to the app). They are read, never changed, so going back to 0.1.0 keeps
// working. The import is one transaction. It checks its own totals before it is saved, and a
// file that was imported before is not imported again.

import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { AmountError, fromParts, parseDetailed, sumSql, toDecimal } from '../engine/money.mjs';
import { addDays, dayOf, eachDay, isDay, maxDay, minDay } from '../engine/days.mjs';
import { LONG_GAP_MS } from '../engine/balance.mjs';
import { commonSpelling, isGeneric, looseKey, matchKey } from '../engine/attribution.mjs';
import { formatAmount, readUnit } from '../engine/units.mjs';
import { PROVIDERS, providerName } from '../providers/index.mjs';
import { createAccount, untouched } from '../app/accounts.mjs';
import { keyRecord, useKey } from '../app/keys.mjs';
import { sourceIds } from './ledger.mjs';

const MEASURED = 'Measured from balance change';
const KNOWN = new Set(['openai', 'anthropic', 'twilio', 'deepseek', 'openrouter', 'elevenlabs', 'minimax', 'inception', 'resend', 'vast']);

// What is not there after a file could not be read. The rest is brought over without it.
const LOST = {
  settings: 'The monthly credits and warning levels in it are missing now. Enter them again.',
  keys: 'The keys in it are missing now. Connect those accounts again.',
  projects: 'The projects in it are missing now. Assign them again on the Projects page.',
};

// What 0.1.0 split each provider's bill by, in today's terms, so old and new charges of one
// project share a source.
const KIND = {
  openai: () => 'project',
  anthropic: (id) => (String(id).startsWith('wrkspc_') ? 'workspace' : 'api_key'),
  twilio: () => 'subaccount',
  openrouter: () => 'api_key',
  elevenlabs: () => 'api_key',
  resend: () => 'domain',
  vast: () => 'instance',
};

// Every time, 0.1.0 asked for the last 90 days, put the answer in the place of what it had, and wrote
// down that it knew them all. That is not so for a provider that keeps fewer days.
const ASKED = 90;
const KEEPS = { resend: 30 };

const read = (file) => {
  if (!file || !existsSync(file)) return null;
  const bytes = readFileSync(file);
  try {
    const json = JSON.parse(bytes.toString('utf8').replace(/^\uFEFF/, ''));
    if (json && typeof json === 'object' && !Array.isArray(json)) return { bytes, json };
  } catch {
    // What JSON.parse has to say repeats a piece of the file, and in keys.json that is a key.
  }
  return { bytes, problem: `${path.basename(file)} cannot be read: it is not the JSON that CostWire 0.1.0 wrote. It was left as it is.` };
};

/**
 * Look for 0.1.0 data. Returns null when there is none.
 *
 * @param {string} dir            the data folder
 * @param {string} [projectsFile] projects.json, which 0.1.0 kept next to the app
 */
export function findLegacy(dir, projectsFile = path.join(dir, 'projects.json')) {
  const files = {
    costs: read(path.join(dir, 'costs.json')),
    settings: read(path.join(dir, 'settings.json')),
    keys: read(path.join(dir, 'keys.json')),
    projects: read(projectsFile),
  };
  if (!files.costs && !files.keys) return null;
  const hash = createHash('sha256');
  for (const name of ['costs', 'settings', 'projects']) hash.update(`${name}\n`).update(files[name]?.bytes ?? '');
  const unread = Object.keys(files).filter((name) => files[name]?.problem);
  return {
    dir,
    sha: hash.digest('hex'),
    costs: files.costs?.json ?? {},
    settings: files.settings?.json ?? {},
    keys: files.keys?.json ?? {},
    projects: files.projects?.json?.projects ?? files.projects?.json ?? {},
    unread,
    problems: unread.map((name) => files[name].problem),
    damaged: Boolean(files.costs?.problem),
  };
}

const list = (value) => (Array.isArray(value) ? value : []);

/** Import what findLegacy() found. Returns a report of what was brought in and what was not. */
export function importLegacy(app, legacy) {
  const { store } = app;
  const done = store.get("SELECT at, detail FROM imports WHERE kind = 'legacy' AND sha256 = ? AND undone_at IS NULL", legacy.sha);
  if (done) return { ...JSON.parse(done.detail), already: done.at };
  if (legacy.damaged) throw new Error(legacy.problems[0]);

  return store.write(() => {
    // Asked again, now that nobody else can write: two CostWires may have started at the same moment.
    const other = store.get("SELECT at, detail FROM imports WHERE kind = 'legacy' AND undone_at IS NULL");
    if (other) return { ...JSON.parse(other.detail), already: other.at };
    const now = app.now();
    const at = now.toISOString();
    const report = {
      accounts: [], lines: 0, rejected: [], rejectedCount: 0, projects: 0, separated: [], waiting: [],
      problems: legacy.problems.map((text, i) => `${text} ${LOST[legacy.unread[i]]}`),
    };
    const reject = (where, why) => {
      report.rejectedCount++;
      if (report.rejected.length < 50) report.rejected.push({ where, why });
    };
    const importId = store.insert('imports', { at, kind: 'legacy', file: legacy.dir, sha256: legacy.sha });

    const hasKey = (provider) => PROVIDERS.has(provider) && app.secrets.inEnvironment(PROVIDERS.get(provider)).some((c) => c.ref === '');
    const { credits = {}, thresholds = {} } = legacy.settings;
    const providers = new Set([
      ...list(legacy.costs.rows).map((r) => r?.provider), ...list(legacy.costs.usage).map((r) => r?.provider),
      ...Object.keys(legacy.costs.snapshots ?? {}), ...Object.keys(legacy.costs.syncedAt ?? {}), ...Object.keys(legacy.keys),
      // Only set up in 0.1.0 and never read, with its key in the environment.
      ...[...Object.keys(credits ?? {}), ...Object.keys(thresholds ?? {})].filter(hasKey),
    ].filter((p) => KNOWN.has(p) || PROVIDERS.has(p)));

    // Accounts that keys in the environment made before this, and that were never read.
    const made = untouched(store);
    const accounts = new Map();
    for (const provider of providers) accounts.set(provider, importAccount(provider));
    // One under another name may well be the same account. Nobody is here to say it, so it is asked.
    for (const a of made) if (a.ref && report.accounts.some((b) => b.provider === a.provider && !b.connected)) store.update('accounts', a.id, { replaces: accounts.get(a.provider) });
    const { named, unnamed } = importLines();
    for (const [provider, account] of accounts) importReadings(provider, account);
    importSettings();
    importProjects(named, unnamed);
    check();

    store.update('imports', importId, { accepted: report.lines, rejected: report.rejectedCount, detail: JSON.stringify(report) });
    return report;

    function importAccount(provider) {
      const values = legacy.keys[provider];
      const complete = values && PROVIDERS.has(provider) && Object.keys(values).length && Object.values(values).every((v) => typeof v === 'string' && v);
      const inEnv = hasKey(provider);
      const status = legacy.costs.status?.[provider] ?? {};
      const mine = made.find((a) => a.provider === provider && !a.ref);
      const id = mine?.id ?? createAccount(app, { provider });
      if (mine && !inEnv) store.run('DELETE FROM credentials WHERE account_id = ?', id); // its variable is gone
      store.update('accounts', id, { status: complete || inEnv ? 'active' : 'disconnected' });
      if (complete) useKey(app, id, keyRecord(app, PROVIDERS.get(provider), values, { store: 'file', ref: `legacy:${provider}` }));
      const good = isoOrNull(status.lastGoodAt ?? legacy.costs.syncedAt?.[provider]);
      store.update('account_sync', id, {
        last_attempt_at: isoOrNull(status.lastAttemptAt) ?? good, last_good_at: good, history_from: isDay(status.coverageFrom) ? knownOf(provider, good).first : null, // without it, the next sync reads all there is
        ...(status.error ? { error: 'The last sync before the upgrade failed. The next one says why.', error_kind: 'imported' } : {}),
      }, 'account_id');
      report.accounts.push({ provider, name: store.get('SELECT name FROM accounts WHERE id = ?', id).name, connected: Boolean(complete || inEnv) });
      return id;
    }

    function importLines() {
      const partial = new Map([...providers].map((p) => [p, new Set(list(legacy.costs.status?.[p]?.partialDays).filter(isDay))]));
      const names = new Map(list(legacy.costs.sources).filter((s) => s?.id).map((s) => [`${s.provider}\n${s.id}`, s.name]));
      const ids = new Map();
      const named = [];
      const unnamed = new Map(); // provider → what has no id there, and what 0.1.0 called it
      const sourceOf = (row) => {
        const kind = row.sourceId && KIND[row.provider] ? KIND[row.provider](row.sourceId) : 'none';
        const ref = kind === 'none' ? '' : String(row.sourceId);
        const key = `${row.provider}\n${kind}\n${ref}`;
        if (kind === 'none') {
          if (!unnamed.has(row.provider)) unnamed.set(row.provider, { names: new Set() });
          unnamed.get(row.provider).names.add(String(row.sourceName ?? '').trim());
        }
        if (!ids.has(key)) {
          const name = kind === 'none' ? '' : String(names.get(`${row.provider}\n${row.sourceId}`) ?? row.sourceName ?? ref);
          const id = sourceIds(store, accounts.get(row.provider), [{ kind, ref, name, environment: null }], now).get(`${kind}\n${ref}`);
          store.update('sources', id, { detail: '{"legacy":true}' });
          ids.set(key, id);
          if (kind === 'none') unnamed.get(row.provider).id = id;
          else named.push({ id, provider: row.provider, ref, name });
        }
        return ids.get(key);
      };

      // Sources without any charge still belong to a project.
      for (const s of list(legacy.costs.sources)) if (s?.id && accounts.has(s.provider)) sourceOf({ provider: s.provider, sourceId: s.id, sourceName: s.name });

      const lines = [
        ...list(legacy.costs.rows).map((r, i) => ({ row: r, where: `rows[${i}]`, unit: r?.currency ?? 'USD' })),
        ...list(legacy.costs.usage).map((r, i) => ({ row: r, where: `usage[${i}]`, unit: r?.metric === 'byok_usd' ? 'USD' : r?.metric, metric: r?.metric })),
      ];
      for (const { row, where, unit: rawUnit, metric } of lines) {
        if (!accounts.has(row?.provider)) {
          reject(where, `unknown provider ${JSON.stringify(row?.provider ?? null)}`);
          continue;
        }
        const unit = readUnit(rawUnit);
        if (!isDay(row.date) || !unit) {
          reject(where, !unit ? 'no readable currency' : 'no readable date');
          continue;
        }
        let parsed;
        try {
          parsed = parseDetailed(row.amount);
        } catch (err) {
          if (!(err instanceof AmountError)) throw err;
          reject(where, err.message.toLowerCase());
          partial.get(row.provider).add(row.date); // what is left of that day is a minimum
          continue;
        }
        const measured = row.item === MEASURED;
        store.insert('entries', {
          account_id: accounts.get(row.provider), source_id: sourceOf(row), day: row.date,
          item: measured ? 'Measured from balance' : String(row.item ?? '').trim() || 'Usage', unit, amount: parsed.amount,
          // The provider key's own bill, and characters behind credits already counted.
          kind: metric === 'byok_usd' || metric === 'characters' ? 'memo' : 'usage',
          class: measured ? (partial.get(row.provider).has(row.date) ? 'incomplete' : 'estimated')
            : row.provider === 'anthropic' && KIND.anthropic(row.sourceId) === 'api_key' && row.sourceId ? 'allocated' : 'reported',
          origin: 'legacy', raw: parsed.exact ? null : String(row.amount), import_id: importId,
        });
        report.lines++;
      }
      for (const [provider, days] of partial) importCoverage(provider, days);
      return { named, unnamed };
    }

    function linesOf(provider) {
      return [...list(legacy.costs.rows), ...list(legacy.costs.usage)].filter((r) => r?.provider === provider && isDay(r.date));
    }

    /** The first day 0.1.0 knew, and whether it knew one after that. */
    function knownOf(provider, good) {
      const said = legacy.costs.status?.[provider]?.coverageFrom;
      const days = linesOf(provider).map((r) => r.date);
      const first = days.reduce((a, b) => minDay(a, b), isDay(said) ? said : null);
      if (!first || !good || !KEEPS[provider]) return { first, isKnown: () => true };
      // A line in the last answer shows that it went back further. One from before was left over.
      const last = dayOf(new Date(good));
      const answered = days.filter((day) => day >= addDays(last, -ASKED)).reduce((a, b) => minDay(a, b), maxDay(first, addDays(last, 1 - KEEPS[provider])));
      const billed = new Set(days);
      return { first: days.reduce((a, b) => minDay(a, b), answered), isKnown: (day) => day >= answered || billed.has(day) };
    }

    function importCoverage(provider, partialDays) {
      const status = legacy.costs.status?.[provider] ?? {};
      const good = isoOrNull(status.lastGoodAt ?? legacy.costs.syncedAt?.[provider]);
      if (!good) return;
      const rows = linesOf(provider);
      const { first, isKnown } = knownOf(provider, good);
      const last = dayOf(new Date(good));
      if (!first || first > last) return;

      const readings = balances(provider);
      const measured = rows.some((r) => r.item === MEASURED) || (!rows.length && readings.length > 0);
      const long = new Set();
      if (measured) {
        for (let i = 1; i < readings.length; i++) {
          if (Date.parse(readings[i].at) - Date.parse(readings[i - 1].at) > LONG_GAP_MS) for (const d of eachDay(dayOf(new Date(readings[i - 1].at)), dayOf(new Date(readings[i].at)))) long.add(d);
        }
      }
      for (const day of eachDay(first, last)) {
        if (!isKnown(day)) continue;
        const began = measured && day === first && readings[0] && dayOf(new Date(readings[0].at)) === first;
        const state = partialDays.has(day) || began ? 'partial' : long.has(day) ? 'spread' : 'complete';
        store.insert('coverage', { account_id: accounts.get(provider), day, state, reason: partialDays.has(day) ? 'imported_partial' : began ? 'first_reading' : null, known_ms: state === 'partial' && day === last && measured ? Date.parse(good) - Date.parse(`${day}T00:00:00Z`) : null, checked_at: good });
      }
    }

    function balances(provider) {
      return list(legacy.costs.snapshots?.[provider]).filter((s) => isoOrNull(s?.at) && s.balance && s.balance.amount !== null && s.balance.amount !== undefined && !isAllowance(s)).sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
    }

    // 0.1.0 kept the credits left in an ElevenLabs plan as a balance and as an allowance. They are
    // the second: no money was paid in, and they start again.
    function isAllowance({ balance, quota, quotas }) {
      return [quota, ...list(quotas)].some((q) => q?.unit && q.unit === balance.unit);
    }

    function importReadings(provider, account) {
      let open = null;
      balances(provider).forEach((s, i) => {
        const unit = readUnit(s.balance.unit);
        let amount;
        try {
          if (!unit) throw new AmountError('Balance has no readable currency');
          amount = parseDetailed(s.balance.amount).amount;
        } catch (err) {
          reject(`snapshots.${provider}[${i}]`, err.message.toLowerCase());
          return;
        }
        const when = isoOrNull(s.at);
        if (open && open.unit === unit && open.amount === amount && Date.parse(when) - Date.parse(open.until) <= LONG_GAP_MS) {
          store.update('readings', open.id, { until: when });
          open.until = when;
        } else {
          open = { id: store.insert('readings', { account_id: account, unit, at: when, until: when, balance: amount, legacy: 1 }), unit, amount, until: when };
        }
      });
      const last = list(legacy.costs.snapshots?.[provider]).at(-1);
      const quotas = [last?.quota, ...list(last?.quotas)].filter((q) => Number.isFinite(q?.used) && Number.isFinite(q?.limit) && q.limit > 0)
        .map((q, i) => ({ id: String(q.period ?? i), label: String(q.label ?? `Per ${q.period ?? 'period'}`), used: q.used, limit: q.limit, unit: String(q.unit ?? ''), period: String(q.period ?? ''), resetsAt: isoOrNull(q.resetsAt) }));
      if (last) store.update('account_sync', account, { state: JSON.stringify({ quotas, resources: [], gaps: [], labels: Object.fromEntries(last.balance?.unit ? [[last.balance.unit, last.balance.label ?? 'Balance']] : []) }) }, 'account_id');
    }

    function importSettings() {
      const amount = (value, where) => {
        try {
          return parseDetailed(value).amount;
        } catch {
          reject(where, 'amount is not a number');
          return null;
        }
      };
      const alone = (provider, what) => {
        if (PROVIDERS.has(provider)) report.problems.push(`settings.json has ${what} for ${providerName(provider)}, but no ${providerName(provider)} account came with it. Enter it again when you connect one.`);
      };
      for (const [provider, value] of Object.entries(credits ?? {})) {
        const credit = amount(value, `settings.credits.${provider}`);
        if (credit === null || credit <= 0n) continue;
        if (!accounts.has(provider)) {
          alone(provider, `a monthly credit of ${formatAmount(credit, 'USD')}`);
          continue;
        }
        const id = store.insert('credits', { uid: store.newId('crd'), name: `${providerName(provider)} monthly credit`, scope: 'account', target: String(accounts.get(provider)), unit: 'USD', every: 1, period: 'month', anchor: '2000-01-01', note: 'From CostWire 0.1.0', created_at: at, updated_at: at });
        store.insert('credit_amounts', { credit_id: id, from_day: '2000-01-01', amount: credit });
      }
      for (const [provider, value] of Object.entries(thresholds ?? {})) {
        const low = value === null ? null : amount(value, `settings.thresholds.${provider}`);
        if (low === null || low < 0n) continue; // a level of 0 means: never warn
        if (accounts.has(provider)) store.update('accounts', accounts.get(provider), { low_balance: String(low) });
        else alone(provider, `a warning level of ${toDecimal(low)}`);
      }
    }

    // 0.1.0 dropped everything but a-z and 0-9 before comparing names. Groups it formed are kept
    // when the names really are the same, and taken apart (and listed) when they are not.
    function importProjects(all, unnamed) {
      const old = (name) => String(name ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
      const project = (name, origin) => {
        report.projects++;
        return store.insert('projects', { uid: store.newId('prj'), name: String(name).trim().slice(0, 120), origin, created_at: at, updated_at: at });
      };
      const assigned = new Set();
      const assign = (source, id) => {
        if (assigned.has(source.id)) return;
        assigned.add(source.id);
        store.insert('assignments', { source_id: source.id, project_id: id, origin: 'imported', created_at: at });
      };

      const byName = [];
      const listed = new Map(); // what projects.json lists, as 0.1.0 compared it → its project
      for (const [name, links] of Object.entries(legacy.projects ?? {})) {
        if (!String(name).trim()) continue;
        const id = project(name, 'imported');
        byName.push([name, id]);
        for (const [provider, refs] of Object.entries(links && typeof links === 'object' ? links : {})) {
          for (const ref of [].concat(refs)) {
            if (typeof ref !== 'string' || !ref.trim()) continue;
            store.run('INSERT INTO project_rules (project_id, provider, value) VALUES (?, ?, ?) ON CONFLICT DO NOTHING', id, provider, ref);
            if (old(ref)) listed.set(`${provider}\n${old(ref)}`, id);
            const candidates = all.filter((s) => s.provider === provider);
            const exact = candidates.filter((s) => s.ref === ref || matchKey(s.name) === matchKey(ref));
            const loose = exact.length || !old(ref) ? [] : candidates.filter((s) => old(s.name) === old(ref) || old(s.ref) === old(ref));
            for (const s of exact.length ? exact : loose.length === 1 ? loose : []) assign(s, id);
            if (!exact.length && loose.length > 1) report.separated.push({ names: loose.map((s) => s.name), why: `projects.json lists “${ref}” for ${name}, and 0.1.0 matched all of these` });
            if (!exact.length && !loose.length && ![...(unnamed.get(provider)?.names ?? [])].some((n) => old(n) === old(ref))) report.waiting.push({ project: name, provider, name: ref });
          }
        }
      }
      for (const [name, id] of byName) {
        for (const s of all) if (matchKey(s.name) === matchKey(name)) assign(s, id);
        if (old(name)) listed.set(`*\n${old(name)}`, id);
      }
      // What has no id is one source here: all of DeepSeek, or the default project of OpenAI. 0.1.0 had
      // names for it, and projects.json could list those.
      for (const [provider, { id, names }] of unnamed) {
        const to = new Set([...names].map((n) => (old(n) ? listed.get(`${provider}\n${old(n)}`) ?? listed.get(`*\n${old(n)}`) : null) ?? null));
        if (to.size === 1 && !to.has(null)) assign({ id }, [...to][0]);
        else if (to.size > 1) report.problems.push(`What ${providerName(provider)} charged without an id counts as one part of its bill now, so it was given to no project. projects.json split it by name: ${[...names].filter(Boolean).slice(0, 5).map((n) => `“${n}”`).join(', ')}.`);
      }

      const groups = Map.groupBy(all.filter((s) => !assigned.has(s.id) && !isGeneric(s.name, { ref: s.ref, providerName: providerName(s.provider) })), (s) => old(s.name));
      for (const group of groups.values()) {
        const same = Map.groupBy(group, (s) => looseKey(s.name) || s.name);
        if (same.size > 1) report.separated.push({ names: [...same.values()].map((l) => l[0].name), why: '0.1.0 showed these as one project' });
        for (const sources of same.values()) {
          if (sources.length < 2) continue; // gets its project from the normal rules, like any new source
          const id = project(commonSpelling(sources), 'imported');
          for (const s of sources) assign(s, id);
        }
      }
    }

    // Add everything up a second time, from the file and from the database.
    function check() {
      const wanted = new Map();
      const count = (provider, unit, amount) => wanted.set(`${provider}\n${unit}`, (wanted.get(`${provider}\n${unit}`) ?? 0n) + amount);
      for (const r of list(legacy.costs.rows)) if (accounts.has(r?.provider) && isDay(r.date)) tryCount(r, r.currency ?? 'USD');
      for (const r of list(legacy.costs.usage)) if (accounts.has(r?.provider) && isDay(r.date)) tryCount(r, r.metric === 'byok_usd' ? 'USD' : r.metric);
      function tryCount(r, unit) {
        try {
          if (readUnit(unit)) count(r.provider, readUnit(unit), parseDetailed(r.amount).amount);
        } catch {
          // Listed as rejected above.
        }
      }
      report.totals = [];
      for (const row of store.all(`SELECT a.provider, e.unit, ${sumSql('e.amount')} FROM entries e JOIN accounts a ON a.id = e.account_id WHERE e.import_id = ? GROUP BY a.provider, e.unit`, importId)) {
        const total = fromParts(row.whole, row.part);
        const key = `${row.provider}\n${row.unit}`;
        if (total !== wanted.get(key)) throw new Error(`The imported ${providerName(row.provider)} total is ${toDecimal(total)} ${row.unit}, but the file says ${toDecimal(wanted.get(key) ?? 0n)}. Nothing was imported.`);
        report.totals.push({ provider: row.provider, unit: row.unit, total: toDecimal(total) });
        wanted.delete(key);
      }
      for (const [key, amount] of wanted) if (amount !== 0n) throw new Error(`${key.replace('\n', ' ')} was not imported. Nothing was changed.`);
    }
  });
}

function isoOrNull(value) {
  const time = typeof value === 'string' ? Date.parse(value) : NaN;
  return Number.isFinite(time) ? new Date(time).toISOString() : null;
}

