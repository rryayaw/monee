import { h, icon } from '../ui/dom.js';
import { segmented, button } from '../ui/controls.js';
import { openSheet, confirmSheet } from '../ui/sheet.js';
import { ICONS } from '../ui/icons.js';
import { toast } from '../ui/toast.js';
import { api } from '../api.js';
import { store } from '../store.js';
import { entriesChanged } from './common.js';

const KINDS = [
  { value: 'purchase', label: 'Purchases' },
  { value: 'income', label: 'Income' },
];

// Add, rename, reorder and remove categories. Other always stays, last.
export function openCategoriesSheet(kind = 'purchase') {
  const state = { kind, newName: '', error: null, rowErrors: {} };

  const apply = (res) => store.patch({ categories: res.categories });

  async function add() {
    try {
      const res = await api.createCategory({ kind: state.kind, name: state.newName });
      apply(res);
      state.newName = '';
      state.error = null;
      toast(`${res.category.name} added`);
    } catch (err) {
      state.error = err.fields?.name ?? err.message;
    }
    sheet.update();
  }

  async function rename(category, name) {
    if (name.trim() === category.name) return;
    try {
      apply(await api.renameCategory(category.id, name));
      delete state.rowErrors[category.id];
    } catch (err) {
      state.rowErrors[category.id] = err.fields?.name ?? err.message;
    }
    sheet.update();
  }

  async function move(index, step) {
    const ids = store.data.categories[state.kind].filter((c) => !c.isOther).map((c) => c.id);
    const target = index + step;
    if (target < 0 || target >= ids.length) return;
    [ids[index], ids[target]] = [ids[target], ids[index]];
    try {
      apply(await api.reorderCategories(state.kind, ids));
    } catch (err) {
      toast(err.message);
    }
    sheet.update();
    // keep focus on the same arrow so repeated presses keep moving it
    document.querySelector(`[data-key="cat-${ids[target]}-${step < 0 ? 'up' : 'down'}"]`)?.focus();
  }

  async function remove(category) {
    const ok = await confirmSheet({
      title: `Remove ${category.name}?`,
      message: `Entries and recurring items in ${category.name} move to Other. Nothing is deleted.`,
      confirmLabel: 'Remove',
      cancelLabel: 'Keep it',
    });
    if (!ok) return;
    try {
      const res = await api.deleteCategory(category.id);
      apply(res);
      entriesChanged();
      toast(
        res.movedEntries
          ? `${category.name} removed · ${res.movedEntries} ${res.movedEntries === 1 ? 'entry' : 'entries'} moved to Other`
          : `${category.name} removed`,
      );
    } catch (err) {
      toast(err.message);
    }
    sheet.update();
  }

  function row(category, index, count) {
    if (category.isOther) {
      return h(
        'li',
        { class: 'cat-row is-other' },
        h('span', { class: 'cat-name' }, category.name),
        h('span', { class: 't-caption muted' }, 'Always here · catches anything removed'),
      );
    }
    const inputId = `cat-${category.id}-name`;
    return h(
      'li',
      { class: 'cat-row' },
      h('label', { class: 'visually-hidden', for: inputId }, `Name of ${category.name}`),
      h('input', {
        id: inputId,
        class: 'cat-input',
        value: category.name,
        maxlength: 30,
        'aria-invalid': state.rowErrors[category.id] ? 'true' : null,
        onchange: (e) => rename(category, e.target.value),
        onkeydown: (e) => {
          if (e.key === 'Enter') e.target.blur();
        },
      }),
      h(
        'span',
        { class: 'cat-actions' },
        h(
          'button',
          {
            type: 'button',
            class: 'icon-btn small',
            dataset: { key: `cat-${category.id}-up` },
            'aria-label': `Move ${category.name} up`,
            disabled: index === 0,
            onclick: () => move(index, -1),
          },
          icon(ICONS.chevronUp),
        ),
        h(
          'button',
          {
            type: 'button',
            class: 'icon-btn small',
            dataset: { key: `cat-${category.id}-down` },
            'aria-label': `Move ${category.name} down`,
            disabled: index === count - 1,
            onclick: () => move(index, 1),
          },
          icon(ICONS.chevronDown),
        ),
        h(
          'button',
          {
            type: 'button',
            class: 'icon-btn small',
            'aria-label': `Remove ${category.name}`,
            onclick: () => remove(category),
          },
          icon(ICONS.close),
        ),
      ),
      state.rowErrors[category.id] && h('p', { class: 'field-error cat-error' }, state.rowErrors[category.id]),
    );
  }

  const sheet = openSheet({
    title: 'Edit categories',
    focusField: false,
    subtitle: 'Rename, reorder or remove. Removed categories move their entries to Other.',
    render: () => {
      const list = store.data.categories[state.kind];
      const count = list.filter((c) => !c.isOther).length;
      return [
        segmented({
          label: 'Which list',
          name: 'cs-kind',
          options: KINDS,
          value: state.kind,
          onChange: (k) => {
            state.kind = k;
            state.error = null;
            sheet.update();
          },
        }),
        h('ul', { class: 'cat-list' }, list.map((c, i) => row(c, i, count))),
        h(
          'form',
          {
            class: 'cat-add',
            onsubmit: (e) => {
              e.preventDefault();
              add();
            },
          },
          h(
            'div',
            { class: ['field', 'grow', state.error && 'has-error'] },
            h('label', { class: 'field-label', for: 'cs-new' }, state.kind === 'purchase' ? 'New purchase category' : 'New income category'),
            h('input', {
              id: 'cs-new',
              class: 'field-input',
              value: state.newName,
              maxlength: 30,
              placeholder: state.kind === 'purchase' ? 'e.g. Pets' : 'e.g. Side hustle',
              'aria-invalid': state.error ? 'true' : null,
              'aria-describedby': state.error ? 'cs-new-error' : null,
              oninput: (e) => {
                state.newName = e.target.value;
              },
            }),
            state.error && h('p', { class: 'field-error', id: 'cs-new-error' }, state.error),
          ),
          button({ label: 'Add', type: 'submit' }),
        ),
        h('div', { class: 'sheet-footer' }, button({ label: 'Done', kind: 'primary', onClick: () => sheet.close() })),
      ];
    },
  });
}
