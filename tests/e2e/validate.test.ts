import { type Browser, expect, type Page, test } from '@playwright/test';

import { type PseudoElement, type Selector } from '../../src/dom.js';
import {
  isAcceptableAnchorElement,
  validatedForPositioning,
} from '../../src/validate.js';

interface LocalWindow extends Window {
  isAcceptableAnchorElement: typeof isAcceptableAnchorElement;
  validatedForPositioning: typeof validatedForPositioning;
}

async function buildPage(browser: Browser, initScript?: () => void) {
  const page = await browser.newPage();
  if (initScript) await page.addInitScript(initScript);
  await page.goto('/');
  await page.addScriptTag({
    type: 'module',

    content: `
      import {
        isAcceptableAnchorElement,
        validatedForPositioning,
      } from '../../src/validate.ts';

      window.isAcceptableAnchorElement = isAcceptableAnchorElement
      window.validatedForPositioning = validatedForPositioning
    `,
  });

  let loading = true;
  while (loading) {
    loading = await page.evaluate(() => {
      document.getSelection();
      return (
        (window as unknown as LocalWindow).isAcceptableAnchorElement ===
        undefined
      );
    });
  }

  return page;
}

test.afterAll(async ({ browser }) => {
  await browser.close();
});

const anchorSelector = {
  selector: '#my-anchor-positioning',
  elementPart: '#my-anchor-positioning',
} satisfies Selector;
const targetSelector = '#my-target-positioning';

// Without native popover support, a popover is not in the top layer, also with
// the popover polyfill that `index.html` loads. Playwright's WebKit and Firefox
// have no native popover support.
async function skipWithoutNativePopover(page: Page, html: string) {
  if (!html.includes('popover')) return;
  const native = await page.evaluate(() =>
    CSS.supports('selector(:popover-open)'),
  );
  if (!native) await page.close();
  test.skip(!native, 'This browser has no native popover support');
}

async function callValidFunction(page: Page) {
  try {
    return await page.evaluate(
      async ([anchorSelector, targetSelector]) => {
        const targetElement = document.querySelector(
          targetSelector,
        ) as HTMLElement;
        const anchorElement = document.querySelector(
          anchorSelector.selector,
        ) as HTMLElement;
        if (anchorElement && targetElement) {
          return await isAcceptableAnchorElement(
            anchorElement,
            /* anchorName: */ null,
            targetElement,
            /* scopeSelector: */ null,
          );
        }
        return false;
      },
      [anchorSelector, targetSelector] as const,
    );
  } catch (e) {
    await page.close();
    throw e;
  }
}

// el is a descendant of the querying element’s containing block,
// or the querying element’s containing block is the initial containing block
test("anchor is valid when it's is a descendant of the query element CB", async ({
  browser,
}) => {
  const page = await buildPage(browser);
  await page.setContent(
    `
      <div style="position: relative">
        <div id="my-anchor-positioning">Anchor</div>
        <div id="my-target-positioning">Target</div>
      </div>
  `,
    { waitUntil: 'load' },
  );

  const result = await callValidFunction(page);
  await page.close();
  expect(result).toBe(true);
});

// el is a descendant of the querying element’s containing block,
// or the querying element’s containing block is the initial containing block
test("anchor is valid if it's not descendant of query element CB but query element CB is ICB", async ({
  browser,
}) => {
  const page = await buildPage(browser);
  await page.setContent(
    `
      <div style="position: relative>
        <div id="my-other-anchor-positioning">Anchor</div>
        <div id="my-other-target-positioning">Target</div>
      </div>

      <div id="my-anchor-positioning">Anchor</div>

      <div id="my-target-positioning">Target<div>
  `,
    { waitUntil: 'load' },
  );

  const result = await callValidFunction(page);
  await page.close();
  expect(result).toBe(true);
});

test("anchor is valid if it's not descendant of query element CB and query element CB is the ICB - position: fixed", async ({
  browser,
}) => {
  const page = await buildPage(browser);
  // position: fixed is added to targe to simulate ICB on target
  await page.setContent(
    `
      <div id="my-target-positioning" style="position: fixed">
        Target
      </div>
      <div id="my-anchor-positioning">Anchor</div>
  `,
    { waitUntil: 'load' },
  );

  const result = await callValidFunction(page);
  await page.close();
  expect(result).toBe(true);
});

