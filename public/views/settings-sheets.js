import { h } from '../ui/dom.js';
import { button, field, chips } from '../ui/controls.js';
import { amountField } from '../ui/amount.js';
import { openSheet } from '../ui/sheet.js';
import { toast } from '../ui/toast.js';
import { store } from '../store.js';
import { api } from '../api.js';
import { dayMonth } from '../format.js';
import { ROWS, row, saveSetting } from './settings.js';
import { METRICS, metricValue } from './home.js';
import { fmt, ledgerCurrency, amountInputText, amountForApi } from './common.js';

const register = (group, order, render) => {
  render.order = order;
  ROWS[group].push(render);
};

// Big number shows: pick what Home leads with, with today's figure for each.
const BIG_NUMBER_HELP = {
  balance: 'What you have right now, starting balance included.',
  allowance_left: 'Monthly allowance minus what you’ve spent this month.',
  spent_month: 'Every purchase this month.',
  earned_month: 'Every income this month.',
  net_month: 'Earned minus spent this month.',
  net_total: 'Earned minus spent since you started Monee.',
};

function openBigNumberSheet() {
  let choice = store.data.settings.bigNumber;
  const sheet = openSheet({
    title: 'Big number shows',
    subtitle: 'Pick the one value Home leads with. Today’s figures shown for each.',
    render: () => {
      const s = store.data.summary;
      return [
        h(
          'div',
          { class: 'radio-list', role: 'radiogroup', 'aria-label': 'Big number shows' },
          METRICS.map((m) => {
            const v = metricValue(m.id, s);
            const signed = m.id === 'net_month' || m.id === 'net_total';
            return h(
              'label',
              { class: 'radio-row' },
              h('input', {
                type: 'radio',
                name: 'big-number',
                value: m.id,
                checked: m.id === choice,
                onchange: () => {
                  choice = m.id;
                },
              }),
              h(
                'span',
                { class: 'setting-text' },
                h('span', { class: 't-label' }, m.label, m.id === store.data.settings.bigNumber && h('span', { class: 'muted' }, ' · Default')),
                h('span', { class: 't-small muted' }, BIG_NUMBER_HELP[m.id]),
              ),
              h(
                'span',
                { class: ['radio-value', (m.id === 'earned_month' || (signed && v > 0)) && 'money-in'] },
                v === null ? 'off' : fmt(v, { signed: signed && v !== 0 }),
              ),
            );
          }),
        ),
        h('p', { class: 'note-box' }, 'Tap the big number on Home to peek at another one. Home always comes back to your default.'),
        h(
          'div',
          { class: 'sheet-footer' },
          button({ label: 'Cancel', onClick: () => sheet.close() }),
          button({
            label: 'Save',
            kind: 'primary',
            onClick: async () => {
              await saveSetting({ bigNumber: choice }, `Home now leads with ${METRICS.find((m) => m.id === choice).label}`);
              sheet.close();
            },
          }),
        ),
      ];
    },
  });
}

register('home', 10, () =>
  row({
    label: 'Big number shows',
    description: 'The value Home leads with.',
    value: METRICS.find((m) => m.id === store.data.settings.bigNumber)?.label,
    open: openBigNumberSheet,
    key: 'set-big-number',
  }),
);

// Starting balance: what you had when you started, and the date it was true.
function openOpeningSheet() {
  const { account } = store.data;
  const draft = { opening: amountInputText(account.opening), openingDay: account.openingDay ?? store.data.today };
  let errors = {};
  const { symbol, digits } = ledgerCurrency();
  const sheet = openSheet({
    title: 'Starting balance',
    subtitle: 'Money you already had when you started Monee.',
    render: () => {
      const s = store.data.summary;
      const sinceStart = s.netTotal;
      return [
        amountField({
          id: 'ob-amount',
          value: draft.opening,
          symbol,
          digits,
          error: errors.opening,
          onInput: (v) => {
            draft.opening = v;
          },
        }),
        field({
          id: 'ob-day',
          label: 'As of',
          type: 'date',
          value: draft.openingDay,
          max: store.data.today,
          error: errors.openingDay,
          onInput: (v) => {
            draft.openingDay = v;
          },
        }),
        h(
          'div',
          { class: 'note-box preview' },
          h('strong', null, `Balance now  ${fmt(s.balance)}`),
          h('span', null, `= ${fmt(account.opening)} starting ${sinceStart < 0 ? '−' : '+'} ${fmt(Math.abs(sinceStart))} earned minus spent since then`),
        ),
        h(
          'p',
          { class: 't-small muted' },
          'Changing this only moves your balance. It’s never counted as income, so monthly totals and history stay the same.',
        ),
        h(
          'div',
          { class: 'sheet-footer' },
          button({ label: 'Cancel', onClick: () => sheet.close() }),
          button({
            label: 'Save',
            kind: 'primary',
            onClick: async () => {
              try {
                const res = await api.setOpening({ opening: amountForApi(draft.opening), openingDay: draft.openingDay });
                store.patch({ account: res.account, summary: res.summary });
                sheet.close();
                toast(`Starting balance is now ${fmt(res.account.opening)}`);
              } catch (err) {
                errors = err.fields ?? {};
                if (!Object.keys(errors).length) toast(err.message);
                sheet.update();
              }
            },
          }),
        ),
      ];
    },
  });
}

