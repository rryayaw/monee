import { h, icon } from '../ui/dom.js';
import { store } from '../store.js';
import { ledgerCurrency, fmt, load, numbersHidden, MASK } from './common.js';
import { spendChart } from '../ui/chart.js';
import { api } from '../api.js';
import { money, compactNumber, dayMonth, convert, amountWidth } from '../format.js';
import { sectionHeader } from '../ui/rows.js';
import { startLog, startRecurring, confirmButton } from './log.js';
import { openRecurringItem } from './due-sheet.js';
import { openRecurringCalendar } from './history.js';
import { openEntrySheet } from './entry-sheet.js';
import { ICONS } from '../ui/icons.js';
import { METRICS, SIGNED, metricValue, metricLabel, shownMetric, caption, homeMetrics } from './metrics.js';
import { openHomeNumbersSheet } from './home-numbers-sheet.js';

export { METRICS, metricValue };

// Big number: the symbol small and grey, the number large and light.
function bigValue(id, s) {
  const currency = ledgerCurrency();
  if (numbersHidden()) {
    return h(
      'p',
      { class: 'big-value' },
      h('span', { class: 'big-symbol', 'aria-hidden': 'true' }, currency.symbol),
      // The dots sit inside a display-size line, so showing the number doesn't move anything.
      h('span', { class: 't-display', 'aria-hidden': 'true' }, h('span', { class: 'masked' }, MASK)),
      h('span', { class: 'visually-hidden' }, 'Hidden'),
    );
  }
  const { value } = shownMetric(id, s);
  if (value === null) return h('p', { class: 'big-value t-display muted' }, '—');
  const { numberFormat } = store.data.settings;
  const number = money(value, currency, numberFormat, { signed: SIGNED.has(id), symbol: false });
  const suffix = numberFormat === 'suffix';
  return h(
    'p',
    {
      class: ['big-value', SIGNED.has(id) && value > 0 && 'money-in'],
      // the symbol is drawn at under half the number's size
      style: { '--ems': amountWidth(number) + amountWidth(currency.symbol) * 0.45 + 0.1 },
    },
    !suffix && h('span', { class: 'big-symbol', 'aria-hidden': 'true' }, currency.symbol),
    h('span', { class: 't-display' }, number),
    suffix && h('span', { class: 'big-symbol', 'aria-hidden': 'true' }, ` ${currency.symbol}`),
    h('span', { class: 'visually-hidden' }, ` ${currency.code}`),
  );
}

// "≈ €1,760.06 at your rate" under the big number, when a second currency is on.
function convertedLine(id, s) {
  const { rates, currencies, settings } = store.data;
  const code = rates.showConverted;
  const rate = rates.rates.find((r) => r.code === code);
  const { value } = shownMetric(id, s);
  if (!rate || value === null || numbersHidden()) return null;
  const target = currencies.find((c) => c.code === code);
  const amount = convert(value, ledgerCurrency().digits, target.digits, rate.perUnit);
  return h(
    'p',
    { class: 't-small muted converted' },
    `≈ ${money(amount, target, settings.numberFormat, { signed: SIGNED.has(id) })}`,
    h('span', { class: 'visually-hidden' }, ` in ${target.name}, at your rate`),
  );
}

// Shows or hides Home's numbers. Only there while "Hide balance" is on.
function eyeButton() {
  if (!store.data.settings.hideBalance) return null;
  const hidden = numbersHidden();
  const label = hidden ? 'Show your numbers' : 'Hide your numbers';
  return h(
    'button',
    {
      type: 'button',
      class: 'icon-btn small eye-btn',
      title: label,
      'aria-label': label,
      dataset: { key: 'home-eye' },
      onclick: () => store.setUi({ balanceShown: hidden }),
    },
    icon(hidden ? ICONS.eye : ICONS.eyeOff),
  );
}

