import { h, mount, icon } from '../ui/dom.js';
import { ICONS } from '../ui/icons.js';
import { wordmark } from '../ui/binder.js';
import { api } from '../api.js';
import { noteConfirmed } from './confirm-password.js';

// Shown instead of the app while an app password is set and this browser
// isn't unlocked. Nothing from the ledger is on the page until it is.
const draft = { password: '', error: null, waitUntil: 0, busy: false, show: false, shake: false };
let timer = null;

export function resetLockScreen() {
  draft.password = '';
  draft.error = null;
  draft.busy = false;
  draft.show = false;
}

const today = () => {
  try {
    return new Intl.DateTimeFormat(undefined, { weekday: 'long', day: 'numeric', month: 'long' }).format(new Date());
  } catch {
    return '';
  }
};

export function renderLockScreen(root, { retryAfter = 0, onUnlocked }) {
  if (retryAfter > 0) draft.waitUntil = Date.now() + retryAfter * 1000;
  const redraw = () => renderLockScreen(root, { onUnlocked });
  const waitLeft = () => Math.max(0, Math.ceil((draft.waitUntil - Date.now()) / 1000));

  clearInterval(timer);
  if (waitLeft() > 0) {
    timer = setInterval(() => {
      if (!root.querySelector('.lockscreen')) return clearInterval(timer);
      if (waitLeft() === 0) clearInterval(timer);
      redraw();
    }, 1000);
  }

  async function submit(e) {
    e.preventDefault();
    if (draft.busy || waitLeft() > 0) return;
    if (!draft.password) {
      draft.error = 'Enter your password.';
      draft.shake = true;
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
      draft.shake = true;
      redraw();
      requestAnimationFrame(() => document.getElementById('lock-password')?.focus());
    }
  }

  const wait = waitLeft();
  const errorId = 'lock-error';
  const message = wait > 0 ? `Too many tries. You can try again in ${wait} s.` : draft.error;
  // The field is rebuilt on every draw, so it shakes only on the draw right
  // after a failed try, not on the countdown's redraws.
  const shake = draft.shake;
  draft.shake = false;
  const focused = document.activeElement?.id === 'lock-password' || !root.querySelector('.lockscreen');

  const input = h('input', {
    id: 'lock-password',
    class: 'lock-input',
    type: draft.show ? 'text' : 'password',
    name: 'password',
    autocomplete: 'current-password',
    placeholder: 'Password',
    'aria-label': 'Password',
    spellcheck: 'false',
    autocapitalize: 'off',
    value: draft.password,
    disabled: wait > 0 || draft.busy,
    'aria-invalid': message ? 'true' : null,
    'aria-describedby': message ? errorId : null,
    oninput: (e) => {
      draft.password = e.target.value;
    },
  });

  mount(
    root,
    h(
      'div',
      { class: 'lockscreen' },
      h(
        'main',
        { class: 'lock-panel' },
        h('div', { class: 'lock-brand' }, wordmark(), h('span', { class: 'lock-date' }, today())),
        h('span', { class: 'lock-badge', 'aria-hidden': 'true' }, icon(ICONS.lock, { size: 22 })),
        h(
          'div',
          { class: 'lock-titles' },
          h('h1', { class: 'lock-title' }, 'Welcome back'),
          h('p', { class: 'lock-sub' }, 'Enter your app password to open your ledger.'),
        ),
        h(
          'form',
          { class: 'lock-form', onsubmit: submit, novalidate: true },
          h('input', { type: 'text', name: 'username', autocomplete: 'username', value: 'monee', hidden: true, readonly: true }),
          h(
            'div',
            {
              class: ['lock-field', message && 'has-error', shake && 'shake'],
            },
            icon(ICONS.key, { size: 16 }),
            input,
            h(
              'button',
              {
                type: 'button',
                class: 'lock-eye',
                'aria-label': 'Show password',
                'aria-pressed': String(draft.show),
                title: draft.show ? 'Hide password' : 'Show password',
                onclick: () => {
                  draft.show = !draft.show;
                  redraw();
                  document.getElementById('lock-password')?.focus();
                },
              },
              icon(draft.show ? ICONS.eyeOff : ICONS.eye),
            ),
            h(
              'button',
              {
                type: 'submit',
                class: ['lock-go', draft.busy && 'is-busy'],
                'aria-label': draft.busy ? 'Checking…' : 'Unlock',
                title: 'Unlock',
                disabled: wait > 0 || draft.busy,
              },
              draft.busy ? h('span', { class: 'lock-spinner', 'aria-hidden': 'true' }) : icon(ICONS.arrowRight),
            ),
          ),
          h('p', { class: 'lock-error', id: errorId, role: 'alert' }, message ?? ''),
        ),
        h(
          'p',
          { class: 'lock-foot' },
          'Forgot it? Stop monee and run ',
          h('code', null, 'monee --reset-password'),
        ),
      ),
    ),
  );
  document.title = 'Locked · monee.';
  if (focused) document.getElementById('lock-password')?.focus();
}
