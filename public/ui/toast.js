import { h } from './dom.js';

// One toast at a time, announced politely to screen readers.
//   toast('Coffee logged · −$4.50', { action: 'Undo', onAction: () => … })
let region;
let timer;

// An open sheet covers the rest of the page, so the toast goes inside it.
function ensureRegion() {
  region ??= h('div', { class: 'toast-region', role: 'status', 'aria-live': 'polite' });
  const host = [...document.querySelectorAll('dialog[open]')].at(-1) ?? document.body;
  if (region.parentNode !== host) host.append(region);
  return region;
}

// Keeps a toast on screen when the sheet it was shown in closes.
export function keepToast(dialog) {
  if (region && dialog.contains(region)) document.body.append(region);
}

// Takes down whatever is showing. Toasts name entries and amounts, so they
// can't outlive the ledger being on screen.
export function clearToast() {
  clearTimeout(timer);
  region?.replaceChildren();
}

export function toast(message, { action, onAction, duration = 8000 } = {}) {
  const r = ensureRegion();
  clearTimeout(timer);
  const dismiss = () => {
    clearTimeout(timer);
    r.replaceChildren();
  };
  r.replaceChildren(
    h(
      'div',
      { class: 'toast' },
      h('span', { class: 'toast-message' }, message),
      action &&
        h(
          'button',
          {
            type: 'button',
            class: 'toast-action',
            onclick: async () => {
              dismiss();
              try {
                await onAction();
              } catch (err) {
                toast(err.message ?? 'That didn’t work. Try again.');
              }
            },
          },
          action,
        ),
    ),
  );
  // keep it up while the pointer or focus is on it
  const box = r.firstChild;
  const start = () => {
    timer = setTimeout(dismiss, duration);
  };
  box.addEventListener('mouseenter', () => clearTimeout(timer));
  box.addEventListener('focusin', () => clearTimeout(timer));
  box.addEventListener('mouseleave', start);
  start();
  return dismiss;
}
