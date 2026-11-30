import test from 'node:test';
import assert from 'node:assert/strict';
import { startApi } from './helpers.js';

test('setup creates the ledger with its format and optional allowance', async () => {
  const api = await startApi();
  try {
    const res = await api.post('/api/setup', {
      currency: 'EUR',
      opening: '1500',
      numberFormat: 'eu',
      allowance: '1800',
      allowanceStartDay: 15,
    });
    assert.equal(res.status, 200);
    assert.equal(res.json.ready, true);
    assert.equal(res.json.account.currency, 'EUR');
    assert.equal(res.json.settings.numberFormat, 'eu');
    assert.equal(res.json.settings.allowance, 180000);
    assert.equal(res.json.settings.allowanceStartDay, 15);

    const again = await api.post('/api/setup', { currency: 'USD', opening: '1' });
    assert.equal(again.status, 422);
    assert.match(again.json.error.message, /already set up/);
  } finally {
    await api.close();
  }
});

test('skipping the allowance leaves it off', async () => {
  const api = await startApi();
  try {
    const res = await api.post('/api/setup', { currency: 'USD', opening: '0' });
    assert.equal(res.json.settings.allowance, null);
    assert.equal(res.json.settings.numberFormat, 'us');
  } finally {
    await api.close();
  }
});

test('a bad allowance fails the whole setup and saves nothing', async () => {
  const api = await startApi();
  try {
    const res = await api.post('/api/setup', { currency: 'USD', opening: '10', allowance: 'lots' });
    assert.equal(res.status, 422);
    assert.ok(res.json.error.fields.allowance);
    assert.equal((await api.get('/api/state')).json.ready, false);
  } finally {
    await api.close();
  }
});
