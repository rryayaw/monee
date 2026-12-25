import { h, icon } from './dom.js';
import { ICONS } from './icons.js';
import { attachFlip, flipping } from './page-curl.js';
import { monthYear } from '../format.js';

const parts = (month) => month.split('-').map(Number);
const dayIso = (y, m, d) => new Date(Date.UTC(y, m - 1, d)).toISOString().slice(0, 10);

// '2026-12', 1 → '2027-01'
export function shiftMonth(month, n) {
  const [y, m] = parts(month);
  return dayIso(y, m + n, 1).slice(0, 7);
}

export const firstDay = (month) => `${month}-01`;
export const lastDay = (month) => {
  const [y, m] = parts(month);
  return dayIso(y, m + 1, 0);
};

// The six weeks a month's page shows, Monday first, with the days around it.
export function monthGrid(month) {
  const [y, m] = parts(month);
  const offset = (new Date(Date.UTC(y, m - 1, 1)).getUTCDay() + 6) % 7;
  return Array.from({ length: 42 }, (_, i) => dayIso(y, m, 1 - offset + i));
}

// Two letters to stand for a name: "Piano lesson" → "PL", "Rent" → "Re".
export function initials(title) {
  const words = String(title).trim().split(/\s+/);
  if (words.length > 1) return [words[0], words[1]].map((w) => [...w][0].toUpperCase()).join('');
  return [...words[0]].slice(0, 2).join('');
}

// The same name always gets the same colour (tint-0 … tint-5 in calendar.css).
export const tintFor = (title) => [...String(title)].reduce((sum, c) => sum + c.codePointAt(0), 0) % 6;

// How dark each day is drawn (1–3), compared with the month's average
// spending day. Works the same for any currency.
export function heatLevels(spentByDay) {
  const spent = Object.entries(spentByDay).filter(([, amount]) => amount > 0);
  const average = spent.reduce((sum, [, amount]) => sum + amount, 0) / (spent.length || 1);
  return Object.fromEntries(
    spent.map(([day, amount]) => [day, amount < average * 0.6 ? 1 : amount <= average * 1.5 ? 2 : 3]),
  );
}

// `logo` is the company whose saved logo covers the letters, when there is one.
// The letters stay underneath in case it can't be shown.
export function letterTile({ title, income, logo }, cls) {
  const image = logo && h('img', { class: 'tile-logo', src: `/api/logos/${logo}`, alt: '', decoding: 'sync', draggable: false });
  image?.addEventListener('error', () => image.remove());
  return h('span', { class: ['tile', income ? 'tile-in' : `tint-${tintFor(title)}`, cls], 'aria-hidden': 'true' }, initials(title), image);
}

const CHECK = 'M3 8.5 6.5 12 13 4.5';
export const checkIcon = (size) => icon(CHECK, { size });

function dayCell(day, { month, today, cell, selected, onSelect }) {
  const n = Number(day.slice(8));
  const outside = !day.startsWith(month);
  const isToday = day === today;
  const cls = ['cal-day', outside && 'is-outside', isToday && 'is-today'];
  const number = h('span', { class: 'cal-n' }, n);
  if (outside) return h('span', { class: cls, 'aria-hidden': 'true' }, number);
  if (!cell) return h('span', { class: cls }, number);
  const [first, second] = cell.tiles;
  return h(
    'button',
    {
      type: 'button',
      class: [...cls, cell.heat && `heat-${cell.heat}`, cell.late && 'is-late', cell.done && 'is-done', second && 'has-two'],
      dataset: { key: `cal-day-${day}` },
      'aria-pressed': String(selected),
      'aria-label': `${n} ${monthYear(day).split(' ')[0]}${isToday ? ', today' : ''}: ${cell.label}`,
      onclick: () => !flipping() && onSelect(day),
    },
    // only a coloured edge behind the first, so no logo
    second && letterTile({ ...second, logo: null }, 'tile-second'),
    first ? [letterTile(first), h('span', { class: 'cal-badge' }, cell.done && checkIcon(8), n)] : number,
  );
}

// A wall calendar on its rings. `cells` maps a day to what's on it:
//   { tiles: [{ title, income }], heat, late, done, label }
export function monthCalendar({ month, first, last, today, cells, selected, onSelect, onGo }) {
  const [name, year] = monthYear(firstDay(month)).split(' ');
  // Kept focusable at either end, so focus isn't lost after the last flip.
  const arrow = (dir, label, paths, allowed) =>
    h(
      'button',
      {
        type: 'button',
        class: 'icon-btn',
        dataset: { key: `cal-go-${dir}` },
        'aria-label': label,
        'aria-disabled': allowed ? null : 'true',
        onclick: () => allowed && !flipping() && onGo(dir),
      },
      icon(paths),
    );
  const page = h(
    'div',
    { class: 'cal-page' },
    h(
      'div',
      { class: 'cal-head' },
      h('h2', { class: 'cal-title' }, name, ' ', h('span', { class: 'muted' }, year)),
      arrow(-1, 'Previous month', ICONS.chevronLeft, Boolean(first) && month > first),
      arrow(1, 'Next month', ICONS.chevronRight, Boolean(last) && month < last),
    ),
    h('div', { class: 'cal-week', 'aria-hidden': 'true' }, ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((d) => h('span', null, d))),
    h(
      'div',
      { class: 'cal-grid' },
      monthGrid(month).map((day) => dayCell(day, { month, today, cell: cells[day], selected: day === selected, onSelect })),
    ),
  );
  const scene = h(
    'div',
    { class: 'cal-scene' },
    h('div', { class: 'cal-under', 'aria-hidden': 'true' }),
    page,
    h('div', { class: 'cal-rings', 'aria-hidden': 'true' }, Array.from({ length: 11 }, () => h('i'))),
  );
  attachFlip(scene);
  return h('div', { class: 'cal-stage' }, scene);
}
