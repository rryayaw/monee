export class InputError extends Error {
  constructor(message, fields = {}) {
    super(message);
    this.name = 'InputError';
    this.fields = fields;
  }
}

export function failFields(fields) {
  const messages = Object.values(fields);
  const summary =
    messages.length === 1 ? messages[0] : 'Please correct the highlighted fields below.';
  throw new InputError(summary, fields);
}

export function parsePositiveId(raw) {
  const text = String(raw ?? '');
  if (!/^\d+$/.test(text)) return null;
  const id = Number(text);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

export function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}
