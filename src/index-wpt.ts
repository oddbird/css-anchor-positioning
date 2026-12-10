import './global.js';

import { polyfill } from './polyfill.js';

// The automatic run isn't awaited by anyone, so catch a failure here rather than
// letting it surface as an unhandled rejection.
function applyPolyfill() {
  polyfill(true).catch((error: unknown) => {
    // eslint-disable-next-line no-console
    console.error(error);
  });
}

// Used by the WPT test harness to delay test assertions
// and give the polyfill time to apply changes
window.CHECK_LAYOUT_DELAY = true;

// apply polyfill
if (document.readyState !== 'complete') {
  window.addEventListener('load', () => {
    applyPolyfill();
  });
} else {
  applyPolyfill();
}
