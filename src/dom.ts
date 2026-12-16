import { type Platform, platform, type VirtualElement } from '@floating-ui/dom';
import { nanoid } from 'nanoid/non-secure';

import { SHIFTED_PROPERTIES } from './cascade.js';
import { type AnchorPositioningRoot } from './polyfill.js';
import { getRootStyleContainer } from './utils.js';

/**
 * Representation of a CSS selector that allows getting the element part and
 * pseudo-element part.
 */
export interface Selector {
  selector: string;
  elementPart: string;
  pseudoElementPart?: string;
}

/**
 * Used instead of an HTMLElement as a handle for pseudo-elements.
 */
export interface PseudoElement extends VirtualElement {
  fakePseudoElement: HTMLElement;
  computedStyle: CSSStyleDeclaration;
  removeFakePseudoElement(): void;
}

/**
 * Possible values for `anchor-scope`
 * (in addition to any valid dashed identifier)
 */
export const AnchorScopeValue = {
  All: 'all',
  None: 'none',
} as const;
export type AnchorScopeValue =
  (typeof AnchorScopeValue)[keyof typeof AnchorScopeValue];

/**
 * An element that can generate a CSS box, so it can be an anchor or a target.
 */
export type BoxElement = HTMLElement | SVGSVGElement | MathMLElement;

/**
 * Checks whether an element can generate a CSS box. The browser does not expose
 * boxes, so this approximates the spec: HTML elements, outer `<svg>` elements
 * and MathML elements generate boxes. Elements inside an `<svg>` do not, so an
 * `<svg>` with an SVG parent (such as a `<foreignObject>`) is rejected. So is a
 * MathML element in a `<math>` element with an SVG parent, as in Chrome.
 * Chrome also rejects an HTML element inside a `<foreignObject>` as an anchor,
 * but this function accepts every HTML element.
 * https://drafts.csswg.org/css-anchor-position-1/#anchor-name
 */
export function isBoxElement(el: Element): el is BoxElement {
  if (el instanceof HTMLElement) {
    return true;
  }
  if (el instanceof SVGSVGElement) {
    return !(el.parentElement instanceof SVGElement);
  }
  // `MathMLElement` is not defined in older browsers or in jsdom.
  if (typeof MathMLElement === 'undefined' || !(el instanceof MathMLElement)) {
    return false;
  }
  // Find the parent of the outermost MathML element.
  let parent = el.parentElement;
  while (parent instanceof MathMLElement) {
    parent = parent.parentElement;
  }
  return !(parent instanceof SVGElement);
}

/**
 * Gets the computed value of a CSS property for an element or pseudo-element.
 *
 * Note: properties that are not natively supported are read from the custom
 * property they were shifted into. `registerShiftedProperties` makes those
 * custom properties non-inherited (via `CSS.registerProperty` where supported,
 * or a universal `initial` reset on older engines), so this mirrors the
 * (non-inherited) behavior of the properties they stand in for.
 */
export function getCSSPropertyValue(el: Element | PseudoElement, prop: string) {
  prop = SHIFTED_PROPERTIES[prop] ?? prop;
  const computedStyle =
    'fakePseudoElement' in el ? el.computedStyle : getComputedStyle(el);
  return computedStyle.getPropertyValue(prop).trim();
}

/**
 * Checks whether a given element or pseudo-element has the given property
 * value.
 */
export function hasStyle(
  element: Element | PseudoElement,
  cssProperty: string,
  value: string,
) {
  return getCSSPropertyValue(element, cssProperty) === value;
}

/**
 * Creates a DOM element to use in place of a pseudo-element.
 */
