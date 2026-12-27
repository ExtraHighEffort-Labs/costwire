// Read-only financial views. Simulation doesn't need an existing database.
import { readFileSync, statSync } from 'node:fs';
import { UserError } from '../app/errors.mjs';
import { toJson } from '../app/json.mjs';
import { plan, scenario } from '../app/planning.mjs';
import { calendar } from '../app/calendar.mjs';
import { brief } from '../app/brief.mjs';
import { compareInvoice, invoiceHistory } from '../app/invoices.mjs';

export async function finance({ open, io, values, positionals: [view = 'planning'] }) {
  if (view === 'simulate') {
    if (!values.input || statSync(values.input).size > 65536) throw new UserError('Use --input with a small JSON file.');
    let data;
    try { data = JSON.parse(readFileSync(values.input, 'utf8')); }
    catch { throw new UserError('Check the JSON file.'); }
    io.print(toJson(scenario(data), 2));
    return 0;
  }
  const app = open();
  try {
    if (view === 'reconcile') {
      if (!values.input || statSync(values.input).size > 2_000_000) throw new UserError('Use --input with a JSON statement.');
      let data;
      try { data = JSON.parse(readFileSync(values.input, 'utf8')); }
      catch { throw new UserError('Check the JSON file.'); }
      io.print(toJson(compareInvoice(app, data), 2));
      return 0;
    }
    const views = { __proto__: null, planning: plan, calendar, brief, invoices: invoiceHistory };
    if (!views[view]) throw new UserError('Choose planning, calendar, brief, invoices, reconcile or simulate.');
    if (values.project && view !== 'planning') throw new UserError('Only planning can filter by project.');
    io.print(toJson(views[view](app, values), 2));
    return 0;
  } finally { await app.close(); }
}
