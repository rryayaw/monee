import { h } from './dom.js';
import { money } from '../format.js';

// "Recurring ───────── counts once confirmed"
export function sectionHeader(title, aside, { level = 2, id } = {}) {
  return h(
    'div',
    { class: 'section-header' },
    h(`h${level}`, { class: 'section-title', id }, title),
    h('span', { class: 'section-rule', 'aria-hidden': 'true' }),
    aside && h('span', { class: 'section-aside' }, aside),
  );
}

// One logged entry: title, a muted meta line, and the amount (blue when money in).
// With onOpen the whole row is a button (opens Edit entry).
export function entryRow(entry, { currency, numberFormat, meta, onOpen, extra } = {}) {
  const amount = money(entry.amount, currency, numberFormat, { signed: entry.amount > 0 });
  const content = [
    h(
      'span',
      { class: 'row-text' },
      h('span', { class: 'row-title' }, entry.title),
      meta && h('span', { class: 'row-meta' }, meta),
    ),
    extra,
    h('span', { class: ['row-amount', entry.amount > 0 && 'money-in'] }, amount),
  ];
  if (!onOpen) return h('div', { class: 'row' }, content);
  return h(
    'button',
    {
      type: 'button',
      class: 'row row-button',
      onclick: () => onOpen(entry),
      'aria-label': `${entry.title}, ${meta ?? ''}, ${amount}. Edit`,
    },
    content,
  );
}

// "Food & drink · 09:40"
export const entryMeta = (entry, ...more) =>
  [entry.categoryName, entry.note, ...more, entry.time].filter(Boolean).join(' · ');
