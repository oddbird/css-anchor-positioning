import {
  cascadeCSS,
  registerShiftedProperties,
  SHIFTED_PROPERTIES,
} from '../../src/cascade.js';
import {
  INSTANCE_UUID,
  NON_INHERITED_POSITION_AREA_PROPERTIES,
  PA_INSET_SIDES,
  type StyleData,
} from '../../src/utils.js';
import { cascadeCSSForTest, getSampleCSS } from './../helpers.js';

describe('registerShiftedProperties', () => {
  it('injects a universal `initial` reset when `CSS.registerProperty` is unavailable', () => {
    // jsdom does not implement `CSS.registerProperty`, so the fallback path
    // runs. The reset emulates non-inheritance so ancestor values do not leak
    // into descendants through the shifted custom properties.
    registerShiftedProperties();
    const style = [...document.head.querySelectorAll('style')].find((el) =>
      el.textContent?.includes(`${SHIFTED_PROPERTIES['anchor-name']}: initial`),
    );
    expect(style).toBeDefined();
    expect(style!.textContent).toContain(
      `${SHIFTED_PROPERTIES['top']}: initial`,
    );
    expect(style!.textContent).toContain('::before');
    expect(style!.textContent).toContain('::after');
  });

  it('resets the position-area inset custom properties so they do not inherit', () => {
    // The unwrapped `position-area` path sets these directly on a target; without
    // the reset an inset would leak onto a descendant that is itself a
    // `position-area` target. See issue #279.
    registerShiftedProperties();
    const style = [...document.head.querySelectorAll('style')].find((el) =>
      el.textContent?.includes(`${SHIFTED_PROPERTIES['anchor-name']}: initial`),
    );
    expect(NON_INHERITED_POSITION_AREA_PROPERTIES.length).toBeGreaterThan(0);
    for (const property of NON_INHERITED_POSITION_AREA_PROPERTIES) {
      expect(style!.textContent).toContain(`${property}: initial`);
    }
  });

  it('registers the alignment value props as non-inherited, not just insets', () => {
    // Regression guard: the alignment value props (`--pa-value-{justify,align}-self`)
    // must be members of the non-inherited set, alongside the four inset value
    // props and the four wrapper insets. They used to be excluded (they relied on
    // inheritance from the wrapper); now they are set directly on the wrapper's
    // child and must not leak onto a descendant `position-area` target. Dropping
    // them from this set would reintroduce that leak, so pin the exact membership
    // here rather than only looping over whatever the array happens to contain.
    const u = INSTANCE_UUID;
    const expected = [
      ...PA_INSET_SIDES.map((side) => `--pa-value-${side}-${u}`),
      `--pa-value-justify-self-${u}`,
      `--pa-value-align-self-${u}`,
      ...PA_INSET_SIDES.map((side) => `--pa-wrapper-${side}-${u}`),
    ];
    expect([...NON_INHERITED_POSITION_AREA_PROPERTIES].sort()).toEqual(
      expected.sort(),
    );
  });
});

describe('cascadeCSS', () => {
  it('moves position-anchor to custom property', () => {
    const srcCSS = getSampleCSS('position-anchor');
    const css = cascadeCSSForTest(srcCSS);
    expect(css).toContain(
      `${SHIFTED_PROPERTIES['position-anchor']}:--my-position-anchor-b`,
    );
    expect(css).toContain(
      `${SHIFTED_PROPERTIES['position-anchor']}:--my-position-anchor-a`,
    );
  });
  it('adds insets with anchors as custom properties', async () => {
    const srcCSS = getSampleCSS('position-try-tactics');
    const styleData: StyleData[] = [
      { css: srcCSS, el: document.createElement('div') },
    ];
    const cascadeCausedChanges = await cascadeCSS(styleData);
    expect(cascadeCausedChanges).toBe(true);
    const { css } = styleData[0];
    expect(css).toContain(`--bottom-${INSTANCE_UUID}:anchor(top)`);
    expect(css).toContain(`--left-${INSTANCE_UUID}:anchor(right)`);
  });
  it('returns false if no changes were made', async () => {
    const srcCSS = `.my-class { color: blue; }`;
    const styleData: StyleData[] = [
      { css: srcCSS, el: document.createElement('div') },
    ];
    const cascadeCausedChanges = await cascadeCSS(styleData);
    expect(cascadeCausedChanges).toBe(false);
  });
});

