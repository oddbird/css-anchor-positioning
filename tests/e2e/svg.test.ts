import { expect, type Page, test } from '@playwright/test';

const html = `<!doctype html>
<style>
  body { margin: 8px; position: relative; min-height: 400px; }
  .target { position: absolute; width: 10px; height: 10px; }
  #svg { anchor-name: --svg; margin-left: 40px; }
  #svg-target { position-anchor: --svg; top: anchor(bottom); left: anchor(right); }
  #svg-area { position-anchor: --svg; position-area: bottom left; margin: 0; }
  #math { anchor-name: --math; margin-left: 120px; }
  #math-target { position-anchor: --math; top: anchor(bottom); left: anchor(right); }
  #mi { anchor-name: --mi; }
  #mi-target { position-anchor: --mi; top: anchor(bottom); left: anchor(right); }
  #inline-target { position-anchor: --inline; top: anchor(bottom); left: anchor(right); }
  #size-target { position-anchor: --svg; top: anchor(top); left: anchor(left); width: anchor-size(width); }
  #try-target { position-anchor: --svg; bottom: anchor(top); left: anchor(left); height: 40px; position-try-fallbacks: flip-block; }
  #circle { anchor-name: --circle; }
  #circle-target { position-anchor: --circle; top: anchor(bottom, 300px); left: anchor(right, 300px); }
  #html { anchor-name: --html; display: inline-block; margin-left: 200px; }
  #svg-as-target { position: absolute; position-anchor: --html; top: anchor(bottom); left: anchor(right); }
  #html-target { position-anchor: --html; top: anchor(bottom); left: anchor(left); }
</style>
<svg id="svg" width="40" height="30"></svg>
<math id="math"><mi>x</mi><mi id="mi">y</mi></math>
<svg id="svg-inline" style="anchor-name: --inline" width="20" height="20"></svg>
<svg width="100" height="50"><circle id="circle" cx="20" cy="20" r="10" /></svg>
<span id="html">HTML</span>
<svg id="svg-as-target" width="10" height="10"></svg>
<div class="target" id="svg-target"></div>
<div class="target" id="svg-area"></div>
<div class="target" id="math-target"></div>
<div class="target" id="mi-target"></div>
<div class="target" id="inline-target"></div>
<div class="target" id="size-target"></div>
<div class="target" id="try-target"></div>
<div class="target" id="circle-target"></div>
<div class="target" id="html-target"></div>
`;

async function load(page: Page) {
  await page.goto('/');
  await page.setContent(html, { waitUntil: 'load' });
}

async function applyPolyfill(page: Page) {
  await page.evaluate(async () => {
    // The dev server serves the source, so the browser can import it.
    const src = '/src/index-fn.ts';
    const { default: polyfill } = await import(src);
    await polyfill();
  });
}

async function getRect(page: Page, sel: string) {
  return page
    .locator(sel)
    .evaluate((node: Element) => node.getBoundingClientRect().toJSON());
}

async function expectAt(page: Page, sel: string, top: number, left: number) {
  await expect
    .poll(async () => {
      const rect = await getRect(page, sel);
      return [rect.top, rect.left].map(Math.round);
    })
    .toEqual([top, left].map(Math.round));
}

test('positions targets against an outer `<svg>` anchor', async ({ page }) => {
  await load(page);
  await applyPolyfill(page);
  const anchor = await getRect(page, '#svg');

  await expectAt(page, '#svg-target', anchor.bottom, anchor.right);
  await expectAt(page, '#svg-area', anchor.bottom, anchor.left - 10);
});

test('sizes a target and applies fallbacks with an `<svg>` anchor', async ({
  page,
}) => {
  await load(page);
  await applyPolyfill(page);
  const anchor = await getRect(page, '#svg');

  await expectAt(page, '#size-target', anchor.top, anchor.left);
  await expect(page.locator('#size-target')).toHaveCSS('width', '40px');
  await expectAt(page, '#try-target', anchor.bottom, anchor.left);
});

test('positions a target against an inline-styled `<svg>` anchor', async ({
  page,
}) => {
  await load(page);
  await applyPolyfill(page);
  const anchor = await getRect(page, '#svg-inline');

  await expectAt(page, '#inline-target', anchor.bottom, anchor.right);
});

test('positions targets against MathML anchors', async ({ page }) => {
  await load(page);
  await applyPolyfill(page);
  const math = await getRect(page, '#math');
  const mi = await getRect(page, '#mi');

  await expectAt(page, '#math-target', math.bottom, math.right);
  await expectAt(page, '#mi-target', mi.bottom, mi.right);
});

test('does not use an element inside an `<svg>` as an anchor', async ({
  page,
}) => {
  await load(page);
  await applyPolyfill(page);
  const body = await getRect(page, 'body');

  await expectAt(page, '#circle-target', body.top + 300, body.left + 300);
});

test('skips an `<svg>` target without stopping other targets', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await load(page);
  const before = await getRect(page, '#svg-as-target');

  await applyPolyfill(page);
  const anchor = await getRect(page, '#html');

  // Before the fix, the `<svg>` target threw an error, and the polyfill
  // positioned no other target. The error list and `#html-target` prove the
  // fix. The `<svg>` stays in place either way, because the browser drops its
  // `anchor()` insets.
  await expectAt(page, '#html-target', anchor.bottom, anchor.left);
  await expectAt(page, '#svg-as-target', before.top, before.left);
  expect(errors).toEqual([]);
});
