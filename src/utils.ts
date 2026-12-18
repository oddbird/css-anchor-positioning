import { type Strategy } from '@floating-ui/dom';
import type {
  CssNode,
  Declaration,
  FunctionNode,
  Identifier,
  List,
  Selector as CssTreeSelector,
  SelectorList,
  SyntaxParseError,
  Value,
} from 'css-tree';
import generate from 'css-tree/generator';
import parse from 'css-tree/parser';
import { clone } from 'css-tree/utils';
import { nanoid } from 'nanoid/non-secure';

import { getCSSPropertyValue, type Selector } from './dom.js';
import type { AnchorPositioningRoot } from './polyfill.js';

export const INSTANCE_UUID = nanoid();

/** Singleton to hold CSS parse errors in case polyfill fails.
 *
 * Not included in the store in parse.ts, as it has a different lifecycle.
 */
export const cssParseErrors = new Set() as Set<
  Pick<SyntaxParseError, 'formattedMessage'>
>;

export interface DeclarationWithValue extends Declaration {
  value: Value;
}

export function isAnchorFunction(node: CssNode | null): node is FunctionNode {
  return Boolean(node && node.type === 'Function' && node.name === 'anchor');
}
/**
 * @param cssText
 * @param captureErrors `true` only on the initial parse of CSS before the
 * polyfill changes it
 */
export function getAST(cssText: string, captureErrors = false) {
  return parse(cssText, {
    parseAtrulePrelude: false,
    parseCustomProperty: true,
    onParseError: (err, fallbackNode) => {
      if (!captureErrors) return;
      // css-tree builds `formattedMessage` with `padStart` (Chrome 57) when it
      // creates the error. In older browsers that throws a `TypeError`, and
      // css-tree passes the `TypeError` here in place of its own error.
      cssParseErrors.add(
        typeof err.formattedMessage === 'string'
          ? err
          : {
              formattedMessage: `Parse error near: ${generate(fallbackNode)}`,
            },
      );
    },
  });
}

export function generateCSS(ast: CssNode) {
  return generate(ast, {
    // Default `safe` adds extra (potentially breaking) spaces for compatibility
    // with old browsers.
    mode: 'spec',
  });
}

export function isDeclaration(node: CssNode): node is DeclarationWithValue {
  return node.type === 'Declaration';
}

export function getDeclarationValue(node: DeclarationWithValue) {
  return (node.value.children.first as Identifier).name;
}

export interface StyleData {
  el?: HTMLElement;
  css: string;
  url?: URL;
  // Whether `url` has a different origin than the page. Set only for `<link>`
  // elements that `allowCrossOriginLinks` opts in.
  crossOrigin?: boolean;
  changed?: boolean;
  // The constructed stylesheet this data came from, when the styles were
  // adopted via `adoptedStyleSheets` rather than a `<style>`/`<link>` element.
  sheet?: CSSStyleSheet;
  // For a `<style>` the polyfill generates: the container to add it to when
  // it is written to the DOM.
  container?: StyleContainer;
}

// The node a polyfill-generated `<style>` is appended to, so its rules apply
// within one tree. See `getRootStyleContainer`.
export type StyleContainer = ShadowRoot | HTMLHeadElement;

/**
 * Styles the polyfill generates itself, rather than author styles it rewrites,
 * keyed by the container each block of rules is inserted into.
 *
 * A `<style>` only applies within its own tree, so rules are grouped by the
 * tree holding the elements they match, and each tree gets only its own rules.
 * Those trees are not always the roots being polyfilled: a `position-area` in a
 * `:host` rule targets the shadow host, which sits in the *outer* tree.
 */
export type GeneratedStyles = Map<StyleContainer, string>;

// Reference to the native `CSSStyleSheet.prototype.replaceSync` so that the
// polyfill can write transformed CSS back into a constructed stylesheet without
// re-triggering the patched version (which would re-capture the text). In
// environments without support for constructed stylesheets, fallback to a
// no-op. This allows E2E tests to run, and is only called when a constructed
// stylesheet is being transformed, indicating the presence of CSSStyleSheet
// support.
export const originalReplaceSync: (text: string) => void =
  typeof CSSStyleSheet !== 'undefined' && CSSStyleSheet.prototype.replaceSync
    ? CSSStyleSheet.prototype.replaceSync
    : // eslint-disable-next-line @typescript-eslint/no-empty-function
      () => {};

// Maps a constructed stylesheet to the original (untransformed) CSS text that
// was passed to `replaceSync`, so the polyfill can re-parse the source styles.
export const adoptedSheetText = new WeakMap<CSSStyleSheet, string>();

