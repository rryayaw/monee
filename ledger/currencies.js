// Currencies Monee knows: ISO code, English name, the symbol shown before
// amounts, and how many decimal places the currency uses.
export const CURRENCIES = Object.freeze([
  { code: 'USD', name: 'US dollar', symbol: '$', digits: 2 },
  { code: 'EUR', name: 'Euro', symbol: '€', digits: 2 },
  { code: 'GBP', name: 'British pound', symbol: '£', digits: 2 },
  { code: 'JPY', name: 'Japanese yen', symbol: '¥', digits: 0 },
  { code: 'IDR', name: 'Indonesian rupiah', symbol: 'Rp', digits: 0 },
  { code: 'CAD', name: 'Canadian dollar', symbol: '$', digits: 2 },
  { code: 'AUD', name: 'Australian dollar', symbol: '$', digits: 2 },
  { code: 'NZD', name: 'New Zealand dollar', symbol: '$', digits: 2 },
  { code: 'SGD', name: 'Singapore dollar', symbol: '$', digits: 2 },
  { code: 'HKD', name: 'Hong Kong dollar', symbol: '$', digits: 2 },
  { code: 'CHF', name: 'Swiss franc', symbol: 'CHF', digits: 2 },
  { code: 'SEK', name: 'Swedish krona', symbol: 'kr', digits: 2 },
  { code: 'NOK', name: 'Norwegian krone', symbol: 'kr', digits: 2 },
  { code: 'DKK', name: 'Danish krone', symbol: 'kr', digits: 2 },
  { code: 'PLN', name: 'Polish złoty', symbol: 'zł', digits: 2 },
  { code: 'CZK', name: 'Czech koruna', symbol: 'Kč', digits: 2 },
  { code: 'CNY', name: 'Chinese yuan', symbol: '¥', digits: 2 },
  { code: 'KRW', name: 'South Korean won', symbol: '₩', digits: 0 },
  { code: 'INR', name: 'Indian rupee', symbol: '₹', digits: 2 },
  { code: 'MYR', name: 'Malaysian ringgit', symbol: 'RM', digits: 2 },
  { code: 'THB', name: 'Thai baht', symbol: '฿', digits: 2 },
  { code: 'PHP', name: 'Philippine peso', symbol: '₱', digits: 2 },
  { code: 'VND', name: 'Vietnamese dong', symbol: '₫', digits: 0 },
  { code: 'TWD', name: 'New Taiwan dollar', symbol: '$', digits: 2 },
  { code: 'MXN', name: 'Mexican peso', symbol: '$', digits: 2 },
  { code: 'BRL', name: 'Brazilian real', symbol: 'R$', digits: 2 },
  { code: 'ZAR', name: 'South African rand', symbol: 'R', digits: 2 },
  { code: 'AED', name: 'UAE dirham', symbol: 'AED', digits: 2 },
  { code: 'TRY', name: 'Turkish lira', symbol: '₺', digits: 2 },
  { code: 'NGN', name: 'Nigerian naira', symbol: '₦', digits: 2 },
]);

const BY_CODE = new Map(CURRENCIES.map((c) => [c.code, c]));

export const currency = (code) => BY_CODE.get(String(code ?? '').toUpperCase()) ?? null;
