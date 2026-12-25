import { h, mount } from '../ui/dom.js';
import { chips, button, field } from '../ui/controls.js';
import { amountField } from '../ui/amount.js';
import { wordmark } from '../ui/binder.js';
import { store } from '../store.js';
import { api } from '../api.js';
import { noteConfirmed } from './confirm-password.js';
import { money, toAmountText } from '../format.js';

const EURO = 'AT BE CY DE EE ES FI FR GR HR IE IT LT LU LV MT NL PT SI SK'.split(' ');
const REGION_CURRENCY = {
  US: 'USD', GB: 'GBP', JP: 'JPY', ID: 'IDR', CA: 'CAD', AU: 'AUD', NZ: 'NZD', SG: 'SGD', HK: 'HKD',
  CH: 'CHF', SE: 'SEK', NO: 'NOK', DK: 'DKK', PL: 'PLN', CZ: 'CZK', CN: 'CNY', KR: 'KRW', IN: 'INR',
  MY: 'MYR', TH: 'THB', PH: 'PHP', VN: 'VND', TW: 'TWD', MX: 'MXN', BR: 'BRL', ZA: 'ZAR', AE: 'AED',
  TR: 'TRY', NG: 'NGN',
};

// Best guesses from the device's language settings; the user can change both.
function guessFromDevice() {
  let locale = 'en-US';
  try {
    locale = new Intl.NumberFormat().resolvedOptions().locale;
  } catch {
    // keep the default
  }
  const region = (locale.split('-').find((p) => /^[A-Z]{2}$/.test(p)) ?? 'US').toUpperCase();
  const currency = EURO.includes(region) ? 'EUR' : (REGION_CURRENCY[region] ?? 'USD');
  const sample = new Intl.NumberFormat(locale).format(1234.5);
  const numberFormat = /1\.234,5/.test(sample) ? 'eu' : /1[\s  ]234,5/.test(sample) ? 'space' : 'us';
  return { currency, numberFormat };
}

const guess = guessFromDevice();
const draft = {
  step: 1,
  query: '',
  currency: guess.currency,
  numberFormat: guess.numberFormat,
  opening: '',
  allowance: '',
  startDay: 1,
  withAllowance: false,
  password: '',
  confirm: '',
  errors: {},
  saving: false,
};

const FORMATS = [
  { value: 'us', label: (s) => `${s}1,234.56` },
  { value: 'eu', label: (s) => `${s}1.234,56` },
  { value: 'space', label: (s) => `${s}1 234,56` },
  { value: 'suffix', label: (s) => `1,234.56 ${s}` },
];

const redraw = () => store.setUi({});
const currencyOf = (code) => store.data.currencies.find((c) => c.code === code);

function go(step) {
  draft.step = step;
  draft.errors = {};
  redraw();
  requestAnimationFrame(() => document.querySelector('.onboard-card h1')?.focus());
}

function stepCurrency() {
  const q = draft.query.trim().toLowerCase();
  const all = store.data.currencies;
  const matches = q ? all.filter((c) => `${c.code} ${c.name}`.toLowerCase().includes(q)) : all;
  // the suggested currency first, then the rest in list order
  const list = [...matches.filter((c) => c.code === guess.currency), ...matches.filter((c) => c.code !== guess.currency)];
  const cur = currencyOf(draft.currency);
  return [
    head('Welcome to monee.', 'A private money ledger. Everything stays on this device. No account, no bank linking.'),
    h(
      'div',
      { class: 'stack tight' },
      h('label', { class: 'field-label', for: 'ob-search' }, 'Which currency do you use?'),
      h(
        'div',
        { class: 'search' },
        h('input', {
          id: 'ob-search',
          type: 'search',
          class: 'search-input',
          placeholder: 'Search currency',
          value: draft.query,
          oninput: (e) => {
            draft.query = e.target.value;
            redraw();
          },
        }),
      ),
      h(
        'div',
        { class: 'currency-list', role: 'radiogroup', 'aria-label': 'Currency' },
        list.length
          ? list.map((c) =>
              h(
                'label',
                { class: ['currency-option', c.code === draft.currency && 'is-selected'] },
                h('input', {
                  type: 'radio',
                  name: 'ob-currency',
                  value: c.code,
                  checked: c.code === draft.currency,
                  onchange: () => {
                    draft.currency = c.code;
                    redraw();
                  },
                }),
                h('span', { class: 't-body-medium' }, `${c.code} · ${c.symbol}`),
                h('span', { class: 't-small muted grow' }, c.name),
                c.code === guess.currency && h('span', { class: 't-caption muted' }, 'Suggested from your device'),
              ),
            )
          : h('p', { class: 't-small muted' }, 'No currency matches that.'),
      ),
    ),
    h(
      'div',
      { class: 'stack tight' },
      h('span', { class: 'field-label' }, 'Show amounts as'),
      chips({
        name: 'ob-format',
        label: 'Show amounts as',
        options: FORMATS.map((f) => ({ value: f.value, label: f.label(cur.symbol) })),
        value: draft.numberFormat,
        onChange: (v) => {
          draft.numberFormat = v;
          redraw();
        },
      }),
    ),
    h('p', { class: 'note-box' }, 'Every amount is saved in this currency. You can add conversion rates later in Settings.'),
    footer(null, button({ label: 'Continue', kind: 'primary', onClick: () => go(2) })),
  ];
}

