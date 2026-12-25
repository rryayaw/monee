import { h } from '../ui/dom.js';
import { button, field } from '../ui/controls.js';
import { openSheet, confirmSheet } from '../ui/sheet.js';
import { toast, clearToast } from '../ui/toast.js';
import { store } from '../store.js';
import { api } from '../api.js';
import { shortDate } from '../format.js';
import { ROWS, row } from './settings.js';
import { forgetAll } from './common.js';
import { resetLog } from './log.js';
import { withPassword, downloadWithPassword } from './confirm-password.js';

const add = (group, order, render) => {
  render.order = order;
  ROWS[group].push(render);
};

// A small outlined pill on the right of a settings row.
const pill = (label, attrs) =>
  attrs.href ? h('a', { class: 'btn btn-pill', ...attrs }, label) : h('button', { type: 'button', class: 'btn btn-pill', ...attrs }, label);

// A different ledger is on screen now: nothing from the old one stays behind.
function replaceLedger(state) {
  clearToast();
  forgetAll();
  resetLog();
  store.setData(state);
}

// ── Data ───────────────────────────────────────────────────────

add('data', 10, () =>
  row({
    label: 'Export CSV',
    control: pill('Export', {
      'aria-label': 'Export every entry as CSV',
      onclick: () => downloadWithPassword('/api/export.csv', 'Enter your password to export every entry.'),
    }),
  }),
);

add('data', 20, () =>
  row({
    label: 'Download backup',
    control: pill('Download', {
      'aria-label': 'Download a full backup',
      onclick: () => downloadWithPassword('/api/backup', 'Enter your password to download a full backup.'),
    }),
  }),
);

// Restore reads the chosen file in the browser and sends its text.
async function restoreFrom(file) {
  if (!file) return;
  // The server takes 64 MB, and the text grows a little on the way there.
  if (file.size > 48 * 1048576) {
    toast('That file is too big to be a monee backup.');
    return;
  }
  await replaceWith(file.name, async () => api.restore(await file.text()));
}

// Asks, then swaps the ledger for the one `restore` puts in its place.
async function replaceWith(name, restore) {
  const ok = await confirmSheet({
    title: 'Restore this backup?',
    message: `Everything in this ledger is replaced by ${name}. Download a backup first if you might want today’s data back.`,
    confirmLabel: 'Replace everything',
    cancelLabel: 'Cancel',
  });
  if (!ok) return false;
  try {
    const res = await withPassword('Enter your password to replace this ledger.', restore);
    if (!res) return false;
    replaceLedger(res.state);
    toast(`Backup restored · ${res.restored.entries} ${res.restored.entries === 1 ? 'entry' : 'entries'}`);
    return true;
  } catch (err) {
    toast(err.fields?.backup ?? err.message);
    return false;
  }
}

// ── Daily copies ──────────────────────────────────────────────────────────
// monee saves these by itself; this only lists them and puts one back.

const copyDay = (day) => (day === store.data.today ? 'Today' : shortDate(day));

function openCopiesSheet() {
  const sheet = openSheet({
    title: 'Daily copies',
    subtitle: 'monee keeps the last seven, from days when something changed.',
    width: 440,
    focusField: false,
    render: () => {
      const { days, failed } = store.data.copies;
      return [
        failed && h('p', { class: 'note-box', role: 'alert' }, 'The latest copy couldn’t be saved. Check that the disk isn’t full.'),
        days.length
          ? h(
              'ul',
              { class: 'rows copies' },
              days.map((day) =>
                h(
                  'li',
                  { class: 'copy-row' },
                  h('span', { class: 't-label' }, copyDay(day)),
                  pill('Restore', {
                    'aria-label': `Restore the copy from ${copyDay(day)}`,
                    onclick: async () => {
                      const name = day === store.data.today ? 'today’s first copy' : `the copy from ${shortDate(day)}`;
                      if (await replaceWith(name, () => api.restoreCopy(day))) sheet.close();
                    },
                  }),
                ),
              ),
            )
          : h('p', { class: 'empty' }, h('strong', null, 'No copies yet'), 'The first one is saved the next time monee opens.'),
        h(
          'p',
          { class: 't-small muted' },
          'They’re on the same disk as your ledger, so they help after a mistake, not if you lose this computer. For that, download a backup now and then and keep it somewhere else.',
        ),
        h('div', { class: 'sheet-footer' }, button({ label: 'Close', onClick: () => sheet.close() })),
      ];
    },
  });
}

add('data', 25, () => {
  const { days, failed } = store.data.copies;
  return row({
    label: 'Daily copies',
    value: failed ? 'Couldn’t save' : days.length ? `Last: ${copyDay(days[0])}` : 'None yet',
    open: openCopiesSheet,
    key: 'set-copies',
  });
});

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
    control: h('span', null, input, pill('Restore', { onclick: () => input.click(), 'aria-label': 'Restore from a backup file' })),
  });
});

// ── Delete all ────────────────────────────────────────────────────────────

function openDeleteAllSheet() {
  let typed = '';
  let error = null;
  const sheet = openSheet({
    title: 'Delete all data?',
    subtitle: 'Every entry, recurring item, category, setting and daily copy is removed. This can’t be undone.',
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
              replaceLedger(state);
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

add('data', 40, () =>
  row({
    label: 'Delete all data',
    control: pill('Delete…', { onclick: openDeleteAllSheet }),
  }),
);
