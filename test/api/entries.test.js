import test from 'node:test';
import assert from 'node:assert/strict';
import { startApi } from './helpers.js';

async function ready() {
  const api = await startApi();
  await api.post('/api/setup', { currency: 'USD', opening: '100' });
  return api;
}

test('log, edit, delete and undo an entry, with the balance kept current', async () => {
  const api = await ready();
  try {
    const { json: state } = await api.get('/api/state');
    const food = state.categories.purchase.find((c) => c.name === 'Food & drink');

    const added = await api.post('/api/entries', {
      kind: 'purchase', amount: '4.50', title: 'Coffee', categoryId: food.id, day: state.today, time: '09:40',
    });
    assert.equal(added.status, 200);
    assert.equal(added.json.entry.categoryName, 'Food & drink');
    assert.equal(added.json.summary.balance, 10000 - 450);
    const id = added.json.entry.id;

    const got = await api.get(`/api/entries/${id}`);
    assert.equal(got.json.entry.title, 'Coffee');

    const edited = await api.patch(`/api/entries/${id}`, {
      kind: 'purchase', amount: '5', title: 'Coffee', categoryId: food.id, day: state.today,
    });
    assert.equal(edited.json.summary.balance, 10000 - 500);

    const deleted = await api.del(`/api/entries/${id}`);
    assert.equal(deleted.json.summary.balance, 10000);
    assert.equal((await api.get(`/api/entries/${id}`)).status, 404);

    const restored = await api.post(`/api/entries/${id}/restore`);
    assert.equal(restored.json.summary.balance, 10000 - 500);
  } finally {
    await api.close();
  }
});

test('invalid entries come back as 422 with field messages', async () => {
  const api = await ready();
  try {
    const res = await api.post('/api/entries', { kind: 'purchase', amount: 'abc', day: 'later' });
    assert.equal(res.status, 422);
    assert.deepEqual(Object.keys(res.json.error.fields).sort(), ['amount', 'day']);
    assert.equal((await api.del('/api/entries/999')).status, 422);
    assert.equal((await api.request('PUT', '/api/entries/1', {})).status, 405);
  } finally {
    await api.close();
  }
});
