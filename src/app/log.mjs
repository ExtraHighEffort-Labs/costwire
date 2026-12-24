// What is printed when something goes wrong. Keys are taken out first, whatever the text says:
// the ones in the environment by their value, and anything that looks like a key by its shape.

import { waysIn } from '../providers/contract.mjs';
import { PROVIDERS } from '../providers/index.mjs';
import { messageRedactor } from '../sync/http.mjs';

const SHAPES = [
  /\b(?:Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{8,}/g,
  /\b(?:sk|pk|rk|re|r8|hf|key|xai|tgo|dop|fc|gh[pousr]|github_pat|sbp|eyJ|AIza|AKIA|ASIA)[-_]?[A-Za-z0-9_.-]{12,}/g,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g,
];

/** The values of every variable a provider's key can be in. */
export function secretsIn(env) {
  const names = new Set([...PROVIDERS.values()].flatMap((p) => waysIn(p)).flatMap((way) => way.fields.filter((f) => f.secret !== false).flatMap((f) => [f.env, f.older])));
  return Object.entries(env).filter(([name]) => names.has(name.replace(/__.*$/, '')) || name === 'COSTWIRE_ACCESS_TOKEN').map(([, value]) => String(value ?? '').trim()).filter(Boolean);
}

export function hider(env = {}) {
  const hide = messageRedactor(secretsIn(env));
  return (text) => SHAPES.reduce((out, shape) => out.replace(shape, '[hidden]'), hide(text));
}

/** @returns {(problem: Error|string) => void} */
export function openLog({ env = {}, write = (line) => console.error(line), now = () => new Date() } = {}) {
  const hide = hider(env);
  return (problem) => write(`${now().toISOString().slice(0, 19).replace('T', ' ')} ${hide(problem instanceof Error ? problem.stack ?? problem.message : problem)}`);
}
