import { expect, type Page, test } from '@playwright/test';

// Type-only: the entry is imported dynamically at runtime from a path the dev
// server resolves (see below), which would otherwise be typed `any`.
import type * as fnModule from '../../src/index-fn.js';

// Tests for running the polyfill more than once on the same page.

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
  // The button only disables after `polyfill()` resolves; completion time is
  // variable on CI (especially WebKit on the heaviest pages), so allow more
  // than the default 10s.
  await expect(btn).toBeDisabled({ timeout: 30 * 1000 });
  // The demo pages load external web fonts, which reflow text after loading and
  // shift measured element positions. Wait for fonts to settle so later
  // `boundingBox()` reads are stable.
  await page.evaluate(async () => {
    await document.fonts.ready;
  });
}

// Run the polyfill again. The demo button is disabled after the first run, so
// import the same module the demo page uses. With `elementIds`, the run reads
// only the `<style>` elements with those ids. With `times`, the runs start
// together, without waiting for each other.
async function runPolyfill(
  page: Page,
  { elementIds, times = 1 }: { elementIds?: string[]; times?: number } = {},
) {
  await page.evaluate(
    async ({ elementIds, times }) => {
      // Resolved by the Vite dev server at runtime; the indirection keeps
      // `tsc` and the import linter from trying to resolve it statically. The
      // cast restores the type checking that a non-literal `import()` gives
      // up.
      const fnEntry = '/src/index-fn.ts';
      const { default: polyfill } = (await import(fnEntry)) as typeof fnModule;
      const options = elementIds && {
        elements: elementIds.map((id) => document.getElementById(id)!),
      };
      await Promise.all(Array.from({ length: times }, () => polyfill(options)));
    },
    { elementIds, times },
  );
}

// Replace the demo page's styles and content with a small fixture: an anchor
// and a target in a 400px box. Each item of `css` goes in its own `<style>`,
// with the id `style-<index>`.
async function setFallbackFixture(page: Page, css: string | string[]) {
  await page.evaluate((css) => {
    document
      .querySelectorAll('link[rel=stylesheet], style')
      .forEach((el) => el.remove());
    document.body.innerHTML = `
      <div id="box"><div id="anchor"></div><div id="target" class="t"></div></div>
    `;
    const base = `
      #box { position: relative; width: 400px; height: 400px; }
      #anchor {
        position: absolute; top: 20px; left: 150px;
        width: 50px; height: 50px; anchor-name: --a;
      }
      #target {
        position: absolute; position-anchor: --a; width: 100px;
        bottom: anchor(top); left: anchor(left);
      }
    `;
    [base, ...css].forEach((text, index) => {
      const style = document.createElement('style');
      style.id = `style-${index}`;
      style.textContent = text;
      document.head.append(style);
    });
  }, [css].flat());
}

// Move the anchor, then fire `resize`, so the fallback loops check again, as
// they would on a scroll.
async function moveAnchor(page: Page, top: string) {
  await page.evaluate((top) => {
    document.getElementById('anchor')!.style.top = top;
    window.dispatchEvent(new Event('resize'));
  }, top);
}

// Wait until the target's top edge, relative to the box, is within 1px of
// `expected`.
async function expectTargetTop(page: Page, expected: number) {
  await expect
    .poll(async () => {
      const top = await page.evaluate(
        () =>
          document.getElementById('target')!.getBoundingClientRect().top -
          document.getElementById('box')!.getBoundingClientRect().top,
      );
      return Math.abs(top - expected);
    })
    .toBeLessThanOrEqual(1);
}

test('applies `@position-try` fallbacks after the polyfill runs twice', async ({
  page,
}) => {
  const targetSel = '#my-target-fallback';
  const target = page.locator(targetSel);
  await target.scrollIntoViewIfNeeded();

  await applyPolyfill(page);
  await runPolyfill(page);

  await expect(target).not.toHaveCSS('width', '100px');

  await target.evaluate((node: HTMLElement) => {
    const scrollContainer = node.closest('.scroll-container') as HTMLElement;
    scrollContainer.scrollLeft = 180;
    scrollContainer.scrollTop = 120;
  });

  await expect(target).toHaveCSS('width', '100px');
  await expect(target).toHaveCSS('height', '100px');
});