describe('cascadeCSS on its own output', () => {
  const shifted = (property: string) => SHIFTED_PROPERTIES[property];

  it('gives the same result when run again', () => {
    const firstRun = cascadeCSSForTest(
      '#t{anchor-name:--a;inset:10px 20px;margin:5px}',
    );
    expect(cascadeCSSForTest(firstRun)).toBe(firstRun);
  });

  it('gives the same result when run again with `!important`', () => {
    const css = cascadeCSSForTest(
      '#t{anchor-name:--a!important;anchor-name:--b}',
    );
    // `--a` wins in native CSS, so its shifted copy must keep `!important`.
    expect(css).toContain(`${shifted('anchor-name')}:--a!important`);
    expect(css).toContain(`${shifted('anchor-name')}:--b`);
    expect(cascadeCSSForTest(css)).toBe(css);
  });

  it('keeps an author longhand after the shorthand in effect', () => {
    const css = cascadeCSSForTest('#t{inset:1px;top:anchor(--a bottom)}');
    // The expanded `top:1px` comes before the author's `top`, so the author's
    // `top` still wins.
    expect(css.indexOf('top:1px')).toBeLessThan(
      css.indexOf('top:anchor(--a bottom)'),
    );
    expect(css.indexOf(`${shifted('top')}:1px`)).toBeLessThan(
      css.indexOf(`${shifted('top')}:anchor(--a bottom)`),
    );
    expect(cascadeCSSForTest(css)).toBe(css);
  });

  it('keeps an author logical longhand after the shorthand in effect', () => {
    // https://github.com/oddbird/css-anchor-positioning/issues/456
    const css = cascadeCSSForTest(
      '#t{inset:auto;inset-inline-start:anchor(--a start)}',
    );
    // The expanded `left:auto` and `right:auto` come before the author's
    // `inset-inline-start`, so the author's value still wins.
    expect(css.indexOf('left:auto')).toBeLessThan(
      css.indexOf('inset-inline-start:anchor(--a start)'),
    );
    expect(css.indexOf('right:auto')).toBeLessThan(
      css.indexOf('inset-inline-start:anchor(--a start)'),
    );
    expect(cascadeCSSForTest(css)).toBe(css);
  });

  it('gives the same result when run again with `inset-block` and `inset-inline`', () => {
    const firstRun = cascadeCSSForTest(
      '#t{inset-block:1px 2px;inset-inline:anchor(--a left)}',
    );
    expect(firstRun).toContain('inset-block-start:1px;inset-block-end:2px');
    expect(cascadeCSSForTest(firstRun)).toBe(firstRun);
  });

  it('inserts the longhands directly after the shorthand', () => {
    const css = cascadeCSSForTest('#t{inset:1px 2px;color:red}');
    expect(css).toMatch(
      /^#t\{inset:1px 2px;top:1px;right:2px;bottom:1px;left:2px;color:red;/,
    );
  });

  it('does not expand again when the longhands have different values', () => {
    // The parse step rewrites each `anchor()` to a different `var()` in the
    // shorthand and in each longhand, so the longhands written by an earlier
    // run no longer match the shorthand's values.
    const css =
      '#t{inset:var(--s) 0;top:var(--t);right:0;bottom:var(--b);left:0}';
    const result = cascadeCSSForTest(css);
    expect(result.match(/(?<!-)top:/g)).toHaveLength(1);
    expect(cascadeCSSForTest(result)).toBe(result);
  });

  it('expands when the longhands after the shorthand differ in `!important`', () => {
    // All four longhands follow the shorthand, so only the `!important` check
    // stops them from counting as already expanded.
    const css = cascadeCSSForTest(
      '#t{inset:1px!important;top:2px;right:2px;bottom:2px;left:2px}',
    );
    expect(css).toContain('top:1px!important');
    expect(css).toContain(`${shifted('top')}:1px!important`);
  });
});

