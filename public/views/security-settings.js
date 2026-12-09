import { h } from '../ui/dom.js';
import { button, field } from '../ui/controls.js';
import { openSheet } from '../ui/sheet.js';
import { toast } from '../ui/toast.js';
import { store } from '../store.js';
import { api } from '../api.js';
import { lockNow } from '../lock-now.js';
import { noteConfirmed } from './confirm-password.js';
import { ROWS, row } from './settings.js';

const add = (order, render) => {
  render.order = order;
  ROWS.security.push(render);
};

const MIN_LENGTH = 8;
const LOCK_AFTER = [1, 5, 15, 60];
const minutes = (m) => (m === 60 ? '1 hour' : `${m} minute${m === 1 ? '' : 's'}`);
const lockInfo = () => store.data.lock ?? { enabled: false, idleMinutes: 15 };

// Set, change or turn off the app password. Changing or turning it off needs
// the current one; the server checks it (and slows down repeated wrong tries).
export function openPasswordSheet() {
  const enabled = lockInfo().enabled;
  const draft = { current: '', password: '', confirm: '', show: false, busy: false };
  let errors = {};

  const finish = (status, message) => {
    store.patch({ lock: { enabled: status.enabled, idleMinutes: status.idleMinutes } });
    sheet.close();
    toast(message);
  };
  const fail = (err) => {
    errors = err.fields ?? {};
    if (!Object.keys(errors).length) errors = { form: err.message };
    draft.busy = false;
    sheet.update();
  };

  async function save(e) {
    e?.preventDefault();
    if (draft.busy) return;
    errors = {};
    if (enabled && !draft.current) errors.current = 'Enter your current password.';
    if ([...draft.password].length < MIN_LENGTH) errors.password = `Use at least ${MIN_LENGTH} characters.`;
    else if (draft.confirm !== draft.password) errors.confirm = 'The two passwords don’t match.';
    if (Object.keys(errors).length) return sheet.update();
    draft.busy = true;
    try {
      const status = await api.setPassword({ current: enabled ? draft.current : undefined, password: draft.password });
      noteConfirmed();
      finish(status, enabled ? 'Password changed. Other browsers were signed out.' : 'App password is on');
    } catch (err) {
      fail(err);
    }
  }

  async function turnOff() {
    if (draft.busy) return;
    errors = draft.current ? {} : { current: 'Enter your current password to turn it off.' };
    if (errors.current) return sheet.update();
    draft.busy = true;
    try {
      finish(await api.removePassword(draft.current), 'App password is off');
    } catch (err) {
      fail(err);
    }
  }

  const passwordField = (key, label, autocomplete, extra = {}) =>
    field({
      id: `pw-${key}`,
      label,
      type: draft.show ? 'text' : 'password',
      name: key === 'current' ? 'current-password' : `new-${key}`,
      autocomplete,
      value: draft[key],
      error: errors[key],
      maxlength: '128',
      spellcheck: 'false',
      autocapitalize: 'off',
      onInput: (v) => {
        draft[key] = v;
      },
      ...extra,
    });

  const sheet = openSheet({
    title: enabled ? 'App password' : 'Set an app password',
    subtitle: enabled
      ? 'Change it, or turn it off.'
      : 'monee will ask for it when it opens and after it sits idle.',
    render: () => [
      h(
        'form',
        { class: 'stack', onsubmit: save, novalidate: true },
        enabled && passwordField('current', 'Current password', 'current-password'),
        passwordField('password', enabled ? 'New password' : 'Password', 'new-password', {
          'aria-describedby': errors.password ? 'pw-password-error pw-hint' : 'pw-hint',
        }),
        h(
          'p',
          { class: 't-caption muted', id: 'pw-hint' },
          `At least ${MIN_LENGTH} characters. A few words together is easy to remember and hard to guess.`,
        ),
        passwordField('confirm', enabled ? 'New password again' : 'Password again', 'new-password'),
        h(
          'label',
          { class: 'check-row t-small' },
          h('input', {
            type: 'checkbox',
            checked: draft.show,
            onchange: (e) => {
              draft.show = e.target.checked;
              sheet.update();
            },
          }),
          'Show passwords',
        ),
        h(
          'p',
          { class: 'note-box t-small' },
          'There’s no account and no reset email. If you forget it, stop monee and run ',
          h('code', null, 'monee --reset-password'),
          '. The password locks the app, it doesn’t encrypt your ledger file.',
        ),
        // lets password managers file the password under "monee"
        h('input', { type: 'text', name: 'username', autocomplete: 'username', value: 'monee', hidden: true, readonly: true }),
        errors.form && h('p', { class: 'field-error', role: 'alert' }, errors.form),
        h(
          'div',
          { class: 'sheet-footer' },
          enabled && button({ label: 'Turn off', kind: 'text', class: 'push', onClick: turnOff }),
          button({ label: 'Cancel', onClick: () => sheet.close() }),
          button({ label: enabled ? 'Save' : 'Turn on', kind: 'primary', type: 'submit' }),
        ),
      ),
    ],
  });
}

async function saveLockAfter(value) {
  try {
    const status = await api.setLockAfter(Number(value));
    store.patch({ lock: { enabled: status.enabled, idleMinutes: status.idleMinutes } });
    toast(`monee will lock after ${minutes(status.idleMinutes)} idle`);
  } catch (err) {
    toast(err.message);
  }
}

add(10, () =>
  row({
    label: 'App password',
    description: lockInfo().enabled
      ? 'Asked for when monee opens and after it sits idle.'
      : 'Lock monee with a password on this computer.',
    value: lockInfo().enabled ? 'On' : 'Off',
    open: openPasswordSheet,
    key: 'set-password',
  }),
);

add(20, () =>
  lockInfo().enabled
    ? row({
        label: 'Lock after',
        description: 'Time with no clicks or typing.',
        control: h(
          'select',
          { id: 'set-lock-after', class: 'metric-select small', 'aria-label': 'Lock after', onchange: (e) => saveLockAfter(e.target.value) },
          LOCK_AFTER.map((m) => h('option', { value: String(m), selected: m === lockInfo().idleMinutes }, minutes(m))),
        ),
      })
    : null,
);

add(30, () =>
  lockInfo().enabled
    ? row({
        label: 'Lock now',
        description: 'Hide your ledger until the password is entered.',
        control: h('button', { type: 'button', class: 'btn btn-pill', onclick: lockNow }, 'Lock'),
      })
    : null,
);
