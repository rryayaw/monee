// The app's state in one place. Views read `store.data` and re-render when
// `store.subscribe` tells them something changed.
//
//   data: what /api/state returned (account, settings, categories, …)
//   ui:   which tab is open, whether the binder is expanded, and whether
//         Home's hidden numbers have been shown

const listeners = new Set();

export const store = {
  data: null,
  ui: { tab: 'home', expanded: false, balanceShown: false },

  subscribe(fn) {
    listeners.add(fn);
    return () => listeners.delete(fn);
  },

  // Replaces the whole app state (first load, restore, currency change).
  setData(data) {
    this.data = data;
    notify('data');
  },

  // Merges part of an API response (e.g. { summary } or { categories }).
  patch(partial) {
    this.data = { ...this.data, ...partial };
    notify('data');
  },

  setUi(partial) {
    this.ui = { ...this.ui, ...partial };
    notify('ui');
  },
};

function notify(what) {
  for (const fn of listeners) fn(what);
}
