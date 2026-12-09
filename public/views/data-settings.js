import { h } from '../ui/dom.js';
import { button, field } from '../ui/controls.js';
import { openSheet, confirmSheet } from '../ui/sheet.js';
import { toast } from '../ui/toast.js';
import { store } from '../store.js';
import { api } from '../api.js';
import { ROWS, row } from './settings.js';
import { withPassword, downloadWithPassword } from './confirm-password.js';

const add = (group, order, render) => {
  render.order = order;
  ROWS[group].push(render);
};

// A small outlined pill on the right of a settings row.
const pill = (label, attrs) =>
  attrs.href ? h('a', { class: 'btn btn-pill', ...attrs }, label) : h('button', { type: 'button', class: 'btn btn-pill', ...attrs }, label);

// ── Data and backup ───────────────────────────────────────────────────────

add('data', 10, () =>
  row({
    label: 'Export CSV',
    description: 'Every entry, for spreadsheets.',
    control: pill('Export', {
      'aria-label': 'Export every entry as CSV',
      onclick: () => downloadWithPassword('/api/export.csv', 'Enter your password to export every entry.'),
    }),
  }),
);

add('data', 20, () =>
  row({
    label: 'Download backup',
    description: 'Everything in one .json file, to keep somewhere safe.',
    control: pill('Download', {
      'aria-label': 'Download a full backup',
      onclick: () => downloadWithPassword('/api/backup', 'Enter your password to download a full backup.'),
    }),
  }),
);

// Restore reads the chosen file in the browser and sends its text.
async function restoreFrom(file) {
  if (!file) return;
  if (file.size > 4 * 1048576) {
    toast('That file is too big to be a Monee backup.');
    return;
  }
  const ok = await confirmSheet({
    title: 'Restore this backup?',
    message: `Everything in this ledger is replaced by ${file.name}. Download a backup first if you might want today’s data back.`,
    confirmLabel: 'Replace everything',
    cancelLabel: 'Cancel',
  });
  if (!ok) return;
  try {
    const text = await file.text();
    const res = await withPassword('Enter your password to replace this ledger.', () => api.restore(text));
    if (!res) return;
    store.setData({ ...res.state, entriesVersion: (store.data.entriesVersion ?? 0) + 1 });
    toast(`Backup restored · ${res.restored.entries} ${res.restored.entries === 1 ? 'entry' : 'entries'}`);
  } catch (err) {
    toast(err.fields?.backup ?? err.message);
  }
}

add('data', 30, () => {
  const input = h('input', {
    type: 'file',
    accept: '.json,application/json',
    class: 'visually-hidden',
    tabindex: '-1',
    'aria-hidden': 'true',
    onchange: (e) => restoreFrom(e.target.files[0]),
  });
  return row({
    label: 'Restore from backup',
    description: 'Replaces everything in this ledger.',
    control: h('span', null, input, pill('Restore', { onclick: () => input.click(), 'aria-label': 'Restore from a backup file' })),
  });
});

// ── Danger zone ───────────────────────────────────────────────────────────

function openDeleteAllSheet() {
  let typed = '';
  let error = null;
  const sheet = openSheet({
    title: 'Delete all data?',
    subtitle: 'Every entry, recurring item, category and setting is removed. This can’t be undone.',
    width: 440,
    render: () => [
      h('p', { class: 'note-box' }, 'Download a backup first if there’s any chance you’ll want this back.'),
      field({
        id: 'del-confirm',
        label: 'Type DELETE to confirm',
        value: typed,
        autocomplete: 'off',
        error,
        onInput: (v) => {
          typed = v;
        },
      }),
      h(
        'div',
        { class: 'sheet-footer equal' },
        button({ label: 'Keep my data', onClick: () => sheet.close() }),
        button({
          label: 'Delete everything',
          kind: 'primary',
          onClick: async () => {
            if (typed.trim() !== 'DELETE') {
              error = 'Type DELETE in capitals to confirm.';
              sheet.update();
              return;
            }
            try {
              const state = await withPassword('Enter your password to delete everything.', () => api.deleteAll());
              if (!state) return;
              sheet.close();
              location.hash = '#home';
              store.setData(state);
            } catch (err) {
              error = err.message;
              sheet.update();
            }
          },
        }),
      ),
    ],
  });
}

add('danger', 10, () =>
  row({
    label: 'Delete all data',
    description: 'Removes every entry, category and setting.',
    control: pill('Delete…', { onclick: openDeleteAllSheet }),
  }),
);
