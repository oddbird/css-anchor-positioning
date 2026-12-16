import { isBoxElement } from '../../src/dom.js';

const SVG_NS = 'http://www.w3.org/2000/svg';
const MATHML_NS = 'http://www.w3.org/1998/Math/MathML';

describe('isBoxElement', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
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
    const svg = document.createElementNS(SVG_NS, 'svg');
    const foreignObject = document.createElementNS(SVG_NS, 'foreignObject');
    const innerSvg = document.createElementNS(SVG_NS, 'svg');
    foreignObject.append(innerSvg);
    svg.append(foreignObject);

    expect(isBoxElement(innerSvg)).toBe(false);
  });

  it('accepts a MathML element', () => {
    class MathMLElement extends Element {}
    vi.stubGlobal('MathMLElement', MathMLElement);
    const math = document.createElementNS(MATHML_NS, 'math');
    Object.setPrototypeOf(math, MathMLElement.prototype);

    expect(isBoxElement(math)).toBe(true);
  });

  it('rejects other elements when `MathMLElement` is not defined', () => {
    vi.stubGlobal('MathMLElement', undefined);
    const math = document.createElementNS(MATHML_NS, 'math');

    expect(isBoxElement(math)).toBe(false);
  });
});
