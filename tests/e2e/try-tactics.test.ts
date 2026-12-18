import { expect, type Page, test } from '@playwright/test';

// Type-only: the entry is imported dynamically at runtime from a path the dev
// server resolves (see below), which would otherwise be typed `any`.
import type * as fnModule from '../../src/index-fn.js';

// Tests for fallbacks that `position-try-fallbacks` try tactics generate.

test.beforeEach(async ({ page }) => {
  // Listen for all console logs
  // eslint-disable-next-line no-console
  page.on('console', (msg) => console.log(msg.text()));
  await page.goto('/');
});

// Replace the demo page's styles and content with an anchor and a target in a
// 400px box, add `css`, and run the polyfill. The anchor is near the bottom of
// the box, so a target below it overflows.
async function runFixture(page: Page, css: string) {
  await page.evaluate(async (css) => {
    // Resolved by the Vite dev server at runtime; the indirection keeps `tsc`
    // and the import linter from trying to resolve it statically. The cast
    // restores the type checking that a non-literal `import()` gives up.
    const fnEntry = '/src/index-fn.ts';
    const { default: polyfill } = (await import(fnEntry)) as typeof fnModule;

    document
      .querySelectorAll('link[rel=stylesheet], style')
      .forEach((el) => el.remove());
    document.body.innerHTML = `
      <div id="box"><div id="anchor"></div><div id="target" class="t"></div></div>
    `;
    const style = document.createElement('style');
    style.textContent = `
      #box { position: relative; width: 400px; height: 400px; }
      #anchor {
        position: absolute; top: 300px; left: 50px;
        width: 50px; height: 50px; anchor-name: --a;
      }
      #target {
        position: absolute; position-anchor: --a;
        width: 100px; height: 100px;
      }
      ${css}
    `;
    document.head.append(style);
    await polyfill();
  }, css);
}

// Wait until the target's top and left edges, relative to the box, are
// `expected`.
async function expectTargetPosition(page: Page, expected: [number, number]) {
  await expect
    .poll(() =>
      page.evaluate(() => {
        const box = document.getElementById('box')!.getBoundingClientRect();
        const target = document
          .getElementById('target')!
          .getBoundingClientRect();
        return [target.top - box.top, target.left - box.left].map((value) =>
          Math.round(value),
        );
      }),
    )
    .toEqual(expected);
}

// https://github.com/oddbird/css-anchor-positioning/issues/319
test.describe('applies a try tactic after an `inset` shorthand', () => {
  test('in an earlier rule', async ({ page }) => {
    await runFixture(
      page,
      `
        .t { inset: auto; }
        #target {
          top: anchor(bottom);
          left: anchor(right);
          position-try-fallbacks: flip-block;
        }
      `,
    );
    // Below the anchor, the target overflows the box, so it flips above the
    // anchor. It stays to the right of the anchor.
    await expectTargetPosition(page, [200, 100]);
  });

  test('in the same rule', async ({ page }) => {
    // The case from the issue. It also needs the longhands from the expanded
    // shorthand to come before the author's longhands. See
    // https://github.com/oddbird/css-anchor-positioning/issues/456.
    await runFixture(
      page,
      `
        #target {
          inset: auto;
          top: anchor(bottom);
          left: anchor(right);
          position-try-fallbacks: flip-block;
        }
      `,
    );
    await expectTargetPosition(page, [200, 100]);
  });

  test('with `anchor()` in the shorthand', async ({ page }) => {
    await runFixture(
      page,
      `
        #target {
          inset: anchor(bottom) auto auto anchor(right);
          position-try-fallbacks: flip-block;
        }
      `,
    );
    await expectTargetPosition(page, [200, 100]);
  });
});
