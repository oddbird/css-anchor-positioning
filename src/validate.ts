import { platform } from '@floating-ui/dom';

import {
  getCSSPropertyValue,
  getElementsBySelector,
  hasAnchorName,
  hasAnchorScope,
  hasStyle,
  type PseudoElement,
  type Selector,
} from './dom.js';
import { type AnchorPositioningRoot } from './polyfill.js';

// Given a target element's containing block (CB) and an anchor element,
// determines if the anchor element is a descendant of the target CB.
// An additional check is added to see if the target CB is the anchor,
// because `.contains()` will return true: "a node is contained inside itself."
// https://developer.mozilla.org/en-US/docs/Web/API/Node/contains
function isContainingBlockDescendant(
  containingBlock: Element | Window,
  anchor: Element,
): boolean {
  if (!containingBlock || containingBlock === anchor) {
    return false;
  }

  if (isWindow(containingBlock)) {
    return containingBlock.document.contains(anchor);
  } else {
    return containingBlock.contains(anchor);
  }
}

function isWindow(el: Element | Window | undefined): el is Window {
  return Boolean(el && el === (el as Window).window);
}

function isFixedPositioned(el: HTMLElement) {
  return hasStyle(el, 'position', 'fixed');
}

function isAbsolutelyPositioned(el?: HTMLElement | null) {
  return Boolean(
    el && (isFixedPositioned(el) || hasStyle(el, 'position', 'absolute')),
  );
}

function precedes(self: HTMLElement, other: HTMLElement) {
  return self.compareDocumentPosition(other) & Node.DOCUMENT_POSITION_FOLLOWING;
}

/** https://drafts.csswg.org/css-display-4/#formatting-context */
async function getFormattingContext(element: HTMLElement) {
  return await platform.getOffsetParent(element);
}

/**
 * Whether `el` is an element in the top layer when it renders. A popover
 * renders only while it is open, and then it is in the top layer. A dialog is
 * in the top layer only while it is modal, so it counts by its current state.
 * https://drafts.csswg.org/css-position-4/#top-layer
 */
function isTopLayerElement(el: HTMLElement) {
  if (el.hasAttribute('popover')) return true;
  for (const pseudoClass of [':modal', ':fullscreen']) {
    try {
      if (el.matches(pseudoClass)) return true;
    } catch {
      // Older browsers throw on pseudo-classes they do not support.
    }
  }
  return false;
}

/**
 * The nearest inclusive ancestor of `el` that is a top-layer element, or `null`
 * if `el` is not in the top layer.
 */
function getTopLayerRoot(el: HTMLElement) {
  let current: HTMLElement | null = el;
  while (current) {
    if (isTopLayerElement(current)) return current;
    current = current.parentElement;
  }
  return null;
}

/**
 * Returns -1 if `el` is in a lower top layer than `other`, 1 if it is in a
 * higher top layer, and 0 if both are in the same top layer.
 * https://drafts.csswg.org/css-position-4/#in-a-higher-top-layer
 */
function compareTopLayers(el: HTMLElement, other: HTMLElement) {
  const elRoot = getTopLayerRoot(el);
  const otherRoot = getTopLayerRoot(other);
  if (elRoot === otherRoot) return 0;
  if (!elRoot) return -1;
  if (!otherRoot) return 1;
  // The polyfill cannot read the order of the top layer, so it uses DOM order.
  // https://github.com/oddbird/css-anchor-positioning/issues/95
  return precedes(elRoot, otherRoot) ? -1 : 1;
}

const CONTAINING_BLOCK_WILL_CHANGE =
  /transform|translate|scale|rotate|perspective|filter/;
const CONTAINING_BLOCK_CONTAIN = /paint|layout|strict|content/;

/**
 * Whether `el` is the containing block for all its absolutely positioned
 * descendants, including fixed ones, whatever its `position` value.
 * https://drafts.csswg.org/css-position-3/#fixed-cb
 */