test('anchor is valid if it is not descendant of query element CB and query element CB is the ICB - no positioned ancestor', async ({
  browser,
}) => {
  const page = await buildPage(browser);
  await page.setContent(
    `
      <div id="my-target-positioning">
        Target
      </div>
      <div id="my-anchor-positioning">Anchor</div>
  `,
    { waitUntil: 'load' },
  );

  const result = await callValidFunction(page);
  await page.close();
  expect(result).toBe(true);
});

test("anchor is NOT valid if it's not descendant of query element CB AND query element CB is not ICB", async ({
  browser,
}) => {
  const page = await buildPage(browser);
  await page.setContent(
    `
      <div style="position: relative">
        <div id="my-other-anchor-positioning">Anchor</div>
        <div id="my-other-target-positioning">Target</div>
      </div>

      <div style="position: relative">
        <div id="my-anchor-positioning">Anchor</div>
      </div>

      <div style="position: relative">
        <div id="my-target-positioning">Target<div>
      </div>
  `,
    { waitUntil: 'load' },
  );

  const result = await callValidFunction(page);
  await page.close();
  expect(result).toBe(false);
});

// if el has the same containing block as the querying element,
// el is not absolutely positioned
test('anchor is valid when anchor has same CB as querying element and anchor is not absolutely positioned', async ({
  browser,
}) => {
  const page = await buildPage(browser);
  await page.setContent(
    `
      <div style="position: relative">
        <div id="my-anchor-positioning">Anchor</div>
        <div id="my-target-positioning">Target</div>
      </div>;
  `,
    { waitUntil: 'load' },
  );

  const result = await callValidFunction(page);
  await page.close();
  expect(result).toBe(true);
});

test('anchor is valid when anchor has same CB as querying element, but anchor is absolutely positioned', async ({
  browser,
}) => {
  const page = await buildPage(browser);
  await page.setContent(
    `
      <div style="position: relative">
        <div id="my-anchor-positioning" style="position: absolute">Anchor</div>
        <div id="my-target-positioning">Target</div>
      </div>;
  `,
    { waitUntil: 'load' },
  );

  const result = await callValidFunction(page);
  await page.close();
  expect(result).toBe(true);
});

test('anchor is valid when anchor has same CB as querying element, but anchor is absolutely positioned - fixed position', async ({
  browser,
}) => {
  const page = await buildPage(browser);
  await page.setContent(
    `
      <div>
        <div id="my-anchor-positioning" style="position: fixed">Anchor</div>
        <div id="my-target-positioning">Target</div>
      </div>;
  `,
    { waitUntil: 'load' },
  );

  const result = await callValidFunction(page);
  await page.close();
  expect(result).toBe(true);
});

// if el has a different containing block from the querying element,
// the last containing block in el’s containing block chain
// before reaching the querying element’s containing block
// is not absolutely positioned
test('anchor is valid if it has a different CB from the querying element, and the last CB in anchor CB chain block before the query element CB is not absolutely positioned', async ({
  browser,
}) => {
  // HTML from WPT: https://github.com/web-platform-tests/wpt/blob/master/css/css-anchor-position/anchor-position-002.html
  const page = await buildPage(browser);
  await page.setContent(
    `
        <style>
          #container {
            position: relative;
            transform: translate(0, 0);  /* Make it a containing block. */
          }
          .anchor3 {
            anchor-name: --a3;
            width: 13px;
            height: 15px;
            background: purple;
          }
          .target {
            position: absolute;
          }
        </style>
        <div id="container">
          <div>
            <div style="transform: translate(0, 0)">
              <div style="position: fixed; left: 20px">
                <div class="anchor3" id="my-anchor-positioning">Anchor</div>
              </div>
            </div>
          </div>
          <div class="target" id="my-target-positioning" style="left: anchor(--a3 right)" data-offset-x=33>Target</div>
        </div>
    `,
    { waitUntil: 'load' },
  );

  const result = await callValidFunction(page);
  await page.close();
  expect(result).toBe(true);
});

