import test from 'node:test';
import assert from 'node:assert/strict';
import { startApi } from './helpers.js';

test('recurring items: add, confirm, skip, pause, resume, edit and delete', async () => {
  const api = await startApi();
  try {
    await api.post('/api/setup', { currency: 'USD', opening: '1000' });
    const added = await api.post('/api/recurring', {
      kind: 'purchase', title: 'Rent', amount: '900', cadence: 'monthly', nextDay: '2026-11-01',
    });
    assert.equal(added.status, 200);
    const id = added.json.item.id;
    assert.equal(added.json.recurring.length, 1);

    const confirmed = await api.post(`/api/recurring/${id}/confirm`);
    assert.equal(confirmed.json.entry.amount, -90000);
    assert.equal(confirmed.json.item.nextDay, '2026-12-01');
    assert.equal(confirmed.json.summary.balance, 100000 - 90000);

    const changed = await api.post(`/api/recurring/${id}/confirm`, { amount: '880.50', day: '2026-12-02' });
    assert.equal(changed.json.entry.amount, -88050);
    assert.equal(changed.json.entry.day, '2026-12-02');
    assert.equal(changed.json.item.amount, 90000);
    await api.del(`/api/entries/${changed.json.entry.id}`);
    await api.patch(`/api/recurring/${id}`, { ...changed.json.item, amount: '900', nextDay: '2026-12-01' });
    assert.ok((await api.post(`/api/recurring/${id}/confirm`, { amount: '-1' })).json.error.fields.amount);

    const kept = await api.patch(`/api/recurring/${id}`, { ...changed.json.item, amount: '900', nextDay: '2026-12-01', outsideAllowance: true });
    assert.equal(kept.json.item.outsideAllowance, true);
    assert.equal(kept.json.summary.balance, (await api.get('/api/state')).json.summary.balance, 'an edit returns the numbers too');
    assert.equal((await api.patch(`/api/recurring/${id}`, { ...changed.json.item, amount: '900', outsideAllowance: 1 })).status, 422);

    assert.equal((await api.post(`/api/recurring/${id}/skip`)).json.item.nextDay, '2027-01-01');
    assert.equal((await api.post(`/api/recurring/${id}/pause`)).json.item.active, false);
    assert.equal((await api.post(`/api/recurring/${id}/confirm`)).status, 422);
    assert.equal((await api.post(`/api/recurring/${id}/resume`)).json.item.active, true);

    const edited = await api.patch(`/api/recurring/${id}`, {
      kind: 'purchase', title: 'Rent', amount: '950', cadence: 'quarterly', nextDay: '2027-01-01', note: 'new lease',
    });
    assert.equal(edited.json.item.cadence, 'quarterly');
    assert.equal(edited.json.item.note, 'new lease');

    const removed = await api.del(`/api/recurring/${id}`);
    assert.deepEqual(removed.json.recurring, []);
  } finally {
    await api.close();
  }
});
