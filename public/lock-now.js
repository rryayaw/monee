// "Lock now" from anywhere in the app (the header button, Settings). app.js
// sets what it does, so views don't have to import app.js.
let handler = () => {};

export const setLockNow = (fn) => {
  handler = fn;
};

export const lockNow = () => handler();