describe('expandInsetShorthands', () => {
  it.each([
    [
      'inset-block:anchor(inside)',
      ['inset-block-start:anchor(inside)', 'inset-block-end:anchor(inside)'],
    ],
    [
      'inset-block:anchor(inside) 20px',
      ['inset-block-start:anchor(inside)', 'inset-block-end:20px'],
    ],
    [
      'inset-inline:anchor(inside)',
      ['inset-inline-start:anchor(inside)', 'inset-inline-end:anchor(inside)'],
    ],
    [
      'inset-inline:anchor(inside) 20px',
      ['inset-inline-start:anchor(inside)', 'inset-inline-end:20px'],
    ],
    [
      'inset:anchor(inside)',
      [
        'top:anchor(inside)',
        'right:anchor(inside)',
        'bottom:anchor(inside)',
        'left:anchor(inside)',
      ],
    ],
    [
      'inset:anchor(inside) 10px',
      [
        'top:anchor(inside)',
        'right:10px',
        'bottom:anchor(inside)',
        'left:10px',
      ],
    ],
    [
      'inset:anchor(inside) 10px 20px',
      ['top:anchor(inside)', 'right:10px', 'bottom:20px', 'left:10px'],
    ],
    [
      'inset:anchor(inside) 10px 20px 30px',
      ['top:anchor(inside)', 'right:10px', 'bottom:20px', 'left:30px'],
    ],
    [
      'inset:anchor(inside) 20px 30px 40px',
      ['top:anchor(inside)', 'right:20px', 'bottom:30px', 'left:40px'],
    ],
  ])('expands %s to longhand properties', (shorthand, longhands) => {
    const css = cascadeCSSForTest(`#target{${shorthand}}`);
    longhands.forEach((longhand) => {
      expect(css).toContain(longhand);
    });
  });
  it.each([
    ['inset:;'],
    ['inset:10px 20px 30px 40px 50px;'],
    ['inset-block:;'],
    ['inset-block:10px 20px 30px;'],
    ['inset-inline:;'],
    ['inset-inline:10px 20px 30px;'],
  ])(
    'does not expand shorthands with invalid list lengths: %s',
    (shorthand) => {
      const css = cascadeCSSForTest(`#target{${shorthand}}`);
      [
        'inset-block-start',
        'inset-block-end',
        'inset-inline-start',
        'inset-inline-end',
        'top',
        'right',
        'bottom',
        'left',
      ].forEach((longhand) => {
        expect(css).not.toContain(longhand);
      });
    },
  );
});

