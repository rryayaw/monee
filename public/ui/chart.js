// Daily spending bar chart (SVG). Bars over the daily allowance are black,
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

// days: [{ day, spent }] in minor units. pace: daily allowance (minor) or null.
// label(amountMinor) → axis text. Returns an <svg>.
export function spendChart({ days, pace, today, label, height = 150 }) {
  const width = 480;
  const left = 30;
  const bottom = 18;
  const plotW = width - left;
  const plotH = height - bottom - 6;
  const max = Math.max(...days.map((d) => d.spent), pace ? pace * 1.25 : 0);
  const top = niceTop(max);
  const y = (v) => 6 + plotH - (v / top) * plotH;
  const slot = plotW / days.length;
  const barW = Math.max(2, Math.min(10, slot * 0.6));

  const svg = el('svg', {
    viewBox: `0 0 ${width} ${height}`,
    class: 'chart',
    role: 'img',
  });

  for (const v of [0, top / 4, top / 2, (top * 3) / 4, top]) {
    svg.append(el('line', { x1: left, x2: width, y1: y(v), y2: y(v), class: 'chart-grid' }));
    svg.append(el('text', { x: 0, y: y(v) + 3, class: 'chart-axis' }, label(Math.round(v))));
  }

  days.forEach((d, i) => {
    if (d.day > today || d.spent <= 0) return;
    const over = pace ? d.spent > pace : true;
    const h = Math.max(1, (d.spent / top) * plotH);
    const bar = el('rect', {
      x: left + i * slot + (slot - barW) / 2,
      y: y(d.spent),
      width: barW,
      height: h,
      rx: 1,
      class: over ? 'chart-bar over' : 'chart-bar',
    });
    bar.append(el('title', {}, `${d.day}: ${label(d.spent, true)}`));
    svg.append(bar);
  });

  if (pace) svg.append(el('line', { x1: left, x2: width, y1: y(pace), y2: y(pace), class: 'chart-pace' }));

  // first day, then weekly marks, then the last day
  const marks = new Set([0, 6, 13, 20, days.length - 1]);
  for (const i of marks) {
    if (!days[i]) continue;
    svg.append(
      el(
        'text',
        { x: left + i * slot + slot / 2, y: height - 4, 'text-anchor': 'middle', class: 'chart-axis' },
        String(Number(days[i].day.slice(8, 10))),
      ),
    );
  }
  return svg;
}
