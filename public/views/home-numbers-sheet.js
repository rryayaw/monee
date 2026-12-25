import { h } from '../ui/dom.js';
import { button } from '../ui/controls.js';
import { openSheet } from '../ui/sheet.js';
import { store } from '../store.js';
import { fmt, numbersHidden, MASK } from './common.js';
import { saveSetting } from './settings.js';
import { METRICS, METRIC_HELP, SIGNED, shownMetric, metricLabel, homeMetrics } from './metrics.js';

// The ways Home can lay out its numbers. `preview` is a tiny sketch of the
// layout: rows of blocks, each [width share, height in px].
export const LAYOUTS = [
  { id: 'single', label: 'Single', help: 'One big number', preview: [[[1, 16]]] },
  { id: 'spotlight', label: 'Spotlight', help: 'One big, the rest small', preview: [[[1, 14]], [[1, 6], [1, 6], [1, 6]]] },
  { id: 'tiles', label: 'Tiles', help: 'All the same size', preview: [[[1, 10], [1, 10]], [[1, 10], [1, 10]]] },
  { id: 'swipe', label: 'Swipe', help: 'One at a time, swipe to change', preview: [[[1, 16]], [[1.4, 4], [0.5, 4], [0.5, 4], [8, 0]]] },
];

export const layoutLabel = (id) => (LAYOUTS.find((l) => l.id === id) ?? LAYOUTS[0]).label;

function layoutPreview(rows) {
  return h(
    'span',
    { class: 'layout-preview', 'aria-hidden': 'true' },
    rows.map((row) =>
      h(
        'span',
        { class: 'layout-preview-row' },
        row.map(([grow, height]) => h('span', { class: 'layout-preview-block', style: { flexGrow: String(grow), height: `${height}px` } })),
      ),
    ),
  );
}

// "Balance + 2 more · Spotlight", for the Settings row.
export function homeNumbersSummary(settings) {
  const list = homeMetrics(settings);
  const more = list.length > 1 ? ` + ${list.length - 1} more` : '';
  return `${metricLabel(list[0])}${more} · ${layoutLabel(settings.homeLayout)}`;
}

// Pick a layout and tick the numbers to show. The first ticked is the main
// one (the big number); "Make main" moves another to the front.
export function openHomeNumbersSheet() {
  const { settings } = store.data;
  const draft = { metrics: homeMetrics(settings), layout: settings.homeLayout ?? 'single' };

  const toggle = (id) => {
    if (draft.metrics.includes(id)) {
      if (draft.metrics.length === 1) return; // always show at least one
      draft.metrics = draft.metrics.filter((m) => m !== id);
    } else {
      draft.metrics = [...draft.metrics, id];
      // More than one number reads better in a layout made for several.
      if (draft.layout === 'single') draft.layout = 'spotlight';
    }
    sheet.update();
  };

  const makeMain = (id) => {
    draft.metrics = [id, ...draft.metrics.filter((m) => m !== id)];
    sheet.update();
  };

  const sheet = openSheet({
    title: 'Home numbers',
    subtitle: 'Choose a layout and the numbers to show.',
    width: 520,
    focusField: false,
    render: () => {
      const s = store.data.summary;
      const hidden = numbersHidden();
      return [
        h(
          'div',
          { class: 'category-field' },
          h('span', { class: 'field-label', id: 'home-layout-label' }, 'Layout'),
          h(
            'div',
            { class: 'layout-cards', role: 'radiogroup', 'aria-labelledby': 'home-layout-label' },
            LAYOUTS.map((l) =>
              h(
                'button',
                {
                  type: 'button',
                  role: 'radio',
                  class: 'layout-card',
                  dataset: { key: `home-layout:${l.id}` },
                  'aria-checked': String(draft.layout === l.id),
                  onclick: () => {
                    draft.layout = l.id;
                    sheet.update();
                  },
                },
                layoutPreview(l.preview),
                h('span', { class: 'layout-card-name' }, l.label),
                h('span', { class: 't-caption muted' }, l.help),
              ),
            ),
          ),
        ),
        h(
          'div',
          { class: 'category-field' },
          h('span', { class: 'field-label', id: 'home-numbers-label' }, 'Numbers'),
          h(
            'div',
            { class: 'radio-list', role: 'group', 'aria-labelledby': 'home-numbers-label' },
            METRICS.map((m) => {
              const { label, value: v } = hidden ? m : shownMetric(m.id, s);
              const signed = SIGNED.has(m.id);
              const on = draft.metrics.includes(m.id);
              const main = draft.metrics[0] === m.id;
              return h(
                'div',
                { class: 'radio-row' },
                h('input', {
                  type: 'checkbox',
                  id: `home-num-${m.id}`,
                  checked: on,
                  disabled: on && draft.metrics.length === 1,
                  onchange: () => toggle(m.id),
                }),
                h(
                  'label',
                  { class: 'setting-text', for: `home-num-${m.id}` },
                  h('span', { class: 't-label' }, label, main && h('span', { class: 'badge' }, 'Main')),
                  h('span', { class: 't-small muted' }, METRIC_HELP[m.id]),
                ),
                on && !main
                  ? h('button', { type: 'button', class: 'link-btn', onclick: () => makeMain(m.id) }, 'Make main')
                  : h(
                      'span',
                      { class: ['radio-value', !hidden && (m.id === 'earned_month' || (signed && v > 0)) && 'money-in'] },
                      v === null ? 'off' : hidden ? [h('span', { class: 'masked', 'aria-hidden': 'true' }, MASK), h('span', { class: 'visually-hidden' }, 'Hidden')] : fmt(v, { signed: signed && v !== 0 }),
                    ),
              );
            }),
          ),
        ),
        draft.layout === 'single' && draft.metrics.length > 1 &&
          h('p', { class: 'note-box' }, `Single shows only ${metricLabel(draft.metrics[0])}. Pick another layout to see the rest.`),
        h(
          'div',
          { class: 'sheet-footer' },
          button({ label: 'Cancel', onClick: () => sheet.close() }),
          button({
            label: 'Save',
            kind: 'primary',
            onClick: async () => {
              const focus = draft.metrics.includes(settings.homeFocus) ? settings.homeFocus : null;
              await saveSetting({ homeMetrics: draft.metrics, homeLayout: draft.layout, homeFocus: focus }, 'Home updated');
              sheet.close();
            },
          }),
        ),
      ];
    },
  });
}
