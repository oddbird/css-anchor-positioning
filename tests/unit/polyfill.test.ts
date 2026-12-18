import { SHIFTED_PROPERTIES } from '../../src/cascade.js';
import {
  getAxis,
  getAxisProperty,
  getPixelValue,
  type GetPixelValueOpts,
  polyfill,
  resolveAxisInsetValues,
  resolveLogicalSideKeyword,
  resolveLogicalSizeKeyword,
} from '../../src/polyfill.js';
import { type AnchorSide, type AnchorSize } from '../../src/syntax.js';
import { cssParseErrors } from '../../src/utils.js';

describe('resolveAxisInsetValues', () => {
  it.each([
    // `start`/`end` pin a single side, so the target keeps its natural size.
    ['start', '10px', '90px', 100, 20, ['10px', 'auto']],
    ['end', '10px', '90px', 100, 20, ['auto', '90px']],
    // A missing area edge falls back to the containing-block edge (`0px`).
    ['start', null, '90px', 100, 20, ['0px', 'auto']],
    ['end', '10px', null, 100, 20, ['auto', '0px']],
    // `center` offsets the target's margin box to the area's midpoint:
    // start + (CB - start - end - marginBox) / 2.
    // 10 + (100 - 10 - 10 - 20) / 2 = 40
    ['center', '10px', '10px', 100, 20, ['40px', 'auto']],
    // Missing edges resolve to `0`: 0 + (100 - 0 - 0 - 40) / 2 = 30
    ['center', null, null, 100, 40, ['30px', 'auto']],
    // A target larger than the area yields a negative (still valid) offset:
    // 0 + (100 - 0 - 0 - 140) / 2 = -20
    ['center', '0px', '0px', 100, 140, ['-20px', 'auto']],
  ] as [
    'start' | 'end' | 'center',
    string | null,
    string | null,
    number,
    number,
    [string, string],
  ][])(
    '%s (%s, %s) in a %ipx block with a %ipx target -> %s',
    (alignment, areaStart, areaEnd, cbSize, marginBox, expected) => {
      expect(
        resolveAxisInsetValues(
          alignment,
          areaStart,
          areaEnd,
          cbSize,
          marginBox,
        ),
      ).toEqual(expected);
    },
  );
});

describe('resolveLogicalSideKeyword', () => {
  it.each([
    ['start', false, 0],
    ['start', true, 100],
    ['self-start', false, 0],
    ['self-start', true, 100],
    ['end', false, 100],
    ['end', true, 0],
    ['self-end', false, 100],
    ['self-end', true, 0],
    ['center', false, undefined],
    [10, false, 10],
    [10, true, 90],
  ] as [AnchorSide, boolean, number | undefined][])(
    'resolves logical side keyword %s to %i',
    (side, rtl, expected) => {
      const result = resolveLogicalSideKeyword(side, rtl);

      expect(result).toEqual(expected);
    },
  );
});

describe('resolveLogicalSizeKeyword', () => {
  it.each([
    ['block', false, 'height'],
    ['block', true, 'width'],
    ['self-block', false, 'height'],
    ['self-block', true, 'width'],
    ['inline', false, 'width'],
    ['inline', true, 'height'],
    ['self-inline', false, 'width'],
    ['self-inline', true, 'height'],
  ] as [AnchorSize, boolean, string | undefined][])(
    'resolves logical size keyword %s to %s',
    (size, vertical, expected) => {
      const result = resolveLogicalSizeKeyword(size, vertical);

      expect(result).toEqual(expected);
    },
  );
});

describe('getAxis', () => {
  it.each([
    ['top', 'y'],
    ['bottom', 'y'],
    ['left', 'x'],
    ['right', 'x'],
    ['--my-var', null],
    [undefined, null],
  ])('resolves position %s to axis %s', (position, expected) => {
    const result = getAxis(position);

    expect(result).toEqual(expected);
  });
});

