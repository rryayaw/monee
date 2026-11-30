// Keeps keyboard focus (and the caret) on the same control across a redraw.
export function captureFocus(container) {
  const el = document.activeElement;
  if (!el || el === document.body || !container.contains(el)) return null;
  return { key: el.dataset?.key, id: el.id, start: el.selectionStart ?? null, end: el.selectionEnd ?? null };
}

export function restoreFocus(container, saved) {
  if (!saved) return;
  const el =
    (saved.key && container.querySelector(`[data-key="${CSS.escape(saved.key)}"]`)) ||
    (saved.id && document.getElementById(saved.id));
  if (!el) return;
  el.focus({ preventScroll: true });
  if (saved.start !== null && typeof el.setSelectionRange === 'function') {
    try {
      el.setSelectionRange(saved.start, saved.end);
    } catch {
      // date/time inputs have no caret
    }
  }
}
