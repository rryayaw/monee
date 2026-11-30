import { h, mount } from './ui/dom.js';
import { api } from './api.js';
import { store } from './store.js';

const root = document.getElementById('app');

function render() {
  const { data } = store;
  mount(root, h('p', { class: 'loading' }, data.ready ? 'Your ledger is ready.' : 'Let’s set up your ledger.'));
}

async function start() {
  try {
    const data = await api.state();
    // "Start in full page" decides the layout each time Monee opens.
    store.setUi({ expanded: Boolean(data.settings?.startExpanded) });
    store.setData(data);
  } catch (err) {
    mount(root, h('p', { class: 'loading', role: 'alert' }, err.message));
    return;
  }
  store.subscribe(render);
  render();
}

start();
