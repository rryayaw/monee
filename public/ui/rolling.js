import { h } from './dom.js';

// A big number whose digits roll when it changes. One is on screen at a time.
// Redraws replace the whole view, so a roll that's under way carries on from
// the moment it had reached instead of starting over.
const STAGGER = 35;
const ROLL = 550;
let shown = null; // { text, from, at }

export function forgetNumber() {
  shown = null;
}

const isDigit = (c) => c >= '0' && c <= '9';

export function rollingNumber(text) {
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (shown?.text !== text) shown = { text, from: still ? null : (shown?.text ?? null), at: performance.now() };
  const { from, at } = shown;
  const elapsed = performance.now() - at;
  // Long amounts get smaller type, so they stay on one line on a phone.
  const size = text.length > 12 ? 'is-long' : text.length > 9 ? 'is-medium' : null;
  if (!from || elapsed > ROLL + STAGGER * text.length) return h('span', { class: ['roll', size] }, text);
  const chars = [...text];
  const number = h(
    'span',
    { class: ['roll', size] },
    h('span', { class: 'visually-hidden' }, text),
    chars.map((c, i) => {
      // lined up from the right, so cents roll into cents
      const old = from[from.length - (chars.length - i)] ?? '';
      if (!isDigit(c) || c === old) return h('span', { 'aria-hidden': 'true' }, c);
      const column = h('span', { class: 'roll-column' }, h('b', null, isDigit(old) ? old : ' '), h('b', null, c));
      column.style.animationDelay = `${i * STAGGER - elapsed}ms`;
      return h('span', { class: 'roll-digit', 'aria-hidden': 'true' }, column);
    }),
  );
  // back to plain text once the last digit has landed
  let rolling = number.querySelectorAll('.roll-column').length;
  number.addEventListener('animationend', () => {
    rolling -= 1;
    if (rolling === 0) number.replaceChildren(text);
  });
  return number;
}
