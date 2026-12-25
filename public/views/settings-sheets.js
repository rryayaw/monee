import { h } from '../ui/dom.js';
import { button, field, chips } from '../ui/controls.js';
import { amountField } from '../ui/amount.js';
import { openSheet } from '../ui/sheet.js';
import { toast } from '../ui/toast.js';
import { store } from '../store.js';
import { api } from '../api.js';
import { ROWS, row, saveSetting } from './settings.js';
import { openHomeNumbersSheet, homeNumbersSummary } from './home-numbers-sheet.js';
import { fmt, ledgerCurrency, amountInputText, signedInputText, amountForApi } from './common.js';
import { startDayPicker } from './start-day.js';

const register = (group, order, render) => {
  render.order = order;
  ROWS[group].push(render);
};

// Home numbers: which numbers Home shows and how they're laid out.
register('display', 10, () =>
  row({
    label: 'Home numbers',
    value: homeNumbersSummary(store.data.settings),
    open: openHomeNumbersSheet,
    key: 'set-big-number',
  }),
);

// Starting balance: what you had when you started, and the date it was true.
function openOpeningSheet() {
  const { account } = store.data;
  const draft = { opening: signedInputText(account.opening), openingDay: account.openingDay ?? store.data.today };
  let errors = {};
  const { symbol, digits } = ledgerCurrency();
  const sheet = openSheet({
    title: 'Starting balance',
    subtitle: 'Money you already had when you started monee.',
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

register('money', 20, () =>
  row({
    label: 'Starting balance',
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
  draft.otherDay = draft.startDay !== 1 && draft.startDay !== 15;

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
      // The money you had to spend this month: what's in your balance now
      // plus what you've already spent, apart from bills kept out of it. An allowance above that can't be met.
      const { balance, spentMonth, outsideMonth } = store.data.summary;
      const available = balance + spentMonth - outsideMonth;
      const warning = h('p', { class: 'note-box', role: 'status' });
      const checkAmount = () => {
        const minor = Math.round(Number(amountForApi(draft.amount)) * 10 ** digits);
        const over = Number.isFinite(minor) && minor > available;
        warning.hidden = !over;
        warning.textContent = over
          ? `That’s more than you have this month (${fmt(available)}). Allowance left won’t show more than your balance.`
          : '';
      };
      checkAmount();
      return [
        amountField({
          id: 'al-amount',
          value: draft.amount,
          symbol,
          digits,
          error: errors.allowance,
          onInput: (v) => {
            draft.amount = v;
            checkAmount(); // updates the note in place, so typing isn't interrupted
          },
        }),
        warning,
        startDayPicker({ draft, prefix: 'al', update: () => sheet.update() }),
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
            h(
              'strong',
              null,
              a.planned < 0
                ? `This month: ${fmt(a.spent)} spent of ${fmt(a.amount + a.carried)}`
                : a.limitedByBalance
                ? `This month: ${fmt(a.left)} left, limited by your balance`
                : `This month: ${fmt(a.left)} left of ${fmt(a.amount + a.carried)}`,
            ),
            h(
              'span',
              null,
              a.planned >= 0
                ? `About ${fmt(a.perDayLeft)} a day for the ${a.daysLeft} ${a.daysLeft === 1 ? 'day' : 'days'} left · usual daily pace ${fmt(a.dailyPace)}`
                : `${fmt(-a.planned)} over your allowance · usual daily pace ${fmt(a.dailyPace)}`,
            ),
          ),
        h(
          'p',
          { class: 't-small muted' },
          'The allowance is a plan, not money. It never changes your balance. Rent and other bills can be kept out of it: open one under Recurring in Log.',
          store.data.settings.allowance && outsideMonth > 0 && ` This month that’s ${fmt(outsideMonth)}.`,
        ),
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

register('money', 30, () =>
  row({
    label: 'Monthly allowance',
    value: store.data.settings.allowance ? fmt(store.data.settings.allowance) : 'Off',
    open: openAllowanceSheet,
    key: 'set-allowance',
  }),
);
