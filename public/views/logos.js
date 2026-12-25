import { store } from '../store.js';
import { api } from '../api.js';
import { toast } from '../ui/toast.js';
import { toggle } from '../ui/controls.js';
import { confirmSheet } from '../ui/sheet.js';
import { entriesChanged } from './common.js';
import { ROWS, row } from './settings.js';

// Company logos on the Recurring calendar. The server asks for them; the page
// only says when, and draws the calendar again once new ones are saved.

const PAUSE = 10 * 60_000; // between tries, e.g. while offline
let lastTry = -Infinity;

export async function getMissingLogos() {
  if (!store.data.logos || Date.now() - lastTry < PAUSE) return;
  lastTry = Date.now();
  try {
    const { saved } = await api.fetchLogos();
    if (saved > 0 && store.data?.logos) entriesChanged();
  } catch {
    // the letters stay
  }
}

async function setLogos(on) {
  if (on) {
    const ok = await confirmSheet({
      title: 'Turn on company logos?',
      message:
        'monee will use the internet for this, and nothing else. It gets the logo of companies it knows, like Netflix, from each company’s own website and saves it on this computer. No amounts or names are sent, but a website can see that this computer visited. Everything else keeps its letters.',
      confirmLabel: 'Turn on',
    });
    if (!ok) return;
  }
  try {
    const { logos } = await api.setLogos(on);
    entriesChanged({ logos });
    toast(on ? 'Company logos are on' : 'Company logos are off, and saved ones are removed');
    lastTry = -Infinity;
    if (on) getMissingLogos();
  } catch (err) {
    toast(err.message);
  }
}

ROWS.display.push(
  Object.assign(
    () =>
      row({
        label: 'Company logos in Recurring',
        control: toggle({
          id: 'set-logos',
          label: 'Company logos in Recurring',
          checked: store.data.logos,
          onChange: setLogos,
        }),
      }),
    { order: 30 },
  ),
);
