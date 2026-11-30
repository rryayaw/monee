import { h, mount } from './ui/dom.js';
import { api } from './api.js';
import { store } from './store.js';
import { binder, tabFromHash, TABS } from './ui/binder.js';

const root = document.getElementById('app');

function placeholder(tab) {
  const label = TABS.find((t) => t.id === tab).label;
  return h('h1', { class: 't-page-title' }, label);
}

function render() {
  const { data, ui } = store;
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
      content: placeholder(ui.tab),
    }),
  );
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