test('anchor is valid if it has a different CB from the querying element, and the last CB in anchor CB chain before the query element CB is absolutely positioned', async ({
  browser,
}) => {
  // HTML from WPT: https://github.com/web-platform-tests/wpt/blob/master/css/css-anchor-position/anchor-name-002.html
  const page = await buildPage(browser);
  await page.setContent(
    `
      <style>
        .relpos {
          position: relative;
        }
        .abspos {
          position: absolute;
        }
        .anchor1 {
          anchor-name: --a1;
          width: 10px;
          height: 10px;
          background: orange;
        }
        .target {
          position: absolute;
          width: anchor-size(--a1 width);
          height: 10px;
          background: lime;
        }
      </style>

      <div class="relpos"> Rel 1
        <div>
          <div class="relpos">Rel 1
            <div class="abspos"> Abs 1
              <div class="abspos"> Abs 2
                <div
                  class="anchor1"
                  style="position: absolute"
                  id="my-anchor-positioning"
                ></div>
                <!-- This target should not find the anchor, because the anchor is
                    positioned. -->
                <div class="target" data-expected-width="0"></div>
              </div>
              <!-- This target should find the anchor, because the last containing
                  block has position: relative. -->
              <div
                class="target"
                data-expected-width="10"
                id="my-target-positioning"
              ></div>
            </div>
          </div>
        </div>
      </div>
  `,
    { waitUntil: 'load' },
  );

  const result = await callValidFunction(page);
  await page.close();
  expect(result).toBe(true);
});

test('when multiple anchor elements have the same name and are valid, the last is returned', async ({
  browser,
}) => {
  // HTML from WPT: https://github.com/web-platform-tests/wpt/blob/master/css/css-anchor-position/anchor-name-001.html
  const page = await buildPage(browser);
  await page.setContent(
    `
      <style>
        .relpos {
          position: relative;
        }
        .anchor1 {
          anchor-name: --a1;
          width: 10px;
          height: 10px;
          background: orange;
        }
        .target {
          position: absolute;
          width: anchor-size(--a1 width);
          height: 10px;
          background: lime;
        }
      </style>
      <!--
        All targets should find the 10px anchor, because it's the first
        one in the pre-order DFS from the 'relpos'.
      -->
      <div class="relpos">
        <div class="target" data-expected-width=10 id="my-target-positioning">My Target Element</div>
        <div class="anchor1" id="my-anchor-positioning" style="width: 10px">First Anchor Element
          <div class="anchor1" id="my-anchor-positioning" style="width: 20px">Second Anchor Element</div>
          <div class="target" data-expected-width=10></div>
        </div>
        <div class="anchor1" id="my-anchor-positioning" style="width: 30px">Third Anchor Element</div>
        <div class="target" data-expected-width=10></div>
      <div>
  `,
    { waitUntil: 'load' },
  );

  const valid = await callValidFunction(page);

  const validationResults = await page.evaluate(
    async ([anchorSelector, targetSelector]) => {
      interface Data {
        results: {
          anchor: HTMLElement | PseudoElement | null;
        };
        anchorWidth: string | undefined;
        anchorText: string | undefined;
      }

      const targetElement = document.querySelector(
        targetSelector,
      ) as HTMLElement;

      const validatedData = {} as Data;
      const anchor = await validatedForPositioning(
        targetElement,
        /* anchorName: */ null,
        [anchorSelector],
        /* scopeSelectors: */ [],
        { roots: [document] },
      ).then((value) => value);

      validatedData.results = { anchor };

      if (anchor && 'fakePseudoElement' in anchor) {
        validatedData.anchorWidth = anchor.computedStyle.width;
        validatedData.anchorText = anchor.computedStyle.content.slice(1, -1);
      } else {
        validatedData.anchorWidth = anchor?.style.width;
        validatedData.anchorText = anchor?.innerHTML;
      }

      return validatedData;
    },
    [anchorSelector, targetSelector] as const,
  );

  await page.close();
  expect(valid).toBe(true);
  expect(validationResults.results.anchor).toBeTruthy();
  expect(validationResults.anchorText).toContain('Third Anchor Element');
  expect(validationResults.anchorWidth).toBe('30px');
});

