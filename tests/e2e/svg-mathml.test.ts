import { expect, type Page, test } from '@playwright/test';

test.beforeEach(async ({ page }) => {
  // Listen for all console logs
  // eslint-disable-next-line no-console
  page.on('console', (msg) => console.log(msg.text()));
  await page.goto('/');
});

const btnSelector = '#apply-polyfill';

async function applyPolyfill(page: Page) {
  const btn = page.locator(btnSelector);
  await btn.click();
  await expect(btn).toBeDisabled({ timeout: 30 * 1000 });
  await page.evaluate(async () => {
    await document.fonts.ready;
  });
}

async function getRect(page: Page, sel: string) {
  return page
    .locator(sel)
    .evaluate((node: Element) => node.getBoundingClientRect().toJSON());
}

test('does not throw when an SVG element matches an anchor', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));

  await applyPolyfill(page);

  expect(errors).toEqual([]);
});

test('positions a target against an outer `<svg>` anchor', async ({ page }) => {
  await applyPolyfill(page);
  const anchor = await getRect(page, '#my-anchor-svg');

  await expect
    .poll(async () => {
      const target = await getRect(page, '#my-target-svg');
      return [target.top, target.left].map(Math.round);
    })
    .toEqual([anchor.bottom, anchor.right].map(Math.round));
});

test('does not use an element inside an `<svg>` as an anchor', async ({
  page,
}) => {
  await applyPolyfill(page);
  const target = page.locator('#my-target-svg-inner');

  await expect(target).toHaveCSS('top', '0px');
  await expect(target).toHaveCSS('right', '0px');
});

test('does not position an element inside an `<svg>`', async ({ page }) => {
  const before = await getRect(page, '#my-target-svg-rect');

  await applyPolyfill(page);

  expect(await getRect(page, '#my-target-svg-rect')).toEqual(before);
});

test('positions an outer `<svg>` target with `anchor()`', async ({ page }) => {
  await applyPolyfill(page);
  const anchor = await getRect(page, '#my-anchor-svg-target');

  await expect
    .poll(async () => {
      const target = await getRect(page, '#my-target-svg-positioned');
      return [target.top, target.left].map(Math.round);
    })
    .toEqual([anchor.bottom, anchor.right].map(Math.round));
});

test('sizes an outer `<svg>` target with `anchor-size()`', async ({ page }) => {
  await applyPolyfill(page);
  const anchor = await getRect(page, '#my-anchor-svg-target');

  await expect
    .poll(async () => {
      const target = await getRect(page, '#my-target-svg-size');
      return [target.top, target.left, target.width].map(Math.round);
    })
    .toEqual([anchor.bottom, anchor.left, anchor.width].map(Math.round));
});

test('flips an outer `<svg>` target with `position-try-fallbacks`', async ({
  page,
}) => {
  await applyPolyfill(page);
  const anchor = await getRect(page, '#my-anchor-svg-flip');

  await expect
    .poll(async () => {
      const target = await getRect(page, '#my-target-svg-flip');
      return [target.top, target.left].map(Math.round);
    })
    .toEqual([anchor.bottom, anchor.left].map(Math.round));
});

test('positions an outer `<svg>` target in a `transform` containing block', async ({
  page,
}) => {
  await applyPolyfill(page);
  const anchor = await getRect(page, '#my-anchor-svg-transform');

  await expect
    .poll(async () => {
      const target = await getRect(page, '#my-target-svg-transform');
      return [target.top, target.left].map(Math.round);
    })
    .toEqual([anchor.bottom, anchor.right].map(Math.round));
});

test('positions an outer `<svg>` target with `right` and `bottom`', async ({
  page,
}) => {
  await applyPolyfill(page);
  const anchor = await getRect(page, '#my-anchor-svg-transform');

  // The containing block has a fractional width, so allow 1px of rounding.
  await expect
    .poll(async () => {
      const target = await getRect(page, '#my-target-svg-end');
      return Math.max(
        Math.abs(target.bottom - anchor.top),
        Math.abs(target.right - anchor.left),
      );
    })
    .toBeLessThanOrEqual(1);
});

test('positions a fixed outer `<svg>` target against the viewport', async ({
  page,
}) => {
  await applyPolyfill(page);
  await page.locator('#my-anchor-svg-fixed').scrollIntoViewIfNeeded();

  await expect
    .poll(async () => {
      const anchor = await getRect(page, '#my-anchor-svg-fixed');
      const target = await getRect(page, '#my-target-svg-fixed');
      // `+ 0` turns `-0` into `0`, which `toEqual()` treats as different.
      return [target.top - anchor.bottom, target.left - anchor.right].map(
        (value) => Math.round(value) + 0,
      );
    })
    .toEqual([0, 0]);
});

test('positions a target against a MathML `<mi>` anchor', async ({ page }) => {
  await applyPolyfill(page);
  const anchor = await getRect(page, '#my-anchor-mi');

  await expect
    .poll(async () => {
      const target = await getRect(page, '#my-target-of-mi');
      return Math.max(
        Math.abs(target.top - anchor.bottom),
        Math.abs(target.left - anchor.right),
      );
    })
    .toBeLessThanOrEqual(1);
});

test('positions a `<math>` target', async ({ page }) => {
  await applyPolyfill(page);
  const anchor = await getRect(page, '#my-anchor-for-mathml');

  await expect
    .poll(async () => {
      const target = await getRect(page, '#my-target-math-element');
      return Math.max(
        Math.abs(target.top - anchor.bottom),
        Math.abs(target.left - anchor.right),
      );
    })
    .toBeLessThanOrEqual(1);
});

