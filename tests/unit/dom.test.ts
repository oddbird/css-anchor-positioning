import {
  getBorderBoxSize,
  getBoxOffsetParent,
  isBoxElement,
} from '../../src/dom.js';

const SVG_NS = 'http://www.w3.org/2000/svg';
const MATHML_NS = 'http://www.w3.org/1998/Math/MathML';

describe('isBoxElement', () => {
  afterEach(() => {
    document.body.innerHTML = '';
  });

  it('accepts an HTML element', () => {
    expect(isBoxElement(document.createElement('div'))).toBe(true);
  });

  it('accepts an outer `<svg>` element', () => {
    const svg = document.createElementNS(SVG_NS, 'svg');
    document.body.append(svg);

    expect(isBoxElement(svg)).toBe(true);
  });

  it('rejects elements inside an `<svg>`', () => {
    const svg = document.createElementNS(SVG_NS, 'svg');
    const circle = document.createElementNS(SVG_NS, 'circle');
    const innerSvg = document.createElementNS(SVG_NS, 'svg');
    svg.append(circle, innerSvg);

    expect(isBoxElement(circle)).toBe(false);
    expect(isBoxElement(innerSvg)).toBe(false);
  });

  it('rejects an `<svg>` inside a `<foreignObject>`', () => {
    // Chrome accepts it, but the polyfill does not support positioning inside
    // a `<foreignObject>`.
    const svg = document.createElementNS(SVG_NS, 'svg');
    const foreignObject = document.createElementNS(SVG_NS, 'foreignObject');
    const innerSvg = document.createElementNS(SVG_NS, 'svg');
    foreignObject.append(innerSvg);
    svg.append(foreignObject);

    expect(isBoxElement(innerSvg)).toBe(false);
  });

  it('rejects MathML elements', () => {
    const math = document.createElementNS(MATHML_NS, 'math');

    expect(isBoxElement(math)).toBe(false);
  });
});

describe('getBoxOffsetParent', () => {
  afterEach(() => {
    document.body.innerHTML = '';
  });

  function setup(html: string) {
    document.body.innerHTML = html;
    return document.getElementById('target') as Element;
  }

  it('returns the nearest positioned ancestor', () => {
    const target = setup(`
      <div id="cb" style="position: relative">
        <div><svg id="target" style="position: absolute"></svg></div>
      </div>
    `);

    expect(getBoxOffsetParent(target)).toBe(document.getElementById('cb'));
  });

  it('skips an ancestor with `display: contents`', () => {
    const target = setup(`
      <div id="cb" style="position: relative">
        <div style="position: relative; display: contents">
          <svg id="target" style="position: absolute"></svg>
        </div>
      </div>
    `);

    expect(getBoxOffsetParent(target)).toBe(document.getElementById('cb'));
  });

  it('returns the window for a fixed target', () => {
    const target = setup(`
      <div style="position: relative">
        <svg id="target" style="position: fixed"></svg>
      </div>
    `);

    expect(getBoxOffsetParent(target)).toBe(window);
  });

  it('returns a transformed ancestor for a fixed target', () => {
    const target = setup(`
      <div id="cb" style="transform: translateX(0)">
        <div style="position: relative">
          <svg id="target" style="position: fixed"></svg>
        </div>
      </div>
    `);

    expect(getBoxOffsetParent(target)).toBe(document.getElementById('cb'));
  });

  it('counts only filters on an inline ancestor of a fixed target', () => {
    const target = setup(`
      <span id="filter" style="filter: blur(1px)">
        <span style="will-change: transform">
          <svg id="target" style="position: fixed"></svg>
        </span>
      </span>
    `);

    expect(getBoxOffsetParent(target)).toBe(document.getElementById('filter'));
  });

  it('returns the window when there is no containing block', () => {
    const target = setup('<div><svg id="target"></svg></div>');

    expect(getBoxOffsetParent(target)).toBe(window);
  });

  it('crosses a shadow root to the host', () => {
    document.body.innerHTML =
      '<div id="host" style="position: relative"></div>';
    const host = document.getElementById('host') as HTMLElement;
    const root = host.attachShadow({ mode: 'open' });
    root.innerHTML = '<svg style="position: absolute"></svg>';
    const target = root.querySelector('svg') as Element;

    expect(getBoxOffsetParent(target)).toBe(host);
  });

  it('follows a slotted target into the shadow tree', () => {
    document.body.innerHTML =
      '<div id="host"><svg style="position: absolute"></svg></div>';
    const host = document.getElementById('host') as HTMLElement;
    const root = host.attachShadow({ mode: 'open' });
    root.innerHTML = '<div style="position: relative"><slot></slot></div>';
    const target = host.querySelector('svg') as Element;

    expect(getBoxOffsetParent(target)).toBe(root.firstElementChild);
  });

  it('stops at a top-layer ancestor for a fixed target', () => {
    // A popover is in the top layer only with native popover support.
    vi.stubGlobal('CSS', { supports: () => true });
    const target = setup(`
      <div style="transform: translateX(0)">
        <div popover><svg id="target" style="position: fixed"></svg></div>
      </div>
    `);

    try {
      expect(getBoxOffsetParent(target)).toBe(window);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe('getBorderBoxSize', () => {
  afterEach(() => {
    document.body.innerHTML = '';
  });

  it('adds padding and borders to a `content-box` size', () => {
    document.body.innerHTML = `<svg id="el" style="
      box-sizing: content-box; width: 100px; height: 50px;
      padding: 5px 10px; border: 2px solid"></svg>`;

    expect(getBorderBoxSize(document.getElementById('el')!)).toEqual({
      width: 124,
      height: 64,
    });
  });

  it('uses a `border-box` size as it is', () => {
    document.body.innerHTML = `<svg id="el" style="
      box-sizing: border-box; width: 100px; height: 50px;
      padding: 5px 10px; border: 2px solid"></svg>`;

    expect(getBorderBoxSize(document.getElementById('el')!)).toEqual({
      width: 100,
      height: 50,
    });
  });
});
