import { h, mount } from './ui/dom.js';

const root = document.getElementById('app');

async function start() {
  try {
    const res = await fetch('/api/state', { headers: { Accept: 'application/json' } });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const state = await res.json();
    mount(
      root,
      h('p', { class: 'loading' }, state.ready ? 'Your ledger is ready.' : 'Let’s set up your ledger.'),
    );
  } catch {
    mount(
      root,
      h('p', { class: 'loading', role: 'alert' }, 'Monee couldn’t open your ledger. Is it still running?'),
    );
  }
}

start();
