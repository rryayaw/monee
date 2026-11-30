import { h, mount, icon } from './ui/dom.js';
import { ICONS } from './ui/icons.js';
import { api } from './api.js';
import { store } from './store.js';
import { binder, tabFromHash, TABS } from './ui/binder.js';
import { resetIds } from './ui/controls.js';
import { renderLog } from './views/log.js';

const VIEWS = { log: renderLog };

const root = document.getElementById('app');

function placeholder(tab) {
  const label = TABS.find((t) => t.id === tab).label;
  return h('h1', { class: 't-page-title' }, label);
}

// Switches between the one-column card and the full-page layout.
function layoutToggle(expanded) {
  // One fixed name with aria-pressed, so screen readers announce "Full page, toggle button, pressed".
  return h(
    'button',
    {
      class: 'icon-btn',
      type: 'button',
      title: expanded ? 'Back to compact' : 'Full page',
      'aria-label': 'Full page',
      'aria-pressed': String(expanded),
      onclick: () => store.setUi({ expanded: !store.ui.expanded }),
    },
    icon(expanded ? ICONS.minimize : ICONS.maximize),
  );
}

// Remembers the focused control (and caret) so a redraw doesn't steal focus.
function captureFocus() {
  const el = document.activeElement;
  if (!el || el === document.body || !root.contains(el)) return null;
  return {
    key: el.dataset?.key,
    id: el.id,
    start: el.selectionStart ?? null,
    end: el.selectionEnd ?? null,
  };
}

function restoreFocus(saved) {
  if (!saved) return;
  const el =
    (saved.key && root.querySelector(`[data-key="${CSS.escape(saved.key)}"]`)) ||
    (saved.id && document.getElementById(saved.id));
  if (!el) return;
  el.focus({ preventScroll: true });
  if (saved.start !== null && typeof el.setSelectionRange === 'function') {
    try {
      el.setSelectionRange(saved.start, saved.end);
    } catch {
      // date/time inputs have no caret
    }
  }
}

function render() {
  const { data, ui } = store;
  const focus = captureFocus();
  resetIds();
  if (!data.ready) {
    mount(root, h('p', { class: 'loading' }, 'Let’s set up your ledger.'));
    return;
  }
  mount(
    root,
    binder({
      tab: ui.tab,
      expanded: ui.expanded,
      today: data.today,
      actions: layoutToggle(ui.expanded),
      content: (VIEWS[ui.tab] ?? placeholder)(ui.tab),
    }),
  );
  restoreFocus(focus);
}

function syncTab() {
  const tab = tabFromHash(location.hash);
  if (tab !== store.ui.tab) store.setUi({ tab });
  document.title = `${TABS.find((t) => t.id === tab).label} · monee.`;
}

async function start() {
  try {
    const data = await api.state();
    // "Start in full page" decides the layout each time Monee opens.
    store.setUi({ expanded: Boolean(data.settings?.startExpanded), tab: tabFromHash(location.hash) });
    store.setData(data);
  } catch (err) {
    mount(root, h('p', { class: 'loading', role: 'alert' }, err.message));
    return;
  }
  store.subscribe(render);
  window.addEventListener('hashchange', syncTab);
  syncTab();
  render();
}

start();
