import { h, icon } from './dom.js';
import { ICONS } from './icons.js';
import { nextId } from './controls.js';
import { captureFocus, restoreFocus } from './focus.js';
import { keepToast } from './toast.js';

// Opens a sheet over the page using the native <dialog>, which keeps focus
// inside, closes on Escape and makes the page behind inert.
//
//   const sheet = openSheet({ title: 'Edit entry', subtitle, render: (sheet) => [...nodes] });
//   sheet.update()   // redraw the body after state changes
//   sheet.close()
//
// `focusField: false` starts on the title instead of the first field, for
// sheets that are lists to look at (no phone keyboard over them).
export function openSheet({ title, subtitle, render, width = 480, onClose, focusField = true }) {
  const opener = document.activeElement;
  const titleId = nextId('sheet-title');
  const body = h('div', { class: 'sheet-body' });
  const subtitleEl = h('p', { class: 'sheet-subtitle' });
  const titleEl = h('h2', { class: 'sheet-title', id: titleId, tabindex: '-1' }, title);

  const dialog = h(
    'dialog',
    { class: 'sheet', 'aria-labelledby': titleId, style: { width: `min(${width}px, calc(100vw - 24px))` } },
    h(
      'div',
      { class: 'sheet-head' },
      h('div', { class: 'sheet-titles' }, titleEl, subtitleEl),
      h(
        'button',
        { type: 'button', class: 'icon-btn round', 'aria-label': 'Close', onclick: () => sheet.close() },
        icon(ICONS.close),
      ),
    ),
    body,
  );

  const sheet = {
    dialog,
    update() {
      const focus = captureFocus(body);
      body.replaceChildren(...[].concat(render(sheet)).flat(Infinity).filter(Boolean));
      restoreFocus(body, focus);
    },
    setTitle(text, sub) {
      titleEl.textContent = text;
      sheet.setSubtitle(sub);
    },
    setSubtitle(text) {
      subtitleEl.textContent = text ?? '';
      subtitleEl.hidden = !text;
    },
    close() {
      if (dialog.open) dialog.close();
      finish();
    },
  };

  // Runs once, however the sheet was closed. Cleanup happens right away
  // rather than waiting for the dialog's close event, which browsers fire later.
  let finished = false;
  function finish() {
    if (finished) return;
    finished = true;
    keepToast(dialog);
    dialog.remove();
    if (opener && document.contains(opener)) opener.focus();
    onClose?.();
  }
  dialog.addEventListener('close', finish);
  dialog.addEventListener('cancel', (e) => {
    e.preventDefault();
    sheet.close();
  });
  // clicking the dimmed area outside the sheet closes it
  dialog.addEventListener('click', (e) => {
    if (e.target === dialog) sheet.close();
  });

  sheet.setSubtitle(subtitle);
  sheet.update();
  document.body.append(dialog);
  dialog.showModal();
  // start on the first field rather than the close button
  if (focusField) dialog.querySelector('.sheet-body input, .sheet-body [autofocus]')?.focus();
  else titleEl.focus();
  return sheet;
}

// A small confirmation sheet. Resolves true when confirmed.
export function confirmSheet({ title, message, detail, confirmLabel, cancelLabel = 'Cancel' }) {
  return new Promise((resolve) => {
    let result = false;
    const sheet = openSheet({
      title,
      width: 420,
      onClose: () => resolve(result),
      render: () => [
        detail,
        message && h('p', { class: 't-small muted' }, message),
        h(
          'div',
          { class: 'sheet-footer equal' },
          h('button', { type: 'button', class: 'btn btn-secondary', onclick: () => sheet.close() }, cancelLabel),
          h(
            'button',
            {
              type: 'button',
              class: 'btn btn-primary',
              onclick: () => {
                result = true;
                sheet.close();
              },
            },
            confirmLabel,
          ),
        ),
      ],
    });
  });
}