test('target anchor element is first element el in tree order.', async ({
  browser,
}) => {
  // HTML from WPT: https://github.com/web-platform-tests/wpt/blob/master/css/css-anchor-position/anchor-position-003.html
  const page = await buildPage(browser);
  await page.setContent(
    `
      <style>
        .cb {
          position: relative;
        }
        .not-positioned-cb {
          transform: translate(0, 0);  /* Make it a containing block. */
        }
        .anchor1 {
          anchor-name: --a1;
        }
        .size5x7 {
          width: 5px;
          height: 7px;
          background: orange;
        }
        .size9x11 {
          width: 9px;
          height: 11px;
          background: blue;
        }
        .target {
          position: absolute;
        }
      </style>
      <!--
        To determine the target anchor element, find the first element el in tree
        order.
        https://drafts.csswg.org/css-anchor-1/#determining
      -->
      <body>
        <div class="cb">
          <div class="anchor1 size5x7 not-positioned-cb" id="my-anchor-positioning5">
            <div class="anchor1 size9x11" id="my-anchor-positioning"></div>
            <div class="target target9" style="left: anchor(--a1 right)" id="my-target-positioning" data-offset-x=9></div>
          </div>
          <div class="target" style="left: anchor(--a1 right)" data-offset-x=5></div>
        </div>
      </body>
  `,
    { waitUntil: 'load' },
  );
  const valid = await callValidFunction(page);

  const validationResults = await page.evaluate(
    async ([anchorSelector, targetSelector]) => {
      interface Data {
        results: {
          anchor: HTMLElement | PseudoElement | null;
        };
        anchorWidth: string | undefined;
        anchorText: string | undefined;
      }

      const targetElement = document.querySelector(
        targetSelector,
      ) as HTMLElement;

      const validatedData = {} as Data;
      const anchor = await validatedForPositioning(
        targetElement,
        /* anchorName: */ null,
        [anchorSelector],
        /* scopeSelectors: */ [],
        { roots: [document] },
      ).then((value) => value);

      validatedData.results = { anchor };
      if (anchor) {
        validatedData.anchorWidth =
          'fakePseudoElement' in anchor
            ? anchor.computedStyle.width
            : getComputedStyle(anchor).width;
      }

      return validatedData;
    },
    [
      { selector: '.anchor1', elementPart: '.anchor1' } satisfies Selector,
      '.target9',
    ] as const,
  );

  await page.close();
  expect(valid).toBe(true);
  expect(validationResults.results.anchor).toBeTruthy();
  expect(validationResults.anchorWidth).toBe('9px');
});

test('target anchor element is the last in tree order, not in selector order', async ({
  browser,
}) => {
  // https://github.com/oddbird/css-anchor-positioning/issues/322
  const page = await buildPage(browser);
  await page.setContent(
    `
      <style>
        #early, #late, #late-child { anchor-name: --a; }
        #target { position: absolute; }
      </style>
      <div id="early">Early</div>
      <div id="late">Late <span id="late-child">Late child</span></div>
      <div id="target"></div>
  `,
    { waitUntil: 'load' },
  );

  const anchorId = await page.evaluate(async () => {
    const anchor = await validatedForPositioning(
      document.getElementById('target'),
      /* anchorName: */ null,
      // The selector for the last element in tree order comes first, and one
      // element matches two selectors.
      [
        { selector: '#late-child', elementPart: '#late-child' },
        { selector: '#late', elementPart: '#late' },
        { selector: 'div', elementPart: 'div' },
        { selector: '#early', elementPart: '#early' },
      ],
      /* scopeSelectors: */ [],
      { roots: [document] },
    );
    return anchor && !('fakePseudoElement' in anchor) ? anchor.id : null;
  });

  await page.close();
  expect(anchorId).toBe('late-child');
});

