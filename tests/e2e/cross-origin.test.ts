import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

import { expect, type Page, test } from '@playwright/test';

import type * as fnModule from '../../src/index-fn.js';

// A second origin for the stylesheets. `page.route()` can't be used here, as
// Playwright skips the CORS check for responses it fulfills.
let server: Server;
let CDN: string;

const css = `
  #target {
    position: absolute;
    position-anchor: --a;
    top: anchor(bottom);
    left: anchor(left);
  }

  #anchor {
    background-image: url(img/icon.svg);
  }
`;

// Serve `/with-cors.css` with CORS headers and `/no-cors.css` without them.
test.beforeAll(async () => {
  server = createServer((req, res) => {
    const headers: Record<string, string> = { 'content-type': 'text/css' };
    if (req.url === '/with-cors.css') {
      headers['access-control-allow-origin'] = '*';
    }
    res.writeHead(200, headers).end(css);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  CDN = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

test.afterAll(async () => {
  await new Promise((resolve) => server.close(resolve));
});

// Replace the demo page with an anchor, a target and one cross-origin `<link>`.
async function setFixture(page: Page, href: string) {
  await page.evaluate(async (href) => {
    document
      .querySelectorAll('link[rel=stylesheet], style')
      .forEach((el) => el.remove());
    document.body.innerHTML = `
      <div style="position: relative; width: 400px; height: 400px">
        <div id="anchor" style="
          position: absolute; top: 20px; left: 150px;
          width: 50px; height: 50px; anchor-name: --a;
        "></div>
        <div id="target"></div>
      </div>
    `;
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = href;
    const loaded = new Promise((resolve) => {
      link.onload = resolve;
      link.onerror = resolve;
    });
    document.head.append(link);
    await loaded;
  }, href);
}

async function runPolyfill(page: Page, allow: 'none' | 'all' | 'cdn-filter') {
  await page.evaluate(
    async ({ allow, cdn }) => {
      // Resolved by the Vite dev server at runtime; see `rerun.test.ts`.
      const fnEntry = '/src/index-fn.ts';
      const { default: polyfill } = (await import(fnEntry)) as typeof fnModule;
      const allowCrossOriginLinks = {
        none: undefined,
        all: true,
        'cdn-filter': (url: URL) => url.origin === cdn,
      }[allow];
      await polyfill({ allowCrossOriginLinks });
    },
    { allow, cdn: CDN },
  );
}

async function getTargetTop(page: Page) {
  return page
    .locator('#target')
    .evaluate((el) => el.getBoundingClientRect().top);
}

async function getAnchorBottom(page: Page) {
  return page
    .locator('#anchor')
    .evaluate((el) => el.getBoundingClientRect().bottom);
}

test.beforeEach(async ({ page }) => {
  await page.goto('/');
});

test('ignores cross-origin stylesheets by default', async ({ page }) => {
  await setFixture(page, `${CDN}/with-cors.css`);
  await runPolyfill(page, 'none');

  await expect(page.locator('style[data-original-href]')).toHaveCount(0);
  expect(await getTargetTop(page)).not.toBeCloseTo(
    await getAnchorBottom(page),
    0,
  );
});

for (const allow of ['all', 'cdn-filter'] as const) {
  test(`applies a cross-origin stylesheet with CORS headers (${allow})`, async ({
    page,
  }) => {
    await setFixture(page, `${CDN}/with-cors.css`);
    await runPolyfill(page, allow);

    await expect(page.locator('style[data-original-href]')).toHaveCount(1);
    await expect
      .poll(() => getTargetTop(page))
      .toBeCloseTo(await getAnchorBottom(page), 0);
    // The relative URL still resolves against the stylesheet, not the page.
    await expect(page.locator('#anchor')).toHaveCSS(
      'background-image',
      `url("${CDN}/img/icon.svg")`,
    );
  });
}

test('skips a cross-origin stylesheet without CORS headers', async ({
  page,
}) => {
  const warnings: string[] = [];
  page.on('console', (msg) => {
    if (msg.type() === 'warning') warnings.push(msg.text());
  });
  await setFixture(page, `${CDN}/no-cors.css`);

  // The run must finish without an error.
  await runPolyfill(page, 'all');

  await expect(page.locator('link[rel=stylesheet]')).toHaveCount(1);
  expect(warnings.some((text) => text.includes('no-cors.css'))).toBe(true);
});
