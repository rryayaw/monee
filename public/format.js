// Formatting shared by every view. Pure functions, so they are unit-tested in node.

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MONTHS_LONG = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MINUS = '−';

const parts = (iso) => iso.split('-').map(Number);
const weekday = (iso) => {
  const [y, m, d] = parts(iso);
  return DAYS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()];
};

// "Sat 28 Nov"
export function shortDate(iso) {
  const [, m, d] = parts(iso);
  return `${weekday(iso)} ${d} ${MONTHS[m - 1]}`;
}

// "28 Nov", or "28 Nov 2027" when not in `thisYear`
export function dayMonth(iso, thisYear) {
  const [y, m, d] = parts(iso);
  return `${d} ${MONTHS[m - 1]}${thisYear && y !== thisYear ? ` ${y}` : ''}`;
}

// "November 2026"
export function monthYear(iso) {
  const [y, m] = parts(iso);
  return `${MONTHS_LONG[m - 1]} ${y}`;
}

// Group and decimal separators for each number format setting.
const SEPARATORS = {
  us: [',', '.'],
  eu: ['.', ','],
  space: [' ', ','],
  suffix: [',', '.'],
};

// Formats an integer amount of minor units.
//   money(-450, { code: 'USD', symbol: '$', digits: 2 }, 'us')            → "−$4.50"
//   money(35000, usd, 'us', { signed: true })                              → "+$350.00"
//   money(123456, usd, 'suffix')                                           → "1,234.56 $"
export function money(amount, currency, numberFormat = 'us', { signed = false, symbol = true } = {}) {
  const digits = currency?.digits ?? 2;
  const [group, decimal] = SEPARATORS[numberFormat] ?? SEPARATORS.us;
  const abs = Math.abs(amount);
  const scale = 10 ** digits;
  const whole = String(Math.floor(abs / scale)).replace(/\B(?=(\d{3})+(?!\d))/g, group);
  const number = digits ? `${whole}${decimal}${String(abs % scale).padStart(digits, '0')}` : whole;
  const sign = amount < 0 ? MINUS : signed && amount > 0 ? '+' : '';
  if (!symbol || !currency?.symbol) return `${sign}${number}`;
  const sym = currency.symbol;
  if (numberFormat === 'suffix') return `${sign}${number} ${sym}`;
  // letter symbols (CHF, Rp, kr) read better with a space
  const gap = /^[A-Za-z]/.test(sym) ? ' ' : '';
  return `${sign}${sym}${gap}${number}`;
}

// The same rounding as the server: amount × rate, half away from zero.
export function convert(amount, fromDigits, toDigits, rateText) {
  const [w, f = ''] = String(rateText).split('.');
  const num = BigInt(amount) * BigInt(w + f) * 10n ** BigInt(toDigits);
  const den = 10n ** BigInt(f.length + fromDigits);
  const neg = num < 0n;
  const abs = neg ? -num : num;
  const q = (abs * 2n + den) / (den * 2n);
  return Number(neg ? -q : q);
}

// Minor units → text for the API ("1234.50"), whatever the number format.
export function plainAmount(minor, digits = 2) {
  const abs = Math.abs(minor);
  const scale = 10 ** digits;
  const whole = `${minor < 0 ? '-' : ''}${Math.floor(abs / scale)}`;
  return digits ? `${whole}.${String(abs % scale).padStart(digits, '0')}` : whole;
}

// Plain "1234.50" → what an input shows, with the format's own decimal mark ("1234,50").
export const editText = (plain, numberFormat = 'us') =>
  String(plain).replace('.', (SEPARATORS[numberFormat] ?? SEPARATORS.us)[1]);

const GROUPED = { ',': /^[1-9]\d{0,2}(,\d{2,3})*,\d{3}$/, '.': /^[1-9]\d{0,2}(\.\d{2,3})*\.\d{3}$/ };

// Turns typed text ("1,234.5", "1.234,5", "12") into the plain "1234.50"
// the API expects. Returns null when it isn't a number.
//
// A dot or comma only counts as a thousands mark where one can stand, so
// "4,50" is 4.50 in every format, never 450. "1,234" is the one that could be
// either, and the number format decides.
export function toAmountText(input, numberFormat = 'us', digits = 2) {
  const [group, decimal] = SEPARATORS[numberFormat] ?? SEPARATORS.us;
  const typed = String(input ?? '').replace(/\s/g, '').replace(MINUS, '-');
  const sign = typed.startsWith('-') ? '-' : '';
  const t = typed.slice(sign.length);

  const marks = t.match(/[.,]/g) ?? [];
  const last = marks.at(-1);
  const single = marks.length === 1;
  const mixed = new Set(marks).size === 2;
  let whole = t;
  let fraction = '';
  if (mixed || (single && (last === decimal || group === ' ' || !GROUPED[last].test(t)))) {
    const at = t.lastIndexOf(last);
    whole = t.slice(0, at);
    fraction = t.slice(at + 1);
    if (!fraction) return null;
  }
  const mark = /[.,]/.exec(whole)?.[0];
  if (mark) {
    if (!GROUPED[mark].test(whole)) return null;
    whole = whole.split(mark).join('');
  }
  if (!/^\d+$/.test(whole) || !/^\d*$/.test(fraction) || fraction.length > digits) return null;
  return `${sign}${whole}${digits ? `.${fraction.padEnd(digits, '0')}` : ''}`;
}

// Roughly how wide an amount is, in ems, a little on the wide side. CSS uses
// it to shrink large amounts until they fit on one line (see --ems).
export const amountWidth = (text) =>
  [...String(text)].reduce((w, c) => w + (/[.,\s]/.test(c) ? 0.28 : /[A-Za-z]/.test(c) ? 0.72 : 0.64), 0);

// 1500000 → "1.5M", for chart axes. `value` is in whole units, not minor ones.
export function compactNumber(value, format) {
  const [size, letter] = value >= 1e9 ? [1e9, 'B'] : value >= 1e6 ? [1e6, 'M'] : value >= 1e3 ? [1e3, 'K'] : [1, ''];
  return editText(String(Math.round((value / size) * 100) / 100), format) + letter;
}
