import { h } from './dom.js';
import { shortDate } from '../format.js';

export const TABS = [
  { id: 'home', label: 'Home' },
  { id: 'log', label: 'Log' },
  { id: 'history', label: 'History' },
  { id: 'settings', label: 'Settings' },
];

export const tabFromHash = (hash) => {
  const id = String(hash ?? '').replace(/^#\/?/, '');
  return TABS.some((t) => t.id === id) ? id : 'home';
};

export function wordmark() {
  return h('span', { class: 'wordmark', 'aria-label': 'monee' }, 'monee', h('span', { class: 'dot', 'aria-hidden': 'true' }, '.'));
}

// The binder: tabs, then a card with the header and the current tab's view.
export function binder({ tab, expanded, today, actions = [], content }) {
  const current = TABS.find((t) => t.id === tab) ?? TABS[0];
  return h(
    'div',
    { class: ['binder', expanded && 'is-expanded'] },
    h(
      'nav',
      { class: 'tabs', 'aria-label': 'Sections' },
      TABS.map((t) =>
        h('a', { class: 'tab', href: `#${t.id}`, dataset: { key: `tab-${t.id}` }, 'aria-current': t.id === current.id ? 'page' : null }, t.label),
      ),
    ),
    h(
      'main',
      { class: 'card', id: 'main', 'aria-label': current.label },
      h(
        'header',
        { class: 'card-header' },
        wordmark(),
        h('span', { class: 'today' }, shortDate(today)),
        h('span', { class: 'spacer' }),
        actions,
      ),
      content,
    ),
  );
}
