import { expect, type Page, test } from '@playwright/test';

// Type-only: the entry is imported dynamically at runtime from a path the dev
// server resolves (see below), which would otherwise be typed `any`.
import type * as fnModule from '../../src/index-fn.js';

// Tests for when a target switches between its base position and its
// fallbacks. See https://github.com/oddbird/css-anchor-positioning/issues/325.
// The expected positions match Chrome 159 with native anchor positioning.

test.beforeEach(async ({ page }) => {
  // Listen for all console logs
  // eslint-disable-next-line no-console
  page.on('console', (msg) => console.log(msg.text()));
  await page.goto('/');
});

// The target sits below the anchor, or above it with `flip-block`.
const flipBlock = `
  #target {
    top: anchor(bottom);
    left: anchor(left);
    position-try-fallbacks: flip-block;
  }
`;

// Replace the demo page with a 400px box that holds a 50px anchor and a 100px
// target, then run the polyfill. `css` positions the target, and `anchorStyle`
// sets where the anchor is when the polyfill runs.
async function runFixture(
  page: Page,
  { css, anchorStyle = 'top: 100px' }: { css: string; anchorStyle?: string },
) {
  await page.evaluate(
    async ({ css, anchorStyle }) => {
      document.head
        .querySelectorAll('style, link')
        .forEach((el) => el.remove());
      const style = document.createElement('style');
      style.textContent = `
        #box { position: relative; width: 400px; height: 400px; }
        #anchor {
          position: absolute;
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
        }
        ${css}
      `;
      document.head.append(style);
      document.body.innerHTML = `<div id="box"><div id="anchor" style="${anchorStyle}"></div><div id="target"></div></div>`;
      // Resolved by the Vite dev server at runtime; the indirection keeps
      // `tsc` and the import linter from trying to resolve it statically. The
      // cast restores the type checking that a non-literal `import()` gives
      // up.
      const fnEntry = '/src/index-fn.ts';
      const { default: polyfill } = (await import(fnEntry)) as typeof fnModule;
      await polyfill();
    },
    { css, anchorStyle },
  );
}

// Move the anchor, then wait for the target's offset as [top, left]. Each poll
// fires `resize`, so the polyfill checks again. The `anchor()` values update
// after an `await`, so the first poll can read the previous position. No step
// expects the same value as the step before it, so a stale value cannot pass.
async function moveAnchor(
  page: Page,
  {
    top,
    height = 50,
    left = 100,
  }: { top: number; height?: number; left?: number },
  expected: [number, number],
) {
  await page.evaluate(
    ({ top, height, left }) => {
      const anchor = document.getElementById('anchor')!;
      anchor.style.top = `${top}px`;
      anchor.style.height = `${height}px`;
      anchor.style.left = `${left}px`;
    },
    { top, height, left },
  );
  await expect
    .poll(() =>
      page.evaluate(() => {
        window.dispatchEvent(new Event('resize'));
        const target = document.getElementById('target')!;
        return [target.offsetTop, target.offsetLeft];
      }),
    )
    .toEqual(expected);
}

test('keeps a fallback while it fits', async ({ page }) => {
  await runFixture(page, { css: flipBlock });
  await moveAnchor(page, { top: 100 }, [150, 100]);
  // The base position overflows, so the target flips above the anchor.
  await moveAnchor(page, { top: 300 }, [200, 100]);
  // Both positions fit, so the target stays above the anchor.
  await moveAnchor(page, { top: 200 }, [100, 100]);
  // The fallback overflows, so the target goes back to its base position.
  await moveAnchor(page, { top: 20 }, [70, 100]);
  // Both positions fit, so the target stays below the anchor.
  await moveAnchor(page, { top: 200 }, [250, 100]);
});

test('keeps the current position when no position fits, then while it fits', async ({
  page,
}) => {
  await runFixture(page, { css: flipBlock });
  // Neither position fits, so the base position stays.
  await moveAnchor(page, { top: 50, height: 300 }, [350, 100]);
  await moveAnchor(page, { top: 300 }, [200, 100]);
  // Neither position fits, so the fallback stays.
  await moveAnchor(page, { top: 50, height: 300 }, [-50, 100]);
  // Both positions fit, so the fallback stays.
  await moveAnchor(page, { top: 100 }, [0, 100]);
});

test('uses the base position when no position fits at the start', async ({
  page,
}) => {
  await runFixture(page, {
    css: flipBlock,
    anchorStyle: 'top: 50px; height: 300px',
  });
  await expect
    .poll(() =>
      page.evaluate(() => document.getElementById('target')!.offsetTop),
    )
    .toBe(350);
  // The base position fits.
  await moveAnchor(page, { top: 100 }, [150, 100]);
});

test('switches between fallbacks', async ({ page }) => {
  await runFixture(page, {
    css: `
      #target {
        top: anchor(bottom);
        left: anchor(left);
        position-try-fallbacks: --above, --right;
      }
      @position-try --above {
        top: auto;
        bottom: anchor(top);
        left: anchor(left);
      }
      @position-try --right {
        top: anchor(top);
        left: anchor(right);
      }
    `,
  });
  await moveAnchor(page, { top: 100 }, [150, 100]);
  await moveAnchor(page, { top: 300 }, [200, 100]);
  // The base position and `--above` overflow, so the target moves to `--right`.
  await moveAnchor(page, { top: 50, height: 300 }, [50, 150]);
  // The base position and `--right` overflow, so the target moves to `--above`.
  await moveAnchor(page, { top: 300, left: 300 }, [200, 300]);
  await moveAnchor(page, { top: 50, height: 300 }, [50, 150]);
  // `--right` still fits, so the target stays to the right of the anchor.
  await moveAnchor(page, { top: 100 }, [100, 150]);
});