/**
 * Records the original CSS text passed to a constructed stylesheet's
 * `replaceSync`, so it can later be re-parsed by the polyfill.
 */
export function captureAdoptedStylesheetText(
  sheet: CSSStyleSheet,
  text: string,
) {
  adoptedSheetText.set(sheet, text);
}

/**
 * Serializes the current rules of a constructed stylesheet. Used as a fallback
 * when the original `replaceSync` text was not captured (e.g. the sheet was
 * populated before the polyfill patched `replaceSync`).
 */
export function getAdoptedStylesheetText(sheet: CSSStyleSheet) {
  const captured = adoptedSheetText.get(sheet);
  if (captured !== undefined) {
    return captured;
  }
  return Array.from(sheet.cssRules)
    .map((rule) => rule.cssText)
    .join('\n');
}

// Constructed stylesheets the polyfill created as private, per-root copies of a
// user's (possibly shared) adopted stylesheet. These are safe to mutate in
// place; the user's original sheet is never modified.
const polyfillOwnedSheets = new WeakSet<CSSStyleSheet>();

/**
 * Writes transformed CSS for a constructed stylesheet, bypassing the patched
 * `replaceSync` so the original source text remains captured.
 *
 * A single constructed stylesheet can be adopted by multiple roots ("construct
 * once, adopt everywhere"). The polyfill rewrites a sheet's `anchor()` functions
 * to custom properties that each adopting host defines locally, so it must not
 * mutate the user's source sheet: a separate run for another root would rewrite
 * it again and leave earlier hosts pointing at custom properties that no longer
 * exist.
 *
 * Instead we create one polyfill-owned copy holding the transformed CSS and swap
 * it into every `roots` entry that currently adopts the original, leaving the
 * original pristine for roots transformed in other (later) runs. A sheet we
 * already own is rewritten in place. Returns the sheet that was written so
 * callers can keep tracking it.
 */
export function writeAdoptedStylesheet(
  sheet: CSSStyleSheet,
  css: string,
  roots?: AnchorPositioningRoot[],
): CSSStyleSheet {
  if (!polyfillOwnedSheets.has(sheet)) {
    const adopters = (roots ?? []).filter(
      (root): root is Document | ShadowRoot =>
        'adoptedStyleSheets' in root &&
        (root as Document | ShadowRoot).adoptedStyleSheets.includes(sheet),
    );
    if (adopters.length) {
      const copy = new CSSStyleSheet({
        media: sheet.media,
        disabled: sheet.disabled,
      });
      originalReplaceSync.call(copy, css);
      polyfillOwnedSheets.add(copy);
      for (const root of adopters) {
        root.adoptedStyleSheets = root.adoptedStyleSheets.map((s) =>
          s === sheet ? copy : s,
        );
      }
      return copy;
    }
  }
  // Either a copy we already own, or we couldn't locate an adopting root — safe
  // to write in place.
  originalReplaceSync.call(sheet, css);
  return sheet;
}

// Logs a rejected polyfill run instead of leaving it as an unhandled rejection.
// Used for runs that nothing awaits: the automatic run in the entry points, and
// the runs that `patchAndPolyfillConstructedStylesheets` queues for each shadow
// root.
export function logRejection(promise: Promise<unknown>) {
  promise.catch((error: unknown) => {
    // eslint-disable-next-line no-console
    console.error(error);
  });
}

// Checks whether a node is a shadow root without assuming that the global
// `ShadowRoot` exists: some environments (e.g. partial DOM shims) provide
// `document` but no `ShadowRoot`, and a bare `instanceof` would throw there.
export function isShadowRoot(node: unknown): node is ShadowRoot {
  return typeof ShadowRoot !== 'undefined' && node instanceof ShadowRoot;
}

// Resolves the node that a polyfill-generated `<style>` should be appended to
// for a given root, so its rules apply within that root. Styles in
// `document.head` do not pierce into a shadow root, so styles for a shadow root
// (or an element inside one) must be appended there instead.
//
// Returns `null` for an element in a detached tree: no stylesheet applies to it
// and it isn't rendered, so there is no container whose rules could reach it.
export function getRootStyleContainer(
  root: AnchorPositioningRoot,
): StyleContainer | null {
  if (isShadowRoot(root)) return root;
  if (root instanceof Document) return root.head;
  const rootNode = root.getRootNode();
  if (isShadowRoot(rootNode)) return rootNode;
  if (rootNode instanceof Document) return rootNode.head;
  return null;
}