test('does not add fallback listeners when the polyfill runs twice', async ({
  page,
}) => {
  // Count the live `scroll` listeners on each element, by wrapping
  // `addEventListener` and `removeEventListener` before the page loads.
  await page.addInitScript(() => {
    const live = new Map<EventTarget, Set<unknown>>();
    const add = EventTarget.prototype.addEventListener;
    const remove = EventTarget.prototype.removeEventListener;
    EventTarget.prototype.addEventListener = function (
      type: string,
      listener: EventListenerOrEventListenerObject | null,
      options?: boolean | AddEventListenerOptions,
    ) {
      if (type === 'scroll') {
        if (!live.has(this)) live.set(this, new Set());
        live.get(this)!.add(listener);
      }
      add.call(this, type, listener, options);
    };
    EventTarget.prototype.removeEventListener = function (
      type: string,
      listener: EventListenerOrEventListenerObject | null,
      options?: boolean | EventListenerOptions,
    ) {
      if (type === 'scroll') live.get(this)?.delete(listener);
      remove.call(this, type, listener, options);
    };
    (window as unknown as { scrollListeners: typeof live }).scrollListeners =
      live;
  });
  // Load the page again, so the init script runs before the page's scripts.
  await page.goto('/');

  const countListeners = () =>
    page.evaluate(() => {
      const container = document
        .getElementById('my-target-fallback')!
        .closest('.scroll-container')!;
      const live = (
        window as unknown as {
          scrollListeners: Map<EventTarget, Set<unknown>>;
        }
      ).scrollListeners;
      return live.get(container)?.size ?? 0;
    });

  const counts: number[] = [];
  for (let run = 0; run < 3; run++) {
    await runPolyfill(page);
    counts.push(await countListeners());
  }

  expect(counts[0]).toBeGreaterThan(0);
  expect(counts[1]).toBe(counts[0]);
  expect(counts[2]).toBe(counts[0]);
});

test('applies fallbacks when two selectors give a target fallbacks', async ({
  page,
}) => {
  // The target overflows the top of the box. `--good` fits and `--bad` does
  // not. Each selector starts its own fallback loop for the target.
  await setFallbackFixture(
    page,
    `
      #target { height: 100px; position-try-fallbacks: --good; }
      .t { position-try-fallbacks: --bad; }
      @position-try --good { bottom: auto; top: anchor(bottom); }
      @position-try --bad { bottom: auto; top: -500px; }
    `,
  );
  await runPolyfill(page);

  await expect(page.locator('#target')).toHaveAttribute(
    'data-anchor-polyfill',
    /^--good-try-/,
  );
  await expectTargetTop(page, 70);
});

test('keeps fallbacks from another stylesheet after an `elements` run', async ({
  page,
}) => {
  await setFallbackFixture(page, [
    `
      #target { height: 100px; position-try-fallbacks: --good; }
      @position-try --good { bottom: auto; top: anchor(bottom); }
    `,
    `
      .t { position-try-fallbacks: --bad; }
      @position-try --bad { bottom: auto; top: -500px; }
    `,
  ]);
  await runPolyfill(page, { elementIds: ['style-0', 'style-1'] });
  await runPolyfill(page, { elementIds: ['style-2'] });

  await expect(page.locator('#target')).toHaveAttribute(
    'data-anchor-polyfill',
    /^--good-try-/,
  );
  await expectTargetTop(page, 70);

  // The loops from the first run still follow the anchor.
  await moveAnchor(page, '40px');
  await expectTargetTop(page, 90);
});

test('applies a try tactic that two rules give the same selector', async ({
  page,
}) => {
  // Both rules give the target the same fallback name.
  const rule = `.t {
    height: 100px; bottom: anchor(top); left: anchor(left);
    position-try-fallbacks: flip-block;
  }`;
  await setFallbackFixture(page, `${rule} @media (min-width: 1px) { ${rule} }`);
  await runPolyfill(page);

  await expectTargetTop(page, 70);
});

