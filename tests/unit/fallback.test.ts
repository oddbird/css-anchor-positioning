import type * as csstree from 'css-tree';

import {
  applyTryTacticsToAtRule,
  applyTryTacticsToSelector,
  getFallbackName,
  getPositionTryDeclaration,
  parsePositionFallbacks,
} from '../../src/fallback.js';
import { getAST, INSTANCE_UUID, type StyleData } from '../../src/utils.js';

const setup = (styles: string) => {
  document.body.innerHTML = `<div id="ref" style="${styles}">Test</div>`;
};
const propWrap = (property: string) => `--${property}-${INSTANCE_UUID}`;
describe('fallback', () => {
  afterAll(() => {
    document.body.innerHTML = '';
  });
  describe('applyTryTactics', () => {
    describe('flip-block', () => {
      it.each([
        [
          'flips raw values',
          `${propWrap('bottom')}:12px`,
          { top: '12px', bottom: 'revert' },
        ],
        ['ignores non-inset values', `red:12px`, {}],
        [
          'flips top and bottom anchors',
          `${propWrap('bottom')}: anchor(top);${propWrap('top')}:anchor(--a top)`,
          {
            top: 'anchor(bottom)',
            bottom: 'anchor(--a bottom)',
          },
        ],
        [
          'flips top and bottom logical anchors',
          `${propWrap('bottom')}: anchor(start);${propWrap('top')}:anchor(end)`,
          {
            top: 'anchor(end)',
            bottom: 'anchor(start)',
          },
        ],
        [
          'flips top and bottom logical self anchors',
          `${propWrap('bottom')}: anchor(self-start);${propWrap('top')}:anchor(self-end)`,
          {
            top: 'anchor(self-end)',
            bottom: 'anchor(self-start)',
          },
        ],
        [
          'flips anchor functions that are nested',
          `${propWrap('bottom')}: calc(anchor(top) + 5px);${propWrap('top')}:calc(calc(anchor(--a top) + 5px) - 0.5em)`,
          {
            top: 'calc(anchor(bottom) + 5px)',
            bottom: 'calc(calc(anchor(--a bottom) + 5px) - 0.5em)',
          },
        ],
        [
          'does not flip left and right anchors',
          `${propWrap('left')}: anchor(right);${propWrap('right')}:anchor(--a left)`,
          {
            left: 'anchor(right)',
            right: 'anchor(--a left)',
          },
        ],
        [
          'position-area left top',
          `${propWrap('position-area')}: left top;`,
          {
            'position-area': 'left bottom',
          },
        ],
        [
          'position-area right bottom',
          `${propWrap('position-area')}: right bottom;`,
          {
            'position-area': 'right top',
          },
        ],
        [
          'margin long hands',
          `${propWrap('margin-top')}: 5px;
          ${propWrap('margin-bottom')}: 15px;
          ${propWrap('margin-left')}: 25px;
          ${propWrap('margin-right')}: 35px;
          `,
          {
            'margin-bottom': '5px',
            'margin-top': '15px',
            'margin-left': '25px',
            'margin-right': '35px',
          },
        ],
        [
          'margin logical long hands',
          `${propWrap('margin-block-start')}: 5px;
          ${propWrap('margin-block-end')}: 15px;
          ${propWrap('margin-inline-start')}: 25px;
          ${propWrap('margin-inline-end')}: 35px;
          `,
          {
            'margin-block-end': '5px',
            'margin-block-start': '15px',
            'margin-inline-start': '25px',
            'margin-inline-end': '35px',
          },
        ],
      ])('%s', (name, styles, expected) => {
        setup(styles);
        expect(applyTryTacticsToSelector('#ref', ['flip-block'])).toMatchObject(
          expected,
        );
      });

      it('skips inset shorthands', () => {
        // The cascade step expands the shorthands into the longhands.
        setup(
          `${propWrap('inset')}: auto;
          ${propWrap('inset-block')}: auto;
          ${propWrap('inset-inline')}: auto;
          ${propWrap('top')}: anchor(bottom);`,
        );
        expect(applyTryTacticsToSelector('#ref', ['flip-block'])).toEqual({
          top: 'revert',
          bottom: 'anchor(top)',
        });
      });

      it('picks margin longhands from shorthand values', () => {
        // The computed value of a shifted longhand from a shorthand with a
        // `var()`, such as `margin: var(--m) 0` with `--m: 10px 20px`.
        // https://github.com/oddbird/css-anchor-positioning/issues/506
        setup(
          `${propWrap('margin-top')}: 10px 20px 0;
          ${propWrap('margin-right')}: 10px 20px 0;
          ${propWrap('margin-bottom')}: 10px 20px 0;
          ${propWrap('margin-left')}: 10px 20px 0;
          ${propWrap('margin-block-start')}: 1px 2px;
          ${propWrap('margin-block-end')}: 1px 2px;`,
        );
        expect(applyTryTacticsToSelector('#ref', ['flip-block'])).toEqual({
          'margin-top': '0',
          'margin-bottom': '10px',
          'margin-left': '20px',
          'margin-right': '20px',
          'margin-block-start': '2px',
          'margin-block-end': '1px',
        });
      });

      it('skips margin longhands with too many shorthand values', () => {
        setup(
          `${propWrap('margin-block-start')}: 1px 2px 3px;
          ${propWrap('margin-top')}: anchor-size(height);`,
        );
        expect(applyTryTacticsToSelector('#ref', ['flip-block'])).toEqual({
          'margin-top': 'revert',
          'margin-bottom': 'anchor-size(height)',
        });
      });

      it('keeps margin longhand values that css-tree cannot parse', () => {
        setup(`${propWrap('margin-top')}: {a};`);
        expect(() =>
          applyTryTacticsToSelector('#ref', ['flip-block']),
        ).not.toThrow();
      });

      it('skips margin shorthands', () => {
        // The cascade step shifts the longhands of the shorthands.
        // https://github.com/oddbird/css-anchor-positioning/issues/506
        setup(
          `${propWrap('margin')}: 0;
          ${propWrap('margin-block')}: 0;
          ${propWrap('margin-inline')}: 0;
          ${propWrap('margin-top')}: 10px;`,
        );
        expect(applyTryTacticsToSelector('#ref', ['flip-block'])).toEqual({
          'margin-top': 'revert',
          'margin-bottom': '10px',
        });
      });
    });

    describe('flip-inline', () => {
      it.each([
        [
          'flips raw values',
          `${propWrap('left')}:12px`,
          { right: '12px', left: 'revert' },
        ],
        ['ignores non-inset values', `red:12px`, {}],
        [
          'flips left and right anchors',
          `${propWrap('left')}: anchor(right);${propWrap('right')}:anchor(--a left)`,
          {
            right: 'anchor(left)',
            left: 'anchor(--a right)',
          },
        ],
        [
          'flips left and right logical anchors',
          `${propWrap('right')}: anchor(start);${propWrap('left')}:anchor(end)`,
          {
            left: 'anchor(end)',
            right: 'anchor(start)',
          },
        ],
        [
          'flips left and right logical self anchors',
          `${propWrap('right')}: anchor(self-start);${propWrap('left')}:anchor(self-end)`,
          {
            left: 'anchor(self-end)',
            right: 'anchor(self-start)',
          },
        ],
        [
          'flips anchor functions that are nested',
          `${propWrap('right')}: calc(anchor(left) + 5px);${propWrap('left')}:calc(calc(anchor(--a left) + 5px) - 0.5em)`,
          {
            left: 'calc(anchor(right) + 5px)',
            right: 'calc(calc(anchor(--a right) + 5px) - 0.5em)',
          },
        ],
        [
          'does not flip top and bottom anchors',
          `${propWrap('top')}: anchor(bottom);${propWrap('bottom')}:anchor(--a top)`,
          {
            top: 'anchor(bottom)',
            bottom: 'anchor(--a top)',
          },
        ],
        [
          'position-area left top',
          `${propWrap('position-area')}: left top;`,
          {
            'position-area': 'right top',
          },
        ],
        [
          'position-area right bottom',
          `${propWrap('position-area')}: right bottom;`,
          {
            'position-area': 'left bottom',
          },
        ],
        [
          'margin long hands',
          `${propWrap('margin-top')}: 5px;
          ${propWrap('margin-bottom')}: 15px;
          ${propWrap('margin-left')}: 25px;
          ${propWrap('margin-right')}: 35px;
          `,
          {
            'margin-top': '5px',
            'margin-bottom': '15px',
            'margin-left': '35px',
            'margin-right': '25px',
          },
        ],
        [
          'margin logical long hands',
          `${propWrap('margin-block-start')}: 5px;
          ${propWrap('margin-block-end')}: 15px;
          ${propWrap('margin-inline-start')}: 25px;
          ${propWrap('margin-inline-end')}: 35px;
          `,
          {
            'margin-block-start': '5px',
            'margin-block-end': '15px',
            'margin-inline-end': '25px',
            'margin-inline-start': '35px',
          },
        ],
      ])('%s', (name, styles, expected) => {
        setup(styles);
        expect(
          applyTryTacticsToSelector('#ref', ['flip-inline']),
        ).toMatchObject(expected);
      });
    });
    describe('flip-start', () => {
      it.each([
        ['ignores non-inset values', `red:12px`, {}],
        [
          'flips physical anchors right to bottom',
          `${propWrap('right')}: anchor(left);`,
          {
            right: 'revert',
            bottom: 'anchor(top)',
          },
        ],
        [
          'flips physical anchors bottom to right',
          `${propWrap('bottom')}: anchor(top);`,
          {
            bottom: 'revert',
            right: 'anchor(left)',
          },
        ],
        [
          'flips physical anchors left to top',
          `${propWrap('left')}: anchor(right);`,
          {
            left: 'revert',
            top: 'anchor(bottom)',
          },
        ],
        [
          'flips physical anchors top to left',
          `${propWrap('top')}: anchor(bottom);`,
          {
            top: 'revert',
            left: 'anchor(right)',
          },
        ],
        [
          'flips bottom and right logical anchors',
          `${propWrap('right')}: anchor(start);`,
          {
            bottom: 'anchor(start)',
            right: 'revert',
          },
        ],
        [
          'flips left and top logical anchors',
          `${propWrap('left')}: anchor(end);`,
          {
            top: 'anchor(end)',
            left: 'revert',
          },
        ],
        [
          'flips left and top logical self anchors',
          `${propWrap('left')}: anchor(self-end);`,
          {
            left: 'revert',
            top: 'anchor(self-end)',
          },
        ],
        [
          'position-area left top',
          `${propWrap('position-area')}: left top;`,
          {
            'position-area': 'left top',
          },
        ],
        // [
        //   'position-area left bottom',
        //   `${propWrap('position-area')}: left bottom;`,
        //   {
        //     'position-area': 'right top',
        //   },
        // ],
        [
          'position-area right bottom',
          `${propWrap('position-area')}: right bottom;`,
          {
            'position-area': 'right bottom',
          },
        ],
        // [
        //   'position-area right top',
        //   `${propWrap('position-area')}: right top;`,
        //   {
        //     'position-area': 'left bottom',
        //   },
        // ],
        // [
        //   'margin shorthand',
        //   `${propWrap('margin')}: 5px 15px 25px 35px;`,
        //   {
        //     'margin': '5px 35px 25px 15px'
        //   },
        // ],
        // [
        //   'margin long hands',
        //   `${propWrap('margin-top')}: 5px;
        //   ${propWrap('margin-bottom')}: 15px;
        //   ${propWrap('margin-left')}: 25px;
        //   ${propWrap('margin-right')}: 35px;
        //   `,
        //   {
        //     'margin-top': '5px',
        //     'margin-bottom': '15px',
        //     'margin-left': '35px',
        //     'margin-right': '25px',
        //   },
        // ],
        // [
        //   'margin medium hands',
        //   `${propWrap('margin-block')}: 5px 25px;
        //   ${propWrap('margin-inline')}: 15px 35px;
        //   `,
        //   {
        //     'margin-block': '5px 25px',
        //     'margin-inline': '35px 15px',
        //   },
        // ],
      ])('%s', (name, styles, expected) => {
        setup(styles);
        expect(applyTryTacticsToSelector('#ref', ['flip-start'])).toMatchObject(
          expected,
        );
      });
    });
  });

  describe('applyTryTacticsToAtRule', () => {
    // `@position-try` rules are not expanded by the cascade step, so try
    // tactics flip the values of margin shorthands in them.
    it.each([
      [
        'flip-block',
        'margin shorthand',
        { margin: '5px 15px 25px 35px' },
        { margin: '25px 15px 5px 35px' },
      ],
      [
        'flip-block',
        'margin shorthand 3 values',
        { margin: '5px 15px 25px' },
        { margin: '25px 15px 5px' },
      ],
      [
        'flip-block',
        'margin medium hands',
        { 'margin-block': '5px 25px', 'margin-inline': '15px 35px' },
        { 'margin-block': '25px 5px', 'margin-inline': '15px 35px' },
      ],
      [
        'flip-block',
        'margin logical long hands',
        { 'margin-block-start': '5px' },
        { 'margin-block-start': 'revert', 'margin-block-end': '5px' },
      ],
      [
        'flip-inline',
        'margin shorthand',
        { margin: '5px 15px 25px 35px' },
        { margin: '5px 35px 25px 15px' },
      ],
      [
        'flip-inline',
        'margin shorthand 3 values',
        { margin: '5px 15px 25px' },
        { margin: '5px 15px 25px' },
      ],
      [
        'flip-inline',
        'margin medium hands',
        { 'margin-block': '5px 25px', 'margin-inline': '15px 35px' },
        { 'margin-block': '5px 25px', 'margin-inline': '35px 15px' },
      ],
      [
        'flip-inline',
        'margin logical long hands',
        { 'margin-inline-end': '5px' },
        { 'margin-inline-end': 'revert', 'margin-inline-start': '5px' },
      ],
    ] as const)('%s: %s', (tactic, name, declarations, expected) => {
      expect(
        applyTryTacticsToAtRule({ uuid: 'test', declarations }, [tactic]),
      ).toEqual(expected);
    });
  });

  describe('getPositionTryDeclaration', () => {
    const getResult = (css: string) => {
      const res = getAST(`a{${css}}`);

      return getPositionTryDeclaration(
        ((res as csstree.StyleSheet).children.first as csstree.Rule).block
          .children.first as csstree.Declaration,
      );
    };

    it('parses order', () => {
      const res = getResult('position-try: most-inline-size flip-block');
      expect(res).toMatchObject({
        order: 'most-inline-size',
        options: [{ tactics: ['flip-block'], type: 'try-tactic' }],
      });
    });

    it('parses try-tactics', () => {
      const res = getResult('position-try: flip-block, flip-inline;');
      expect(res).toMatchObject({
        order: undefined,
        options: [
          { tactics: ['flip-block'], type: 'try-tactic' },
          { tactics: ['flip-inline'], type: 'try-tactic' },
        ],
      });
    });
    it('parses try-tactics with multiple', () => {
      const res = getResult(
        'position-try: flip-block flip-start, flip-inline;',
      );
      expect(res).toMatchObject({
        order: undefined,
        options: [
          { tactics: ['flip-block', 'flip-start'], type: 'try-tactic' },
          { tactics: ['flip-inline'], type: 'try-tactic' },
        ],
      });
    });
    it('parses position-try rules', () => {
      const res = getResult('position-try: --top, --bottom;');
      expect(res).toMatchObject({
        order: undefined,
        options: [
          { atRule: '--top', type: 'at-rule' },
          { atRule: '--bottom', type: 'at-rule' },
        ],
      });
    });
    it('parses position-try rules modified by try tactic', () => {
      const res = getResult(
        'position-try: --top flip-block, flip-inline --bottom;',
      );
      expect(res).toMatchObject({
        order: undefined,
        options: [
          {
            atRule: '--top',
            tactics: ['flip-block'],
            type: 'at-rule-with-try-tactic',
          },
          {
            atRule: '--bottom',
            tactics: ['flip-inline'],
            type: 'at-rule-with-try-tactic',
          },
        ],
      });
    });
  });

  describe('parsePositionFallbacks', () => {
    it('scopes try-tactic fallbacks per selector in a selector list', () => {
      // Two targets sharing one rule via a comma-separated selector, each with
      // a different `bottom` value so their flip-block fallbacks differ.
      document.body.innerHTML =
        `<div id="a" style="${propWrap('bottom')}:10px"></div>` +
        `<div id="b" style="${propWrap('bottom')}:20px"></div>`;
      const styleData: StyleData[] = [
        { css: '#a, #b { position-try-fallbacks: flip-block; }' },
      ];

      const { validPositions } = parsePositionFallbacks(styleData);

      // Each selector should get only its own fallback — not the other's. (A
      // shared `anchorPosition` object previously merged both, so `#b` started
      // with `#a`'s fallback; see #279.)
      expect(validPositions['#a'].fallbacks).toHaveLength(1);
      expect(validPositions['#b'].fallbacks).toHaveLength(1);
      expect(validPositions['#a'].fallbacks?.[0].declarations).toMatchObject({
        top: '10px',
        bottom: 'revert',
      });
      expect(validPositions['#b'].fallbacks?.[0].declarations).toMatchObject({
        top: '20px',
        bottom: 'revert',
      });
    });

    it('does not add generated rules again when run on its own output', () => {
      document.body.innerHTML = `<div data-x="y" style="${propWrap('bottom')}:10px"></div>`;
      const styleData: StyleData[] = [
        {
          css: `
            @position-try --up { top: auto; bottom: anchor(top); }
            [data-x="y"] {
              position-try-fallbacks: --up, flip-block, --up flip-inline;
            }
          `,
        },
      ];
      const countRules = () =>
        styleData[0].css.match(/\[data-anchor-polyfill=/g)?.length;

      parsePositionFallbacks(styleData);
      // One rule for each fallback: an `@position-try` rule, a try tactic, and
      // both together. Their ids have different forms.
      expect(countRules()).toBe(3);
      parsePositionFallbacks(styleData);
      expect(countRules()).toBe(3);
      parsePositionFallbacks(styleData);
      expect(countRules()).toBe(3);
    });

    it('puts fallback rules for inline styles in a generated style', () => {
      document.head.replaceChildren();
      document.body.innerHTML = `<div data-has-inline-styles="abc"></div>`;
      const el = document.body.firstElementChild as HTMLElement;
      const inlineCSS =
        '[data-has-inline-styles="abc"] { position-try-fallbacks: --up }';
      const styleData: StyleData[] = [
        { css: '@position-try --up { top: auto; bottom: anchor(top); }' },
        { el, css: inlineCSS },
      ];

      parsePositionFallbacks(styleData);

      // The inline styles are not changed.
      expect(styleData[1].css).toBe(inlineCSS);
      // The rule goes into new style data for a generated `<style>`, which is
      // only added to the DOM when it is written.
      expect(styleData).toHaveLength(3);
      expect(styleData[2].css).toMatch(
        /^\[data-anchor-polyfill="--up-try-[\w-]{12}"\]\{/,
      );
      expect(styleData[2].container).toBe(document.head);
      expect(styleData[2].el?.isConnected).toBe(false);
    });

    it('reuses the generated style for inline styles from an earlier run', () => {
      document.head.innerHTML = `
        <style data-generated-by-polyfill="true"
          data-anchor-polyfill-inline-fallbacks="true">
          [data-anchor-polyfill="--up-try-aaaaaaaaaaaa"] { top: 1px }
          [data-anchor-polyfill="--other-try-bbbbbbbbbbbb"] { top: 2px }
        </style>
      `;
      const previous = document.head.firstElementChild;
      document.body.innerHTML = `<div data-has-inline-styles="abc"></div>`;
      const el = document.body.firstElementChild as HTMLElement;
      const styleData: StyleData[] = [
        { css: '@position-try --up { top: auto; bottom: anchor(top); }' },
        {
          el,
          css: '[data-has-inline-styles="abc"] { position-try-fallbacks: --up }',
        },
      ];

      parsePositionFallbacks(styleData);

      expect(styleData).toHaveLength(3);
      expect(styleData[2].el).toBe(previous);
      const css = styleData[2].css;
      // The earlier rule for `--up` is replaced, and the rule for a name that
      // this run does not write stays.
      expect(css).not.toContain('--up-try-aaaaaaaaaaaa');
      expect(css.match(/--up-try-/g)).toHaveLength(1);
      expect(css).toContain('--other-try-bbbbbbbbbbbb');
      document.head.replaceChildren();
    });

    it('skips fallback rules for inline styles outside a document', () => {
      const el = document.createElement('div');
      el.setAttribute('data-has-inline-styles', 'abc');
      const inlineCSS =
        '[data-has-inline-styles="abc"] { position-try-fallbacks: --up }';
      const styleData: StyleData[] = [
        { css: '@position-try --up { top: auto; bottom: anchor(top); }' },
        { el, css: inlineCSS },
      ];

      parsePositionFallbacks(styleData);

      expect(styleData[1].css).toBe(inlineCSS);
      expect(styleData).toHaveLength(2);
    });
  });
});

describe('getFallbackName', () => {
  it.each([
    ['--a-try-AbCdEf_-1234', '--a'],
    ['--a-try-b-try-AbCdEf_-1234', '--a-try-b'],
    ['.t-flip-block-try-AbCdEf_-1234', '.t-flip-block'],
    ['.t---good-flip-inline-try-AbCdEf_-1234', '.t---good-flip-inline'],
  ])('gets the name in %s', (id, name) => {
    expect(getFallbackName(id)).toBe(name);
  });

  it('gets the name of a generated id', () => {
    const { validPositions } = parsePositionFallbacks([
      {
        css: `
          @position-try --a-try-b { top: 0; }
          .t { position-try-fallbacks: --a-try-b; }
        `,
      },
    ]);
    const [fallback] = validPositions['.t'].fallbacks!;
    expect(getFallbackName(fallback.uuid)).toBe('--a-try-b');
  });
});

describe('parsePositionFallbacks with a repeated fallback name', () => {
  afterEach(() => {
    document.body.replaceChildren();
  });

  it.each(['flip-block', '--a flip-block'])(
    'gives `%s` one id with a generated rule',
    (fallback) => {
      document.body.innerHTML = '<div class="t"></div>';
      const rule = `.t { bottom: 0; position-try-fallbacks: ${fallback}; }`;
      const styleData: StyleData[] = [
        {
          css: `
            @position-try --a { top: 0; }
            ${rule}
            @media (min-width: 1px) { ${rule} }
          `,
        },
      ];
      const { validPositions } = parsePositionFallbacks(styleData);
      const ids = new Set(
        validPositions['.t'].fallbacks!.map((fallback) => fallback.uuid),
      );
      expect(ids.size).toBe(1);
      const [id] = ids;
      expect(styleData[0].css).toContain(`[data-anchor-polyfill="${id}"]`);
    },
  );
});

describe('applyTryTacticsToSelector and `revert` support', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetModules();
    document.body.innerHTML = '';
  });

  it('resets the original inset with `initial`', async () => {
    vi.stubGlobal('CSS', { ...window.CSS, supports: () => false });
    vi.resetModules();
    const fallback = await import('../../src/fallback.js');
    const utils = await import('../../src/utils.js');
    document.body.innerHTML = `<div id="ref" style="--bottom-${utils.INSTANCE_UUID}:12px">Test</div>`;
    expect(
      fallback.applyTryTacticsToSelector('#ref', ['flip-block']),
    ).toMatchObject({ top: '12px', bottom: 'initial' });
  });

  it('resets the original inset with `revert` when supported', async () => {
    const supports = vi.fn(() => true);
    vi.stubGlobal('CSS', { ...window.CSS, supports });
    vi.resetModules();
    const fallback = await import('../../src/fallback.js');
    const utils = await import('../../src/utils.js');
    document.body.innerHTML = `<div id="ref" style="--bottom-${utils.INSTANCE_UUID}:12px">Test</div>`;
    expect(
      fallback.applyTryTacticsToSelector('#ref', ['flip-block']),
    ).toMatchObject({ top: '12px', bottom: 'revert' });
    expect(supports).toHaveBeenCalledWith('top', 'revert');
  });
});