function isContainingBlockForAll(el: HTMLElement) {
  const css = getComputedStyle(el);
  const isSet = (value: string | undefined) =>
    Boolean(value && value !== 'none');
  return (
    isSet(css.transform) ||
    isSet(css.translate) ||
    isSet(css.scale) ||
    isSet(css.rotate) ||
    isSet(css.perspective) ||
    isSet(css.filter) ||
    isSet(css.backdropFilter) ||
    CONTAINING_BLOCK_WILL_CHANGE.test(css.willChange) ||
    CONTAINING_BLOCK_CONTAIN.test(css.contain) ||
    ['size', 'inline-size'].includes(css.containerType) ||
    css.contentVisibility === 'auto'
  );
}

/**
 * https://drafts.csswg.org/css-display-4/#containing-block
 *
 * The viewport and the initial containing block are both `window`, because
 * Chromium treats them as the same original containing block when it finds an
 * anchor. https://github.com/oddbird/css-anchor-positioning/issues/322
 */
async function getContainingBlock(element: HTMLElement) {
  const position = getCSSPropertyValue(element, 'position');
  if (!['absolute', 'fixed'].includes(position)) {
    return await getFormattingContext(element);
  }

  if (isTopLayerElement(element)) {
    return window;
  }

  let currentParent = element.parentElement;

  while (currentParent) {
    // An element with `display: contents` makes no box, so it is never a
    // containing block.
    if (
      !hasStyle(currentParent, 'display', 'contents') &&
      (isContainingBlockForAll(currentParent) ||
        (position === 'absolute' &&
          !hasStyle(currentParent, 'position', 'static')))
    ) {
      return currentParent;
    }

    // Ancestors of a top-layer element do not affect its descendants.
    if (isTopLayerElement(currentParent)) {
      return window;
    }

    currentParent = currentParent.parentElement;
  }

  return window;
}

/**
 * Validates that el is a acceptable anchor element for an absolutely positioned
 * element query el
 * https://drafts.csswg.org/css-anchor-position-1/#acceptable-anchor-element
 */
export async function isAcceptableAnchorElement(
  el: HTMLElement,
  anchorName: string | null,
  queryEl: HTMLElement,
  scopeSelector: string | null,
) {
  const elContainingBlock = await getContainingBlock(el);
  const queryElContainingBlock = await getContainingBlock(queryEl);

  // Either el is a descendant of query el’s containing block
  // or query el’s containing block is the initial containing block.
  if (!(
    isContainingBlockDescendant(queryElContainingBlock, el) ||
    isWindow(queryElContainingBlock)
  )) {
    return false;
  }

  // el is laid out strictly before query el. If el is in a lower top layer
  // than query el, it is. If el is in a higher top layer, it is not. If both
  // are in the same top layer, the checks below decide.
  // https://github.com/oddbird/css-anchor-positioning/issues/209
  const topLayerOrder = compareTopLayers(el, queryEl);
  if (topLayerOrder > 0) {
    return false;
  }
  const sameTopLayer = topLayerOrder === 0;

  // If el has the same containing block as query el,
  // then either el is not absolutely positioned,
  // or el precedes query el in the tree order.
  if (
    sameTopLayer &&
    elContainingBlock === queryElContainingBlock &&
    !(!isAbsolutelyPositioned(el) || precedes(el, queryEl))
  ) {
    return false;
  }

  // If el has a different containing block from query el,
  // then the last containing block in el’s containing block chain
  // before reaching query el’s containing block
  // is either not absolutely positioned or precedes query el in the tree order.
  if (sameTopLayer && elContainingBlock !== queryElContainingBlock) {
    let currentCB: Element | Window;
    const anchorCBchain: (typeof currentCB)[] = [];

    currentCB = elContainingBlock;
    while (
      currentCB &&
      currentCB !== queryElContainingBlock &&
      currentCB !== window
    ) {
      anchorCBchain.push(currentCB);
      currentCB = await getContainingBlock(currentCB as HTMLElement);
    }
    const lastInChain = anchorCBchain[anchorCBchain.length - 1];

    if (
      lastInChain instanceof HTMLElement &&
      !(!isAbsolutelyPositioned(lastInChain) || precedes(lastInChain, queryEl))
    ) {
      return false;
    }
  }

  // el is not in the skipped contents of another element.
  {
    let currentParent = el.parentElement;

    while (currentParent) {
      if (hasStyle(currentParent, 'content-visibility', 'hidden')) {
        return false;
      }

      currentParent = currentParent.parentElement;
    }
  }

  // el is in scope for query el, per the effects of anchor-scope on query el or
  // its ancestors.
  if (
    anchorName &&
    scopeSelector &&
    getScope(el, anchorName, scopeSelector) !==
      getScope(queryEl, anchorName, scopeSelector)
  ) {
    return false;
  }

  return true;
}

