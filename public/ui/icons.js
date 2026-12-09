// Stroke icon paths on a 16×16 grid, used with icon() from dom.js.
export const ICONS = {
  // arrows out to the corners
  maximize: ['M9.5 2.5h4v4', 'M13.5 2.5 9 7', 'M6.5 13.5h-4v-4', 'M2.5 13.5 7 9'],
  // arrows in from the corners
  minimize: ['M13.5 6.5h-4v-4', 'M9.5 6.5 14 2', 'M2.5 9.5h4v4', 'M6.5 9.5 2 14'],
  close: ['M4 4l8 8', 'M12 4l-8 8'],
  chevronRight: ['M6 3.5 10.5 8 6 12.5'],
  chevronLeft: ['M10 3.5 5.5 8 10 12.5'],
  chevronDown: ['M3.5 6 8 10.5 12.5 6'],
  chevronUp: ['M3.5 10 8 5.5 12.5 10'],
  plus: ['M8 3v10', 'M3 8h10'],
  search: ['M7 12A5 5 0 1 0 7 2a5 5 0 0 0 0 10Z', 'M14 14l-3.5-3.5'],
  grip: ['M6 4h.01', 'M10 4h.01', 'M6 8h.01', 'M10 8h.01', 'M6 12h.01', 'M10 12h.01'],
  arrowRight: ['M3 8h10', 'M9 4l4 4-4 4'],
  // key, for password fields
  key: ['M5.5 10.5a2.5 2.5 0 1 1 0-5 2.5 2.5 0 0 1 0 5Z', 'M8 8h6', 'M12 8v2', 'M14 8v1.5'],
  eye: ['M1.5 8S4 3.5 8 3.5 14.5 8 14.5 8 12 12.5 8 12.5 1.5 8 1.5 8Z', 'M8 10a2 2 0 1 0 0-4 2 2 0 0 0 0 4Z'],
  eyeOff: ['M6.6 3.7A6.8 6.8 0 0 1 8 3.5C12 3.5 14.5 8 14.5 8a12 12 0 0 1-1.6 2.2', 'M4.4 4.5A11.6 11.6 0 0 0 1.5 8S4 12.5 8 12.5a6.6 6.6 0 0 0 3.6-1.1', 'M6.6 6.6a2 2 0 0 0 2.8 2.8', 'M2 2l12 12'],
  // padlock
  lock: ['M4 7.5h8a.5.5 0 0 1 .5.5v5a.5.5 0 0 1-.5.5H4a.5.5 0 0 1-.5-.5V8a.5.5 0 0 1 .5-.5Z', 'M5.5 7.5V5.5a2.5 2.5 0 0 1 5 0v2'],
};
