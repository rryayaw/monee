import { h } from './dom.js';

// Daily spending bar chart (SVG). Days over the daily allowance are black,
// the rest light grey; the dashed line is the daily allowance.
const NS = 'http://www.w3.org/2000/svg';

function el(tag, attrs = {}, text) {
  const node = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  if (text !== undefined) node.textContent = text;
  return node;
}

// A tidy top for the y axis (1, 2, 4, 5 or 8 × a power of ten) whose quarters are round numbers.
function niceTop(max) {
  if (max <= 0) return 1;
  const p = 10 ** Math.floor(Math.log10(max));
  for (const m of [1, 2, 4, 5, 8, 10]) if (m * p >= max) return m * p;
  return 10 * p;
}

// The amount the axis has to reach. One day far above the rest (rent, say)
// would flatten every other day, so past three times the next highest it's
// left out: its bar is cut and says its amount instead.
export function chartScale(spent, pace) {
  const [first = 0, second = 0] = [...spent].sort((a, b) => b - a);
  const cut = second > 0 && first > 3 * second && first > 3 * (pace ?? 0);
  return { cut, top: niceTop(Math.max(cut ? second : first, pace ? pace * 1.25 : 0)) };
}

// A bar with rounded top corners, flat on the baseline.
function barPath(x, y, w, height) {
  const r = Math.min(4, w / 2, height);
  return `M${x} ${y + height}V${y + r}a${r} ${r} 0 0 1 ${r} ${-r}h${w - 2 * r}a${r} ${r} 0 0 1 ${r} ${r}V${y + height}Z`;
}

function draw({ days, pace, today, axis, amount, date }, width, tip) {
  const { cut, top } = chartScale(days.map((d) => d.spent), pace);
  const height = width > 520 ? 260 : 170;
  const ticks = [0, top / 4, top / 2, (top * 3) / 4, top];
  const names = ticks.map(axis);
  const left = Math.max(...names.map((n) => n.length)) * 6.5 + 8;
  const above = cut ? 24 : 8;
  const below = 20;
  const plotH = height - above - below;
  const y = (v) => above + plotH - (v / top) * plotH;
  const slot = (width - left) / days.length;
  const barW = Math.max(2, Math.min(12, slot * 0.6));
  const middle = (i) => left + i * slot + slot / 2;

  const svg = el('svg', { viewBox: `0 0 ${width} ${height}`, width, height, class: 'chart', 'aria-hidden': 'true' });

  ticks.forEach((v, i) => {
    svg.append(el('line', { x1: left, x2: width, y1: y(v), y2: y(v), class: 'chart-grid' }));
    svg.append(el('text', { x: 0, y: y(v) + 4, class: 'chart-axis' }, names[i]));
  });

  days.forEach((d, i) => {
    if (d.day > today || d.spent <= 0) return;
    const over = pace ? d.spent > pace : true;
    const past = d.spent > top;
    const barTop = past ? above - 6 : Math.min(y(d.spent), y(0) - 1);
    const x = middle(i) - barW / 2;
    svg.append(el('path', { d: barPath(x, barTop, barW, y(0) - barTop), class: over ? 'chart-bar over' : 'chart-bar' }));
    if (!past) return;
    // a slanted gap shows the bar carries on, with its amount above
    const gap = y(top * 0.88);
    svg.append(el('path', { d: `M${x - 3} ${gap + 3}L${x + barW + 3} ${gap - 3}`, class: 'chart-cut' }));
    const side = middle(i) < left + 60 ? 'start' : middle(i) > width - 60 ? 'end' : 'middle';
    const at = { start: x, middle: middle(i), end: x + barW }[side];
    svg.append(el('text', { x: at, y: 11, 'text-anchor': side, class: 'chart-value' }, amount(d.spent)));
  });

  if (pace) svg.append(el('line', { x1: left, x2: width, y1: y(pace), y2: y(pace), class: 'chart-pace' }));

  // first day, then weekly marks, then the last day
  const last = days.length - 1;
  for (const i of new Set([0, 6, 13, 20, last])) {
    if (!days[i]) continue;
    svg.append(
      el(
        'text',
        { x: i === last ? width : middle(i), y: height - 4, 'text-anchor': i === last ? 'end' : 'middle', class: 'chart-axis' },
        String(Number(days[i].day.slice(8, 10))),
      ),
    );
  }

  // Pointing at (or tapping) a day names it and its amount.
  const hide = () => {
    tip.hidden = true;
  };
  svg.addEventListener('pointermove', show);
  svg.addEventListener('pointerdown', show);
  svg.addEventListener('pointerleave', hide);
  function show(e) {
    const at = e.clientX - svg.getBoundingClientRect().left;
    const i = Math.floor((at - left) / slot);
    const d = days[i];
    if (!d || d.day > today) return hide();
    tip.replaceChildren(h('strong', null, amount(d.spent)), h('span', null, date(d.day)));
    tip.hidden = false;
    const half = tip.offsetWidth / 2;
    tip.style.left = `${Math.min(width - half, Math.max(half, middle(i)))}px`;
  }
  return svg;
}

let lastWidth = 0;

// days: [{ day, spent }] in minor units. pace: daily allowance (minor) or null.
// axis(minor), amount(minor) and date(day) → text. Drawn at the width it's
// given on the page, so its text is always the same size.
export function spendChart({ label, ...chart }) {
  const tip = h('div', { class: 'chart-tip', 'aria-hidden': 'true', hidden: true });
  const box = h('div', { class: 'chart-box', role: 'img', 'aria-label': label });
  const redraw = (width) => {
    lastWidth = width;
    tip.hidden = true;
    box.replaceChildren(draw(chart, width, tip), tip);
  };
  if (lastWidth) redraw(lastWidth);
  let drawn = lastWidth;
  new ResizeObserver(([entry]) => {
    const width = Math.floor(entry.contentRect.width);
    if (width && width !== drawn) redraw((drawn = width));
  }).observe(box);
  return box;
}
