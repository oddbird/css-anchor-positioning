import {
  getCSSPropertyValue,
  getTargetElements,
  isAnchorableElement,
} from '../../src/dom.js';

describe('SVG and MathML elements', () => {
  beforeEach(() => {
    document.body.innerHTML = `
      <div id="html"></div>
      <svg id="outer">
        <circle id="circle" />
        <svg id="nested"></svg>
        <foreignObject>
          <div id="fo-html"></div>
          <svg id="fo-svg"></svg>
          <math id="fo-math"><mi id="fo-mi">x</mi></math>
        </foreignObject>
      </svg>
      <math id="math"><mi id="mi">x</mi></math>
    `;
  });

  afterAll(() => {
    document.body.innerHTML = '';
  });

  const byId = (id: string) => document.getElementById(id)!;

  it('reads computed styles from an SVG element', () => {
    byId('outer').style.setProperty('position', 'absolute');

    expect(getCSSPropertyValue(byId('outer'), 'position')).toBe('absolute');
  });

  it.each(['html', 'outer', 'math', 'mi', 'fo-html'])(
    'accepts #%s as an anchor',
    (id) => {
      expect(isAnchorableElement(byId(id))).toBe(true);
    },
  );

  it.each(['circle', 'nested', 'fo-svg', 'fo-math', 'fo-mi'])(
    'rejects #%s as an anchor',
    (id) => {
      expect(isAnchorableElement(byId(id))).toBe(false);
    },
  );

  it('returns only HTML elements as targets', () => {
    const targets = getTargetElements([document], '[id]');

    expect(targets.map((el) => el.id)).toEqual(['html', 'fo-html']);
  });
});
