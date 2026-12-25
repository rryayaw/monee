import test from 'node:test';
import assert from 'node:assert/strict';
import { startApi } from './helpers.js';

async function filled() {
  const api = await startApi();
  await api.post('/api/setup', { currency: 'USD', opening: '1000', openingDay: '2026-10-01', allowance: '1800' });
  for (const [kind, amount, day, title] of [
    ['purchase', '4.50', '2026-11-28', 'Coffee'],
    ['income', '350', '2026-11-27', 'Freelance'],
    ['purchase', '20', '2026-11-26', 'Bus'],
    ['purchase', '7', '2026-10-31', 'October'],
  ]) {
    await api.post('/api/entries', { kind, amount, day, title });
  }
  return api;
}

test('summary for a month includes totals, categories and the daily series', async () => {
  const api = await filled();
  try {
    const { json } = await api.get('/api/summary?day=2026-11-15');
    assert.deepEqual(json.summary.period, { start: '2026-11-01', end: '2026-11-30' });
    assert.equal(json.summary.spentMonth, 2450);
    assert.equal(json.summary.earnedMonth, 35000);
    assert.equal(json.byCategory.purchase[0].name, 'Other');
    assert.equal(json.dailySpend.length, 30);
    assert.equal((await api.get('/api/summary?day=nope')).status, 422);
  } finally {
    await api.close();
  }
});

test('the summary says when history starts, even before the starting balance', async () => {
  const api = await filled();
  try {
    const first = async () => (await api.get('/api/state')).json.summary.firstDay;
    assert.equal(await first(), '2026-10-01');
    const { json } = await api.post('/api/entries', { kind: 'purchase', amount: '5', title: 'Old', day: '2023-12-05' });
    assert.equal(json.summary.firstDay, '2023-12-05');
    await api.del(`/api/entries/${json.entry.id}`);
    assert.equal(await first(), '2026-10-01');
  } finally {
    await api.close();
  }
});

test('summary for a custom range gives totals and categories for exactly those days', async () => {
  const api = await filled();
  try {
    const { json } = await api.get('/api/summary?start=2026-10-31&end=2026-11-26');
    assert.deepEqual(json.summary.period, { start: '2026-10-31', end: '2026-11-26' });
    assert.equal(json.summary.spentMonth, 2700);
    assert.equal(json.summary.earnedMonth, 0); // Freelance on the 27th is outside the range
    assert.equal(json.summary.netMonth, -2700);
    assert.equal(json.byCategory.purchase[0].total, 2700);
    assert.equal((await api.get('/api/summary?start=2026-11-30&end=2026-11-01')).status, 422);
    assert.equal((await api.get('/api/summary?start=2026-11-01')).status, 422);
  } finally {
    await api.close();
  }
});

test('history pages through a range with filters', async () => {
  const api = await filled();
  try {
    const all = await api.get('/api/history?start=2026-11-01&end=2026-11-30');
    assert.deepEqual(all.json.entries.map((e) => e.title), ['Coffee', 'Freelance', 'Bus']);
    const income = await api.get('/api/history?start=2026-11-01&end=2026-11-30&type=income');
    assert.deepEqual(income.json.entries.map((e) => e.title), ['Freelance']);
    const page = await api.get('/api/history?start=2026-10-01&end=2026-11-30&limit=2&offset=2');
    assert.deepEqual(page.json.entries.map((e) => e.title), ['Bus', 'October']);
    assert.equal(page.json.hasMore, false);
    const search = await api.get('/api/history?start=2026-10-01&end=2026-11-30&q=bus');
    assert.equal(search.json.total, 1);
  } finally {
    await api.close();
  }
});