function createFakePseudoElement(
  element: HTMLElement,
  { selector, pseudoElementPart }: Selector,
) {
  // Floating UI needs `Element.getBoundingClientRect` to calculate the position
  // for the anchored element, since there isn't a way to get it for
  // pseudo-elements; we create a temporary "fake pseudo-element" that we use as
  // reference.
  const computedStyle = getComputedStyle(element, pseudoElementPart);
  const fakePseudoElement = document.createElement('div');
  const sheet = document.createElement('style');

  fakePseudoElement.id = `fake-pseudo-element-${nanoid()}`;

  // Copy styles from pseudo-element to the "fake pseudo-element", `.cssText`
  // does not work on Firefox.
  for (const property of Array.from(computedStyle)) {
    const value = computedStyle.getPropertyValue(property);
    fakePseudoElement.style.setProperty(property, value);
  }

  // For the `content` property, since normal elements don't have it,
  // we add the content to a pseudo-element of the "fake pseudo-element".
  sheet.textContent += `#${fakePseudoElement.id}${pseudoElementPart} { content: ${computedStyle.content}; }`;
  // Hide the pseudo-element while the "fake pseudo-element" is visible.
  sheet.textContent += `${selector} { display: none !important; }`;

  // Append the sheet to the element's own root, not `document.head`: a
  // `<style>` in `document.head` does not apply inside a shadow root, so the
  // `content` rule (which sizes the fake pseudo-element) and the `display: none`
  // rule (which hides the real pseudo-element) would both be ignored when
  // `element` lives in a shadow tree. The fake pseudo-element is inserted into
  // `element` below, so it shares this same root. A detached element has no
  // container — and no layout to measure — so there is nothing to append to.
  getRootStyleContainer(element)?.append(sheet);

  const insertionPoint =
    pseudoElementPart === '::before' ? 'afterbegin' : 'beforeend';
  element.insertAdjacentElement(insertionPoint, fakePseudoElement);
  return { fakePseudoElement, sheet, computedStyle };
}

/**
 * Finds the first scrollable parent of the given element
 * (or the element itself if the element is scrollable).
 */
function findFirstScrollingElement(element: HTMLElement) {
  let currentElement: HTMLElement | null = element;

  while (currentElement) {
    if (hasStyle(currentElement, 'overflow', 'scroll')) {
      return currentElement;
    }

    currentElement = currentElement.parentElement;
  }

  return currentElement;
}

/**
 * Gets the scroll position of the first scrollable parent
 * (or the scroll position of the element itself, if it is scrollable).
 */
function getContainerScrollPosition(element: HTMLElement) {
  let containerScrollPosition: {
    scrollTop: number;
    scrollLeft: number;
  } | null = findFirstScrollingElement(element);

  // Avoid doubled scroll
  if (containerScrollPosition === document.documentElement) {
    containerScrollPosition = null;
  }

  return containerScrollPosition ?? { scrollTop: 0, scrollLeft: 0 };
}

/**
 * Like `document.querySelectorAll`, but if the selector has a pseudo-element it
 * will return a wrapper for the rest of the polyfill to use.
 */
export function getElementsBySelector(
  selector: Selector,
  options: { roots: AnchorPositioningRoot[] },
) {
  const { elementPart, pseudoElementPart } = selector;
  const result: (BoxElement | PseudoElement)[] = [];
  const isBefore = pseudoElementPart === '::before';
  const isAfter = pseudoElementPart === '::after';

  // Currently we only support `::before` and `::after` pseudo-elements.
  if (pseudoElementPart && !(isBefore || isAfter)) return result;

  // Only elements that generate a box can be anchors.
  const elements = querySelectorAllRoots(options.roots, elementPart).filter(
    isBoxElement,
  );

  if (!pseudoElementPart) {
    result.push(...elements);
    return result;
  }

  // `<svg>` and MathML elements do not generate `::before` or `::after`.
  for (const element of elements.filter((el) => el instanceof HTMLElement)) {
    const { fakePseudoElement, sheet, computedStyle } = createFakePseudoElement(
      element,
      selector,
    );

    const boundingClientRect = fakePseudoElement.getBoundingClientRect();
    const { scrollY: startingScrollY, scrollX: startingScrollX } = globalThis;
    const containerScrollPosition = getContainerScrollPosition(element);

    result.push({
      fakePseudoElement,
      computedStyle,

      removeFakePseudoElement() {
        fakePseudoElement.remove();
        sheet.remove();
      },

      // For https://floating-ui.com/docs/autoupdate#ancestorscroll to work on
      // `VirtualElement`s.
      contextElement: element,

      // https://floating-ui.com/docs/virtual-elements
      getBoundingClientRect() {
        const { scrollY, scrollX } = globalThis;
        const { scrollTop, scrollLeft } = containerScrollPosition;

        return DOMRect.fromRect({
          y:
            boundingClientRect.y +
            (startingScrollY - scrollY) +
            (containerScrollPosition.scrollTop - scrollTop),
          x:
            boundingClientRect.x +
            (startingScrollX - scrollX) +
            (containerScrollPosition.scrollLeft - scrollLeft),

          width: boundingClientRect.width,
          height: boundingClientRect.height,
        });
      },
    });
  }

  return result;
}

