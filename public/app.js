import { h, mount, icon } from './ui/dom.js';
import { ICONS } from './ui/icons.js';
import { api, whenLocked } from './api.js';
import { setLockNow } from './lock-now.js';
import { store } from './store.js';
import { binder, tabFromHash, TABS } from './ui/binder.js';
import { resetIds } from './ui/controls.js';
import { captureFocus, restoreFocus } from './ui/focus.js';
import { renderLog, setEntryOpener } from './views/log.js';
import { openEntrySheet } from './views/entry-sheet.js';
import { renderHome } from './views/home.js';
import { renderHistory, resetHistory } from './views/history.js';
import { renderSettings } from './views/settings.js';
import { renderOnboarding } from './views/onboarding.js';
import { renderLockScreen } from './views/lock-screen.js';
import { forgetConfirmed } from './views/confirm-password.js';
import './views/settings-sheets.js';
import './views/currency-sheet.js';
import './views/data-settings.js';
import './views/security-settings.js';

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

// Locks the app without waiting for the server: closes any open sheet and
// drops the ledger data from the page.
function lockButton() {
  return h(
    'button',
    { class: 'icon-btn', type: 'button', title: 'Lock now', 'aria-label': 'Lock now', onclick: lockNow },
    icon(ICONS.lock),
  );
}

function render() {
  if (locked) return;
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
      actions: [data.lock?.enabled && lockButton(), layoutToggle(ui.expanded)],
      content: (VIEWS[ui.tab] ?? placeholder)(ui.tab),
    }),
  );
  restoreFocus(root, focus);
}

function syncTab() {
  if (locked) return;
  const tab = tabFromHash(location.hash);
  if (tab !== store.ui.tab) {
    resetHistory();
    store.setUi({ tab });
  }
  document.title = `${TABS.find((t) => t.id === tab).label} · monee.`;
}

// ── App password ──────────────────────────────────────────────────────────
// The server decides who's unlocked; the page follows. While locked, no
// ledger data is kept in the page.
let locked = false;
let listening = false;

function showLock(retryAfter = 0) {
  locked = true;
  forgetConfirmed();
  for (const d of document.querySelectorAll('dialog')) d.close();
  store.data = null;
  resetHistory();
  renderLockScreen(root, { retryAfter, onUnlocked: openApp });
  window.scrollTo(0, 0);
}

async function lockNow() {
  try {
    await api.lock();
  } catch {
    // locks on the page anyway; the server ends idle sessions by itself
  }
  showLock();
}
setLockNow(lockNow);
whenLocked(() => {
  if (!locked) showLock();
});

// Locks after the chosen idle time with no clicks or keys, and keeps the
// server's session alive (at most once a minute) while someone is using it.
let lastActive = Date.now();
let lastPing = Date.now();
const lockSettings = () => (!locked && store.data?.lock?.enabled ? store.data.lock : null);
function noteActivity() {
  lastActive = Date.now();
  if (lockSettings() && lastActive - lastPing > 60_000) {
    lastPing = lastActive;
    api.ping().catch(() => {});
  }
}
for (const type of ['pointerdown', 'keydown', 'wheel', 'touchstart']) {
  window.addEventListener(type, noteActivity, { capture: true, passive: true });
}
setInterval(() => {
  const lock = lockSettings();
  if (lock && Date.now() - lastActive >= lock.idleMinutes * 60_000) lockNow();
}, 5000);
// Coming back to the tab: check it wasn't locked meanwhile (idle, or another tab).
document.addEventListener('visibilitychange', async () => {
  if (document.visibilityState !== 'visible' || !lockSettings()) return;
  try {
    const status = await api.lockStatus();
    if (status.enabled && !status.unlocked) showLock(status.retryAfter);
  } catch {
    // not running; the next request will say so
  }
});

async function openApp() {
  let data;
  try {
    data = await api.state();
  } catch (err) {
    if (err.status !== 401) mount(root, h('p', { class: 'loading', role: 'alert' }, err.message));
    return;
  }
  // "Start in full page" decides the layout each time Monee opens.
  store.data = data;
  store.ui = { ...store.ui, expanded: Boolean(data.settings?.startExpanded), tab: tabFromHash(location.hash) };
  locked = false;
  lastActive = Date.now();
  lastPing = Date.now();
  if (!listening) {
    listening = true;
    store.subscribe(render);
    window.addEventListener('hashchange', syncTab);
  }
  syncTab();
  render();
}

async function start() {
  let status;
  try {
    status = await api.lockStatus();
  } catch (err) {
    mount(root, h('p', { class: 'loading', role: 'alert' }, err.message));
    return;
  }
  if (status.enabled && !status.unlocked) showLock(status.retryAfter);
  else openApp();
}

start();