// https://github.com/oddbird/css-anchor-positioning/issues/322
test.describe('containing block', () => {
  const cases = [
    {
      name: 'a positioned ancestor is not the CB of a fixed target',
      html: `
        <div style="position: relative">
          <div id="my-target-positioning" style="position: fixed"></div>
        </div>
        <div id="my-anchor-positioning"></div>`,
      valid: true,
    },
    {
      name: 'a positioned flex parent is the CB of an absolute anchor',
      html: `
        <div id="my-target-positioning" style="position: fixed"></div>
        <div style="position: relative; display: flex">
          <div id="my-anchor-positioning" style="position: absolute"></div>
        </div>`,
      valid: true,
    },
    {
      name: 'a transformed ancestor is the CB of a fixed target',
      html: `
        <div style="transform: translateX(1px)">
          <div id="my-target-positioning" style="position: fixed"></div>
        </div>
        <div id="my-anchor-positioning"></div>`,
      valid: false,
    },
    {
      name: 'a positioned ancestor with display: contents is not a CB',
      html: `
        <div style="position: relative; display: contents">
          <div id="my-target-positioning" style="position: absolute"></div>
        </div>
        <div id="my-anchor-positioning"></div>`,
      valid: true,
    },
    {
      name: 'a transformed ancestor with display: contents is not a CB',
      html: `
        <div style="transform: translateX(1px); display: contents">
          <div id="my-target-positioning" style="position: fixed"></div>
        </div>
        <div id="my-anchor-positioning"></div>`,
      valid: true,
    },
    {
      name: 'the position-area wrapper is not a CB',
      html: `
        <polyfill-position-area style="display: grid; position: absolute">
          <div id="my-target-positioning" style="position: absolute"></div>
        </polyfill-position-area>
        <div id="my-anchor-positioning"></div>`,
      valid: true,
    },
    {
      name: 'a transformed inline ancestor is not a CB',
      html: `
        <p><span style="transform: translateX(1px)">
          <span id="my-target-positioning" style="position: fixed"></span>
        </span></p>
        <div id="my-anchor-positioning"></div>`,
      valid: true,
    },
    {
      name: 'an inline ancestor with a filter is a CB',
      html: `
        <p><span style="filter: blur(0)">
          <span id="my-target-positioning" style="position: fixed"></span>
        </span></p>
        <div id="my-anchor-positioning"></div>`,
      valid: false,
    },
    {
      name: 'a container-type ancestor is not a CB',
      html: `
        <div style="container-type: inline-size">
          <div id="my-target-positioning" style="position: fixed"></div>
        </div>
        <div id="my-anchor-positioning"></div>`,
      valid: true,
    },
    {
      name: 'an ancestor with will-change: contain is a CB',
      html: `
        <div style="will-change: contain">
          <div id="my-target-positioning" style="position: fixed"></div>
        </div>
        <div id="my-anchor-positioning"></div>`,
      valid: false,
    },
    {
      name: 'an ancestor with will-change: transform-origin is not a CB',
      html: `
        <div style="will-change: transform-origin">
          <div id="my-target-positioning" style="position: fixed"></div>
        </div>
        <div id="my-anchor-positioning"></div>`,
      valid: true,
    },
    {
      name: 'an ancestor with transform-style: preserve-3d is a CB',
      html: `
        <div style="transform-style: preserve-3d">
          <div id="my-target-positioning" style="position: fixed"></div>
        </div>
        <div id="my-anchor-positioning"></div>`,
      valid: false,
    },
    {
      name: 'an ancestor with offset-path is a CB',
      html: `
        <div style="offset-path: path('M0,0 L10,10')">
          <div id="my-target-positioning" style="position: fixed"></div>
        </div>
        <div id="my-anchor-positioning"></div>`,
      valid: false,
    },
    {
      name: 'an inline ancestor with will-change: transform is not a CB',
      html: `
        <p><span style="will-change: transform">
          <span id="my-target-positioning" style="position: fixed"></span>
        </span></p>
        <div id="my-anchor-positioning"></div>`,
      valid: true,
    },
    {
      name: 'an inline ancestor with will-change: contain is not a CB',
      html: `
        <p><span style="will-change: contain">
          <span id="my-target-positioning" style="position: fixed"></span>
        </span></p>
        <div id="my-anchor-positioning"></div>`,
      valid: true,
    },
    {
      name: 'an inline ancestor with will-change: filter is a CB',
      html: `
        <p><span style="will-change: filter">
          <span id="my-target-positioning" style="position: fixed"></span>
        </span></p>
        <div id="my-anchor-positioning"></div>`,
      valid: false,
    },
    {
      name: 'an inline ancestor with offset-path is not a CB',
      html: `
        <p><span style="offset-path: path('M0,0 L10,10')">
          <span id="my-target-positioning" style="position: fixed"></span>
        </span></p>
        <div id="my-anchor-positioning"></div>`,
      valid: true,
    },
    {
      name: 'an inline ancestor with content-visibility: auto is not a CB',
      html: `
        <p><span style="content-visibility: auto">
          <span id="my-target-positioning" style="position: fixed"></span>
        </span></p>
        <div id="my-anchor-positioning"></div>`,
      valid: true,
    },
    {
      name: 'a transformed ancestor is not the CB of a popover target',
      html: `
        <div style="transform: translateX(1px)">
          <div id="my-target-positioning" popover></div>
        </div>
        <div id="my-anchor-positioning"></div>`,
      valid: true,
    },
  ];

  for (const { name, html, valid } of cases) {
    test(name, async ({ browser }) => {
      const page = await buildPage(browser);
      await skipWithoutNativePopover(page, html);
      await page.setContent(html, { waitUntil: 'load' });
      const result = await callValidFunction(page);
      await page.close();
      expect(result).toBe(valid);
    });
  }
});

// A popover polyfill gives a popover `position: fixed`, but it does not put it
// in the top layer, so a transformed ancestor stays its containing block.
test('a popover target without native popover support is not in the top layer', async ({
  browser,
}) => {
  const page = await buildPage(browser, () => {
    const supports = CSS.supports.bind(CSS);
    CSS.supports = ((...args: [string, string?]) =>
      args[0] === 'selector(:popover-open)'
        ? false
        : supports(...(args as [string]))) as typeof CSS.supports;
  });
  await page.setContent(
    `
      <div style="transform: translateX(1px)">
        <div id="my-target-positioning" popover style="position: fixed"></div>
      </div>
      <div id="my-anchor-positioning"></div>`,
    { waitUntil: 'load' },
  );
  const result = await callValidFunction(page);
  await page.close();
  expect(result).toBe(false);
});