/**
 * Checks whether the given element has the given anchor name, based on the
 * element's computed style. `registerShiftedProperties` makes our
 * `--anchor-name` custom property non-inherited (see
 * `registerShiftedProperties`), so this reflects only a value set directly on
 * the element, matching native `anchor-name`.
 */
export function hasAnchorName(
  el: PseudoElement | BoxElement,
  anchorName: string | null,
) {
  const computedAnchorName = getCSSPropertyValue(el, 'anchor-name');
  if (!anchorName) {
    return !computedAnchorName;
  }
  return computedAnchorName
    .split(',')
    .map((name) => name.trim())
    .includes(anchorName);
}

/**
 * Checks whether the given element serves as a scope for the given anchor.
 * `registerShiftedProperties` makes our `--anchor-scope` custom property
 * non-inherited, so this reflects only a value set directly on the element,
 * matching native `anchor-scope`.
 */
export function hasAnchorScope(
  el: PseudoElement | Element,
  anchorName: string,
) {
  const computedAnchorScope = getCSSPropertyValue(el, 'anchor-scope');
  return (
    computedAnchorScope === anchorName ||
    computedAnchorScope === AnchorScopeValue.All
  );
}

// Copied from PR #512 (`src/validate.ts`), which uses the same rules to
// validate anchors. Whichever of the two PRs merges second keeps one copy here.
// https://github.com/oddbird/css-anchor-positioning/pull/512

let topLayerPseudoClasses: string | undefined;

/**
 * The top-layer pseudo-classes that this browser supports, as one selector
 * list. Older browsers throw on pseudo-classes they do not support.
 */
function getTopLayerPseudoClasses() {
  topLayerPseudoClasses ??= [':modal', ':fullscreen']
    .filter((pseudoClass) => {
      try {
        document.documentElement.matches(pseudoClass);
        return true;
      } catch {
        return false;
      }
    })
    .join(',');
  return topLayerPseudoClasses;
}

/**
 * Whether `el` is an element in the top layer when it renders. A popover
 * renders only while it is open, and then it is in the top layer. A dialog is
 * in the top layer only while it is modal, so it counts by its current state.
 * A browser without popover support (and without a popover polyfill) renders a
 * `popover` element in the normal flow, so there it does not count.
 * https://drafts.csswg.org/css-position-4/#top-layer
 */
export function isTopLayerElement(el: HTMLElement) {
  if (el.hasAttribute('popover') && 'showPopover' in HTMLElement.prototype) {
    return true;
  }
  const pseudoClasses = getTopLayerPseudoClasses();
  return Boolean(pseudoClasses && el.matches(pseudoClasses));
}

// `will-change` values that make a containing block for all descendants.
const CONTAINING_BLOCK_WILL_CHANGE = new Set([
  'transform',
  'translate',
  'scale',
  'rotate',
  'perspective',
  'filter',
  'backdrop-filter',
  'contain',
  'offset-path',
]);
const CONTAINING_BLOCK_CONTAIN = /paint|layout|strict|content/;

/**
 * Whether an element with the computed style `css` is the containing block
 * for all its absolutely positioned descendants, including fixed ones,
 * whatever its `position` value. Transforms and containment do not apply to
 * inline boxes.
 * https://drafts.csswg.org/css-position-3/#fixed-cb
 */
