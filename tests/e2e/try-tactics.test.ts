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

// https://github.com/oddbird/css-anchor-positioning/issues/506
test.describe('applies a try tactic after a margin shorthand', () => {
  const insets = `
    top: anchor(bottom);
    left: anchor(right);
    position-try-fallbacks: flip-block;
  `;

  test('`margin` in an earlier rule', async ({ page }) => {
    // The case from the issue.
    await runFixture(
      page,
      `
        .t { margin: 0; }
        #target { ${insets} margin-top: 10px; }
      `,
    );
    // Below the anchor, the target overflows the box, so it flips above the
    // anchor. The 10px margin moves to the bottom.
    await expectTargetPosition(page, [190, 100]);
  });

  test('`margin-block` in an earlier rule', async ({ page }) => {
    await runFixture(
      page,
      `
        .t { margin-block: 0; }
        #target { ${insets} margin-block-start: 10px; }
      `,
    );
    await expectTargetPosition(page, [190, 100]);
  });

  test('`margin-block` with two values', async ({ page }) => {
    // This passed before the fix, because the fallback rule flipped the values
    // of the shorthand. Now it skips the shorthand and flips the logical
    // longhands.
    await runFixture(page, `#target { ${insets} margin-block: 10px 0; }`);
    await expectTargetPosition(page, [190, 100]);
  });

  test('with `anchor-size()` in the shorthand, run twice', async ({ page }) => {
    await runFixture(
      page,
      `#target { ${insets} margin: anchor-size(height) 0 0; }`,
    );
    // The 50px margin moves to the bottom.
    await expectTargetPosition(page, [150, 100]);
    await page.evaluate(async () => {
      const fnEntry = '/src/index-fn.ts';
      const { default: polyfill } = (await import(fnEntry)) as typeof fnModule;
      await polyfill();
    });
    await expectTargetPosition(page, [150, 100]);
  });

  test.describe('with `var()` in the shorthand', () => {
    // The cascade step cannot count the values of a `var()`, so the fallback
    // rule picks each longhand's value from the computed shorthand value. The
    // case with the `var()` after a value is a guard: it gave the right
    // position before too, because the plain value was on the right side.
    for (const [name, css, expected] of [
      ['before a value', '--m: 10px 20px; margin: var(--m) 0;', [190, 120]],
      ['after a value', '--pair: 10px 0; margin: 0 var(--pair);', [200, 110]],
      ['with three values', '--m: 10px 20px 0; margin: var(--m);', [190, 120]],
      ['in `margin-block`', '--b: 10px 0; margin-block: var(--b);', [190, 100]],
    ] as const) {
      test(name, async ({ page }) => {
        await runFixture(page, `#target { ${insets} ${css} }`);
        await expectTargetPosition(page, [...expected]);
      });
    }
  });

  test('`margin-inline` with `flip-inline`', async ({ page }) => {
    await runFixture(
      page,
      `
        #target {
          top: anchor(bottom);
          right: anchor(left);
          position-try-fallbacks: flip-block flip-inline;
          margin-inline: 0 10px;
        }
      `,
    );
    // The target flips above and to the right of the anchor. The 10px margin
    // moves to the left.
    await expectTargetPosition(page, [200, 110]);
  });

  // The fallback rule writes the logical `margin-block-end: 10px` before the
  // physical `margin-bottom: 0` from the shorthand, so the shorthand wins. In
  // native CSS, the author's order decides, and the longhand wins.
  test.fixme('`margin` in an earlier rule with a logical longhand', async ({
    page,
  }) => {
    await runFixture(
      page,
      `
        .t { margin: 0; }
        #target { ${insets} margin-block-start: 10px; }
      `,
    );
    await expectTargetPosition(page, [190, 100]);
  });
});