describe('getAxisProperty', () => {
  it.each([
    ['x', 'width'],
    ['y', 'height'],
    [null, null],
  ] as ['x' | 'y' | null, 'width' | 'height' | null][])(
    'resolves axis %s to length property %s',
    (axis, expected) => {
      const result = getAxisProperty(axis);

      expect(result).toEqual(expected);
    },
  );
});

describe('getPixelValue [anchor() fn]', () => {
  const anchorRect = {
    x: 10,
    y: 50,
    width: 20,
    height: 40,
  };
  const obj = {
    anchorRect,
    fallback: '0px',
    targetEl: document.createElement('test'),
  };

  beforeAll(() => {
    Object.defineProperty(window, 'getComputedStyle', {
      value: () => ({
        getPropertyValue: () => {
          return 'ltr';
        },
      }),
    });
  });

  it.each([
    [{ ...obj, anchorSide: 'left', targetProperty: 'left' }, '10px'],
    [
      { ...obj, anchorSide: 'left', targetProperty: 'left', targetEl: null },
      '0px',
    ],
    [{ ...obj, anchorSide: 'left', targetProperty: 'top' }, '0px'],
    [{ ...obj, anchorSide: 'left', targetProperty: 'width' }, '0px'],
    [{ ...obj, anchorSide: 'right', targetProperty: 'left' }, '30px'],
    [{ ...obj, anchorSide: 'top', targetProperty: 'top' }, '50px'],
    [{ ...obj, anchorSide: 'bottom', targetProperty: 'top' }, '90px'],
    [{ ...obj, anchorSide: 'center', targetProperty: 'top' }, '70px'],
    [{ ...obj, anchorSide: 'center', targetProperty: 'left' }, '20px'],
    [
      {
        ...obj,
        anchorSide: 'center',
        fallback: '100px',
      },
      '100px',
    ],
    [{ ...obj, anchorSide: 25, targetProperty: 'top' }, '60px'],
    [
      {
        ...obj,
        anchorSide: 'end',
        targetProperty: 'left',
      },
      '30px',
    ],
    [
      {
        ...obj,
        anchorSide: 'start',
        fallback: '100px',
      },
      '100px',
    ],
  ] as [GetPixelValueOpts, string][])(
    'returns pixel value for anchor fn',
    async (opts, expected) => {
      const result = await getPixelValue(opts);

      expect(result).toEqual(expected);
    },
  );
});

describe('getPixelValue [anchor-size() fn]', () => {
  const anchorRect = {
    x: 10,
    y: 50,
    width: 20,
    height: 40,
  };
  const obj = {
    anchorRect,
    fallback: '0px',
    targetEl: document.createElement('test'),
  };

  const originalGetComputedStyle = window.getComputedStyle;
  beforeAll(() => {
    Object.defineProperty(window, 'getComputedStyle', {
      configurable: true,
      value: () => ({
        getPropertyValue: () => {
          return 'horizontal-tb';
        },
      }),
    });
  });
  // Restore it, so that later tests in this file read real computed styles.
  afterAll(() => {
    Object.defineProperty(window, 'getComputedStyle', {
      configurable: true,
      value: originalGetComputedStyle,
    });
  });

  it.each([
    [{ ...obj, anchorSize: 'width', targetProperty: 'width' }, '20px'],
    [{ ...obj, anchorSize: 'width', targetProperty: 'color' }, '0px'],
    [{ ...obj, anchorSize: 'foo', targetProperty: 'width' }, '0px'],
    [{ ...obj, anchorSize: 'block', targetProperty: 'height' }, '40px'],
    [
      { ...obj, anchorSize: 'width', targetProperty: 'width', targetEl: null },
      '0px',
    ],
  ] as [GetPixelValueOpts, string][])(
    'returns pixel value for anchor fn',
    async (opts, expected) => {
      const result = await getPixelValue(opts);

      expect(result).toEqual(expected);
    },
  );
});