export function isContainingBlockForAll(css: CSSStyleDeclaration) {
  const isSet = (value: string | undefined) =>
    Boolean(value && value !== 'none');
  const isInline = css.display === 'inline';
  return (
    (!isInline &&
      (isSet(css.transform) ||
        isSet(css.translate) ||
        isSet(css.scale) ||
        isSet(css.rotate) ||
        isSet(css.perspective) ||
        css.transformStyle === 'preserve-3d' ||
        CONTAINING_BLOCK_CONTAIN.test(css.contain))) ||
    isSet(css.filter) ||
    isSet(css.backdropFilter) ||
    isSet(css.offsetPath) ||
    css.willChange
      .split(',')
      .some((value) => CONTAINING_BLOCK_WILL_CHANGE.has(value.trim())) ||
    ['auto', 'hidden'].includes(css.contentVisibility)
  );
}

/**
 * Gets the parent of an element in the flat tree: its assigned slot, its parent
 * element, or the host of its shadow root.
 */
function getFlatTreeParent(el: Element) {
  if (el.assignedSlot) {
    return el.assignedSlot;
  }
  const parent = el.parentNode;
  return parent instanceof ShadowRoot ? parent.host : el.parentElement;
}

/**
 * Gets the offset parent (the containing block) of an element, as Floating
 * UI's `platform.getOffsetParent()` does. For an element that is not an
 * `HTMLElement`, Floating UI returns the nearest positioned ancestor. That
 * ignores `position: fixed`, the top layer, and ancestors that are
 * containing blocks because of `transform`, `filter` or `contain`, so for
 * `<svg>` and MathML elements we walk the ancestors here. This uses the
 * spec's rules, not Floating UI's `isContainingBlock()`, which also ignores
 * `filter` in WebKit. Thus in an older Safari, an HTML target and an `<svg>`
 * target under the same `filter` ancestor can be measured differently.
 */
export function getBoxOffsetParent(el: Element): Element | Window {
  if (el instanceof HTMLElement) {
    // Floating UI's `getOffsetParent()` is synchronous, but typed as possibly
    // async. Keep this function synchronous: the polyfill sets the first
    // position values before `polyfill()` resolves, and extra `await`s here
    // would delay them.
    return platform.getOffsetParent(el) as Element | Window;
  }
  const isFixed = getCSSPropertyValue(el, 'position') === 'fixed';
  let ancestor = getFlatTreeParent(el);
  while (ancestor && ancestor !== el.ownerDocument.documentElement) {
    const css = getComputedStyle(ancestor);
    // An element with `display: contents` generates no box.
    if (
      css.display !== 'contents' &&
      ((!isFixed && css.position !== 'static') || isContainingBlockForAll(css))
    ) {
      return ancestor;
    }
    // Ancestors of a top-layer element do not affect its descendants.
    if (ancestor instanceof HTMLElement && isTopLayerElement(ancestor)) {
      return window;
    }
    ancestor = getFlatTreeParent(ancestor);
  }
  return window;
}

/**
 * Floating UI's `platform`, with an offset parent that is correct for `<svg>`
 * and MathML elements. `getElementRects()` reads `this.getOffsetParent`, so
 * call it as a method of this object.
 */
