import { h, mount, icon } from './ui/dom.js';
import { ICONS } from './ui/icons.js';
import { api } from './api.js';
import { store } from './store.js';
import { binder, tabFromHash, TABS } from './ui/binder.js';
import { resetIds } from './ui/controls.js';
import { captureFocus, restoreFocus } from './ui/focus.js';
import { renderLog, setEntryOpener } from './views/log.js';
import { openEntrySheet } from './views/entry-sheet.js';
import { renderHome, setPeek } from './views/home.js';
import { renderHistory, resetHistory } from './views/history.js';
import { renderSettings } from './views/settings.js';
import { renderOnboarding } from './views/onboarding.js';
import './views/settings-sheets.js';
import './views/currency-sheet.js';
import './views/data-settings.js';

setEntryOpener(openEntrySheet);

const VIEWS = { home: renderHome, log: renderLog, history: renderHistory, settings: renderSettings };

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

function render() {
  const { data, ui } = store;
  const focus = captureFocus(root);
  resetIds();
  if (!data.ready) {
    document.title = 'Welcome · monee.';
    renderOnboarding(root);
    restoreFocus(root, focus);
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
  restoreFocus(root, focus);
}

function syncTab() {
  const tab = tabFromHash(location.hash);
  if (tab !== store.ui.tab) {
    setPeek(null); // Home always comes back to your default big number
    resetHistory();
    store.setUi({ tab });
  }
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