// https://github.com/oddbird/css-anchor-positioning/issues/506
describe('margin shorthands', () => {
  const shifted = (property: string) => SHIFTED_PROPERTIES[property];

  it.each([
    [
      'margin:1px',
      [
        ['margin-top', '1px'],
        ['margin-right', '1px'],
        ['margin-bottom', '1px'],
        ['margin-left', '1px'],
      ],
    ],
    [
      'margin:1px 2px',
      [
        ['margin-top', '1px'],
        ['margin-right', '2px'],
        ['margin-bottom', '1px'],
        ['margin-left', '2px'],
      ],
    ],
    [
      'margin:1px 2px 3px',
      [
        ['margin-top', '1px'],
        ['margin-right', '2px'],
        ['margin-bottom', '3px'],
        ['margin-left', '2px'],
      ],
    ],
    [
      'margin:1px auto 3px anchor-size(width)',
      [
        ['margin-top', '1px'],
        ['margin-right', 'auto'],
        ['margin-bottom', '3px'],
        ['margin-left', 'anchor-size(width)'],
      ],
    ],
    [
      'margin-block:1px',
      [
        ['margin-block-start', '1px'],
        ['margin-block-end', '1px'],
      ],
    ],
    [
      'margin-block:1px 2px',
      [
        ['margin-block-start', '1px'],
        ['margin-block-end', '2px'],
      ],
    ],
    [
      'margin-inline:1px',
      [
        ['margin-inline-start', '1px'],
        ['margin-inline-end', '1px'],
      ],
    ],
    [
      'margin-inline:calc(1px + 2%) 2px',
      [
        ['margin-inline-start', 'calc(1px + 2%)'],
        ['margin-inline-end', '2px'],
      ],
    ],
  ])('shifts the longhands of %s', (shorthand, longhands) => {
    const css = cascadeCSSForTest(`#t{${shorthand}}`);
    longhands.forEach(([property, value]) => {
      expect(css).toContain(`${shifted(property)}:${value}`);
    });
  });

  it.each([
    ['margin:'],
    ['margin:1px 2px 3px 4px 5px'],
    ['margin-block:'],
    ['margin-block:1px 2px 3px'],
    ['margin-inline:1px 2px 3px'],
  ])('does not shift longhands with invalid list lengths: %s', (shorthand) => {
    const css = cascadeCSSForTest(`#t{${shorthand}}`);
    expect(css).not.toMatch(
      /--margin-(top|right|bottom|left|(block|inline)-(start|end))-/,
    );
  });

  it('does not add native longhands', () => {
    // A `var()` with several values would make each native longhand invalid.
    const css = cascadeCSSForTest('#t{margin:var(--m);margin-block:var(--b)}');
    expect(css).toMatch(/^#t\{margin:var\(--m\);margin-block:var\(--b\);--/);
    expect(css).not.toMatch(/(^|[;{])margin-(top|right|bottom|left|block-)/);
  });

  it.each([
    // css-tree removes the space after `)`.
    ['margin:var(--m) 0', 'var(--m)0', 4],
    ['margin:10px var(--pair)', '10px var(--pair)', 4],
    ['margin:var(--m)', 'var(--m)', 4],
    ['margin-block:var(--b)', 'var(--b)', 2],
    ['margin-inline:calc(var(--i) * 2)', 'calc(var(--i)*2)', 2],
    ['margin:env(--e) 0', 'env(--e)0', 4],
    ['margin:inherit(--m) 0', 'inherit(--m)0', 4],
    // css-tree keeps an `if()` as raw text.
    [
      'margin:if(style(--a: 1): 1px 2px; else: 0) 0',
      'if(style(--a: 1): 1px 2px; else: 0) 0',
      4,
    ],
    ['margin-block:--double(1px) 0', '--double(1px)0', 2],
  ])(
    'gives each shifted longhand the whole value of %s',
    (shorthand, value, count) => {
      // The values of a `var()` cannot be counted before it is substituted.
      const css = cascadeCSSForTest(`#t{${shorthand}}`);
      const property = shorthand.split(':')[0];
      const longhands =
        count === 4
          ? ['margin-top', 'margin-right', 'margin-bottom', 'margin-left']
          : [`${property}-start`, `${property}-end`];
      longhands.forEach((longhand) => {
        expect(css).toContain(`${shifted(longhand)}:${value}`);
      });
    },
  );

  it('keeps the shifted shorthand', () => {
    const css = cascadeCSSForTest('#t{margin:1px}');
    expect(css).toContain(`${shifted('margin')}:1px`);
  });

  it('keeps an author longhand after the shorthand in effect', () => {
    const css = cascadeCSSForTest('#t{margin:1px;margin-top:2px}');
    expect(css).toContain(`${shifted('margin-top')}:1px`);
    expect(css.indexOf(`${shifted('margin-top')}:1px`)).toBeLessThan(
      css.indexOf(`${shifted('margin-top')}:2px`),
    );
  });

  it('keeps a shorthand after an author longhand in effect', () => {
    const css = cascadeCSSForTest('#t{margin-top:2px;margin:1px}');
    expect(css.indexOf(`${shifted('margin-top')}:2px`)).toBeLessThan(
      css.indexOf(`${shifted('margin-top')}:1px`),
    );
  });

  it('keeps `!important`', () => {
    const css = cascadeCSSForTest('#t{margin-block:1px!important}');
    expect(css).toContain(`${shifted('margin-block-start')}:1px!important`);
    expect(css).toContain(`${shifted('margin-block-end')}:1px!important`);
  });

  it('gives the same result when run again', () => {
    const firstRun = cascadeCSSForTest(
      '#t{margin:1px 2px!important;margin-inline:3px 4px;margin-top:5px}',
    );
    expect(cascadeCSSForTest(firstRun)).toBe(firstRun);
  });
});
