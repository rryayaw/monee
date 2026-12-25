import test from 'node:test';
import assert from 'node:assert/strict';
import { startApi } from './helpers.js';

test('before setup, state says not ready and lists currencies', async () => {
  const api = await startApi();
  try {
    const { status, json } = await api.get('/api/state');
    assert.equal(status, 200);
    assert.equal(json.ready, false);
    assert.ok(json.currencies.some((c) => c.code === 'USD'));
    assert.match(json.version, /^\d+\.\d+\.\d+/);
    assert.match(json.today, /^\d{4}-\d{2}-\d{2}$/);
  } finally {
    await api.close();
  }
});

test('after setup, state has the account, settings, categories, rates, recurring and summary', async () => {
  const api = await startApi();
  try {
    api.ledger.account.setup({ currency: 'USD', opening: '1500' });
    const { json } = await api.get('/api/state');
    assert.equal(json.ready, true);
    assert.equal(json.account.currency, 'USD');
    assert.equal(json.settings.bigNumber, 'balance');
    assert.equal(json.categories.purchase.at(-1).name, 'Other');
    assert.deepEqual(json.rates.rates, []);
    assert.deepEqual(json.recurring, []);
    assert.equal(json.summary.balance, 150000);
  } finally {
    await api.close();
  }
});