// A popover is in the top layer whenever it renders, so it counts as a
// top-layer element while it is closed too.
// https://github.com/oddbird/css-anchor-positioning/issues/322
// https://github.com/oddbird/css-anchor-positioning/issues/209
test.describe('top layer order', () => {
  const cases = [
    {
      name: 'a popover target accepts a later absolute anchor',
      html: `
        <div id="my-target-positioning" popover></div>
        <div id="my-anchor-positioning" style="position: absolute"></div>`,
      valid: true,
    },
    {
      name: 'an open popover target accepts a later absolute anchor',
      html: `
        <div id="my-target-positioning" popover></div>
        <div id="my-anchor-positioning" style="position: absolute"></div>
        <script>
          document.getElementById('my-target-positioning').showPopover();
        </script>`,
      valid: true,
    },
    {
      name: 'a modal dialog target accepts a later absolute anchor',
      html: `
        <dialog id="my-target-positioning"></dialog>
        <div id="my-anchor-positioning" style="position: absolute"></div>
        <script>
          document.getElementById('my-target-positioning').showModal();
        </script>`,
      valid: true,
    },
    {
      name: 'a nested popover target accepts a later anchor in the outer popover',
      html: `
        <div popover>
          <div id="my-target-positioning" popover></div>
          <div id="my-anchor-positioning" style="position: absolute"></div>
        </div>`,
      valid: true,
    },
    {
      name: 'a target in a popover does not accept an anchor in a nested popover',
      html: `
        <div popover>
          <div popover><div id="my-anchor-positioning"></div></div>
          <div id="my-target-positioning" style="position: absolute"></div>
        </div>`,
      valid: false,
    },
    {
      name: 'a popover target accepts an anchor in an unrelated later popover',
      html: `
        <div id="my-target-positioning" popover></div>
        <div popover>
          <div id="my-anchor-positioning" style="position: absolute"></div>
        </div>`,
      valid: true,
    },
    {
      name: 'a fixed target does not accept a later absolute anchor',
      html: `
        <div id="my-target-positioning" style="position: fixed"></div>
        <div id="my-anchor-positioning" style="position: absolute"></div>`,
      valid: false,
    },
    {
      name: 'a fixed target does not accept an anchor in a popover',
      html: `
        <div popover>
          <div id="my-anchor-positioning"></div>
        </div>
        <div id="my-target-positioning" style="position: fixed"></div>`,
      valid: false,
    },
    {
      name: 'a target in a popover does not accept a later absolute anchor in the same popover',
      html: `
        <div popover>
          <div id="my-target-positioning" style="position: absolute"></div>
          <div id="my-anchor-positioning" style="position: absolute"></div>
        </div>`,
      valid: false,
    },
    {
      name: 'a target in a popover accepts an earlier anchor in the same popover',
      html: `
        <div popover>
          <div id="my-anchor-positioning"></div>
          <div id="my-target-positioning" style="position: absolute"></div>
        </div>`,
      valid: true,
    },
  ];

  for (const { name, html, valid } of cases) {
    test(name, async ({ browser }) => {
      const page = await buildPage(browser);
      await skipWithoutNativePopover(page, html);
      await page.setContent(html, { waitUntil: 'load' });
      const result = await callValidFunction(page);
      await page.close();
      expect(result).toBe(valid);
    });
  }
});

test('a target in a shadow tree is in the top layer of a popover around its host', async ({
  browser,
}) => {
  const page = await buildPage(browser);
  await page.setContent(
    `
      <div popover>
        <div id="my-anchor-positioning"></div>
        <div id="host"></div>
      </div>
      <script>
        document.getElementById('host').attachShadow({ mode: 'open' })
          .innerHTML = '<div id="target" style="position: absolute"></div>';
      </script>
  `,
    { waitUntil: 'load' },
  );
  const valid = await page.evaluate(async () => {
    const target = document
      .getElementById('host')!
      .shadowRoot!.getElementById('target')!;
    return await isAcceptableAnchorElement(
      document.getElementById('my-anchor-positioning')!,
      /* anchorName: */ null,
      target,
      /* scopeSelector: */ null,
    );
  });
  await page.close();
  expect(valid).toBe(true);
});

