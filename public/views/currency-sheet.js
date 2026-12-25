import { h, icon } from '../ui/dom.js';
import { ICONS } from '../ui/icons.js';
import { button, field, chips } from '../ui/controls.js';
import { openSheet } from '../ui/sheet.js';
import { toast } from '../ui/toast.js';
import { store } from '../store.js';
import { api } from '../api.js';
import { shortDate, money, convert, toAmountText, editText } from '../format.js';
import { ROWS, row, saveSetting } from './settings.js';
import { ledgerCurrency } from './common.js';

const FORMATS = [
  { value: 'us', label: (s) => `${s}1,234.56` },
  { value: 'eu', label: (s) => `${s}1.234,56` },
  { value: 'space', label: (s) => `${s}1 234,56` },
  { value: 'suffix', label: (s) => `1,234.56 ${s}` },
];

// Rates are typed and shown with the ledger's own decimal mark, like amounts.
const rateForApi = (text) => toAmountText(text, store.data.settings.numberFormat, 8)?.replace(/\.?0+$/, '') ?? text;
const rateInputText = (rate) => editText(rate, store.data.settings.numberFormat);
const editable = (list) => list.map((r) => ({ ...r, perUnit: rateInputText(r.perUnit) }));

const currencyOf = (code) => store.data.currencies.find((c) => c.code === code);

// Currency & rates: the ledger currency, number format, hand-entered
// conversion rates (dated when saved) and an optional second currency.
export function openCurrencySheet() {
  let rates = editable(store.data.rates.rates);
  let dirty = false;
  let errors = {};
  let adding = '';

  async function saveRates() {
    try {
      const res = await api.saveRates(rates.map((r) => ({ code: r.code, perUnit: rateForApi(r.perUnit) })));
      store.patch({ rates: res.rates });
      rates = editable(res.rates.rates);
      dirty = false;
      errors = {};
      toast('Rates saved');
      return true;
    } catch (err) {
      errors = err.fields ?? {};
      if (!Object.keys(errors).length) toast(err.message);
    }
    sheet.update();
  }

  async function setShown(code) {
    try {
      const res = await api.showConverted(code);
      store.patch({ rates: res.rates });
    } catch (err) {
      toast(err.message);
    }
    sheet.update();
  }

  function rateRow(r, i, base) {
    const error = errors[`rates.${i}.perUnit`] ?? errors[`rates.${i}.code`];
    return h(
      'li',
      { class: 'rate-row' },
      h(
        'span',
        { class: 'setting-text' },
        h('span', { class: 't-body-medium' }, r.code),
        h('span', { class: 't-caption muted' }, currencyOf(r.code)?.name ?? r.code),
      ),
      h('label', { class: 't-small muted', for: `rate-${r.code}` }, `1 ${base} =`),
      h('input', {
        id: `rate-${r.code}`,
        class: ['rate-input', error && 'has-error'],
        inputmode: 'decimal',
        value: r.perUnit,
        'aria-invalid': error ? 'true' : null,
        oninput: (e) => {
          r.perUnit = e.target.value.trim();
          if (!dirty) {
            dirty = true;
            sheet.update();
          }
        },
      }),
      h('span', { class: 't-small muted rate-code' }, r.code),
      h(
        'button',
        {
          type: 'button',
          class: 'icon-btn small',
          'aria-label': `Remove ${r.code}`,
          onclick: () => {
            rates = rates.filter((x) => x !== r);
            dirty = true;
            sheet.update();
          },
        },
        icon(ICONS.close),
      ),
      error && h('p', { class: 'field-error cat-error' }, error),
    );
  }

  const sheet = openSheet({
    title: 'Currency & rates',
    subtitle: 'Your ledger currency, how amounts look, and your own conversion rates.',
    width: 520,
    render: () => {
      const { account, settings, rates: saved } = store.data;
      const cur = currencyOf(account.currency) ?? { code: account.currency, name: account.currency, symbol: '' };
      const listed = new Set(rates.map((r) => r.code));
      const addable = store.data.currencies.filter((c) => c.code !== account.currency && !listed.has(c.code));
      return [
        h(
          'section',
          { class: 'stack tight' },
          h(
            'div',
            { class: 'group-head' },
            h('h3', { class: 't-heading' }, 'Ledger currency'),
            h('p', { class: 't-small muted' }, 'Every amount is stored in this currency.'),
          ),
          h(
            'div',
            { class: 'currency-current' },
            h(
              'div',
              { class: 'setting-text' },
              h('span', { class: 't-title' }, `${cur.code} · ${cur.symbol}`),
              h('span', { class: 't-small muted' }, `${cur.name} · shown as ${money(123456, cur, settings.numberFormat)}`),
            ),
            button({ label: 'Change…', kind: 'text', onClick: () => openChangeCurrencySheet(() => sheet.close()) }),
          ),
          h('p', { class: 't-small muted' }, 'Changing it converts every past amount at a rate you confirm first. Nothing is silently relabelled.'),
        ),
        h(
          'section',
          { class: 'stack tight' },
          h(
            'div',
            { class: 'group-head' },
            h('h3', { class: 't-heading' }, 'Number format'),
            h('p', { class: 't-small muted' }, 'How amounts look. Doesn’t change any values.'),
          ),
          chips({
            name: 'cr-format',
            label: 'Number format',
            options: FORMATS.map((f) => ({ value: f.value, label: f.label(cur.symbol) })),
            value: settings.numberFormat,
            onChange: async (v) => {
              // rates on screen are read in the old format and written in the new one
              const plain = rates.map((r) => ({ ...r, perUnit: rateForApi(r.perUnit) }));
              await saveSetting({ numberFormat: v });
              rates = editable(plain);
              sheet.update();
            },
          }),
        ),
        h(
          'section',
          { class: 'stack tight' },
          h(
            'div',
            { class: 'group-head' },
            h('h3', { class: 't-heading' }, 'Conversion rates'),
            h('p', { class: 't-small muted' }, 'Used to show amounts in another currency. You set these yourself.'),
          ),
          h(
            'div',
            { class: 'note-box rates-updated' },
            h('strong', null, saved.updatedAt ? `Rates last updated ${shortDate(saved.updatedAt)} ${saved.updatedAt.slice(0, 4)}` : 'No rates yet'),
            h('span', null, 'Not fetched automatically'),
          ),
          rates.length > 0 && h('ul', { class: 'rate-list' }, rates.map((r, i) => rateRow(r, i, account.currency))),
          h(
            'div',
            { class: 'rate-add' },
            h('label', { class: 'visually-hidden', for: 'rate-add' }, 'Add a currency'),
            h(
              'select',
              {
                id: 'rate-add',
                class: 'metric-select small',
                onchange: (e) => {
                  adding = e.target.value;
                },
              },
              h('option', { value: '' }, '+ Add currency'),
              addable.map((c) => h('option', { value: c.code, selected: c.code === adding }, `${c.code} · ${c.name}`)),
            ),
            button({
              label: 'Add',
              kind: 'text',
              onClick: () => {
                if (!adding) return document.getElementById('rate-add')?.focus();
                rates.push({ code: adding, perUnit: '' });
                const code = adding;
                adding = '';
                dirty = true;
                sheet.update();
                document.getElementById(`rate-${code}`)?.focus();
              },
            }),
            h('span', { class: 'grow' }),
            dirty && button({ label: 'Save rates', kind: 'primary', onClick: saveRates }),
          ),
        ),
        saved.rates.length > 0 &&
          h(
            'section',
            { class: 'stack tight' },
            h('h3', { class: 't-heading' }, 'Show converted amounts'),
            h(
              'div',
              { class: 'setting-line' },
              h(
                'label',
                { class: 'setting-text', for: 'show-converted' },
                h('span', { class: 't-label' }, 'Also show in'),
                h('span', { class: 't-caption muted' }, 'Adds a small line under the big number on Home.'),
              ),
              h(
                'select',
                { id: 'show-converted', class: 'metric-select small', onchange: (e) => setShown(e.target.value || null) },
                h('option', { value: '', selected: !saved.showConverted }, 'Off'),
                saved.rates.map((r) => h('option', { value: r.code, selected: r.code === saved.showConverted }, r.code)),
              ),
            ),
          ),
        h('div', { class: 'sheet-footer' }, button({ label: 'Done', kind: 'primary', onClick: async () => (!dirty || (await saveRates())) && sheet.close() })),
      ];
    },
  });
}

