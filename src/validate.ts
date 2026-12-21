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
import { WRAPPER_ELEMENT } from './position-area.js';
import { flatMap, isShadowRoot } from './utils.js';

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

let topLayerPseudoClasses: string | undefined;

/**
 * The top-layer pseudo-classes that this browser supports, as one selector
 * list. Older browsers throw on pseudo-classes they do not support. This tests
 * `matches()`, the call that `isTopLayerElement()` makes, and not
 * `CSS.supports('selector(...)')`, which needs Chrome 83 and Firefox 69.
 * `:fullscreen` works from Chrome 71 and Firefox 64.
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

let nativePopover: boolean | undefined;

/**
 * Whether this browser supports popovers natively. A popover polyfill adds
 * `showPopover()` and patches `matches()`, but it cannot patch the CSS parser
 * behind `CSS.supports()`.
 */
function hasNativePopover() {
  nativePopover ??=
    typeof CSS !== 'undefined' &&
    typeof CSS.supports === 'function' &&
    CSS.supports('selector(:popover-open)');
  return nativePopover;
}

/**
 * Whether `el` is an element in the top layer when it renders. A popover
 * renders only while it is open, and then it is in the top layer. A dialog is
 * in the top layer only while it is modal, so it counts by its current state.
 * A browser without native popover support renders a `popover` element in the
 * normal flow, so there it does not count. A popover polyfill only gives the
 * element `position: fixed`, so a polyfilled popover does not count either.
 * https://drafts.csswg.org/css-position-4/#top-layer
 */
function isTopLayerElement(el: HTMLElement) {
  if (el.hasAttribute('popover') && hasNativePopover()) {
    return true;
  }
  const pseudoClasses = getTopLayerPseudoClasses();
  return Boolean(pseudoClasses && el.matches(pseudoClasses));
}

/**
 * The parent of `el`, or the host of its shadow root.
 */
function getComposedParent(el: HTMLElement) {
  if (el.parentElement) return el.parentElement;
  const root = el.getRootNode();
  return isShadowRoot(root) && root.host instanceof HTMLElement
    ? root.host
    : null;
}

/**
 * The nearest inclusive ancestor of `el` that is a top-layer element, or `null`
 * if `el` is not in the top layer. The search crosses shadow roots.
 */
function getTopLayerRoot(el: HTMLElement) {
  let current: HTMLElement | null = el;
  while (current) {
    if (isTopLayerElement(current)) return current;
    current = getComposedParent(current);
  }
  return null;
}

/**
 * Returns -1 if `elRoot` is a lower top layer than `otherRoot`, 1 if it is a
 * higher top layer, and 0 if both are the same top layer. A `null` root means
 * that the element is not in the top layer.
 * https://drafts.csswg.org/css-position-4/#in-a-higher-top-layer
 */
function compareTopLayers(
  elRoot: HTMLElement | null,
  otherRoot: HTMLElement | null,
) {
  if (elRoot === otherRoot) return 0;
  if (!elRoot) return -1;
  if (!otherRoot) return 1;
  // A nested top-layer element opens after the one around it.
  if (elRoot.contains(otherRoot)) return -1;
  if (otherRoot.contains(elRoot)) return 1;
  // The polyfill cannot read the order of the top layer. A page usually opens
  // the top layer that holds the anchor first, so el counts as lower.
  // https://github.com/oddbird/css-anchor-positioning/issues/95
  return -1;
}

// `will-change` values that make a containing block for all descendants.
// Filters make a containing block also on an inline box. The other values do
// not apply to inline boxes.
const CONTAINING_BLOCK_WILL_CHANGE_INLINE = new Set([
  'filter',
  'backdrop-filter',
]);
const CONTAINING_BLOCK_WILL_CHANGE = new Set([
  ...CONTAINING_BLOCK_WILL_CHANGE_INLINE,
  'transform',
  'translate',
  'scale',
  'rotate',
  'perspective',
  'contain',
  'offset-path',
]);
const CONTAINING_BLOCK_CONTAIN = /paint|layout|strict|content/;

