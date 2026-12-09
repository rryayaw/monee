import { h, icon } from '../ui/dom.js';
import { ICONS } from '../ui/icons.js';
import { toggle } from '../ui/controls.js';
import { toast } from '../ui/toast.js';
import { store } from '../store.js';
import { api } from '../api.js';
import { wordmark } from '../ui/binder.js';
import { openCategoriesSheet } from './categories-sheet.js';

// Rows are added by each settings feature: { id, label, description, value, open | control }.
// `open` makes the row a button with a chevron; `control` puts a switch or button on the right.
function row({ label, description, value, open, control, key }) {
  const text = h(
    'span',
    { class: 'setting-text' },
    h('span', { class: 't-label' }, label),
    description && h('span', { class: 't-small muted' }, description),
  );
  if (open) {
    return h(
      'li',
      null,
      h(
        'button',
        { type: 'button', class: 'setting-row', onclick: open, dataset: { key } },
        text,
        value !== undefined && h('span', { class: 'setting-value' }, value),
        h('span', { class: 'chevron', 'aria-hidden': 'true' }, icon(ICONS.chevronRight)),
      ),
    );
  }
  return h('li', null, h('div', { class: 'setting-row' }, text, control));
}

function group(title, description, rows, id) {
  return h(
    'section',
    { class: 'setting-group', 'aria-labelledby': id },
    h('div', { class: 'group-head' }, h('h2', { class: 't-section', id }, title), h('p', { class: 't-small muted' }, description)),
    h('ul', { class: 'group-rows' }, rows),
  );
}

export async function saveSetting(patch, message) {
  try {
    const res = await api.updateSettings(patch);
    store.patch({ settings: res.settings, summary: res.summary });
    if (message) toast(message);
  } catch (err) {
    toast(err.message);
  }
}

// Each group's rows: functions returning a row, with an `order` to sort by.
// The settings sheets register theirs here.
export const ROWS = {
  ledger: [],
  home: [],
  categories: [],
  security: [],
  phone: [],
  data: [],
  danger: [],
};

const rowsOf = (name) => [...ROWS[name]].sort((a, b) => a.order - b.order).map((r) => r());

export function renderSettings() {
  const { settings, categories } = store.data;
  const homeRows = [
    ...rowsOf('home'),
    row({
      label: 'Start in full page',
      description: 'Open in the full-page layout.',
      control: toggle({
        id: 'set-expanded',
        label: 'Start in full page',
        checked: settings.startExpanded,
        onChange: (on) => saveSetting({ startExpanded: on }, on ? 'Monee will open in full page' : 'Monee will open compact'),
      }),
    }),
  ];
  const categoryRows = [
    row({
      label: 'Purchase categories',
      value: String(categories.purchase.length),
      open: () => openCategoriesSheet('purchase'),
      key: 'set-cat-purchase',
    }),
    row({
      label: 'Income categories',
      value: String(categories.income.length),
      open: () => openCategoriesSheet('income'),
      key: 'set-cat-income',
    }),
  ];

  return h(
    'div',
    { class: 'view view-settings' },
    h(
      'div',
      { class: 'page-head' },
      h('h1', { class: 't-page-title' }, 'Settings'),
      h('p', { class: 't-small muted' }, 'Changes save automatically on this device.'),
    ),
    h(
      'div',
      { class: 'settings-groups' },
      ROWS.ledger.length > 0 && group('Ledger', 'The basics every number depends on.', rowsOf('ledger'), 'set-ledger'),
      group('Home', 'What you see first when Monee opens.', homeRows, 'set-home'),
      group('Categories', 'Sort purchases and income your way. Defaults are included.', categoryRows, 'set-categories'),
      ROWS.security.length > 0 && group('Security', 'An optional password for this app. No account needed.', rowsOf('security'), 'set-security'),
      ROWS.phone.length > 0 && group('On your phone', 'Open monee on your phone. Your ledger stays here.', rowsOf('phone'), 'set-phone'),
      ROWS.data.length > 0 && group('Data and backup', 'Everything stays on this device. No account, no sync.', rowsOf('data'), 'set-data'),
      ROWS.danger.length > 0 && group('Danger zone', 'These can’t be undone.', rowsOf('danger'), 'set-danger'),
    ),
    h('p', { class: 'settings-foot t-caption muted' }, wordmark(), ' 2.1 · local ledger'),
  );
}

export { row };