test('pseudo-element anchors are tested in tree order', async ({ browser }) => {
  const page = await buildPage(browser);
  await page.setContent(
    `
      <style>
        #host::before { content: 'before'; }
        #host::after { content: 'after'; }
        #target { position: absolute; }
      </style>
      <div id="host"><span id="child">child</span></div>
      <div id="target"></div>
  `,
    { waitUntil: 'load' },
  );
  const content = await page.evaluate(async () => {
    const anchor = await validatedForPositioning(
      document.getElementById('target'),
      /* anchorName: */ null,
      [
        {
          selector: '#host::after',
          elementPart: '#host',
          pseudoElementPart: '::after',
        },
        { selector: '#child', elementPart: '#child' },
        {
          selector: '#host::before',
          elementPart: '#host',
          pseudoElementPart: '::before',
        },
      ],
      /* scopeSelectors: */ [],
      { roots: [document] },
    );
    if (!anchor) return null;
    return 'fakePseudoElement' in anchor
      ? anchor.computedStyle.content
      : anchor.id;
  });
  await page.close();
  expect(content).toBe('"after"');
});

test('top layer - valid - absolutely positioned top-layer anchor with top-layer target - WPT anchor-position-top-layer-003', async ({
  browser,
}) => {
  // HTML from WPT: https://github.com/web-platform-tests/wpt/blob/master/css/css-anchor-position/anchor-position-top-layer-003.html
  const page = await buildPage(browser);
  await page.setContent(
    `
      <style>
        #my-anchor-positioning {
          position: absolute;
          top: 300px;
          left: 200px;
          width: 100px;
          height: 100px;
          background: orange;
          anchor-name: --a;
        }

        #my-target-positioning {
          top: anchor(--a top);
          left: anchor(--a right);
          width: 100px;
          height: 100px;
          background: lime;
          anchor-scroll: --a;
          outline: none;
        }

        body {
          margin: 0;
          height: 300vh;
        }

        dialog {
          margin: 0;
          border: 0;
          padding: 0;
          inset: auto;
        }

        dialog::backdrop {
          background: transparent;
        }
      </style>

      <dialog id="my-anchor-positioning"></dialog>
      <dialog id="my-target-positioning"></dialog>
  `,
    { waitUntil: 'load' },
  );
  const valid = await callValidFunction(page);

  await page.close();
  expect(valid).toBe(true);
});

test('top layer - valid - fixed position top-layer anchor with top-layer target - WPT anchor-position-top-layer-004', async ({
  browser,
}) => {
  // HTML from WPT: https://github.com/web-platform-tests/wpt/blob/master/css/css-anchor-position/anchor-position-top-layer-004.html
  const page = await buildPage(browser);
  await page.setContent(
    `
      <style>
        #my-anchor-positioning {
          position: fixed;
          top: 200px;
          left: 200px;
          width: 100px;
          height: 100px;
          background: orange;
          anchor-name: --a;
        }

        #my-target-positioning {
          top: anchor(--a top);
          left: anchor(--a right);
          width: 100px;
          height: 100px;
          background: lime;
          anchor-scroll: --a;
          outline: none;
        }

        body {
          margin: 0;
          height: 300vh;
        }

        dialog {
          margin: 0;
          border: 0;
          padding: 0;
          inset: auto;
        }

        dialog::backdrop {
          background: transparent;
        }
      </style>

      <dialog id="my-anchor-positioning"></dialog>
      <dialog id="my-target-positioning"></dialog>
  `,
    { waitUntil: 'load' },
  );
  const valid = await callValidFunction(page);

  await page.close();
  expect(valid).toBe(true);
});

test('top layer - valid - absolultely positioned non-top-layer anchor with top-layer target - WPT anchor-position-top-layer-001', async ({
  browser,
}) => {
  // HTML from WPT: https://github.com/web-platform-tests/wpt/blob/master/css/css-anchor-position/anchor-position-top-layer-001.html
  const page = await buildPage(browser);
  await page.setContent(
    `
      <style>
        #my-anchor-positioning {
          position: absolute;
          top: 300px;
          left: 200px;
          width: 100px;
          height: 100px;
          background: orange;
          anchor-name: --a;
        }

        #my-target-positioning {
          top: anchor(--a top);
          left: anchor(--a right);
          width: 100px;
          height: 100px;
          background: lime;
          anchor-scroll: --a;
          outline: none;
        }

        body {
          margin: 0;
          height: 300vh;
        }

        dialog {
          margin: 0;
          border: 0;
          padding: 0;
          inset: auto;
        }

        dialog::backdrop {
          background: transparent;
        }
      </style>

      <div id="my-anchor-positioning"></div>
      <dialog id="my-target-positioning"></dialog>
  `,
    { waitUntil: 'load' },
  );
  const valid = await callValidFunction(page);

  await page.close();
  expect(valid).toBe(true);
});

