import './global.js';

import { polyfill } from './polyfill.js';
import { logRejection } from './utils.js';

// apply polyfill
if (typeof window !== 'undefined') {
  if (document.readyState !== 'complete') {
    window.addEventListener('load', () => {
      logRejection(polyfill());
    });
  } else {
    logRejection(polyfill());
  }
}
