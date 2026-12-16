import { platform, type VirtualElement } from '@floating-ui/dom';
import { nanoid } from 'nanoid/non-secure';

import { SHIFTED_PROPERTIES } from './cascade.js';
import { type AnchorPositioningRoot } from './polyfill.js';
import { getRootStyleContainer, isShadowRoot } from './utils.js';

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
  // Check for the pseudo-element handle, not for `HTMLElement`: an SVG or
  // MathML element is an `Element` with its own computed style.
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
  const result: (Element | PseudoElement)[] = [];
  const isBefore = pseudoElementPart === '::before';
  const isAfter = pseudoElementPart === '::after';

  // Currently we only support `::before` and `::after` pseudo-elements.
  if (pseudoElementPart && !(isBefore || isAfter)) return result;

  const elements = querySelectorAllRoots(options.roots, elementPart).filter(
    isAnchorableElement,
  );

  if (!pseudoElementPart) {
    result.push(...elements);
    return result;
  }

  // Only HTML elements have `::before` and `::after` boxes.
  for (const element of elements.filter(isHTMLElement)) {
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
  el: PseudoElement | Element,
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

export const getOffsetParent = async (el: HTMLElement) => {
  let offsetParent = await platform.getOffsetParent?.(el);
  if (!(await platform.isElement?.(offsetParent))) {
    offsetParent =
      (await platform.getDocumentElement?.(el)) ||
      window.document.documentElement;
  }
  return offsetParent as HTMLElement;
};

/**
 * Checks whether a shadow root's host element matches a `:host` or
 * `:host(<compound-selector>)` selector. The `:host` pseudo-class cannot be
 * matched via `querySelectorAll()` from within the shadow root, so we resolve
 * it manually against the host element.
 */
function hostMatchesSelector(host: HTMLElement, selector: string): boolean {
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
    if (isShadowRoot(root)) {
      const host = root.host as HTMLElement;
      if (hostMatchesSelector(host, selector)) {
        elements.push(host);
      }
    }
    return elements;
  });
};

export function isHTMLElement(el: Element): el is HTMLElement {
  return el instanceof HTMLElement;
}

/**
 * Like `querySelectorAllRoots`, but returns only elements that the polyfill
 * can position. The polyfill positions HTML elements only. An outer `<svg>` or
 * a MathML element can be an anchor, but not a target.
 */
export function getTargetElements(
  roots: AnchorPositioningRoot[],
  selector: string,
) {
  return querySelectorAllRoots(roots, selector).filter(isHTMLElement);
}

/**
 * Checks whether an element can be an anchor. HTML elements, an outer `<svg>`,
 * and MathML elements can be anchors. SVG and MathML elements inside an
 * `<svg>` cannot, as in browsers with native support.
 *
 * Inside a `<foreignObject>`, browsers with native support accept an anchor
 * only for a target inside the same `<foreignObject>`, which is then the
 * containing block. The polyfill does not use a `<foreignObject>` as a
 * containing block. It accepts HTML elements there for any target, and it
 * rejects SVG and MathML elements there, so their targets use the `anchor()`
 * fallback value and not a wrong position.
 */
export function isAnchorableElement(el: Element) {
  return isHTMLElement(el) || !el.closest('svg *');
}
