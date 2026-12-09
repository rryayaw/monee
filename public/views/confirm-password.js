import { h } from '../ui/dom.js';
import { button, field } from '../ui/controls.js';
import { openSheet } from '../ui/sheet.js';
import { store } from '../store.js';
import { api } from '../api.js';

// Downloading or replacing the whole ledger needs the app password again
// when one is set. The server allows it for 5 minutes after the password was
// last entered; the page asks a little sooner so it never guesses wrong.
const WINDOW_MS = 4.5 * 60 * 1000;
let confirmedAt = 0;

export const noteConfirmed = () => {
  confirmedAt = Date.now();
};
export const forgetConfirmed = () => {
  confirmedAt = 0;
};

const needed = () => Boolean(store.data?.lock?.enabled) && Date.now() - confirmedAt > WINDOW_MS;

// Resolves true when it's fine to go ahead (no password set, confirmed
// recently, or the right password was just entered), false if cancelled.
export function ensurePassword(reason) {
  if (!needed()) return Promise.resolve(true);
  return new Promise((resolve) => {
    let ok = false;
    let password = '';
    let error = null;
    let busy = false;
    const submit = async (e) => {
      e?.preventDefault();
      if (busy) return;
      if (!password) {
        error = 'Enter your password.';
        return sheet.update();
      }
      busy = true;
      try {
        await api.confirmPassword(password);
        noteConfirmed();
        ok = true;
        sheet.close();
      } catch (err) {
        error = err.fields?.password ?? err.message;
        password = '';
        busy = false;
        sheet.update();
      }
    };
    const sheet = openSheet({
      title: 'Confirm it’s you',
      subtitle: reason,
      width: 420,
      onClose: () => resolve(ok),
      render: () => [
        h(
          'form',
          { class: 'stack', onsubmit: submit, novalidate: true },
          field({
            id: 'confirm-password',
            label: 'App password',
            type: 'password',
            name: 'password',
            autocomplete: 'current-password',
            value: password,
            error,
            onInput: (v) => {
              password = v;
            },
          }),
          h('input', { type: 'text', name: 'username', autocomplete: 'username', value: 'monee', hidden: true, readonly: true }),
          h('p', { class: 't-caption muted' }, 'You won’t be asked again for a few minutes.'),
          h(
            'div',
            { class: 'sheet-footer equal' },
            button({ label: 'Cancel', onClick: () => sheet.close() }),
            button({ label: 'Continue', kind: 'primary', type: 'submit' }),
          ),
        ),
      ],
    });
  });
}

// Runs `action`; if the server says the confirmation ran out, asks once more and retries.
export async function withPassword(reason, action) {
  if (!(await ensurePassword(reason))) return;
  try {
    return await action();
  } catch (err) {
    if (!err.reauth) throw err;
    forgetConfirmed();
    if (await ensurePassword(reason)) return action();
  }
}

// Starts a file download from a GET link, after confirming the password.
export async function downloadWithPassword(href, reason) {
  if (!(await ensurePassword(reason))) return;
  const a = h('a', { href, download: '', hidden: true });
  document.body.append(a);
  a.click();
  a.remove();
}