// The chip above the numbers: names what's shown and opens the picker,
// with the eye button beside it.
function numbersChip(label) {
  return h(
    'div',
    { class: 'metric-head' },
    h(
      'button',
      { type: 'button', class: 'metric-chip metric-btn', 'aria-haspopup': 'dialog', onclick: openHomeNumbersSheet },
      h('span', { class: 'metric-btn-label' }, label),
      h('span', { class: 'visually-hidden' }, '. Change Home numbers'),
      icon(ICONS.chevronDown, { size: 12 }),
    ),
    eyeButton(),
  );
}

// One number in full: big value, converted line and its caption.
// Captions name amounts too, so they're hidden along with the number.
function bigBlock(id, s) {
  return [
    bigValue(id, s),
    convertedLine(id, s),
    h('p', { class: 't-small muted' }, numbersHidden() ? 'Hidden. Tap the eye to show.' : caption(id, s)),
  ];
}

// Its name; the plain one while hidden, so it doesn't give anything away.
const nameOf = (id, s) => (numbersHidden() ? metricLabel(id) : shownMetric(id, s).label);

const smallText = (id, s) => {
  const v = shownMetric(id, s).value;
  return v === null ? '—' : fmt(v, { signed: SIGNED.has(id) && v !== 0 });
};

// The widest of several numbers, so they all shrink to the same size.
const widest = (list, s) => ({ '--ems': Math.max(...list.map((id) => amountWidth(smallText(id, s)))) });

// A smaller number: its label and value, for Spotlight and Tiles.
function smallNumber(id, s, size) {
  const { label, value: v } = shownMetric(id, s);
  if (numbersHidden()) {
    return h(
      'div',
      { class: ['num', `num-${size}`] },
      h('span', { class: 't-caption muted num-label' }, metricLabel(id)),
      h('span', { class: 'num-value masked', 'aria-hidden': 'true' }, MASK),
      h('span', { class: 'visually-hidden' }, 'Hidden'),
    );
  }
  const positive = v !== null && v > 0 && (SIGNED.has(id) || id === 'earned_month');
  return h(
    'div',
    { class: ['num', `num-${size}`] },
    h('span', { class: 't-caption muted num-label' }, label),
    h('span', { class: ['num-value', positive && 'money-in', v === null && 'muted'] }, smallText(id, s)),
    size === 'tile' && h('span', { class: 't-caption muted num-caption' }, caption(id, s)),
  );
}

const reduceMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
let saveFocusTimer;

