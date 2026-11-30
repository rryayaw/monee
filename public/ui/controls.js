import { h } from './dom.js';

// Ids are numbered in drawing order and reset before each redraw, so the same
// control gets the same id every time and focus can be put back on it.
let uid = 0;
export const nextId = (prefix = 'f') => `${prefix}-${++uid}`;
export const resetIds = () => {
  uid = 0;
};

// kind: primary (black), secondary (outlined), text (no box) or pill (small outlined)
export function button({ label, kind = 'secondary', onClick, type = 'button', ...rest }) {
  return h('button', { class: ['btn', `btn-${kind}`, rest.class], type, onclick: onClick, ...omit(rest, 'class') }, label);
}

// Purchase / Income style switch. Arrow keys move between options.
export function segmented({ label, options, value, onChange, name = nextId('seg') }) {
  const buttons = options.map((o) =>
    h(
      'button',
      {
        type: 'button',
        role: 'radio',
        class: 'segment',
        dataset: { key: `${name}:${o.value}` },
        'aria-checked': String(o.value === value),
        tabindex: o.value === value ? '0' : '-1',
        onclick: () => onChange(o.value),
      },
      o.label,
    ),
  );
  return h(
    'div',
    { class: 'segmented', role: 'radiogroup', 'aria-label': label, id: name, onkeydown: arrowKeys(options, value, onChange) },
    buttons,
  );
}

// Category-style chips: pick one. `onAdd` shows a "+ New" chip at the end.
export function chips({ label, options, value, onChange, onAdd, addLabel = '+ New', name = nextId('chips') }) {
  return h(
    'div',
    { class: 'chips', id: name, role: 'radiogroup', 'aria-label': label, onkeydown: arrowKeys(options, value, onChange) },
    options.map((o) =>
      h(
        'button',
        {
          type: 'button',
          role: 'radio',
          class: 'chip',
          dataset: { key: `${name}:${o.value}` },
          'aria-checked': String(o.value === value),
          tabindex: o.value === value || (value == null && o === options[0]) ? '0' : '-1',
          onclick: () => onChange(o.value),
        },
        o.label,
      ),
    ),
    onAdd && h('button', { type: 'button', class: 'chip chip-add', dataset: { key: `${name}:add` }, onclick: onAdd }, addLabel),
  );
}

// Underlined text field with a small label above, as in Figma.
export function field({ label, value = '', placeholder = '', type = 'text', error, onInput, onChange, id = nextId(), ...attrs }) {
  const errorId = error ? `${id}-error` : null;
  return h(
    'div',
    { class: ['field', error && 'has-error'] },
    h('label', { class: 'field-label', for: id }, label),
    h('input', {
      id,
      class: 'field-input',
      type,
      value,
      placeholder,
      'aria-invalid': error ? 'true' : null,
      'aria-describedby': errorId,
      oninput: onInput && ((e) => onInput(e.target.value)),
      onchange: onChange && ((e) => onChange(e.target.value)),
      ...attrs,
    }),
    error && h('p', { class: 'field-error', id: errorId }, error),
  );
}

// On/off switch. Blue when on.
export function toggle({ label, checked, onChange, id = nextId('sw') }) {
  return h(
    'button',
    {
      id,
      type: 'button',
      role: 'switch',
      class: 'switch',
      'aria-checked': String(Boolean(checked)),
      'aria-label': label,
      onclick: () => onChange(!checked),
    },
    h('span', { class: 'switch-knob', 'aria-hidden': 'true' }),
  );
}

// Left/right (and up/down) arrows move the choice in a radio group.
function arrowKeys(options, value, onChange) {
  return (e) => {
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
    if (!step) return;
    e.preventDefault();
    const i = Math.max(0, options.findIndex((o) => o.value === value));
    const next = options[(i + step + options.length) % options.length];
    onChange(next.value);
    // focus follows the choice once the view has redrawn
    requestAnimationFrame(() => {
      const group = e.currentTarget?.id ? document.getElementById(e.currentTarget.id) : null;
      (group ?? document).querySelector('[role="radio"][aria-checked="true"]')?.focus();
    });
  };
}

function omit(obj, ...keys) {
  const out = { ...obj };
  for (const k of keys) delete out[k];
  return out;
}
