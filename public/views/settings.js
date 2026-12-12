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
  money: [],
  display: [],
  security: [],
  data: [],
};

const rowsOf = (name) => [...ROWS[name]].sort((a, b) => a.order - b.order).map((r) => r()).filter(Boolean);

ROWS.money.push(
  Object.assign(
    () =>
      row({
        label: 'Categories',
        value: String(store.data.categories.purchase.length + store.data.categories.income.length),
        open: () => openCategoriesSheet('purchase'),
        key: 'set-categories',
      }),
    { order: 40 },
  ),
);

// Hidden on phones, like the full-page button.
ROWS.display.push(
  Object.assign(
    () =>
      wideOnly(row({
        label: 'Open in full page',
        control: toggle({
          id: 'set-expanded',
          label: 'Open in full page',
          checked: store.data.settings.startExpanded,
          onChange: (on) => saveSetting({ startExpanded: on }, on ? 'Monee will open in full page' : 'Monee will open compact'),
        }),
      })),
    { order: 20 },
  ),
);

ROWS.display.push(
  Object.assign(
    () =>
      row({
        label: 'Hide balance on Home',
        control: toggle({
          id: 'set-hide-balance',
          label: 'Hide balance on Home',
          checked: store.data.settings.hideBalance,
          onChange: (on) => {
            store.setUi({ balanceShown: false });
            saveSetting({ hideBalance: on }, on ? 'Home will open with your numbers hidden' : 'Home will show your numbers');
          },
        }),
      }),
    { order: 10 },
  ),
);

const wideOnly = (el) => {
  el.classList.add('wide-only');
  return el;
};

const GROUPS = [
  ['money', 'Money', 'The basics every number depends on.'],
  ['display', 'Display', 'What you see when monee opens.'],
  ['security', 'Security', 'An optional password, and opening monee on your phone.'],
  ['data', 'Data', 'Everything stays on this device. Keep a backup somewhere safe.'],
];

export function renderSettings() {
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
      GROUPS.map(([name, title, description]) => {
        const rows = rowsOf(name);
        return rows.length > 0 && group(title, description, rows, `set-${name}`);
      }),
    ),
    h('p', { class: 'settings-foot t-caption muted' }, wordmark(), ' 2.1 · local ledger'),
  );
}

export { row };