// Swipe: one big number at a time. Native scroll-snap does the moving, so
// touch and trackpad swipes feel like the rest of the system; a mouse can
// drag it, the dots and arrow keys step through. Whichever number it's left
// on is saved, so Home opens on it next time.
function swipeNumbers(list, s) {
  let index = Math.max(0, list.indexOf(store.data.settings.homeFocus));
  const chip = numbersChip(nameOf(list[index], s));
  const label = chip.querySelector('.metric-btn-label');

  const track = h(
    'div',
    {
      class: 'swipe-track',
      tabindex: '0',
      role: 'region',
      'aria-roledescription': 'carousel',
      'aria-label': 'Your numbers. Swipe, or use the left and right arrow keys, to switch.',
    },
    list.map((id, i) =>
      h(
        'div',
        { class: 'swipe-slide', role: 'group', 'aria-roledescription': 'slide', 'aria-label': `${i + 1} of ${list.length}: ${nameOf(id, s)}` },
        bigBlock(id, s),
      ),
    ),
  );
  const dots = list.map((id, i) =>
    h('button', {
      type: 'button',
      class: 'swipe-dot',
      'aria-label': `Show ${nameOf(id, s)}`,
      'aria-current': i === index ? 'true' : null,
      onclick: () => go(i),
    }),
  );

  const width = () => track.clientWidth || 1;
  const nearest = () => Math.min(list.length - 1, Math.max(0, Math.round(track.scrollLeft / width())));
  const go = (i) => track.scrollTo({ left: i * width(), behavior: reduceMotion() ? 'auto' : 'smooth' });

  // Dots and the chip follow the swipe as it happens…
  function reflect(i) {
    if (i === index) return;
    index = i;
    dots.forEach((d, n) => (n === i ? d.setAttribute('aria-current', 'true') : d.removeAttribute('aria-current')));
    label.textContent = nameOf(list[i], s);
  }
  // …and the position is saved once it comes to rest. No redraw: only the
  // stored setting changes, so nothing interrupts the next swipe.
  function persist() {
    const id = list[index];
    if (store.data.settings.homeFocus === id) return;
    store.data.settings.homeFocus = id;
    clearTimeout(saveFocusTimer);
    saveFocusTimer = setTimeout(() => api.updateSettings({ homeFocus: id }).catch(() => {}), 300);
  }

  let restTimer;
  track.addEventListener(
    'scroll',
    () => {
      reflect(nearest());
      clearTimeout(restTimer);
      restTimer = setTimeout(persist, 150); // for browsers without scrollend
    },
    { passive: true },
  );
  track.addEventListener('scrollend', () => {
    clearTimeout(restTimer);
    persist();
  });
  track.addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    e.preventDefault();
    go(Math.min(list.length - 1, Math.max(0, index + (e.key === 'ArrowRight' ? 1 : -1))));
  });

  // Mouse drag (touch and trackpads scroll natively). Snapping is paused
  // while dragging, then it glides to the next number if you dragged far
  // enough, or back if not.
  let drag = null;
  track.addEventListener('pointerdown', (e) => {
    if (e.pointerType !== 'mouse' || e.button !== 0 || list.length < 2) return;
    drag = { x: e.clientX, left: track.scrollLeft, from: index, moved: false };
    track.setPointerCapture(e.pointerId);
  });
  track.addEventListener('pointermove', (e) => {
    if (!drag) return;
    const dx = e.clientX - drag.x;
    if (!drag.moved && Math.abs(dx) < 4) return;
    drag.moved = true;
    track.classList.add('is-dragging');
    track.scrollLeft = drag.left - dx;
  });
  const endDrag = (e) => {
    if (!drag) return;
    const { x, from, moved } = drag;
    drag = null;
    track.classList.remove('is-dragging');
    if (!moved) return;
    const dx = x - e.clientX;
    const step = Math.abs(dx) > width() * 0.15 ? Math.sign(dx) : 0;
    go(Math.min(list.length - 1, Math.max(0, from + step)));
  };
  track.addEventListener('pointerup', endDrag);
  track.addEventListener('pointercancel', endDrag);

  // Open on the saved number. The view is mounted in the same task that
  // builds it, so a microtask runs once the track is on the page but before
  // anything is painted: no visible jump. (Not rAF, which doesn't run in
  // background tabs.) If the track isn't attached yet, try next frame.
  const restore = () => {
    if (track.isConnected) track.scrollLeft = index * width();
    else requestAnimationFrame(restore);
  };
  queueMicrotask(restore);

  return h('div', { class: 'big swipe' }, chip, track, list.length > 1 && h('div', { class: 'swipe-dots' }, dots));
}

function numbers(s) {
  const { settings } = store.data;
  const list = homeMetrics(settings);
  const [main, ...rest] = list;
  const layout = list.length === 1 ? 'single' : (settings.homeLayout ?? 'single');
  switch (layout) {
    case 'swipe':
      return swipeNumbers(list, s);
    case 'spotlight':
      return h(
        'div',
        { class: 'big' },
        numbersChip(nameOf(main, s)),
        bigBlock(main, s),
        h('div', { class: ['num-row', rest.length % 3 === 1 && rest.length > 1 && 'by-two'], style: widest(rest, s) }, rest.map((id) => smallNumber(id, s, 'small'))),
      );
    case 'tiles':
      return h(
        'div',
        { class: 'big' },
        numbersChip('Your numbers'),
        h('div', { class: 'num-tiles', style: widest(list, s) }, list.map((id) => smallNumber(id, s, 'tile'))),
      );
    default:
      return h('div', { class: 'big' }, numbersChip(nameOf(main, s)), bigBlock(main, s));
  }
}