export const POSITION_ANCHOR_PROPERTY = `--position-anchor-${INSTANCE_UUID}`;

// The physical sides the polyfill sets as insets, on the wrapper or (in the
// unwrapped path) directly on the target.
export const PA_INSET_SIDES = ['top', 'left', 'right', 'bottom'] as const;
type PaInsetSide = (typeof PA_INSET_SIDES)[number];

// Every property carried through a `--pa-value-*` custom property: the four
// insets plus the two alignments.
const PA_VALUE_PROPS = [
  ...PA_INSET_SIDES,
  'justify-self',
  'align-self',
] as const;
export type PaValueProp = (typeof PA_VALUE_PROPS)[number];

// Names the custom properties the polyfill uses to carry a resolved
// `position-area` value (e.g. `top`, `justify-self`) from the mapping
// stylesheet to the target or wrapper, and the parallel `--pa-wrapper-*`
// namespace for a wrapper's insets (so a shared `auto` selector's target insets
// don't collide). Precomputed into Maps so
// `NON_INHERITED_POSITION_AREA_PROPERTIES` below stays in lockstep with the
// exact set of names read/written at the call sites.
export const paValueProperties: ReadonlyMap<PaValueProp, string> = new Map(
  PA_VALUE_PROPS.map((prop) => [prop, `--pa-value-${prop}-${INSTANCE_UUID}`]),
);
export const paWrapperProperties: ReadonlyMap<PaInsetSide, string> = new Map(
  PA_INSET_SIDES.map((side) => [side, `--pa-wrapper-${side}-${INSTANCE_UUID}`]),
);

// Custom properties the polyfill both sets on and reads from the *same*
// element: the wrapper's insets, the target's insets (in the unwrapped path),
// and the target-child's alignments (`--pa-value-{justify,align}-self`, set on
// the wrapper's child via the `> *` rule in `activeWrapperStyles`). These must
// be registered non-inherited: a value set on one `position-area` target would
// otherwise leak through inheritance onto a descendant that is itself a
// `position-area` target, overriding its `auto`/`normal` fallback. See
// `registerShiftedProperties` in cascade.ts and
// https://github.com/oddbird/css-anchor-positioning/issues/279.
export const NON_INHERITED_POSITION_AREA_PROPERTIES = [
  ...paValueProperties.values(),
  ...paWrapperProperties.values(),
];

export function splitCommaList(list: List<CssNode>) {
  return list.toArray().reduce(
    (acc: Identifier[][], child) => {
      if (child.type === 'Operator' && child.value === ',') {
        acc.push([]);
        return acc;
      }
      if (child.type === 'Identifier') {
        acc[acc.length - 1].push(child);
      }

      return acc;
    },
    [[]],
  );
}

export function getSelectors(rule: SelectorList | undefined) {
  if (!rule) return [];

  return (rule.children as List<CssTreeSelector>)
    .map((selector) => {
      let pseudoElementPart: string | undefined;

      if (selector.children.last?.type === 'PseudoElementSelector') {
        selector = clone(selector) as CssTreeSelector;
        pseudoElementPart = generateCSS(selector.children.last!);
        selector.children.pop();
      }

      const elementPart = generateCSS(selector);

      return {
        selector: elementPart + (pseudoElementPart ?? ''),
        elementPart,
        pseudoElementPart,
      } satisfies Selector;
    })
    .toArray();
}

/**
 * Maps each item to an array and joins the arrays, like
 * `Array.prototype.flatMap`, which needs Chrome 69.
 */
export function flatMap<T, U>(items: T[], callback: (item: T) => U[]): U[] {
  const result: U[] = [];
  for (const item of items) {
    for (const value of callback(item)) {
      result.push(value);
    }
  }
  return result;
}

export function reportParseErrorsOnFailure() {
  if (cssParseErrors.size > 0) {
    // eslint-disable-next-line no-console
    console.group(
      `The CSS anchor positioning polyfill was not applied due to ${
        cssParseErrors.size === 1 ? 'a CSS parse error' : 'CSS parse errors'
      }.`,
    );
    cssParseErrors.forEach((err) => {
      // eslint-disable-next-line no-console
      console.warn(err.formattedMessage);
    });
    // eslint-disable-next-line no-console
    console.groupEnd();
  }
}

export function resetParseErrors() {
  cssParseErrors.clear();
}

export const strategyForElement = (el: HTMLElement): Strategy => {
  const position = getCSSPropertyValue(el, 'position');
  return position === 'fixed' ? 'fixed' : 'absolute';
};
