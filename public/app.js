import { h, mount, icon } from './ui/dom.js';
import { ICONS } from './ui/icons.js';
import { api, whenLocked } from './api.js';
import { setLockNow } from './lock-now.js';
import { store } from './store.js';
import { binder, tabFromHash, TABS } from './ui/binder.js';
import { resetIds } from './ui/controls.js';
import { captureFocus, restoreFocus } from './ui/focus.js';
import { renderLog, readyToType, setEntryOpener } from './views/log.js';
import { openEntrySheet } from './views/entry-sheet.js';
import { renderHome } from './views/home.js';
import { renderHistory, resetHistory } from './views/history.js';
import { renderSettings } from './views/settings.js';
import { renderOnboarding } from './views/onboarding.js';
import { renderLockScreen } from './views/lock-screen.js';
import { forgetConfirmed } from './views/confirm-password.js';
import { toast, clearToast } from './ui/toast.js';
import { forgetAll } from './views/common.js';
import './views/settings-sheets.js';
import './views/currency-sheet.js';
import './views/data-settings.js';
import './views/security-settings.js';
import './views/phone-settings.js';

setEntryOpener(openEntrySheet);

const VIEWS = { home: renderHome, log: renderLog, history: renderHistory, settings: renderSettings };

const root = document.getElementById('app');

function placeholder(tab) {
  const label = TABS.find((t) => t.id === tab).label;
  return h('h1', { class: 't-page-title' }, label);
}

// Switches between the one-column card and the full-page layout. Hidden on
// phones, where both layouts are the same width.
function layoutToggle(expanded) {
  // One fixed name with aria-pressed, so screen readers announce "Full page, toggle button, pressed".
  return h(
    'button',
    {
      class: 'icon-btn wide-only',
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
    if (tab === 'log') readyToType();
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
  clearToast();
  forgetAll();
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
  if (refreshPending) refresh();
}, 5000);

// ── Fresh data when coming back ───────────────────────────────────────────
// The same ledger can be open on the computer and a phone, so coming back to
// the app reloads it (and picks up a new day after midnight). It waits while
// a sheet is open or a field is being typed in, so nothing half-typed is lost.
let refreshing = false;
let refreshPending = false;
let lastRefresh = 0;

const busyEditing = () => {
  if (document.querySelector('dialog[open]')) return true;
  const el = document.activeElement;
  // a field with nothing in it yet has nothing to lose
  return Boolean(el && root.contains(el) && el.matches('input, textarea, select, [contenteditable]') && el.value !== '');
};

async function refresh() {
  if (locked || !store.data || refreshing) return;
  if (busyEditing()) {
    refreshPending = true;
    return;
  }
  if (Date.now() - lastRefresh < 2500) return;
  refreshing = true;
  refreshPending = false;
  try {
    const data = await api.state();
    if (locked || busyEditing()) {
      refreshPending = !locked;
      return;
    }
    // A new entriesVersion makes Home, Log and History reload their lists too.
    store.setData({ ...data, entriesVersion: (store.data?.entriesVersion ?? 0) + 1 });
  } catch (err) {
    // 401 shows the lock screen by itself; otherwise keep what's on screen.
    if (err.status !== 401) toast('Couldn’t refresh. Is the computer running monee awake?');
  } finally {
    refreshing = false;
    lastRefresh = Date.now();
  }
}

// Coming back to the tab or the Home Screen app: check it wasn't locked
// meanwhile (idle, or another tab), then reload.
async function onReturn() {
  if (locked || !store.data) return;
  if (lockSettings()) {
    try {
      const status = await api.lockStatus();
      if (status.enabled && !status.unlocked) return showLock(status.retryAfter);
    } catch {
      // not reachable; refresh() says so
    }
  }
  refresh();
}
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') onReturn();
});
window.addEventListener('pageshow', (e) => {
  if (e.persisted) onReturn();
});

// monee isn't reachable (stopped, or the computer is asleep): say so with a
// way to try again instead of a dead end.
function showOffline(message) {
  mount(
    root,
    h(
      'div',
      { class: 'offline', role: 'alert' },
      h('p', { class: 'offline-title' }, 'Can’t reach monee'),
      h('p', { class: 'offline-text' }, message),
      h('button', { type: 'button', class: 'btn btn-primary', onclick: () => {
        mount(root, h('p', { class: 'loading' }, 'Opening your ledger…'));
        start();
      } }, 'Try again'),
    ),
  );
}

async function openApp() {
  let data;
  try {
    data = await api.state();
  } catch (err) {
    if (err.status !== 401) showOffline(err.message);
    return;
  }
  // "Start in full page" decides the layout each time monee opens.
  store.data = data;
  // Hidden Home numbers are hidden again each time it opens or unlocks.
  store.ui = { ...store.ui, expanded: Boolean(data.settings?.startExpanded), balanceShown: false, tab: tabFromHash(location.hash) };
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
    showOffline(err.message);
    return;
  }
  if (status.enabled && !status.unlocked) showLock(status.retryAfter);
  else openApp();
}

start();