// Says so right away when an amount can't be read, rather than at the last step.
function amountOk(name) {
  const cur = currencyOf(draft.currency);
  if (!draft[name].trim() || toAmountText(draft[name], draft.numberFormat, cur.digits) !== null) return true;
  draft.errors = { [name]: `Enter an amount like ${money(150000, cur, draft.numberFormat, { symbol: false })}.` };
  redraw();
  return false;
}

function stepOpening() {
  const cur = currencyOf(draft.currency);
  return [
    head('What do you have right now?', 'Add up the cash and accounts you want to track. A rough number is fine.'),
    amountField({
      id: 'ob-opening',
      value: draft.opening,
      symbol: cur.symbol,
      digits: cur.digits,
      numberFormat: draft.numberFormat,
      error: draft.errors.opening,
      onInput: (v) => {
        draft.opening = v;
      },
    }),
    h('p', { class: 'note-box' }, 'This is your starting balance. It isn’t counted as income, so this month’s totals start clean.'),
    footer(
      button({ label: 'Back', kind: 'text', onClick: () => go(1) }),
      button({
        label: 'Continue',
        kind: 'primary',
        onClick: () => {
          if (amountOk('opening')) go(3);
        },
      }),
    ),
  ];
}

function stepAllowance() {
  const cur = currencyOf(draft.currency);
  return [
    head('Want a monthly allowance?', 'Optional. Monee will show what’s left and a daily pace on Home.'),
    amountField({
      id: 'ob-allowance',
      value: draft.allowance,
      symbol: cur.symbol,
      digits: cur.digits,
      numberFormat: draft.numberFormat,
      error: draft.errors.allowance,
      onInput: (v) => {
        draft.allowance = v;
      },
    }),
    h(
      'div',
      { class: 'stack tight' },
      h('span', { class: 'field-label' }, 'Month starts on'),
      chips({
        name: 'ob-start',
        label: 'Month starts on',
        options: [
          { value: 1, label: 'The 1st' },
          { value: 15, label: 'Payday · the 15th' },
        ],
        value: draft.startDay,
        onChange: (v) => {
          draft.startDay = v;
          redraw();
        },
      }),
    ),
    footer(
      button({ label: 'Back', kind: 'text', onClick: () => go(2) }),
      button({ label: 'Skip for now', onClick: () => allowanceDone(false) }),
      button({ label: askPassword() ? 'Continue' : 'Open monee', kind: 'primary', onClick: () => allowanceDone(true) }),
    ),
  ];
}

// The password step is skipped when one is already set (kept through
// "Delete all data"); it's changed from Settings, which asks for the old one.
const askPassword = () => !store.data.lock?.enabled;
const stepCount = () => (askPassword() ? 4 : 3);

function allowanceDone(withAllowance) {
  if (withAllowance && !amountOk('allowance')) return;
  draft.withAllowance = withAllowance;
  if (askPassword()) go(4);
  else finish();
}

const MIN_PASSWORD = 8;