const makeElements = (css) => {
  const styleEl = document.createElement('style');
  styleEl.innerHTML = css;
  return [styleEl];
};

describe('polyfill', () => {
  let consoleGroup;
  let consoleWarn;
  beforeEach(() => {
    consoleGroup = vi.spyOn(console, 'group').mockImplementation(() => null);
    consoleWarn = vi.spyOn(console, 'warn').mockImplementation(() => null);
  });

  afterAll(() => {
    consoleGroup.mockReset();
    consoleWarn.mockReset();
  });
  it('describes parse error on polyfill failure', async () => {
    const elements = makeElements('.a-[1] { position-area: end; }');

    await expect(polyfill({ elements })).rejects.toThrow(
      'Cannot read properties',
    );
    expect(cssParseErrors).toHaveLength(1);
    expect(consoleGroup).toHaveBeenCalledWith(
      'The CSS anchor positioning polyfill was not applied due to a CSS parse error.',
    );
    expect(consoleWarn.mock.calls[0]).toMatchInlineSnapshot(`
      [
        "Parse error: Identifier is expected
          1 |.a-[1] { position-area: end; }
      -----------^",
      ]
    `);
  });
  it('does not report parse errors when polyfill succeeds', async () => {
    const elements = makeElements('.a {width: var(a-[1a])}');

    await expect(polyfill({ elements })).resolves.toBeDefined();
    expect(cssParseErrors).toHaveLength(1);
    expect(consoleGroup).not.toHaveBeenCalled();
    expect(consoleWarn).not.toHaveBeenCalled();
  });
  it('parse errors do not persist across polyfill calls', async () => {
    const styleEl = document.createElement('style');
    styleEl.innerHTML = '.a {width: var(a-[1a])}';
    const elements = makeElements('.a {width: var(a-[1a])}');

    await expect(polyfill({ elements })).resolves.toBeDefined();
    expect(cssParseErrors).toHaveLength(1);

    // Call polyfill again with a parse error
    const elements1 = makeElements('.a {width: var(a-[1a])}');
    await expect(polyfill({ elements: elements1 })).resolves.toBeDefined();
    expect(cssParseErrors).toHaveLength(1);
  });
});