test('keeps a fallback that two stylesheets define after one runs again', async ({
  page,
}) => {
  // Both stylesheets define `--below` and give it to the target.
  const below = '@position-try --below { bottom: auto; top: anchor(bottom); }';
  await setFallbackFixture(page, [
    `#target { height: 250px; position-try-fallbacks: --below; } ${below}`,
    `.t { position-try-fallbacks: --below; } ${below}`,
  ]);
  await runPolyfill(page);
  // Run again for the base styles and the first stylesheet only. The loops
  // from the second stylesheet keep running.
  await runPolyfill(page, { elementIds: ['style-0', 'style-1'] });
  await expectTargetTop(page, 70);
  await moveAnchor(page, '40px');
  await expectTargetTop(page, 90);

  // Now neither position fits, so the target keeps `--below` and follows the
  // anchor.
  await moveAnchor(page, '180px');
  await expectTargetTop(page, 230);
  await moveAnchor(page, '200px');
  await expectTargetTop(page, 250);
});

test('keeps fallbacks working when two runs overlap', async ({ page }) => {
  await setFallbackFixture(
    page,
    `
      #target { height: 100px; position-try-fallbacks: --below; }
      @position-try --below { bottom: auto; top: anchor(bottom); }
    `,
  );
  await runPolyfill(page, { times: 2 });
  await expectTargetTop(page, 70);

  // The fallback rule's `anchor()` value follows the anchor.
  await moveAnchor(page, '40px');
  await expectTargetTop(page, 90);
});

test('keeps the last fallback that fit when the polyfill runs again', async ({
  page,
}) => {
  await setFallbackFixture(
    page,
    `
      #target { height: 250px; position-try-fallbacks: --below; }
      @position-try --below { bottom: auto; top: anchor(bottom); }
    `,
  );
  const target = page.locator('#target');

  await runPolyfill(page);
  await expect(target).toHaveAttribute('data-anchor-polyfill', /^--below-try-/);
  const firstId = await target.getAttribute('data-anchor-polyfill');
  await expectTargetTop(page, 70);

  // Now neither position fits, so the target keeps `--below`, the last
  // fallback that fit.
  await moveAnchor(page, '180px');
  await expectTargetTop(page, 230);

  await runPolyfill(page);
  await moveAnchor(page, '200px');

  // The target still uses `--below`, with this run's id, and follows the
  // anchor.
  await expect(target).toHaveAttribute('data-anchor-polyfill', /^--below-try-/);
  expect(await target.getAttribute('data-anchor-polyfill')).not.toBe(firstId);
  await expectTargetTop(page, 250);
});

test('moves a target to new fallback ids only after their values are set', async ({
  page,
}) => {
  await setFallbackFixture(
    page,
    `
      #target { height: 100px; position-try-fallbacks: --below; }
      @position-try --below { bottom: auto; top: anchor(bottom); }
    `,
  );
  await runPolyfill(page);
  await expectTargetTop(page, 70);

  // Record the target's top edge each time the polyfill sets its fallback
  // attribute. Reading the rect forces a layout, so each record shows what a
  // frame would paint at that moment.
  await page.evaluate(() => {
    const tops: number[] = [];
    (window as unknown as { fallbackTops: number[] }).fallbackTops = tops;
    const setAttribute = Element.prototype.setAttribute;
    Element.prototype.setAttribute = function (name: string, value: string) {
      setAttribute.call(this, name, value);
      if (name === 'data-anchor-polyfill' && this.id === 'target') {
        tops.push(
          this.getBoundingClientRect().top -
            document.getElementById('box')!.getBoundingClientRect().top,
        );
      }
    };
  });
  await runPolyfill(page);
  await expectTargetTop(page, 70);

  // The base style puts the target at -80, and `--below` at 70. A fallback
  // rule whose `anchor()` value is not set yet leaves the target at 0.
  const tops = await page.evaluate(
    () => (window as unknown as { fallbackTops: number[] }).fallbackTops,
  );
  expect(tops.length).toBeGreaterThan(0);
  for (const top of tops) {
    expect([-80, 70]).toContain(Math.round(top));
  }
});