export const boxPlatform: Platform = {
  ...platform,
  getOffsetParent: getBoxOffsetParent,
  getElementRects(data) {
    const { floating, reference } = data;
    const offsetParent = getBoxOffsetParent(floating);
    // Floating UI looks up the offset parent again, so give it this one.
    const rects = platform.getElementRects.call(
      { ...this, getOffsetParent: () => offsetParent },
      data,
    );
    // Floating UI measures the reference relative to the offset parent only
    // when the offset parent is an `HTMLElement`. A positioned `<math>` element
    // can also be the containing block, so measure relative to its padding
    // box here. Floating UI uses a scale of 1 for such an offset parent too,
    // so divide by its scale here.
    const fixReference =
      offsetParent instanceof Element && !(offsetParent instanceof HTMLElement);
    // For an element that is not an `HTMLElement`, Floating UI reads the size
    // of the floating element from its CSS `width` and `height`, which leave
    // out padding and borders. Use the border box, as for an `HTMLElement`.
    const fixFloating = !(floating instanceof HTMLElement);
    // In other cases return Floating UI's result as it is: an extra `await`
    // would delay the first position values (see `getBoxOffsetParent`).
    if (!fixReference && !fixFloating) {
      return rects;
    }
    return Promise.resolve(rects).then((result) => {
      const next = { ...result };
      if (fixReference) {
        const parentRect = offsetParent.getBoundingClientRect();
        const referenceRect = reference.getBoundingClientRect();
        const parentSize = getBorderBoxSize(offsetParent);
        const scale = (rendered: number, size: number) => {
          const value = rendered / size;
          // 0, NaN or Infinity means that there is no usable scale.
          return value && Number.isFinite(value) ? value : 1;
        };
        const scaleX = scale(parentRect.width, parentSize.width);
        const scaleY = scale(parentRect.height, parentSize.height);
        next.reference = {
          width: referenceRect.width / scaleX,
          height: referenceRect.height / scaleY,
          x:
            (referenceRect.left - parentRect.left) / scaleX -
            offsetParent.clientLeft +
            offsetParent.scrollLeft,
          y:
            (referenceRect.top - parentRect.top) / scaleY -
            offsetParent.clientTop +
            offsetParent.scrollTop,
        };
      }
      if (fixFloating) {
        next.floating = { ...result.floating, ...getBorderBoxSize(floating) };
      }
      return next;
    });
  },
};

/**
 * The width and height of the border box of `el`, without transforms.
 */
export function getBorderBoxSize(el: Element) {
  const css = getComputedStyle(el);
  const px = (value: string) => parseFloat(value) || 0;
  let width = parseFloat(css.width);
  let height = parseFloat(css.height);
  if (Number.isNaN(width) || Number.isNaN(height)) {
    // The computed size is not a length (for example `auto` on an element
    // without a box), so fall back to the rendered size.
    const rect = el.getBoundingClientRect();
    return { width: rect.width, height: rect.height };
  }
  if (css.boxSizing !== 'border-box') {
    width +=
      px(css.paddingLeft) +
      px(css.paddingRight) +
      px(css.borderLeftWidth) +
      px(css.borderRightWidth);
    height +=
      px(css.paddingTop) +
      px(css.paddingBottom) +
      px(css.borderTopWidth) +
      px(css.borderBottomWidth);
  }
  return { width, height };
}

export const getOffsetParent = async (el: Element) => {
  let offsetParent: Element | Window | undefined = getBoxOffsetParent(el);
  if (!(await platform.isElement?.(offsetParent))) {
    offsetParent =
      (await platform.getDocumentElement?.(el)) ||
      window.document.documentElement;
  }
  return offsetParent as Element;
};

/**
 * Checks whether a shadow root's host element matches a `:host` or
 * `:host(<compound-selector>)` selector. The `:host` pseudo-class cannot be
 * matched via `querySelectorAll()` from within the shadow root, so we resolve
 * it manually against the host element.
 */
function hostMatchesSelector(host: Element, selector: string): boolean {
  const trimmed = selector.trim();
  if (trimmed === ':host') {
    return true;
  }
  const match = /^:host\(\s*(.+?)\s*\)$/.exec(trimmed);
  if (match) {
    try {
      return host.matches(match[1]);
    } catch {
      return false;
    }
  }
  return false;
}

export const querySelectorAllRoots = (
  roots: AnchorPositioningRoot[],
  selector: string,
): Element[] => {
  return roots.flatMap((root) => {
    const elements = [...root.querySelectorAll(selector)];
    // `:host` (and `:host(...)`) selectors don't match via `querySelectorAll()`
    // within a shadow root, so resolve them to the shadow root's host element.
    if (root instanceof ShadowRoot) {
      const host = root.host;
      if (hostMatchesSelector(host, selector)) {
        elements.push(host);
      }
    }
    return elements;
  });
};
