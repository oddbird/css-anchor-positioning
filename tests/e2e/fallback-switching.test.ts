import { expect, type Page, test } from '@playwright/test';

// Type-only: the entry is imported dynamically at runtime from a path the dev
// server resolves (see below), which would otherwise be typed `any`.
import type * as fnModule from '../../src/index-fn.js';

// Tests for when a target switches between its base position and its
// fallbacks. See https://github.com/oddbird/css-anchor-positioning/issues/325.

test.beforeEach(async ({ page }) => {
  // Listen for all console logs
  // eslint-disable-next-line no-console
  page.on('console', (msg) => console.log(msg.text()));
  await page.goto('/');
  // Replace the demo page with a 400px box that holds a 50px anchor and a
  // 100px target. The target sits below the anchor, or above it when it flips.
  await page.evaluate(async () => {
    document.head.querySelectorAll('style, link').forEach((el) => el.remove());
    const style = document.createElement('style');
    style.textContent = `
      #box { position: relative; width: 400px; height: 400px; }
      #anchor {
        position: absolute;
        top: 100px;
        left: 100px;
        width: 50px;
        height: 50px;
        anchor-name: --a;
      }
      #target {
        position: absolute;
        position-anchor: --a;
        width: 100px;
        height: 100px;
        top: anchor(bottom);
        left: anchor(left);
        position-try-fallbacks: flip-block;
      }
    `;
    document.head.append(style);
    document.body.innerHTML =
      '<div id="box"><div id="anchor"></div><div id="target"></div></div>';
    // Resolved by the Vite dev server at runtime; the indirection keeps `tsc`
    // and the import linter from trying to resolve it statically. The cast
    // restores the type checking that a non-literal `import()` gives up.
    const fnEntry = '/src/index-fn.ts';
    const { default: polyfill } = (await import(fnEntry)) as typeof fnModule;
    await polyfill();
  });
});

// Move the anchor, then wait for the target's top offset. Each poll fires a
// `resize` event, which makes the polyfill check the target's position again.
async function moveAnchor(
  page: Page,
  { top, height = 50 }: { top: number; height?: number },
  expected: number,
) {
  await page.evaluate(
    ({ top, height }) => {
      const anchor = document.getElementById('anchor')!;
      anchor.style.top = `${top}px`;
      anchor.style.height = `${height}px`;
    },
    { top, height },
  );
  await expect
    .poll(() =>
      page.evaluate(() => {
        window.dispatchEvent(new Event('resize'));
        return document.getElementById('target')!.offsetTop;
      }),
    )
    .toBe(expected);
}

// The expected positions match Chrome 159 with native anchor positioning.
test('keeps a fallback while it fits', async ({ page }) => {
  await moveAnchor(page, { top: 100 }, 150);
  // The base position overflows, so the target flips above the anchor.
  await moveAnchor(page, { top: 300 }, 200);
  // Both positions fit, so the target stays above the anchor.
  await moveAnchor(page, { top: 200 }, 100);
  // The fallback overflows, so the target goes back to its base position.
  await moveAnchor(page, { top: 20 }, 70);
  // Both positions fit, so the target stays below the anchor.
  await moveAnchor(page, { top: 200 }, 250);
});

test('keeps the current position when no position fits', async ({ page }) => {
  // Neither position fits, so the base position stays.
  await moveAnchor(page, { top: 50, height: 300 }, 350);
  await moveAnchor(page, { top: 300 }, 200);
  // Neither position fits, so the fallback stays.
  await moveAnchor(page, { top: 50, height: 300 }, -50);
  // Both positions fit, so the fallback stays.
  await moveAnchor(page, { top: 100 }, 0);
});