register('ledger', 20, () =>
  row({
    label: 'Starting balance',
    description: store.data.account.openingDay
      ? `What you had on ${dayMonth(store.data.account.openingDay)}. Not counted as income.`
      : 'What you had when you started. Not counted as income.',
    value: fmt(store.data.account.opening),
    open: openOpeningSheet,
    key: 'set-opening',
  }),
);

// Monthly allowance: a plan, not money. It never changes the balance.
function openAllowanceSheet() {
  const { settings } = store.data;
  const draft = {
    amount: settings.allowance ? amountInputText(settings.allowance) : '',
    startDay: settings.allowanceStartDay ?? 1,
    rollover: Boolean(settings.allowanceRollover),
  };
  let errors = {};
  const { symbol, digits } = ledgerCurrency();
  const dayOptions = [
    { value: 1, label: 'The 1st' },
    { value: 15, label: 'The 15th' },
  ];
  let otherDay = draft.startDay !== 1 && draft.startDay !== 15;

  const save = async (patch, message) => {
    try {
      const res = await api.updateSettings(patch);
      store.patch({ settings: res.settings, summary: res.summary });
      sheet.close();
      toast(message);
    } catch (err) {
      errors = err.fields ?? {};
      if (!Object.keys(errors).length) toast(err.message);
      sheet.update();
    }
  };

  const sheet = openSheet({
    title: 'Monthly allowance',
    subtitle: 'How much you plan to spend each month.',
    render: () => {
      const a = store.data.summary.allowance;
      return [
        amountField({
          id: 'al-amount',
          value: draft.amount,
          symbol,
          digits,
          error: errors.allowance,
          onInput: (v) => {
            draft.amount = v;
          },
        }),
        h(
          'div',
          { class: 'category-field' },
          h('span', { class: 'field-label' }, 'Month starts on'),
          chips({
            name: 'al-start',
            label: 'Month starts on',
            options: [...dayOptions, { value: 'other', label: otherDay ? `The ${ordinal(draft.startDay)}` : 'Another day…' }],
            value: otherDay ? 'other' : draft.startDay,
            onChange: (v) => {
              otherDay = v === 'other';
              if (!otherDay) draft.startDay = v;
              sheet.update();
            },
          }),
          otherDay &&
            h(
              'label',
              { class: 'inline-select' },
              h('span', { class: 't-small muted' }, 'Day of the month'),
              h(
                'select',
                {
                  id: 'al-day',
                  class: 'metric-select small',
                  onchange: (e) => {
                    draft.startDay = Number(e.target.value);
                    sheet.update();
                  },
                },
                Array.from({ length: 28 }, (_, i) => h('option', { value: String(i + 1), selected: i + 1 === draft.startDay }, ordinal(i + 1))),
              ),
            ),
          h('p', { class: 't-caption muted' }, 'Payday works well here. Days 29–31 aren’t offered so every month has one.'),
        ),
        h(
          'div',
          { class: 'category-field' },
          h('span', { class: 'field-label' }, 'Unused allowance'),
          chips({
            name: 'al-roll',
            label: 'Unused allowance',
            options: [
              { value: false, label: 'Starts fresh each month' },
              { value: true, label: 'Rolls over' },
            ],
            value: draft.rollover,
            onChange: (v) => {
              draft.rollover = v;
              sheet.update();
            },
          }),
        ),
        a &&
          h(
            'div',
            { class: 'note-box preview' },
            h('strong', null, `This month: ${fmt(a.left)} left of ${fmt(a.amount + a.carried)}`),
            h(
              'span',
              null,
              a.left > 0
                ? `About ${fmt(a.perDayLeft)} a day for the ${a.daysLeft} ${a.daysLeft === 1 ? 'day' : 'days'} left · usual daily pace ${fmt(a.dailyPace)}`
                : `Over by ${fmt(-a.left)} · usual daily pace ${fmt(a.dailyPace)}`,
            ),
          ),
        h('p', { class: 't-small muted' }, 'The allowance is a plan, not money. It never changes your balance.'),
        h(
          'div',
          { class: 'sheet-footer' },
          store.data.settings.allowance &&
            button({
              label: 'Turn off',
              kind: 'text',
              class: 'push',
              onClick: () => save({ allowance: null }, 'Allowance turned off'),
            }),
          button({ label: 'Cancel', onClick: () => sheet.close() }),
          button({
            label: 'Save',
            kind: 'primary',
            onClick: () =>
              save(
                { allowance: amountForApi(draft.amount), allowanceStartDay: draft.startDay, allowanceRollover: draft.rollover },
                'Allowance saved',
              ),
          }),
        ),
      ];
    },
  });
}

function ordinal(n) {
  const s = n % 100 >= 11 && n % 100 <= 13 ? 'th' : { 1: 'st', 2: 'nd', 3: 'rd' }[n % 10] ?? 'th';
  return `${n}${s}`;
}

register('home', 20, () =>
  row({
    label: 'Monthly allowance',
    description: 'Used for allowance left and daily pace.',
    value: store.data.settings.allowance ? fmt(store.data.settings.allowance) : 'Off',
    open: openAllowanceSheet,
    key: 'set-allowance',
  }),
);
