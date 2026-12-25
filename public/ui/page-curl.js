import { h } from './dom.js';

// Turns a calendar page over its rings. The page is cut into thin strips laid
// along a bending line: forward, the old page curls up and away; backward,
// the new page comes down over the old one.

const STRIPS = 40;
const DURATION = 980;
const HALF = 0.6; // when the total and the list change

const clamp = (v, min, max) => Math.min(max, Math.max(min, v));
const between = (t, from, to) => clamp((t - from) / (to - from), 0, 1);
const easeInOut = (t) => (t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2);
const smooth = (t) => t * t * (3 - 2 * t);
const shade = (a) => `rgba(17, 17, 17, ${a.toFixed(3)})`;

// The page turning right now: { layers, stop }. The app redraws by replacing
// everything, so each new scene picks the moving layers up again.
let current = null;
export const flipping = () => Boolean(current);
export function attachFlip(scene) {
  if (current?.layers) scene.append(...current.layers);
}
export function cancelFlip() {
  current?.stop();
}

const livePage = () => document.querySelector('.cal-scene > .cal-page');

// A picture of the page: same look, nothing to focus or press.
function copyOf(page) {
  const copy = page.cloneNode(true);
  for (const el of copy.querySelectorAll('[data-key]')) el.removeAttribute('data-key');
  return copy;
}

function curlOf(page, height) {
  const stripHeight = height / STRIPS;
  const curl = h('div', { class: 'cal-curl' });
  const cast = h('div', { class: 'cal-cast' });
  const strips = Array.from({ length: STRIPS }, (_, i) => {
    const copy = copyOf(page);
    copy.style.top = `${-i * stripHeight}px`;
    const frontShade = h('div', { class: 'cal-shade' });
    const backShade = h('div', { class: 'cal-shade' });
    const strip = h(
      'div',
      { class: 'cal-strip' },
      h('div', { class: 'cal-front' }, copy, frontShade),
      h('div', { class: 'cal-back' }, backShade),
    );
    strip.style.height = `${stripHeight + 2}px`; // overlaps the next one, so no gaps show
    curl.append(strip);
    return { strip, frontShade, backShade };
  });

  // t = 0 lies flat, t = 1 is gone over the top.
  function pose(t) {
    const lift = easeInOut(between(t, 0, 0.6));
    const roll = smooth(between(t, 0.3, 1));
    const away = smooth(between(t, 0.55, 1));
    const flatUntil = height * (1 - lift);
    const radius = 18 + 34 * lift;
    const base = away * Math.PI * 1.5;
    const most = Math.max(base, Math.PI + roll * Math.PI * 0.5);
    const angleAt = (d) => clamp(base + Math.max(0, d - flatUntil) / radius, base, most);
    const front = (a) => 0.22 * Math.sin(clamp(a, 0, Math.PI / 2));
    const back = (a) => 0.015 + 0.2 * Math.max(0, Math.sin(a)) + 0.12 * clamp(((a - Math.PI) / Math.PI) * 2, 0, 1);
    let y = 0;
    let z = 0.6;
    let lowest = 0;
    strips.forEach(({ strip, frontShade, backShade }, i) => {
      const angle = angleAt((i + 0.5) * stripHeight);
      const top = angleAt(i * stripHeight);
      const bottom = angleAt((i + 1) * stripHeight);
      const tilt = -2.2 * Math.sin(clamp(angle, 0, Math.PI) / 2) * (1 - away);
      strip.style.transform = `translate3d(0, ${y}px, ${z}px) rotateZ(${tilt}deg) rotateX(${angle}rad)`;
      frontShade.style.background = `linear-gradient(${shade(front(top))}, ${shade(front(bottom))})`;
      backShade.style.background = `linear-gradient(${shade(back(bottom))}, ${shade(back(top))})`;
      y += Math.cos(angle) * stripHeight;
      z += Math.sin(angle) * stripHeight;
      lowest = Math.max(lowest, y);
    });
    cast.style.transform = `translateY(${lowest - 6}px)`;
    cast.style.opacity = between(t, 0.02, 0.15) * (1 - between(t, 0.5, 0.85));
  }

  return { curl, cast, pose };
}

// Draws the new month with `commit`, turns the page (dir 1 forward, -1 back)
// and calls `onHalf` once, partway through, for what sits around the calendar.
export function flipPage({ dir, commit, onHalf }) {
  cancelFlip();
  const page = livePage();
  const still = !page || document.hidden || matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (still) {
    commit();
    onHalf();
    return;
  }
  const height = page.offsetHeight;
  const oldPage = copyOf(page);
  current = { layers: null, stop: () => {} };
  commit();
  const newPage = livePage();
  if (!newPage) {
    current = null;
    onHalf();
    return;
  }
  const { curl, cast, pose } = curlOf(dir > 0 ? oldPage : newPage, height);
  const under = h('div', { class: 'cal-clip' }, dir < 0 && oldPage, cast);
  const layers = [under, curl];
  for (const layer of layers) {
    layer.inert = true;
    layer.setAttribute('aria-hidden', 'true');
  }

  let halfDone = false;
  const half = () => {
    if (halfDone) return;
    halfDone = true;
    onHalf();
  };
  let frame = 0;
  const flip = {
    layers,
    stop() {
      cancelAnimationFrame(frame);
      if (current === flip) current = null;
      for (const layer of layers) layer.remove();
      half();
    },
  };
  current = flip;
  pose(dir > 0 ? 0 : 1);
  attachFlip(newPage.parentElement);

  let start = null;
  const step = (now) => {
    start ??= now;
    const t = clamp((now - start) / DURATION, 0, 1);
    if (t === 1) return flip.stop();
    pose(dir > 0 ? t : 1 - t);
    frame = requestAnimationFrame(step); // before half(), so a stop from there cancels it
    if (t > HALF) half();
  };
  frame = requestAnimationFrame(step);
}
