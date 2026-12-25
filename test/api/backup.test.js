import test from 'node:test';
import assert from 'node:assert/strict';
import { startApi } from './helpers.js';

test('backup downloads, restores elsewhere, and CSV exports', async () => {
  const a = await startApi();
  const b = await startApi();
  try {
    await a.post('/api/setup', { currency: 'USD', opening: '1000' });
    const { json: state } = await a.get('/api/state');
    await a.post('/api/entries', { kind: 'purchase', amount: '4.50', title: 'Coffee', day: state.today });

    const backup = await a.get('/api/backup');
    assert.equal(backup.status, 200);
    assert.match(backup.headers.get('content-disposition'), /attachment; filename="monee-backup-\d{4}-\d{2}-\d{2}\.json"/);
    assert.equal(backup.json.version, 2);

    const csv = await a.get('/api/export.csv');
    assert.match(csv.headers.get('content-type'), /text\/csv/);
    assert.match(csv.text, /Coffee/);
    const { today } = state;
    const some = await a.get(`/api/export.csv?start=${today}&end=${today}&type=income`);
    assert.match(some.headers.get('content-disposition'), new RegExp(`monee-entries-${today}-to-${today}\\.csv`));
    assert.doesNotMatch(some.text, /Coffee/);
    assert.equal((await a.get('/api/export.csv?type=income')).status, 422, 'filters need dates');
    assert.equal((await a.get('/api/export.csv?start=x&end=y')).status, 422);

    assert.equal((await b.get('/api/backup')).status, 404);
    const restored = await b.post('/api/restore', { json: backup.text });
    assert.equal(restored.status, 200);
    assert.equal(restored.json.restored.entries, 1);
    assert.equal(restored.json.state.summary.balance, 100000 - 450);

    const bad = await b.post('/api/restore', { json: '{"format":"x"}' });
    assert.equal(bad.status, 422);
  } finally {
    await a.close();
    await b.close();
  }
});

test('delete all needs the word DELETE, then starts fresh', async () => {
  const api = await startApi();
  try {
    await api.post('/api/setup', { currency: 'USD', opening: '1000' });
    await api.post('/api/categories', { kind: 'purchase', name: 'Pets' });
    assert.equal((await api.post('/api/delete-all', {})).status, 422);
    const res = await api.post('/api/delete-all', { confirm: 'DELETE' });
    assert.equal(res.json.ready, false);
    await api.post('/api/setup', { currency: 'EUR', opening: '0' });
    const { json } = await api.get('/api/categories');
    assert.ok(!json.categories.purchase.some((c) => c.name === 'Pets'), 'categories are back to defaults');
  } finally {
    await api.close();
  }
});

test('a backup of a very large ledger can be restored', async () => {
  const api = await startApi();
  try {
    await api.post('/api/setup', { currency: 'USD', opening: '1000' });
    const { json: state } = await api.get('/api/state');
    await api.post('/api/entries', { kind: 'purchase', amount: '4.50', title: 'Coffee', day: state.today });
    const backup = (await api.get('/api/backup')).json;
    const [entry] = backup.entries;
    backup.entries = Array.from({ length: 60000 }, (_, i) => ({ ...entry, id: i + 1, note: 'A longer "quoted" note' }));
    const text = `${JSON.stringify(backup, null, 2)}\n`;
    assert.ok(text.length > 12 * 1048576);
    const restored = await api.post('/api/restore', { json: text });
    assert.equal(restored.status, 200);
    assert.equal(restored.json.restored.entries, 60000);
    assert.equal((await api.get('/api/backup')).json.entries.length, 60000);

    backup.entries = Array.from({ length: 200001 }, (_, i) => ({ id: i + 1 }));
    assert.match((await api.post('/api/restore', { json: JSON.stringify(backup) })).json.error.fields.backup, /more than 200000/);
  } finally {
    await api.close();
  }
});

test('daily copies are listed, restored by day, and removed by delete all', async () => {
  const api = await startApi();
  try {
    await api.post('/api/setup', { currency: 'USD', opening: '1000' });
    api.ledger.copies.save('2026-02-01');
    const { json: state } = await api.get('/api/state');
    assert.deepEqual(state.copies, { days: ['2026-02-01'], failed: false });
    await api.post('/api/entries', { kind: 'purchase', amount: '4.50', title: 'Coffee', day: state.today });

    assert.equal((await api.post('/api/copies/restore', { day: '2026-02-02' })).status, 422);
    assert.equal((await api.post('/api/copies/restore', {})).status, 422);
    const { status, json } = await api.post('/api/copies/restore', { day: '2026-02-01' });
    assert.equal(status, 200);
    assert.equal(json.restored.entries, 0);
    assert.equal(json.state.summary.balance, 100000);

    await api.post('/api/delete-all', { confirm: 'DELETE' });
    assert.deepEqual(api.ledger.copies.status().days, []);
  } finally {
    await api.close();
  }
});
