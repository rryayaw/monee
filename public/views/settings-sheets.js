import { h } from '../ui/dom.js';
import { button } from '../ui/controls.js';
import { openSheet } from '../ui/sheet.js';
import { store } from '../store.js';
import { ROWS, row, saveSetting } from './settings.js';
import { METRICS, metricValue } from './home.js';
import { fmt } from './common.js';

const register = (group, order, render) => {
  render.order = order;
  ROWS[group].push(render);
};

// Big number shows: pick what Home leads with, with today's figure for each.
const BIG_NUMBER_HELP = {
  balance: 'What you have right now, starting balance included.',
  allowance_left: 'Monthly allowance minus what you’ve spent this month.',
  spent_month: 'Every purchase this month.',
  earned_month: 'Every income this month.',
  net_month: 'Earned minus spent this month.',
  net_total: 'Earned minus spent since you started Monee.',
};

function openBigNumberSheet() {
  let choice = store.data.settings.bigNumber;
  const sheet = openSheet({
    title: 'Big number shows',
    subtitle: 'Pick the one value Home leads with. Today’s figures shown for each.',
    render: () => {
      const s = store.data.summary;
      return [
        h(
          'div',
          { class: 'radio-list', role: 'radiogroup', 'aria-label': 'Big number shows' },
          METRICS.map((m) => {
            const v = metricValue(m.id, s);
            const signed = m.id === 'net_month' || m.id === 'net_total';
            return h(
              'label',
              { class: 'radio-row' },
              h('input', {
                type: 'radio',
                name: 'big-number',
                value: m.id,
                checked: m.id === choice,
                onchange: () => {
                  choice = m.id;
                },
              }),
              h(
                'span',
                { class: 'setting-text' },
                h('span', { class: 't-label' }, m.label, m.id === store.data.settings.bigNumber && h('span', { class: 'muted' }, ' · Default')),
                h('span', { class: 't-small muted' }, BIG_NUMBER_HELP[m.id]),
              ),
              h(
                'span',
                { class: ['radio-value', (m.id === 'earned_month' || (signed && v > 0)) && 'money-in'] },
                v === null ? 'off' : fmt(v, { signed: signed && v !== 0 }),
              ),
            );
          }),
        ),
        h('p', { class: 'note-box' }, 'Tap the big number on Home to peek at another one. Home always comes back to your default.'),
        h(
          'div',
          { class: 'sheet-footer' },
          button({ label: 'Cancel', onClick: () => sheet.close() }),
          button({
            label: 'Save',
            kind: 'primary',
            onClick: async () => {
              await saveSetting({ bigNumber: choice }, `Home now leads with ${METRICS.find((m) => m.id === choice).label}`);
              sheet.close();
            },
          }),
        ),
      ];
    },
  });
}

register('home', 10, () =>
  row({
    label: 'Big number shows',
    description: 'The value Home leads with.',
    value: METRICS.find((m) => m.id === store.data.settings.bigNumber)?.label,
    open: openBigNumberSheet,
    key: 'set-big-number',
  }),
);
