import test from 'node:test';
import assert from 'node:assert/strict';
import { startApi } from './helpers.js';

test('rates are saved by hand and dated today', async () => {
  const api = await startApi();
  try {
    await api.post('/api/setup', { currency: 'USD', opening: '100' });
    const { json: state } = await api.get('/api/state');
    const saved = await api.put('/api/rates', { rates: [{ code: 'EUR', perUnit: '0.92' }] });
    assert.equal(saved.json.rates.updatedAt, state.today);
    const shown = await api.put('/api/rates/show', { code: 'EUR' });
    assert.equal(shown.json.rates.showConverted, 'EUR');
    assert.equal((await api.put('/api/rates', { rates: [{ code: 'USD', perUnit: '1' }] })).status, 422);
  } finally {
    await api.close();
  }
});

test('changing the ledger currency converts and returns the new state', async () => {
  const api = await startApi();
  try {
    await api.post('/api/setup', { currency: 'USD', opening: '100' });
    const res = await api.post('/api/account/currency', { currency: 'GBP', rate: '0.79' });
    assert.equal(res.status, 200);
    assert.equal(res.json.account.currency, 'GBP');
    assert.equal(res.json.summary.balance, 7900);
  } finally {
    await api.close();
  }
});
