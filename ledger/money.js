import { CURRENCIES } from './currencies.js';

// Money is always stored as an integer count of the currency's minor unit
// (cents for USD, whole yen for JPY). These helpers convert between that
// integer and the decimal text people type or read.

// Decimal places per supported ledger currency, from the currency list.
export const digits = new Map(CURRENCIES.map((c) => [c.code, c.digits]));

export function formatMajorDecimal(minorUnits, currency) {
  const p = digits.get(currency) ?? 2;
  const sign = minorUnits < 0 ? '-' : '';
  const abs = Math.abs(minorUnits);
  const scale = 10 ** p;
  const whole = Math.floor(abs / scale);
  const frac = p > 0 ? `.${String(abs % scale).padStart(p, '0')}` : '';
  return `${sign}${whole}${frac}`;
}

export function parseMinor(text, currency) {
  const p = digits.get(currency);
  if (p === undefined) {
    return { error: 'Choose a supported currency.' };
  }
  const raw = String(text ?? '').trim();
  const match = /^(-?)(\d{1,10})(?:\.(\d{1,2}))?$/.exec(raw);
  if (!match || (match[3]?.length ?? 0) > p) {
    const hint =
      p === 0
        ? `Enter a whole number in ${currency} (no decimals or commas).`
        : `Enter a valid amount in ${currency} with up to ${p} decimal places (no commas).`;
    return { error: hint };
  }
  const value = Number(match[1] + match[2] + (match[3] ?? '').padEnd(p, '0'));
  if (!Number.isSafeInteger(value)) {
    return { error: `Amount is out of range for ${currency}.` };
  }
  return { value: value === 0 ? 0 : value };
}

// Converts a minor-unit amount using a decimal rate ("1 from = rate to"),
// with exact integer maths. Rounds half away from zero, so -$0.005 → -$0.01.
export function convertMinor(amount, fromDigits, toDigits, rateText) {
  const [whole, frac = ''] = String(rateText).split('.');
  const rateScaled = BigInt(whole + frac); // rate × 10^frac.length
  const num = BigInt(amount) * rateScaled * 10n ** BigInt(toDigits);
  const den = 10n ** BigInt(frac.length + fromDigits);
  const sign = num < 0n ? -1n : 1n;
  const abs = num < 0n ? -num : num;
  const rounded = (abs * 2n + den) / (den * 2n);
  return Number(sign * rounded);
}
