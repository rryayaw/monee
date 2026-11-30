import { h } from './dom.js';

// One toast at a time, announced politely to screen readers.
//   toast('Coffee logged · −$4.50', { action: 'Undo', onAction: () => … })
let region;
let timer;

function ensureRegion() {
  if (!region) {
    region = h('div', { class: 'toast-region', role: 'status', 'aria-live': 'polite' });
    document.body.append(region);
  }
  return region;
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
