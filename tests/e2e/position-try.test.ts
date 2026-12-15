import { expect, type Page, test } from '@playwright/test';

// Type-only: the entry is imported dynamically at runtime from a path the dev
// server resolves (see below), which would otherwise be typed `any`.
import type * as fnModule from '../../src/index-fn.js';

// Tests for `@position-try` and `position-try-fallbacks`.

test.beforeEach(async ({ page }) => {
  // Listen for all console logs
  // eslint-disable-next-line no-console
  page.on('console', (msg) => console.log(msg.text()));
  await page.goto('/');
});

// Replace the demo page's styles and content with a 50px anchor and a 100px
// target in a 400px box, add `css`, and run the polyfill. The anchor's top-left
// corner is at `anchorTop` and `anchorLeft`.
async function runFixture(
  page: Page,
  {
    anchorTop,
    anchorLeft,
    css,
  }: { anchorTop: string; anchorLeft: string; css: string },
) {
  await page.evaluate(
    async ({ anchorTop, anchorLeft, css }) => {
      // Resolved by the Vite dev server at runtime; the indirection keeps
      // `tsc` and the import linter from trying to resolve it statically. The
      // cast restores the type checking that a non-literal `import()` gives
      // up.
      const fnEntry = '/src/index-fn.ts';
      const { default: polyfill } = (await import(fnEntry)) as typeof fnModule;

      document
        .querySelectorAll('link[rel=stylesheet], style')
        .forEach((el) => el.remove());
      document.body.innerHTML = `
        <div id="box"><div id="anchor"></div><div id="target"></div></div>
      `;
      const style = document.createElement('style');
      style.textContent = `
        #box { position: relative; width: 400px; height: 400px; }
        #anchor {
          position: absolute; top: ${anchorTop}; left: ${anchorLeft};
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
    },
    { anchorTop, anchorLeft, css },
  );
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

// https://github.com/oddbird/css-anchor-positioning/issues/504
test.describe('keeps anchor sides on the axis a try tactic does not flip', () => {
  // The anchor is near the bottom of the box, so the target overflows below
  // it and flips above it. Its left edge stays at the anchor's right edge.
  for (const property of ['left', 'inset-inline-start']) {
    test(`\`flip-block\` with \`${property}: anchor(end)\``, async ({
      page,
    }) => {
      await runFixture(page, {
        anchorTop: '300px',
        anchorLeft: '100px',
        css: `#target {
          top: anchor(bottom);
          ${property}: anchor(end);
          position-try-fallbacks: flip-block;
        }`,
      });
      await expectTargetPosition(page, [200, 150]);
    });
  }

  // The anchor is near the right of the box, so the target overflows to the
  // right of it and flips to its left. Its top edge stays at the anchor's
  // bottom edge.
  for (const [property, side] of [
    ['top', 'end'],
    ['inset-block-start', 'end'],
    ['top', 'self-end'],
  ]) {
    test(`\`flip-inline\` with \`${property}: anchor(${side})\``, async ({
      page,
    }) => {
      await runFixture(page, {
        anchorTop: '100px',
        anchorLeft: '300px',
        css: `#target {
          left: anchor(right);
          ${property}: anchor(${side});
          position-try-fallbacks: flip-inline;
        }`,
      });
      await expectTargetPosition(page, [150, 200]);
    });
  }
});

// https://github.com/oddbird/css-anchor-positioning/issues/507
test('drops `!important` declarations in `@position-try`', async ({ page }) => {
  await runFixture(page, {
    anchorTop: '300px',
    anchorLeft: '100px',
    css: `
      #target {
        top: anchor(bottom);
        left: anchor(right);
        position-try-fallbacks: --above;
      }
      @position-try --above {
        top: auto;
        bottom: anchor(top) !important;
      }
    `,
  });
  // The fallback has only `top: auto`, so the target moves to its static
  // position at the top of the box, as in browsers with native support.
  await expectTargetPosition(page, [0, 150]);
});
