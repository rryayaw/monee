// Formatting shared by every view.

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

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
