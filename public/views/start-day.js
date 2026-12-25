import { h } from '../ui/dom.js';
import { chips } from '../ui/controls.js';

export function ordinal(n) {
  const s = n % 100 >= 11 && n % 100 <= 13 ? 'th' : { 1: 'st', 2: 'nd', 3: 'rd' }[n % 10] ?? 'th';
  return `${n}${s}`;
}

// The day the allowance month starts on: the 1st, the 15th, or any day up to
// the 28th. `draft` holds `startDay` and `otherDay` (whether the list is open).
export function startDayPicker({ draft, prefix, update }) {
  const { startDay, otherDay } = draft;
  return h(
    'div',
    { class: 'category-field' },
    h('span', { class: 'field-label' }, 'Month starts on'),
    chips({
      name: `${prefix}-start`,
      label: 'Month starts on',
      options: [
        { value: 1, label: 'The 1st' },
        { value: 15, label: 'The 15th' },
        { value: 'other', label: otherDay ? `The ${ordinal(startDay)}` : 'Another day…' },
      ],
      value: otherDay ? 'other' : startDay,
      onChange: (v) => {
        draft.otherDay = v === 'other';
        if (!draft.otherDay) draft.startDay = v;
        update();
      },
    }),
    otherDay &&
      h(
        'label',
        { class: 'inline-select' },
        h('span', { class: 't-small muted' }, 'Day of the month'),
        h(
          'select',
          {
            id: `${prefix}-day`,
            class: 'metric-select small',
            onchange: (e) => {
              draft.startDay = Number(e.target.value);
              update();
            },
          },
          Array.from({ length: 28 }, (_, i) => h('option', { value: String(i + 1), selected: i + 1 === startDay }, ordinal(i + 1))),
        ),
      ),
    h('p', { class: 't-caption muted' }, 'Payday works well here. Days 29–31 aren’t offered so every month has one.'),
  );
}
