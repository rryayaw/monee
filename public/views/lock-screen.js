import { h, mount, icon } from '../ui/dom.js';
import { ICONS } from '../ui/icons.js';
import { button, field } from '../ui/controls.js';
import { wordmark } from '../ui/binder.js';
import { api } from '../api.js';
import { noteConfirmed } from './confirm-password.js';

// Shown instead of the app while an app password is set and this browser
// isn't unlocked. Nothing from the ledger is on the page until it is.
const draft = { password: '', error: null, waitUntil: 0, busy: false };
let timer = null;

export function resetLockScreen() {
  draft.password = '';
  draft.error = null;
  draft.busy = false;
}

export function renderLockScreen(root, { retryAfter = 0, onUnlocked }) {
  if (retryAfter > 0) draft.waitUntil = Date.now() + retryAfter * 1000;
  const redraw = () => renderLockScreen(root, { onUnlocked });
  const waitLeft = () => Math.max(0, Math.ceil((draft.waitUntil - Date.now()) / 1000));

  clearInterval(timer);
  if (waitLeft() > 0) {
    timer = setInterval(() => {
      if (!root.querySelector('.lock-card')) return clearInterval(timer);
      if (waitLeft() === 0) clearInterval(timer);
      redraw();
    }, 1000);
  }

  async function submit(e) {
    e.preventDefault();
    if (draft.busy || waitLeft() > 0) return;
    if (!draft.password) {
      draft.error = 'Enter your password.';
      return redraw();
    }
    draft.busy = true;
    redraw();
    try {
      await api.unlock(draft.password);
      noteConfirmed(); // unlocking counts as entering the password
      resetLockScreen();
      onUnlocked();
      return;
    } catch (err) {
      draft.error = err.fields?.password ?? err.message;
      if (err.status === 429) draft.waitUntil = Date.now() + (Number(err.retryAfter) || 30) * 1000;
      draft.password = '';
      draft.busy = false;
      redraw();
      requestAnimationFrame(() => document.getElementById('lock-password')?.focus());
    }
  }

  const wait = waitLeft();
  const focused = document.activeElement?.id === 'lock-password' || !root.querySelector('.lock-card');
  mount(
    root,
    h(
      'div',
      { class: 'onboard lock' },
      h('div', { class: 'onboard-top' }, wordmark()),
      h(
        'main',
        { class: 'onboard-card lock-card' },
        h('span', { class: 'lock-badge', 'aria-hidden': 'true' }, icon(ICONS.lock, { size: 20 })),
        h(
          'div',
          { class: 'page-head' },
          h('h1', { class: 't-page-title' }, 'monee is locked'),
          h('p', { class: 't-label muted' }, 'Enter your app password to open your ledger.'),
        ),
        h(
          'form',
          { class: 'stack', onsubmit: submit, novalidate: true },
          // lets password managers file the password under "monee"
          h('input', { type: 'text', name: 'username', autocomplete: 'username', value: 'monee', hidden: true, readonly: true }),
          field({
            id: 'lock-password',
            label: 'Password',
            type: 'password',
            name: 'password',
            autocomplete: 'current-password',
            value: draft.password,
            error: draft.error,
            disabled: wait > 0,
            onInput: (v) => {
              draft.password = v;
            },
          }),
          wait > 0 && h('p', { class: 't-small muted', role: 'status' }, `You can try again in ${wait} s.`),
          h(
            'div',
            { class: 'onboard-foot' },
            h('span', { class: 'grow' }),
            button({ label: draft.busy ? 'Checking…' : 'Unlock', kind: 'primary', type: 'submit', disabled: draft.busy || wait > 0 }),
          ),
        ),
        h(
          'p',
          { class: 't-caption muted' },
          'Forgot it? Stop monee and run ',
          h('code', null, 'monee --reset-password'),
          ' on this computer.',
        ),
      ),
    ),
  );
  document.title = 'Locked · monee.';
  if (focused) document.getElementById('lock-password')?.focus();
}