function overview() {
  const s = store.data.summary;
  return h(
    'section',
    { class: 'overview', 'aria-label': 'Overview' },
    numbers(s),
    h(
      'div',
      { class: 'quick-actions' },
      h('button', { type: 'button', class: 'action action-primary', onclick: () => startLog('purchase') }, 'Log purchase'),
      h('button', { type: 'button', class: 'action', onclick: () => startLog('income') }, 'Log income'),
    ),
  );
}

const daysUntil = (from, to) => Math.round((Date.parse(to) - Date.parse(from)) / 86400000);

// The next few recurring items, and every one that's due (up to five).
// Expected money, not counted until confirmed.
function comingUp() {
  const { today } = store.data;
  const thisYear = Number(today.slice(0, 4));
  const active = (store.data.recurring ?? []).filter((r) => r.active);
  const items = active.slice(0, Math.min(5, Math.max(3, active.filter((r) => r.due).length)));
  return h(
    'section',
    { class: 'stack', 'aria-labelledby': 'coming-up' },
    sectionHeader('Coming up', 'expected, not counted yet', { id: 'coming-up' }),
    items.length
      ? h(
          'ul',
          { class: 'upcoming' },
          items.map((r) => {
            const days = daysUntil(today, r.nextDay);
            const badge = days < 0 ? 'overdue' : days === 0 ? 'today' : days <= 7 ? `${days} ${days === 1 ? 'day' : 'days'}` : null;
            const signed = r.kind === 'purchase' ? -r.amount : r.amount;
            // the year only when it's far enough away to need it
            const date = dayMonth(r.nextDay, days > 300 ? thisYear : undefined);
            return h(
              'li',
              { class: 'upcoming-item' },
              h(
                'button',
                { type: 'button', class: ['upcoming-row', r.due && 'is-due'], onclick: () => openRecurringItem(r) },
                h('span', { class: 'upcoming-date' }, date, r.due && h('span', { class: 'row-meta' }, badge)),
                h(
                  'span',
                  { class: 'upcoming-title' },
                  h('span', { class: 'row-title' }, r.title),
                  badge && !r.due && h('span', { class: 'badge' }, badge),
                ),
                h('span', { class: ['row-amount', signed > 0 && 'money-in'] }, fmt(signed, { signed: signed > 0 })),
              ),
              r.due && confirmButton(r),
            );
          }),
        )
      : h(
          'div',
          { class: 'empty' },
          h('strong', null, 'Nothing coming up'),
          'Add rent, pay or subscriptions to see them before they’re due.',
          h('button', { type: 'button', class: 'btn btn-text', onclick: () => startRecurring() }, 'Add one in Log'),
        ),
    items.length > 0 &&
      h('div', null, h('button', { type: 'button', class: 'btn btn-text', onclick: openRecurringCalendar }, 'Open calendar →')),
  );
}

// This month's numbers (chart series, categories), reloaded after changes.
export function monthSummary() {
  const { today, settings } = store.data;
  const key = [today, store.data.entriesVersion ?? 0, settings.allowance, settings.allowanceStartDay].join(':');
  return load('home:summary', key, () => api.summary(today));
}