test('positions a MathML `<mi>` target', async ({ page, browserName }) => {
  // WebKit 17.4 and Firefox 124 (Playwright 1.43.1) ignore `top` and `left`
  // on an absolutely positioned MathML child.
  test.skip(
    browserName !== 'chromium',
    'This browser does not position MathML child elements',
  );
  await applyPolyfill(page);
  const anchor = await getRect(page, '#my-anchor-for-mathml');

  await expect
    .poll(async () => {
      const target = await getRect(page, '#my-target-mi');
      return Math.max(
        Math.abs(target.top - anchor.top),
        Math.abs(target.left - anchor.right),
      );
    })
    .toBeLessThanOrEqual(1);
});

test('uses an inline `anchor-name` on an outer `<svg>`', async ({ page }) => {
  await applyPolyfill(page);
  const anchor = await getRect(page, '#my-anchor-svg-inline');

  await expect
    .poll(async () => {
      const target = await getRect(page, '#my-target-of-svg-inline');
      return Math.max(
        Math.abs(target.top - anchor.bottom),
        Math.abs(target.left - anchor.right),
      );
    })
    .toBeLessThanOrEqual(1);
});

test('positions an outer `<svg>` target with inline styles', async ({
  page,
}) => {
  await applyPolyfill(page);
  const anchor = await getRect(page, '#my-anchor-svg-inline');

  await expect
    .poll(async () => {
      const target = await getRect(page, '#my-target-svg-inline');
      return Math.max(
        Math.abs(target.bottom - anchor.top),
        Math.abs(target.left - anchor.right),
      );
    })
    .toBeLessThanOrEqual(1);
});

test('applies an inline `position-area` to an outer `<svg>`', async ({
  page,
}) => {
  await applyPolyfill(page);
  const anchor = await getRect(page, '#my-anchor-svg-inline');

  await expect
    .poll(async () => {
      const target = await getRect(page, '#my-target-svg-inline-area');
      return Math.abs(target.right - anchor.left);
    })
    .toBeLessThanOrEqual(1);
});

test('positions MathML targets in a `<math>` containing block', async ({
  page,
  browserName,
}) => {
  // WebKit 17.4 and Firefox 124 (Playwright 1.43.1) ignore `top` and `left`
  // on an absolutely positioned MathML child.
  test.skip(
    browserName !== 'chromium',
    'This browser does not position MathML child elements',
  );
  await applyPolyfill(page);
  const anchor = await getRect(page, '#my-anchor-mi-cb');

  await expect
    .poll(async () => {
      const target = await getRect(page, '#my-target-mi-cb');
      const end = await getRect(page, '#my-target-mi-cb-end');
      return Math.max(
        Math.abs(target.top - anchor.bottom),
        Math.abs(target.left - anchor.right),
        Math.abs(end.bottom - anchor.top),
        Math.abs(end.right - anchor.left),
      );
    })
    .toBeLessThanOrEqual(1);
});

test('positions MathML targets in a scaled `<math>` containing block', async ({
  page,
  browserName,
}) => {
  // WebKit 17.4 and Firefox 124 (Playwright 1.43.1) ignore `top` and `left`
  // on an absolutely positioned MathML child.
  test.skip(
    browserName !== 'chromium',
    'This browser does not position MathML child elements',
  );
  await page.locator('#my-math-cb').evaluate((el: HTMLElement) => {
    el.style.transform = 'scale(2)';
    el.style.transformOrigin = '0 0';
  });
  await applyPolyfill(page);
  const anchor = await getRect(page, '#my-anchor-mi-cb');

  await expect
    .poll(async () => {
      const target = await getRect(page, '#my-target-mi-cb');
      const end = await getRect(page, '#my-target-mi-cb-end');
      return Math.max(
        Math.abs(target.top - anchor.bottom),
        Math.abs(target.left - anchor.right),
        Math.abs(end.bottom - anchor.top),
        Math.abs(end.right - anchor.left),
      );
    })
    .toBeLessThanOrEqual(2);
});

test('ignores a `transform` on an inline ancestor of an `<svg>` target', async ({
  page,
}) => {
  await applyPolyfill(page);
  const anchor = await getRect(page, '#my-anchor-svg-inline-cb');

  await expect
    .poll(async () => {
      const target = await getRect(page, '#my-target-svg-inline-cb');
      return Math.max(
        Math.abs(target.top - anchor.bottom),
        Math.abs(target.left - anchor.right),
      );
    })
    .toBeLessThanOrEqual(1);
});

test('positions a fixed `<svg>` target in an open popover', async ({
  page,
  browserName,
}) => {
  // WebKit 17.4 (Playwright 1.43.1) lets the transformed ancestor contain the
  // open popover, so the popover is not placed relative to the viewport.
  // Firefox 124 has no Popover API. The demo page's popover polyfill cannot
  // put the popover in the top layer, so the same happens there.
  test.skip(
    browserName !== 'chromium',
    'This browser does not place a top-layer popover relative to the viewport',
  );
  await page
    .locator('#my-popover-svg')
    .evaluate((el: HTMLElement) => el.showPopover());
  await applyPolyfill(page);
  const anchor = await getRect(page, '#my-anchor-svg-popover');

  await expect
    .poll(async () => {
      const target = await getRect(page, '#my-target-svg-popover');
      return Math.max(
        Math.abs(target.top - anchor.bottom),
        Math.abs(target.left - anchor.right),
      );
    })
    .toBeLessThanOrEqual(1);
});