function stepPassword() {
  const setAndOpen = () => {
    const errors = {};
    if ([...draft.password].length < MIN_PASSWORD) errors.password = `Use at least ${MIN_PASSWORD} characters.`;
    else if (draft.confirm !== draft.password) errors.confirm = 'The two passwords don’t match.';
    draft.errors = errors;
    if (Object.keys(errors).length) return redraw();
    finish({ password: draft.password });
  };
  return [
    head('Lock monee with a password?', 'Optional. monee will ask for it when it opens and after it sits idle. No account needed.'),
    h(
      'form',
      {
        class: 'stack',
        novalidate: true,
        onsubmit: (e) => {
          e.preventDefault();
          setAndOpen();
        },
      },
      field({
        id: 'ob-password',
        label: 'Password',
        type: 'password',
        name: 'new-password',
        autocomplete: 'new-password',
        maxlength: '128',
        spellcheck: 'false',
        autocapitalize: 'off',
        value: draft.password,
        error: draft.errors.password,
        onInput: (v) => {
          draft.password = v;
        },
      }),
      field({
        id: 'ob-confirm',
        label: 'Password again',
        type: 'password',
        name: 'new-password-again',
        autocomplete: 'new-password',
        maxlength: '128',
        spellcheck: 'false',
        autocapitalize: 'off',
        value: draft.confirm,
        error: draft.errors.confirm,
        onInput: (v) => {
          draft.confirm = v;
        },
      }),
      // lets password managers file the password under "monee"
      h('input', { type: 'text', name: 'username', autocomplete: 'username', value: 'monee', hidden: true, readonly: true }),
      h(
        'p',
        { class: 'note-box' },
        `At least ${MIN_PASSWORD} characters; a few words together works well. There’s no reset email: if you forget it, run `,
        h('code', null, 'monee --reset-password'),
        '. You can turn it on or off later in Settings.',
      ),
      footer(
        button({ label: 'Back', kind: 'text', onClick: () => go(3) }),
        button({
          label: 'Skip for now',
          onClick: () => {
            draft.password = '';
            draft.confirm = '';
            finish();
          },
        }),
        button({ label: 'Set password', kind: 'primary', type: 'submit' }),
      ),
    ),
  ];
}

// Sends everything at once, so quitting halfway leaves nothing saved.
async function finish({ password } = {}) {
  const withAllowance = draft.withAllowance;
  if (draft.saving) return;
  const cur = currencyOf(draft.currency);
  const text = (v) => (v.trim() ? (toAmountText(v, draft.numberFormat, cur.digits) ?? v) : '');
  draft.saving = true;
  try {
    const state = await api.setup({
      currency: draft.currency,
      opening: text(draft.opening) || '0',
      numberFormat: draft.numberFormat,
      allowance: withAllowance ? text(draft.allowance) || null : null,
      allowanceStartDay: draft.startDay,
      ...(password ? { password } : {}),
    });
    if (password) noteConfirmed();
    // start from the first step if everything is deleted later
    Object.assign(draft, { step: 1, query: '', opening: '', allowance: '', password: '', confirm: '' });
    location.hash = '#home';
    store.setUi({ tab: 'home', expanded: false });
    store.setData(state);
  } catch (err) {
    draft.errors = err.fields ?? {};
    if (draft.errors.opening) draft.step = 2;
    else if (draft.errors.allowance || draft.errors.allowanceStartDay) draft.step = 3;
    else if (draft.errors.password) draft.step = 4;
    draft.errors.form = Object.keys(draft.errors).length ? null : err.message;
    redraw();
  } finally {
    draft.saving = false;
  }
}

function head(title, sub) {
  return h(
    'div',
    { class: 'page-head' },
    h('h1', { class: 't-page-title', tabindex: '-1' }, title),
    h('p', { class: 't-label muted' }, sub),
  );
}

function footer(left, ...right) {
  return h(
    'div',
    { class: 'onboard-foot' },
    left ?? h('span'),
    h('span', { class: 'grow' }),
    right,
    draft.errors.form && h('p', { class: 'field-error', role: 'alert' }, draft.errors.form),
  );
}

export function renderOnboarding(root) {
  const steps = [stepCurrency, stepOpening, stepAllowance, stepPassword];
  const total = stepCount();
  mount(
    root,
    h(
      'div',
      { class: 'onboard' },
      h(
        'div',
        { class: 'onboard-top' },
        wordmark(),
        h(
          'div',
          { class: 'progress' },
          h(
            'span',
            { class: 'bars', 'aria-hidden': 'true' },
            Array.from({ length: total }, (_, i) => h('i', { class: i + 1 <= draft.step ? 'on' : null })),
          ),
          h('span', { class: 't-small muted' }, `Step ${draft.step} of ${total}`),
        ),
      ),
      h('main', { class: 'onboard-card' }, steps[draft.step - 1]()),
    ),
  );
}
