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

// Turns typed text ("1,234.5", "1.234,5", "12") into the plain "1234.50"
// the API expects. Returns null when it isn't a number.
export function toAmountText(input, numberFormat = 'us', digits = 2) {
  const [group, decimal] = SEPARATORS[numberFormat] ?? SEPARATORS.us;
  let t = String(input ?? '').trim().replace(/[\s ]/g, '');
  if (group !== ' ') t = t.split(group).join('');
  t = t.replace(decimal, '.');
  if (!/^\d+(\.\d+)?$/.test(t)) return null;
  const [w, f = ''] = t.split('.');
  if (f.length > digits) return null;
  return digits ? `${w}.${f.padEnd(digits, '0')}` : w;
}