function getScope(
  element: HTMLElement,
  anchorName: string,
  scopeSelector: string,
) {
  // Unlike the real `anchor-scope`, our `--anchor-scope` custom property
  // inherits. We first check that the element matches the scope selector, so we
  // can be guaranteed that the computed value we read was set explicitly, not
  // inherited. Then we verify that the specified anchor scope is actually the
  // one applied by the CSS cascade.
  while (!(
    element.matches(scopeSelector) && hasAnchorScope(element, anchorName)
  )) {
    if (!element.parentElement) {
      return null;
    }
    element = element.parentElement;
  }
  return element;
}

/**
 * Puts anchor candidates in tree order and removes duplicates. Candidates come
 * grouped by selector, so one element can appear twice, and a later selector
 * can match an earlier element. Candidates in different roots keep the order
 * of their roots, because `compareDocumentPosition` does not give flat tree
 * order across shadow roots.
 * https://github.com/oddbird/css-anchor-positioning/issues/322
 * https://github.com/oddbird/css-anchor-positioning/issues/511
 */
function inTreeOrder(candidates: (HTMLElement | PseudoElement)[]) {
  const groups = new Map<Node, Map<HTMLElement, HTMLElement | PseudoElement>>();
  for (const candidate of candidates) {
    const el =
      'fakePseudoElement' in candidate
        ? candidate.fakePseudoElement
        : candidate;
    const root = el.getRootNode();
    let group = groups.get(root);
    if (!group) {
      group = new Map();
      groups.set(root, group);
    }
    if (!group.has(el)) group.set(el, candidate);
  }
  return [...groups.values()].flatMap((group) =>
    [...group.entries()]
      .sort(([a], [b]) => (precedes(a, b) ? -1 : 1))
      .map(([, candidate]) => candidate),
  );
}

/**
 * Given a target element and CSS selector(s) for potential anchor element(s),
 * returns the first element that passes validation,
 * or `null` if no valid anchor element is found
 * https://drafts.csswg.org/css-anchor-position-1/#target
 */
export async function validatedForPositioning(
  targetEl: HTMLElement | null,
  anchorName: string | null,
  anchorSelectors: Selector[],
  scopeSelectors: Selector[],
  options: { roots: AnchorPositioningRoot[] },
) {
  if (!(
    targetEl instanceof HTMLElement &&
    anchorSelectors.length &&
    isAbsolutelyPositioned(targetEl)
  )) {
    return null;
  }

  const anchorElements = inTreeOrder(
    anchorSelectors
      // Any element that matches a selector that sets the specified
      // `anchor-name` could be a potential match.
      .flatMap((sel) => getElementsBySelector(sel, options))
      // Narrow down the potential match elements to just the ones whose
      // computed `anchor-name` matches the specified one. This accounts for the
      // `anchor-name` value that was actually applied by the CSS cascade.
      .filter((el) => hasAnchorName(el, anchorName)),
  );

  // TODO: handle anchor-scope for pseudo-elements.
  const scopeSelector = scopeSelectors.map((s) => s.selector).join(',') || null;

  for (let index = anchorElements.length - 1; index >= 0; index--) {
    const anchor = anchorElements[index];
    const isPseudoElement = 'fakePseudoElement' in anchor;

    if (
      await isAcceptableAnchorElement(
        isPseudoElement ? anchor.fakePseudoElement : anchor,
        anchorName,
        targetEl,
        scopeSelector,
      )
    ) {
      if (isPseudoElement) anchor.removeFakePseudoElement();

      return anchor;
    }
  }

  return null;
}
