import test from 'node:test';
import assert from 'node:assert/strict';
import { startApi } from './helpers.js';

test('the calendar endpoints return a month of history and of recurring dates', async () => {
  const api = await startApi();
  try {
    await api.post('/api/setup', { currency: 'USD', opening: '1000', openingDay: '2026-02-01' });
    await api.post('/api/entries', { kind: 'purchase', amount: '4.50', day: '2026-02-10', title: 'Coffee' });
    const { json: added } = await api.post('/api/recurring', {
      kind: 'purchase', title: 'Rent', amount: '900', cadence: 'yearly', nextDay: '2026-02-01',
    });
    await api.post(`/api/recurring/${added.item.id}/confirm`);

    const history = await api.get('/api/calendar/history?month=2026-02');
    assert.equal(history.status, 200);
    assert.equal(history.json.spent, 450);
    assert.deepEqual(Object.keys(history.json.days), ['2026-02-10']);

    const recurring = await api.get('/api/calendar/recurring?month=2026-02');
    assert.deepEqual(recurring.json.items.map((i) => [i.title, i.status]), [['Rent', 'confirmed']]);

    const range = '/api/history?start=2026-02-01&end=2026-02-28';
    assert.equal((await api.get(range)).json.total, 2);
    assert.equal((await api.get(`${range}&hideRecurring=1`)).json.total, 1);

    for (const path of ['history', 'recurring']) {
      const bad = await api.get(`/api/calendar/${path}?month=2026-99`);
      assert.equal(bad.status, 422);
      assert.ok(bad.json.error.fields.month);
    }
  } finally {
    await api.close();
  }
});

test('the calendar endpoints stay locked behind the app password', async () => {
  const api = await startApi();
  try {
    await api.post('/api/setup', { currency: 'USD', opening: '1000' });
    await api.ledger.lock.setPassword('correct horse battery');
    assert.equal((await api.get('/api/calendar/history')).status, 401);
    assert.equal((await api.get('/api/calendar/recurring')).status, 401);
  } finally {
    await api.close();
  }
});
