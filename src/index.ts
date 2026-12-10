import './global.js';

import { polyfill } from './polyfill.js';

// The automatic run isn't awaited by anyone, so catch a failure here rather than
// letting it surface as an unhandled rejection.
function applyPolyfill() {
  polyfill().catch((error: unknown) => {
    // eslint-disable-next-line no-console
    console.error(error);
  });
}

// apply polyfill
if (typeof window !== 'undefined') {
  if (document.readyState !== 'complete') {
    window.addEventListener('load', () => {
      applyPolyfill();
    });
  } else {
    applyPolyfill();
  }
}
