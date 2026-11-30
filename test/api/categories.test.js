import test from 'node:test';
import assert from 'node:assert/strict';
import { startApi } from './helpers.js';

test('categories: add, rename, reorder and remove', async () => {
  const api = await startApi();
  try {
    await api.post('/api/setup', { currency: 'USD', opening: '0' });
    const added = await api.post('/api/categories', { kind: 'purchase', name: 'Pets' });
    assert.equal(added.status, 200);
    const pets = added.json.category;
    assert.equal(added.json.categories.purchase.at(-2).name, 'Pets');

    const renamed = await api.patch(`/api/categories/${pets.id}`, { name: 'Pet care' });
    assert.equal(renamed.json.category.name, 'Pet care');

    const ids = renamed.json.categories.income.filter((c) => !c.isOther).map((c) => c.id).reverse();
    const ordered = await api.put('/api/categories/order', { kind: 'income', ids });
    assert.deepEqual(ordered.json.categories.income.slice(0, -1).map((c) => c.id), ids);

    const { json: state } = await api.get('/api/state');
    await api.post('/api/entries', { kind: 'purchase', amount: '9', categoryId: pets.id, day: state.today });
    const removed = await api.del(`/api/categories/${pets.id}`);
    assert.equal(removed.json.movedEntries, 1);
    assert.ok(!removed.json.categories.purchase.some((c) => c.id === pets.id));

    const dupe = await api.post('/api/categories', { kind: 'purchase', name: 'groceries' });
    assert.equal(dupe.status, 422);
  } finally {
    await api.close();
  }
});