/**
 * Whether an element with the computed style `css` is the containing block
 * for all its absolutely positioned descendants, including fixed ones,
 * whatever its `position` value. On an inline box, only filters count. This
 * follows the spec, Chrome and Firefox. Safari before 26 does not count
 * filters on an inline box (https://bugs.webkit.org/show_bug.cgi?id=265377),
 * and no Safari counts `will-change: filter` or `backdrop-filter` there
 * (https://bugs.webkit.org/show_bug.cgi?id=225035). In those cases, the
 * polyfill picks a different containing block than Safari.
 * https://drafts.csswg.org/css-position-3/#fixed-cb
 */
function isContainingBlockForAll(css: CSSStyleDeclaration) {
  const isSet = (value: string | undefined) =>
    Boolean(value && value !== 'none');
  const isInline = css.display === 'inline';
  const willChange = isInline
    ? CONTAINING_BLOCK_WILL_CHANGE_INLINE
    : CONTAINING_BLOCK_WILL_CHANGE;
  if (
    isSet(css.filter) ||
    isSet(css.backdropFilter) ||
    css.willChange.split(',').some((value) => willChange.has(value.trim()))
  ) {
    return true;
  }
  if (isInline) return false;
  return (
    isSet(css.transform) ||
    isSet(css.translate) ||
    isSet(css.scale) ||
    isSet(css.rotate) ||
    isSet(css.perspective) ||
    css.transformStyle === 'preserve-3d' ||
    CONTAINING_BLOCK_CONTAIN.test(css.contain) ||
    isSet(css.offsetPath) ||
    ['auto', 'hidden'].includes(css.contentVisibility)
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
    const css = getComputedStyle(currentParent);
    // An element with `display: contents` makes no box, so it is never a
    // containing block.
    if (
      // The polyfill's `position-area` wrapper is not in the native box tree.
      currentParent.tagName !== WRAPPER_ELEMENT &&
      css.display !== 'contents' &&
      ((position === 'absolute' && css.position !== 'static') ||
        isContainingBlockForAll(css))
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

interface QueryElementData {
  containingBlock: Element | Window;
  topLayerRoot: HTMLElement | null;
}

async function getQueryElementData(
  queryEl: HTMLElement,
): Promise<QueryElementData> {
  return {
    containingBlock: await getContainingBlock(queryEl),
    topLayerRoot: getTopLayerRoot(queryEl),
  };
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
  // The data for query el, if the caller already has it.
  queryElData?: QueryElementData,
) {
  const { containingBlock: queryElContainingBlock, topLayerRoot } =
    queryElData ?? (await getQueryElementData(queryEl));
  const elContainingBlock = await getContainingBlock(el);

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
  const topLayerOrder = compareTopLayers(getTopLayerRoot(el), topLayerRoot);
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
 * can match an earlier element. Candidates in different roots are not sorted
 * against each other, because `compareDocumentPosition` does not give flat
 * tree order across shadow roots. Each root keeps the place where the first of
 * its candidates appears.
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
  return flatMap([...groups.values()], (group) =>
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
    // Any element that matches a selector that sets the specified
    // `anchor-name` could be a potential match.
    flatMap(anchorSelectors, (sel) => getElementsBySelector(sel, options))
      // Narrow down the potential match elements to just the ones whose
      // computed `anchor-name` matches the specified one. This accounts for the
      // `anchor-name` value that was actually applied by the CSS cascade.
      .filter((el) => hasAnchorName(el, anchorName)),
  );

  // TODO: handle anchor-scope for pseudo-elements.
  const scopeSelector = scopeSelectors.map((s) => s.selector).join(',') || null;

  const queryElData = await getQueryElementData(targetEl);

  for (let index = anchorElements.length - 1; index >= 0; index--) {
    const anchor = anchorElements[index];
    const isPseudoElement = 'fakePseudoElement' in anchor;

    if (
      await isAcceptableAnchorElement(
        isPseudoElement ? anchor.fakePseudoElement : anchor,
        anchorName,
        targetEl,
        scopeSelector,
        queryElData,
      )
    ) {
      if (isPseudoElement) anchor.removeFakePseudoElement();

      return anchor;
    }
  }

  return null;
}
