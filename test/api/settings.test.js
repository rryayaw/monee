import test from 'node:test';
import assert from 'node:assert/strict';
import { startApi } from './helpers.js';

test('settings change only the keys sent', async () => {
  const api = await startApi();
  try {
    await api.post('/api/setup', { currency: 'USD', opening: '100' });
    const res = await api.patch('/api/settings', { bigNumber: 'net_month', allowance: '1800' });
    assert.equal(res.status, 200);
    assert.equal(res.json.settings.bigNumber, 'net_month');
    assert.equal(res.json.settings.numberFormat, 'us', 'untouched');
    assert.equal(res.json.summary.allowance.amount, 180000);
    assert.equal((await api.patch('/api/settings', { startExpanded: 'yes' })).status, 422);
    assert.equal(res.json.settings.hideBalance, true, 'Home numbers start hidden');
    assert.equal((await api.patch('/api/settings', { hideBalance: false })).json.settings.hideBalance, false);
    assert.equal((await api.patch('/api/settings', { hideBalance: 'off' })).status, 422);
  } finally {
    await api.close();
  }
});

test('the starting balance and its date can be changed', async () => {
  const api = await startApi();
  try {
    await api.post('/api/setup', { currency: 'USD', opening: '100', openingDay: '2026-11-01' });
    const res = await api.put('/api/account/opening', { opening: '1500', openingDay: '2026-10-15' });
    assert.deepEqual(res.json.account, { currency: 'USD', opening: 150000, openingDay: '2026-10-15' });
    assert.equal(res.json.summary.balance, 150000);
  } finally {
    await api.close();
  }
});
