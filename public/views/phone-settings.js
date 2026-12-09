import { h } from '../ui/dom.js';
import { button } from '../ui/controls.js';
import { openSheet } from '../ui/sheet.js';
import { toast } from '../ui/toast.js';
import { store } from '../store.js';
import { api } from '../api.js';
import { withPassword } from './confirm-password.js';
import { openPasswordSheet } from './security-settings.js';
import { ROWS, row } from './settings.js';

// Settings → On your phone: the same setup as `monee phone`, from the app.
// The server does the work (see cli/phone.js); this sheet walks through it.

// Some responses (restore, setup) replace the whole state without `phone`,
// so the last known value is kept here too.
let lastOn = false;
const isOn = () => {
  if (typeof store.data?.phone?.on === 'boolean') lastOn = store.data.phone.on;
  return lastOn;
};
const remember = (on) => {
  lastOn = on;
  store.patch({ phone: { on } });
};

const SVG = 'http://www.w3.org/2000/svg';

// The QR code as an SVG: dark squares on a white card with a quiet zone,
// white in dark mode too so phone cameras read it.
function qrCode(rows, label) {
  const n = rows.length;
  const pad = 4;
  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('viewBox', `0 0 ${n + pad * 2} ${n + pad * 2}`);
  svg.setAttribute('class', 'qr-code');
  svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', label);
  svg.setAttribute('shape-rendering', 'crispEdges');
  const bg = document.createElementNS(SVG, 'rect');
  bg.setAttribute('width', '100%');
  bg.setAttribute('height', '100%');
  bg.setAttribute('fill', '#fff');
  svg.append(bg);
  let d = '';
  rows.forEach((line, y) => {
    for (let x = 0; x < line.length; x++) if (line[x] === '1') d += `M${x + pad} ${y + pad}h1v1h-1z`;
  });
  const path = document.createElementNS(SVG, 'path');
  path.setAttribute('d', d);
  path.setAttribute('fill', '#000');
  svg.append(path);
  return svg;
}

const link = (href, text) => h('a', { href, target: '_blank', rel: 'noopener noreferrer' }, text);