describe('polyfill with `position-try-fallbacks`', () => {
  afterEach(() => {
    document.head.replaceChildren();
    document.body.replaceChildren();
  });

  // Each generated fallback rule must resolve its `anchor()` for the targets
  // that use it. That only works if the generated selector still matches its
  // key in `fallbackTargets` after it is parsed again.
  const expectFallbackRulesResolved = (
    rules: Awaited<ReturnType<typeof polyfill>>,
    targets: Element[],
  ) => {
    const fallbackRules = Object.entries(rules).filter(([selector]) =>
      selector.startsWith('[data-anchor-polyfill='),
    );
    expect(fallbackRules.length).toBeGreaterThan(0);
    for (const [, { declarations }] of fallbackRules) {
      const resolved = declarations?.bottom?.map((fn) => fn.targetEl);
      expect(resolved?.length).toBeGreaterThan(0);
      for (const targetEl of resolved ?? []) {
        expect(targets).toContain(targetEl);
      }
    }
  };

  it.each([
    ['[data-x="y"]', '<div data-x="y">Target</div>', '[data-x=\\"y\\"]'],
    ['.a\\:b', '<div class="a:b">Target</div>', '.a\\\\:b'],
  ])(
    'handles a try tactic on the target selector %s',
    async (selector, html, escaped) => {
      document.head.innerHTML = `
        <style>
          #anchor { anchor-name: --a; }
          ${selector} {
            position: absolute;
            position-anchor: --a;
            top: anchor(bottom);
            position-try-fallbacks: flip-block;
          }
        </style>
      `;
      document.body.innerHTML = `<div id="anchor">Anchor</div>${html}`;

      const rules = await polyfill();

      expect(rules[selector].fallbacks).toHaveLength(1);
      // Quotes and backslashes in the generated id are escaped in the
      // generated selector.
      expect(document.head.textContent).toContain(
        `[data-anchor-polyfill="${escaped}-flip-block-try-`,
      );
      expectFallbackRulesResolved(rules, [document.body.lastElementChild!]);
    },
  );

  it('handles inline `position-try-fallbacks`', async () => {
    document.head.innerHTML = `
      <style>
        @position-try --up { top: auto; bottom: anchor(top); }
      </style>
    `;
    document.body.innerHTML = `
      <div style="anchor-name: --a; width: 100px">Anchor</div>
      <div id="flip" style="position: absolute; position-anchor: --a;
        top: anchor(bottom); position-try-fallbacks: flip-block">Target</div>
      <div id="up-1" style="position: absolute; position-anchor: --a;
        top: anchor(bottom); position-try-fallbacks: --up">Target</div>
      <div id="up-2" style="position: absolute; position-anchor: --a;
        top: anchor(bottom); position-try-fallbacks: --up">Target</div>
    `;

    const rules = await polyfill();

    const fallbacks = (id: string) => {
      const attr = document
        .getElementById(id)!
        .getAttribute('data-has-inline-styles');
      return rules[`[data-has-inline-styles="${attr}"]`].fallbacks;
    };
    expect(fallbacks('flip')).toHaveLength(1);
    expect(fallbacks('up-1')).toHaveLength(1);
    expect(fallbacks('up-2')).toHaveLength(1);
    expectFallbackRulesResolved(
      rules,
      ['flip', 'up-1', 'up-2'].map((id) => document.getElementById(id)!),
    );

    // The generated fallback rules are not written into the inline styles.
    for (const id of ['flip', 'up-1', 'up-2']) {
      expect(document.getElementById(id)!.getAttribute('style')).not.toMatch(
        /[{}]/,
      );
    }
    // They go into a generated `<style>` instead, with each rule added once,
    // and with their `anchor()` functions rewritten.
    const generated = [
      ...document.head.querySelectorAll('style[data-generated-by-polyfill]'),
    ]
      .map((el) => el.textContent)
      .join('');
    expect(generated.match(/\[data-anchor-polyfill=/g)).toHaveLength(2);
    expect(generated).toContain('-flip-block-try-');
    expect(generated).toContain('[data-anchor-polyfill="--up-try-');
    expect(generated).not.toContain('anchor(');
  });
});

describe('polyfill run more than once', () => {
  afterEach(() => {
    document.body.replaceChildren();
  });

  it('does not grow inline `style` attributes', async () => {
    // See https://github.com/oddbird/css-anchor-positioning/issues/461.
    document.body.innerHTML = `
      <div id="anchor" style="anchor-name: --a; width: 100px">Anchor</div>
      <div id="target"
           style="position: absolute; inset: anchor(--a bottom) 0; left: anchor(--a right); margin: 1px 2px; margin-block: 3px">
        Target
      </div>
    `;
    const styles = () =>
      ['anchor', 'target'].map((id) =>
        document.getElementById(id)!.getAttribute('style'),
      );

    const runs: (string | null)[][] = [];
    for (let run = 0; run < 4; run++) {
      await polyfill();
      runs.push(styles());
    }

    // The first run's output is reformatted once by the second run (spaces are
    // removed), so compare from the second run on.
    runs[1].forEach((style, i) =>
      expect(style!.length).toBeLessThanOrEqual(runs[0][i]!.length),
    );
    expect(runs[2]).toEqual(runs[1]);
    expect(runs[3]).toEqual(runs[1]);
  });

  it('does not add a generated `<style>` for inline fallbacks each run', async () => {
    document.head.innerHTML = `
      <style>@position-try --up { top: auto; bottom: anchor(top); }</style>
    `;
    document.body.innerHTML = `
      <div style="anchor-name: --a; width: 100px">Anchor</div>
      <div style="position: absolute; position-anchor: --a;
        top: anchor(bottom); position-try-fallbacks: --up, flip-block">
        Target
      </div>
    `;
    // The generated `<style>` elements that hold fallback rules
    const generated = () =>
      [
        ...document.head.querySelectorAll('style[data-generated-by-polyfill]'),
      ].filter((el) => el.textContent?.includes('[data-anchor-polyfill='));
    // The random part of each fallback id in them
    const ruleIds = () =>
      [
        ...generated()
          .map((el) => el.textContent)
          .join('')
          .matchAll(/-try-([\w-]{12})"\]/g),
      ].map(([, id]) => id);

    try {
      await polyfill();
      const first = ruleIds();
      expect(first).toHaveLength(2);
      for (let run = 0; run < 3; run++) {
        await polyfill();
        expect(generated()).toHaveLength(1);
        // Each run replaces the rules with new ids, one for each fallback.
        const ids = ruleIds();
        expect(ids).toHaveLength(2);
        expect(ids.some((id) => first.includes(id))).toBe(false);
      }
    } finally {
      document.head.replaceChildren();
    }
  });

  it('does not grow stylesheets with `position-try` fallbacks', async () => {
    document.head.innerHTML = `
      <style id="styles">
        #anchor { anchor-name: --a; width: 100px; }
        #target {
          position: absolute;
          position-anchor: --a;
          top: anchor(bottom);
          margin: 1px 2px 3px;
          margin-inline: 4px;
          position-try-fallbacks: --up;
        }
        @position-try --up {
          top: auto;
          bottom: anchor(top);
        }
        [data-anchor-polyfill="mine"] { color: red; }
        [data-anchor-polyfill="#x-try-abcdefghijkl"], .foo { color: blue; }
      </style>
    `;
    document.body.innerHTML = `
      <div id="anchor">Anchor</div>
      <div id="target">Target</div>
    `;
    const runs: string[] = [];
    try {
      for (let run = 0; run < 4; run++) {
        await polyfill();
        runs.push(
          document
            .getElementById('styles')!
            .textContent! // Each run scopes its fallback rules to new random ids.
            .replace(/-try-[\w-]{12}/g, '-try-ID')
            .replace(/--anchor-[\w-]+/g, '--anchor-ID'),
        );
      }
    } finally {
      document.head.replaceChildren();
    }

    // One generated rule for `--up`. Try tactics such as `flip-block` are left
    // out, because from the second run on they read the polyfill's own
    // rewritten insets (see #496).
    expect(
      runs[1].match(/\[data-anchor-polyfill="--up-try-ID"\]/g),
    ).toHaveLength(1);
    // Author rules that use the attribute are kept.
    expect(runs[3]).toContain('[data-anchor-polyfill="mine"]{color:red}');
    expect(runs[3]).toContain(
      '[data-anchor-polyfill="#x-try-ID"],.foo{color:blue}',
    );
    expect(runs[2]).toEqual(runs[1]);
    expect(runs[3]).toEqual(runs[1]);
  });

  it('does not grow stylesheets with `position-area`', async () => {
    document.head.innerHTML = `
      <style id="styles">
        #anchor { anchor-name: --a; width: 100px; }
        #target {
          position: absolute;
          position-anchor: --a;
          position-area: bottom;
          justify-self: start;
        }
      </style>
    `;
    document.body.innerHTML = `
      <div id="anchor">Anchor</div>
      <div id="target">Target</div>
    `;
    const runs: string[] = [];
    try {
      for (let run = 0; run < 4; run++) {
        await polyfill();
        runs.push(
          document
            .getElementById('styles')!
            .textContent! // Each run gives the declaration a new random id.
            .replace(/--pa-declaration-[\w-]+/g, '--pa-declaration-ID'),
        );
      }
    } finally {
      document.head.replaceChildren();
    }

    expect(runs[2]).toEqual(runs[1]);
    expect(runs[3]).toEqual(runs[1]);
    // The author's `justify-self` is kept.
    expect(runs[3]).toContain('justify-self:start');
  });

  it.each([true, false, 'auto'] as const)(
    'does not grow inline `position-area` styles (positionAreaContainingBlock: %s)',
    async (positionAreaContainingBlock) => {
      document.body.innerHTML = `
        <div style="anchor-name: --a; width: 100px">Anchor</div>
        <div id="target"
             style="position: absolute; position-anchor: --a; position-area: bottom">
          Target
        </div>
      `;
      const runs: string[] = [];
      for (let run = 0; run < 4; run++) {
        await polyfill({ positionAreaContainingBlock });
        runs.push(
          document
            .getElementById('target')!
            .getAttribute('style')!
            // Each run gives the `position-area` declaration a new random id.
            .replace(/--pa-declaration-[\w-]+/, '--pa-declaration-ID'),
        );
      }

      expect(runs[2]).toEqual(runs[1]);
      expect(runs[3]).toEqual(runs[1]);
    },
  );
});

describe('polyfill with `@position-try`', () => {
  afterEach(() => {
    document.head.replaceChildren();
    document.body.replaceChildren();
  });

  it('keeps `anchor()` in `@position-try` blocks', async () => {
    document.head.innerHTML = `
      <style id="styles">
        #anchor { anchor-name: --a; }
        #target {
          position: absolute;
          position-anchor: --a;
          top: anchor(bottom);
          position-try-fallbacks: --up;
        }
        @position-try --up { top: auto; bottom: anchor(top); }
      </style>
    `;
    document.body.innerHTML = `
      <div id="anchor">Anchor</div>
      <div id="target">Target</div>
    `;

    const fallbackRule =
      /\[data-anchor-polyfill="(--up-try-[\w-]{12})"\]\{top:auto!important;bottom:var\(--anchor-[\w-]{12}\)!important\}/g;

    for (let run = 0; run < 2; run++) {
      const rules = await polyfill();
      const css = document.getElementById('styles')!.textContent!;
      // The block is a template for the generated fallback rules, so a later
      // run must still find its `anchor()` functions.
      expect(css).toContain('@position-try --up{top:auto;bottom:anchor(top)}');
      // Each run generates a fallback rule with its `anchor()` rewritten, and
      // positions it.
      const positioned = [...css.matchAll(fallbackRule)].filter(
        ([, uuid]) =>
          rules[`[data-anchor-polyfill="${uuid}"]`]?.declarations?.bottom,
      );
      expect(positioned).not.toHaveLength(0);
    }
  });
});

describe('polyfill without a global `ShadowRoot`', () => {
  afterEach(() => {
    document.body.replaceChildren();
  });

  it('does not throw for a target inside a shadow root', async () => {
    // A target in a shadow root with an inline `position-anchor` reaches the
    // tree-root check in `getAnchorEl()`, past its `instanceof Document` half.
    const host = document.createElement('div');
    document.body.append(host);
    const shadowRoot = host.attachShadow({ mode: 'open' });
    shadowRoot.innerHTML = `
      <style>.target { position: absolute; top: anchor(bottom); }</style>
      <div style="anchor-name: --a">Anchor</div>
      <div
        class="target"
        style="position-anchor: --a; ${SHIFTED_PROPERTIES['position-anchor']}: --a"
      >
        Target
      </div>
    `;
    const descriptor = Object.getOwnPropertyDescriptor(
      globalThis,
      'ShadowRoot',
    )!;
    try {
      Reflect.deleteProperty(globalThis, 'ShadowRoot');

      await expect(polyfill({ roots: [shadowRoot] })).resolves.toBeDefined();
    } finally {
      Object.defineProperty(globalThis, 'ShadowRoot', descriptor);
    }
  });
});
