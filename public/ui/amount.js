import { h } from './dom.js';
import { nextId } from './controls.js';

// The big amount input with the currency symbol in front (Minimal/Value).
export function amountField({ label = 'Amount', value, onInput, error, symbol, digits = 2, id = nextId('amount') }) {
  const errorId = error ? `${id}-error` : null;
  return h(
    'div',
    { class: ['amount-field', error && 'has-error'] },
    h('label', { class: 'field-label', for: id }, label),
    h(
      'div',
      { class: 'amount-line' },
      h('span', { class: 'amount-symbol', 'aria-hidden': 'true' }, symbol),
      h('input', {
        id,
        class: 'amount-input t-value',
        inputmode: 'decimal',
        autocomplete: 'off',
        placeholder: digits ? '0.00' : '0',
        value: value ?? '',
        'aria-invalid': error ? 'true' : null,
        'aria-describedby': errorId,
        oninput: (e) => onInput(e.target.value),
      }),
    ),
    error && h('p', { class: 'field-error', id: errorId }, error),
  );
}