// Pick the new ledger currency and confirm the rate, with a preview of the
// balance afterwards. Everything stored is converted in one go.
function openChangeCurrencySheet(after) {
  const { account } = store.data;
  const draft = { code: '', rate: '' };
  let errors = {};
  const sheet = openSheet({
    title: 'Change ledger currency',
    subtitle: 'Every amount is converted at the rate you enter.',
    width: 440,
    render: () => {
      const target = currencyOf(draft.code);
      const rateText = rateForApi(draft.rate);
      const preview =
        target && Number(rateText) > 0
          ? money(convert(store.data.summary.balance, ledgerCurrency().digits, target.digits, rateText), target, store.data.settings.numberFormat)
          : null;
      return [
        h(
          'div',
          { class: 'field' },
          h('label', { class: 'field-label', for: 'cc-code' }, 'New currency'),
          h(
            'select',
            {
              id: 'cc-code',
              class: 'field-input',
              onchange: (e) => {
                draft.code = e.target.value;
                const known = store.data.rates.rates.find((r) => r.code === draft.code);
                if (known && !draft.rate) draft.rate = rateInputText(known.perUnit);
                sheet.update();
              },
            },
            h('option', { value: '' }, 'Choose a currency'),
            store.data.currencies
              .filter((c) => c.code !== account.currency)
              .map((c) => h('option', { value: c.code, selected: c.code === draft.code }, `${c.code} · ${c.name}`)),
          ),
          errors.currency && h('p', { class: 'field-error' }, errors.currency),
        ),
        field({
          id: 'cc-rate',
          label: `1 ${account.currency} = ? ${draft.code || '…'}`,
          value: draft.rate,
          inputmode: 'decimal',
          placeholder: `e.g. ${rateInputText('0.92')}`,
          error: errors.rate,
          onInput: (v) => {
            draft.rate = v.trim();
            sheet.update();
          },
        }),
        preview &&
          h(
            'div',
            { class: 'note-box preview' },
            h('strong', null, `Your balance becomes ${preview}`),
            h('span', null, 'Entries, recurring items and your allowance are converted the same way.'),
          ),
        h(
          'div',
          { class: 'sheet-footer' },
          button({ label: 'Cancel', onClick: () => sheet.close() }),
          button({
            label: 'Convert everything',
            kind: 'primary',
            onClick: async () => {
              try {
                const state = await api.changeCurrency({ currency: draft.code, rate: rateForApi(draft.rate) });
                store.setData({ ...store.data, ...state, entriesVersion: (store.data.entriesVersion ?? 0) + 1 });
                sheet.close();
                after?.();
                toast(`Your ledger is now in ${state.account.currency}`);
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

const currencyRow = () => {
  const { account, rates } = store.data;
  const cur = currencyOf(account.currency);
  return row({
    label: 'Currency & rates',
    value: `${account.currency} · ${cur?.symbol ?? ''}`,
    open: openCurrencySheet,
    key: 'set-currency',
  });
};
currencyRow.order = 10;
ROWS.money.push(currencyRow);