function openPhoneSheet() {
  const view = { status: null, error: null, approveUrl: null, busy: false, movedTo: null };

  const load = async () => {
    view.busy = true;
    sheet.update();
    try {
      view.status = await api.phoneStatus();
      remember(view.status.on);
      view.error = null;
    } catch (err) {
      view.error = err.message;
    }
    view.busy = false;
    sheet.update();
  };

  const turnOn = async () => {
    if (view.busy) return;
    view.busy = true;
    view.error = null;
    view.approveUrl = null;
    sheet.update();
    try {
      const result = await withPassword('Confirm it’s you to open monee on your phone.', () => api.phoneOn());
      if (result) {
        view.status = result;
        remember(true);
        // Started outside the background copy (a different port): move this
        // tab over to it once the sheet closes.
        if (result.local && result.local !== location.origin) view.movedTo = result.local;
      }
    } catch (err) {
      view.error = err.message;
      view.approveUrl = err.detail?.approveUrl ?? null;
      if (err.detail?.needsPassword) view.status = { ...view.status, needsPassword: true };
    }
    view.busy = false;
    sheet.update();
  };

  const turnOff = async () => {
    if (view.busy) return;
    view.busy = true;
    sheet.update();
    try {
      view.status = await api.phoneOff();
      remember(false);
      sheet.close();
      toast('Phone access is off');
      return;
    } catch (err) {
      view.error = err.message;
    }
    view.busy = false;
    sheet.update();
  };

  const footer = (...buttons) => h('div', { class: 'sheet-footer' }, ...buttons);
  const done = () => button({ label: 'Done', onClick: () => sheet.close() });
  const checkAgain = () => button({ label: view.busy ? 'Checking…' : 'Check again', kind: 'primary', onClick: load, disabled: view.busy });
  const errorBox = () => view.error && h('p', { class: 'field-error', role: 'alert' }, view.error);

  function render() {
    const s = view.status;
    if (!s) {
      return [errorBox() || h('p', { class: 't-small muted' }, 'Checking Tailscale…'), footer(done())];
    }

    if (s.on) {
      return [
        h(
          'div',
          { class: 'phone-ready' },
          qrCode(s.qr, `QR code for ${s.url}`),
          h(
            'div',
            { class: 'stack tight' },
            h('p', { class: 't-label' }, 'Scan this with your phone’s camera'),
            h('p', { class: 't-small muted' }, 'Or open ', h('code', { class: 'phone-url' }, s.url), ' on your phone.'),
            h('p', { class: 't-small muted' }, 'Then add it to your Home Screen. iPhone: Share → Add to Home Screen. Android: ⋮ → Install app.'),
          ),
        ),
        h(
          'p',
          { class: 'note-box t-small' },
          s.background
            ? 'monee runs in the background and starts when you log in. Your computer has to be awake for your phone to reach it.'
            : 'Keep monee running on this computer for your phone to reach it.',
          view.movedTo && ' You can close the terminal window monee was started from.',
        ),
        errorBox(),
        s.here
          ? footer(button({ label: 'Turn off', kind: 'text', class: 'push', onClick: turnOff, disabled: view.busy }), done())
          : [h('p', { class: 't-caption muted' }, 'To turn this off, use Settings on the computer that runs monee.'), footer(done())],
      ];
    }

    if (!s.here) {
      return [h('p', { class: 't-small' }, 'Set this up from Settings on the computer that runs monee.'), footer(done())];
    }

    const intro = h(
      'p',
      { class: 't-small muted' },
      'Your phone opens monee over ',
      link('https://tailscale.com', 'Tailscale'),
      ', a free private network that only your own devices can join. Nothing is put on the internet.',
    );

    if (s.tailscale === 'missing') {
      return [
        intro,
        h(
          'ol',
          { class: 'phone-steps t-small' },
          h('li', null, 'Install Tailscale on this computer: ', link('https://tailscale.com/download', 'tailscale.com/download'), '.'),
          h('li', null, 'Install Tailscale on your phone from the App Store or Google Play.'),
          h('li', null, 'Sign in on both with the same account.'),
        ),
        errorBox(),
        footer(button({ label: 'Cancel', onClick: () => sheet.close() }), checkAgain()),
      ];
    }

    if (s.problem) {
      return [intro, h('p', { class: 'note-box t-small' }, s.problem), errorBox(), footer(button({ label: 'Cancel', onClick: () => sheet.close() }), checkAgain())];
    }

    const needsPassword = !store.data?.lock?.enabled;
    return [
      intro,
      h('p', { class: 't-small' }, 'Tailscale is connected as ', h('code', null, s.name), '.'),
      s.installProblem && h('p', { class: 'note-box t-small' }, s.installProblem),
      needsPassword && h('p', { class: 'note-box t-small' }, 'Phone access needs an app password, so only you can open monee.'),
      view.approveUrl
        ? h(
            'div',
            { class: 'note-box t-small stack tight' },
            h('span', null, view.error),
            h('span', null, link(view.approveUrl, 'Open Tailscale to allow it'), ', then press Turn on again.'),
          )
        : errorBox(),
      footer(
        button({ label: 'Cancel', onClick: () => sheet.close() }),
        needsPassword
          ? button({
              label: 'Set a password',
              kind: 'primary',
              onClick: () => {
                sheet.close();
                openPasswordSheet();
              },
            })
          : button({ label: view.busy ? 'Turning on…' : 'Turn on', kind: 'primary', onClick: turnOn, disabled: view.busy || Boolean(s.installProblem) }),
      ),
    ];
  }

  const sheet = openSheet({
    title: 'Use monee on your phone',
    subtitle: 'Log and check your money from your phone. Your ledger stays on this computer.',
    width: 480,
    render,
    onClose: () => {
      if (view.movedTo) location.href = view.movedTo;
    },
  });
  load();
}

ROWS.phone.push(
  Object.assign(
    () =>
      row({
        label: 'Use on your phone',
        description: isOn() ? 'Your phone can open monee through Tailscale.' : 'Open monee on your phone through Tailscale.',
        value: isOn() ? 'On' : 'Off',
        open: openPhoneSheet,
        key: 'set-phone',
      }),
    { order: 10 },
  ),
);
