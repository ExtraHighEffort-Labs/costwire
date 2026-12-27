import test from 'node:test';
import assert from 'node:assert/strict';
import { deflateSync } from 'node:zlib';
import { testApp } from '../helpers/app.mjs';
import { charge, plainly, withOrbit } from '../helpers/scenes.mjs';
import { createExpense } from '../../src/app/expenses.mjs';
import { addRate } from '../../src/app/fx.mjs';
import { updateSettings } from '../../src/app/settings.mjs';
import { compareInvoice, invoiceHistory, saveInvoice } from '../../src/app/invoices.mjs';
import { extractInvoice } from '../../src/app/invoice-pdf.mjs';

const invoice = { account: 'fixed', from: '2026-11-15', to: '2026-12-09', name: 'December', currency: 'USD', total: '12',
  text: 'day,item,kind,amount,currency\n2026-11-17,Domain,fixed,12,USD' };
function setup() {
  const app = testApp();
  createExpense(app, { name: 'Domain', amount: '12', currency: 'USD', startsOn: '2026-11-17' });
  return app;
}

test('one payment across a month boundary, then another copy and missing adjustments', () => {
  const app = setup();
  const r = plainly(compareInvoice(app, invoice));
  assert.deepEqual([r.invoice, r.recorded, r.difference, r.status], ['12', '12', '0', 'verified']);
  const wrong = { ...invoice, total: '24', text: invoice.text + '\n2026-11-17,Domain,fixed,12,USD' };
  const result = plainly(compareInvoice(app, wrong));
  assert.equal(result.status, 'unverified');
  assert.equal(result.difference, '12');
  assert.equal(result.lines[1].status, 'duplicate invoice');
  saveInvoice(app, invoice);
  assert.equal(invoiceHistory(app).history[0].verified, '12');
  assert.throws(() => saveInvoice(app, invoice), /already/);
  assert.throws(() => compareInvoice(app, { ...invoice, total: '' }));
  assert.throws(() => compareInvoice(app, { ...invoice, text: invoice.text.replace(',12,', ',,') }));
  app.close();
});

test('tax, credit, discount and refund remain separate, and offsetting differences cannot verify', () => {
  const app = setup();
  const lines = [{ day: '2026-11-17', item: 'Domain', kind: 'fixed', amount: '12', currency: 'USD' },
    ...['tax', 'credit', 'discount', 'refund'].map((kind, i) => ({ day: '2026-12-01', item: kind, kind, amount: ['6', '-1', '-2', '-3'][i], currency: 'USD' }))];
  const r = plainly(compareInvoice(app, { ...invoice, text: JSON.stringify(lines) }));
  assert.equal(r.difference, '0');
  assert.equal(r.status, 'unverified');
  assert.equal(r.lines.filter((l) => l.status === 'missing in CostWire').length, 4);
  const fx = compareInvoice(app, { ...invoice, currency: 'EUR', text: invoice.text.replace('USD', 'EUR') });
  assert.equal(fx.recorded, null);
  assert.equal(fx.difference, null);
  assert.equal(fx.status, 'unverified');
  app.close();
});

test('an account comparison uses the recorded provider lines and excludes fixed costs', async () => {
  const app = await withOrbit({ a: { name: 'Studio', entries: [charge('2026-12-03', null, '0.000000045')] } });
  const result = compareInvoice(app, { ...invoice, account: app.uids.a, from: '2026-12-03', to: '2026-12-03', total: '0.000000045',
    text: 'day,item,kind,amount,currency\n2026-12-03,model-x,usage,0.000000045,USD' });
  assert.equal(result.recorded, 45n);
  assert.equal(result.lines[0].status, 'matched');
  app.close();
});

test('an invoice conversion uses the stored service-day rate and flags a different amount', () => {
  const app = setup();
  addRate(app, { base: 'USD', quote: 'EUR', day: '2026-11-17', rate: '0.875' });
  updateSettings(app, { view: { rates: 'manual' } });
  const r = compareInvoice(app, { ...invoice, currency: 'EUR', text: invoice.text.replace('USD', 'EUR') });
  assert.equal(r.recorded, 10_500_000_000n);
  assert.equal(r.difference, 1_500_000_000n);
  assert.equal(r.lines[0].status, 'exchange rate or amount');
  app.close();
});

test('text and deflated PDF contents can be reviewed, scans and encrypted files fail explicitly', async () => {
  const content = 'BT (2026-11-17,Domain,fixed,12,USD) Tj ET';
  const compressed = deflateSync(content).toString('latin1');
  for (const [data, filter] of [[content, ''], [compressed, '/Filter /FlateDecode']]) {
    const bytes = Buffer.from(`%PDF-1.4\n1 0 obj\n<<${filter} /Length ${data.length}>>\nstream\n${data}\nendstream\nendobj\n%%EOF`, 'latin1');
    assert.match(await extractInvoice(bytes), /Domain,fixed,12,USD/);
  }
  for (const s of ['no', '%PDF-1.4 /Encrypt', '%PDF-1.7 /Image']) await assert.rejects(extractInvoice(Buffer.from(s)));
});