test('top layer - valid - fixed positioned non-top-layer anchor with top-layer target - WPT anchor-position-top-layer-002', async ({
  browser,
}) => {
  // HTML from WPT: https://github.com/web-platform-tests/wpt/blob/master/css/css-anchor-position/anchor-position-top-layer-002.html
  const page = await buildPage(browser);
  await page.setContent(
    `
      <style>
        #my-anchor-positioning {
          position: fixed;
          top: 200px;
          left: 200px;
          width: 100px;
          height: 100px;
          background: orange;
          anchor-name: --a;
        }

        #my-target-positioning {
          top: anchor(--a top);
          left: anchor(--a right);
          width: 100px;
          height: 100px;
          background: lime;
          anchor-scroll: --a;
          outline: none;
        }

        body {
          margin: 0;
          height: 300vh;
        }

        dialog {
          margin: 0;
          border: 0;
          padding: 0;
          inset: auto;
        }

        dialog::backdrop {
          background: transparent;
        }
      </style>

      <div id="my-anchor-positioning"></div>
      <dialog id="my-target-positioning"></dialog>
  `,
    { waitUntil: 'load' },
  );
  const valid = await callValidFunction(page);

  await page.close();
  expect(valid).toBe(true);
});

test('top layer - invalid - top-layer anchor with non-top-layer target - WPT anchor-position-top-layer-005', async ({
  browser,
}) => {
  // HTML from WPT: https://github.com/web-platform-tests/wpt/blob/master/css/css-anchor-position/anchor-position-top-layer-005.html
  const page = await buildPage(browser);
  await page.setContent(
    `
      <style>
        #my-anchor-positioning {
          position: absolute;
          top: 300px;
          left: 200px;
          width: 100px;
          height: 100px;
          background: orange;
          anchor-name: --a;
        }

        #my-target-positioning {
          position: fixed;
          top: anchor(bottom, 200px);
          left: anchor(left, 300px);
          width: 100px;
          height: 100px;
          background: lime;
          position-anchor: --a;
        }

        body {
          margin: 0;
          height: 300vh;
        }

        dialog {
          margin: 0;
          border: 0;
          padding: 0;
          inset: auto;
          outline: none;
        }

        dialog::backdrop {
          background: transparent;
        }
      </style>

      <dialog id="my-anchor-positioning"></dialog>
      <div id="my-target-positioning"></div>

      <script>
        document.getElementById("my-anchor-positioning").showModal();
      </script>
  `,
    { waitUntil: 'load' },
  );
  const valid = await callValidFunction(page);

  await page.close();
  expect(valid).toBe(false);
});

// This test fails because the polyfill cannot read the order of the top layer.
// It treats an anchor in a different top layer as lower than the target.
// https://github.com/oddbird/css-anchor-positioning/issues/95
test.skip('top layer - invalid - succeeding top-layer anchor with top-layer target - WPT anchor-position-top-layer-006', async ({
  browser,
}) => {
  // HTML from WPT: https://github.com/web-platform-tests/wpt/blob/master/css/css-anchor-position/anchor-position-top-layer-006.html
  const page = await buildPage(browser);
  await page.setContent(
    `
      <style>
        #my-anchor-positioning {
            position: absolute;
            top: 300px;
            left: 200px;
            width: 100px;
            height: 100px;
            background: orange;
            anchor-name: --a;
        }

        #my-target-positioning {
            position: fixed;
            top: anchor(--a bottom, 200px);
            left: anchor(--a left, 300px);
            width: 100px;
            height: 100px;
            background: lime;
            anchor-scroll: --a;
        }

        body {
          margin: 0;
          height: 300vh;
        }

        dialog {
          margin: 0;
          border: 0;
          padding: 0;
          inset: auto;
          outline: none;
        }

        dialog::backdrop {
          background: transparent;
        }
      </style>

      <dialog id="my-anchor-positioning"></dialog>
      <dialog id="my-target-positioning"></dialog>
  `,
    { waitUntil: 'load' },
  );
  const valid = await callValidFunction(page);

  await page.close();
  expect(valid).toBe(false);
});
