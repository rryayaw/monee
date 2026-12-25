import { h } from '../ui/dom.js';
import { store } from '../store.js';
import { ledgerCurrency, load, forget } from './common.js';
import { money } from '../format.js';
import { shiftMonth, monthCalendar } from '../ui/calendar.js';
import { flipPage, flipping } from '../ui/page-curl.js';
import { rollingNumber } from '../ui/rolling.js';
import { button } from '../ui/controls.js';
import { toast } from '../ui/toast.js';

// What the History and Recurring calendars share: the month on screen, its
// data, and turning the page. Each calendar has its own, so each remembers
// its own month.

// A new number whenever the recurring items are replaced: they can change
// without any entry changing.
const stamps = new WeakMap();
let lastStamp = 0;
function stampOf(value) {
  if (!value) return 0;
  if (!stamps.has(value)) stamps.set(value, ++lastStamp);
  return stamps.get(value);
}
const version = () => [store.data.entriesVersion ?? 0, stampOf(store.data.recurring), store.data.today].join(':');

export const redraw = () => store.setUi({});
export const loadVersion = (slot, fetcher) => load(slot, version(), fetcher);

// `loaders` returns what a month needs: { name: fetcher }. `data` is the calendar's own.
export function makeMonthView({ id, loaders }) {
  const blank = () => ({ month: null, day: null, showAll: false });
  let state = blank();
  // While a page is turning, the total and the list keep showing the old month.
  let held = null;
  let waiting = false;

  const monthOf = (s) => s.month ?? store.data.today.slice(0, 7);
  const slotName = (name, month) => `${id}:${name}:${month}`;
  const loadAll = (month) =>
    Object.entries(loaders(month)).map(([name, fetcher]) => {
      const slot = slotName(name, month);
      return { slot, entry: loadVersion(slot, fetcher) };
    });

  async function go(dir) {
    if (flipping() || waiting) return;
    const from = monthOf(state);
    const month = shiftMonth(from, dir);
    const slots = loadAll(month);
    waiting = true;
    await Promise.all(slots.map(({ entry }) => entry.done));
    waiting = false;
    const failed = slots.filter(({ entry }) => entry.error);
    if (failed.length) {
      for (const { slot } of failed) forget(slot);
      toast(failed[0].entry.error.message);
      return;
    }
    // Something else happened meanwhile: another tab, a lock, a new month.
    if (!store.data || store.ui.tab !== 'history' || monthOf(state) !== from || !document.querySelector(`[data-calendar="${id}"]`)) return;
    flipPage({
      dir,
      commit: () => {
        held = state;
        state = { ...blank(), month };
        redraw();
      },
      onHalf: () => {
        held = null;
        redraw();
      },
    });
  }

  return {
    go,
    reset() {
      state = blank();
      held = null;
    },
    set(patch) {
      if (flipping()) return;
      Object.assign(state, patch);
      redraw();
    },
    // The month on the page, and what the total and the list show.
    get month() {
      return monthOf(state);
    },
    get around() {
      const s = held ?? state;
      return { ...s, month: monthOf(s) };
    },
    // { name: { value, loading, error } } for a month
    load(month) {
      const entries = loadAll(month).map(({ entry }) => entry);
      return Object.fromEntries(Object.keys(loaders(month)).map((name, i) => [name, entries[i]]));
    },

    calendar(data, cells) {
      return h(
        'div',
        { dataset: { calendar: id } },
        monthCalendar({
          month: monthOf(state),
          first: data?.first,
          last: data?.last,
          today: store.data.today,
          cells,
          selected: state.day,
          onSelect: (day) => this.set({ day: state.day === day ? null : day, showAll: false }),
          onGo: go,
        }),
      );
    },

    failed(month, entries) {
      const error = Object.values(entries).find((e) => e.error && !e.value)?.error;
      if (!error) return null;
      return h(
        'div',
        { class: 'empty' },
        h('strong', null, 'Couldn’t load this month'),
        error.message,
        button({
          label: 'Try again',
          kind: 'text',
          onClick: () => {
            for (const name of Object.keys(loaders(month))) forget(slotName(name, month));
            redraw();
          },
        }),
      );
    },
  };
}

// The big number over a calendar, with a line that says what it is.
export function monthTotal(amount, caption) {
  const currency = ledgerCurrency();
  const { numberFormat } = store.data.settings;
  const suffix = numberFormat === 'suffix';
  const symbol = h('span', { class: 'big-symbol' }, currency.symbol);
  return h(
    'div',
    { class: 'big' },
    h('p', { class: 'big-value' }, !suffix && symbol, rollingNumber(money(amount, currency, numberFormat, { symbol: false })), suffix && symbol),
    h('p', { class: 't-small muted cal-caption', 'aria-live': 'polite' }, caption),
  );
}