function spending() {
  const { today } = store.data;
  const s = store.data.summary;
  const slot = monthSummary();
  const pace = s.allowance?.dailyPace ?? null;
  // Beside a daily allowance, only what counts towards it.
  const days = (slot.value?.dailySpend ?? []).map((d) => (pace ? { day: d.day, spent: d.spent - (d.outside ?? 0) } : d));
  const left = pace ? s.outsideMonth : 0;
  const thisYear = Number(today.slice(0, 4));
  const total = left + days.reduce((a, d) => a + d.spent, 0);
  const busiest = days.reduce((a, d) => (d.spent > (a?.spent ?? 0) ? d : a), null);
  const description =
    `Spending this month: ${fmt(total)} in total` +
    (busiest ? `, most on ${dayMonth(busiest.day, thisYear)} at ${fmt(busiest.spent)}` : '') +
    (pace ? `. Daily allowance ${fmt(pace)}.` : '.') +
    (left ? ` ${fmt(left)} in bills outside the allowance isn’t in the chart.` : '');
  return h(
    'section',
    { class: 'stack', 'aria-labelledby': 'spending' },
    sectionHeader('Spending this month', `${dayMonth(s.period.start, thisYear)} – ${dayMonth(today, thisYear)}`, { id: 'spending' }),
    total === 0 && !slot.loading
      ? h('p', { class: 'empty tall' }, h('strong', null, 'No spending yet'), 'Your daily chart starts with your first purchase.')
      : days.length > 0 &&
          h(
            'figure',
            { class: 'chart-figure' },
            spendChart({
              days,
              pace,
              today,
              label: description,
              axis: (v) => compactNumber(v / 10 ** ledgerCurrency().digits, store.data.settings.numberFormat),
              amount: (v) => fmt(v),
              date: (day) => dayMonth(day, thisYear),
            }),
            h(
              'figcaption',
              { class: 'chart-legend' },
              pace && h('span', null, h('i', { class: 'key under' }), 'under allowance'),
              h('span', null, h('i', { class: 'key over' }), pace ? 'over allowance' : 'spent'),
              pace && h('span', null, h('i', { class: 'key pace' }), `daily allowance ${fmt(pace)}`),
              left > 0 && h('span', null, `plus ${fmt(left)} in bills outside it`),
            ),
          ),
  );
}

// The latest entries this month (more of them in full page, which has the
// room), with a link to everything else.
function recent() {
  const { today } = store.data;
  const { period } = store.data.summary;
  const thisYear = Number(today.slice(0, 4));
  const limit = store.ui.expanded ? 8 : 3;
  const slot = load('home:recent', `${limit}:${period.start}:${store.data.entriesVersion ?? 0}`, () =>
    api.history({ start: period.start, end: period.end, limit }),
  );
  const page = slot.value;
  const entries = page?.entries ?? [];
  return h(
    'section',
    { class: 'stack', 'aria-labelledby': 'recent' },
    sectionHeader('Recent', 'latest first', { id: 'recent' }),
    entries.length
      ? [
          h(
            'ul',
            { class: 'recent' },
            entries.map((e) =>
              h(
                'li',
                null,
                h(
                  'button',
                  {
                    type: 'button',
                    class: 'recent-row',
                    'aria-label': `${e.title}, ${e.categoryName}, ${dayMonth(e.day, thisYear)}, ${fmt(e.amount, { signed: e.amount > 0 })}. Edit`,
                    onclick: () => openEntrySheet(e),
                  },
                  h('span', { class: 'upcoming-date' }, dayMonth(e.day, thisYear)),
                  h('span', { class: 'row-text' }, h('span', { class: 'row-title' }, e.title), h('span', { class: 'row-meta' }, e.categoryName)),
                  h('span', { class: ['row-amount', e.amount > 0 && 'money-in'] }, fmt(e.amount, { signed: e.amount > 0 })),
                ),
              ),
            ),
          ),
          h(
            'div',
            { class: 'recent-foot' },
            h('span', { class: 't-caption muted' }, `${entries.length} of ${page.total} this month`),
            h('a', { class: 'more-link', href: '#history' }, 'All history →'),
          ),
        ]
      : !slot.loading &&
          h('p', { class: 'empty' }, h('strong', null, 'Nothing logged yet'), 'Use the buttons above to log your first entry. It takes a few seconds.'),
  );
}

export function renderHome() {
  return h(
    'div',
    { class: 'view view-home' },
    h('h1', { class: 'visually-hidden' }, 'Home'),
    h('div', { class: 'home-col' }, overview(), comingUp()),
    h('div', { class: 'home-col' }, spending()),
    h('div', { class: 'home-col' }, recent()),
  );
}
