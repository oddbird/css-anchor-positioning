import type {
  Atrule,
  Block,
  CssNode,
  Declaration,
  Identifier,
  Raw,
  Rule,
  Selector,
  SelectorList,
  Value,
} from 'css-tree';
import { clone, List } from 'css-tree/utils';
import walk from 'css-tree/walker';
import { nanoid } from 'nanoid/non-secure';

import { POLYFILLED_STYLE_ATTRIBUTE } from './cascade.js';
import { getCSSPropertyValue } from './dom.js';
import {
  type AnchorPosition,
  type AnchorPositions,
  isIdentifier,
  type TryBlock,
} from './parse.js';
import {
  isPositionAreaProp,
  type PositionAreaProperty,
} from './position-area.js';
import {
  ACCEPTED_POSITION_TRY_PROPERTIES,
  type AcceptedPositionTryProperty,
  type AnchorSideKeyword,
  expandShorthandValues,
  INSET_SHORTHAND_PROPS,
  isAnchorSide,
  isInsetProp,
  isMarginProp,
  isSelfAlignmentProp,
  isSizingProp,
  MARGIN_LONGHAND_POSITIONS,
  MARGIN_SHORTHAND_PROPS,
} from './syntax.js';
import {
  type DeclarationWithValue,
  generateCSS,
  getAST,
  getRootStyleContainer,
  getSelectors,
  INSTANCE_UUID,
  isAnchorFunction,
  splitCommaList,
  type StyleContainer,
  type StyleData,
} from './utils.js';

interface AtRuleRaw extends Atrule {
  prelude: Raw | null;
}

// `key` is the `@position-try` block uuid
// `value` is the target element selector
type FallbackTargets = Record<string, string[]>;

type Fallbacks = Record<
  // `key` is a reference to a specific `position-try-fallbacks` value, which
  // may be a dashed ident name of a `@position-try` rule, or the selector
  // combined with `try-tactics` and `@position-try` rules.
  string,
  // `value` is a block of `@position-try` declarations
  TryBlock
>;

type PositionAreaPropertyChunks =
  | 'left'
  | 'center'
  | 'right'
  | 'span'
  | 'x'
  | 'start'
  | 'end'
  | 'self'
  | 'all'
  | 'top'
  | 'bottom'
  | 'y'
  | 'block'
  | 'inline';

const POSITION_TRY_ORDERS = [
  'normal',
  'most-width',
  'most-height',
  'most-block-size',
  'most-inline-size',
] as const;

export type PositionTryOrder = (typeof POSITION_TRY_ORDERS)[number];

const POSITION_TRY_TACTICS = [
  'flip-block',
  'flip-inline',
  'flip-start',
] as const;

export type PositionTryOptionsTryTactics =
  (typeof POSITION_TRY_TACTICS)[number];

interface PositionTryDefTactic {
  type: 'try-tactic';
  tactics: PositionTryOptionsTryTactics[];
}
interface PositionTryDefPositionArea {
  type: 'position-area';
  positionArea: PositionAreaProperty;
}
interface PositionTryDefAtRule {
  type: 'at-rule';
  atRule: Identifier['name'];
}
interface PositionTryDefAtRuleWithTactic {
  type: 'at-rule-with-try-tactic';
  tactics: PositionTryOptionsTryTactics[];
  atRule: Identifier['name'];
}

type PositionTryObject =
  | PositionTryDefTactic
  | PositionTryDefPositionArea
  | PositionTryDefAtRule
  | PositionTryDefAtRuleWithTactic;

function isDeclaration(node: CssNode): node is DeclarationWithValue {
  return node.type === 'Declaration';
}

function isPositionTryFallbacksDeclaration(
  node: CssNode,
): node is DeclarationWithValue {
  return (
    node.type === 'Declaration' && node.property === 'position-try-fallbacks'
  );
}

function isPositionTryOrderDeclaration(
  node: CssNode,
): node is DeclarationWithValue {
  return node.type === 'Declaration' && node.property === 'position-try-order';
}

function isPositionTryDeclaration(node: CssNode): node is DeclarationWithValue {
  return node.type === 'Declaration' && node.property === 'position-try';
}

// A fallback id is the fallback's name, `-try-`, and random characters. Each run
// gives a fallback a new id with the same name.
const FALLBACK_ID_SEPARATOR = '-try-';
const FALLBACK_ID_RANDOM_LENGTH = 12;

function getFallbackId(name: string) {
  return `${name}${FALLBACK_ID_SEPARATOR}${nanoid(FALLBACK_ID_RANDOM_LENGTH)}`;
}

/** The name in a fallback id, which stays the same between runs. */
export function getFallbackName(id: string) {
  return id.slice(
    0,
    -(FALLBACK_ID_SEPARATOR.length + FALLBACK_ID_RANDOM_LENGTH),
  );
}

export function isPositionTryAtRule(node: CssNode): node is AtRuleRaw {
  return node.type === 'Atrule' && node.name === 'position-try';
}

function isPositionTryTactic(
  name: string,
): name is PositionTryOptionsTryTactics {
  return POSITION_TRY_TACTICS.includes(name as PositionTryOptionsTryTactics);
}

function isPositionTryOrder(name: string): name is PositionTryOrder {
  return POSITION_TRY_ORDERS.includes(name as PositionTryOrder);
}

export function applyTryTacticsToSelector(
  selector: string,
  tactics: PositionTryOptionsTryTactics[],
) {
  // todo: This currently only uses the styles from the first match. Each
  // element may have different styles and need a separate fallback definition.
  const el: HTMLElement | null = document.querySelector(selector);
  if (el) {
    let rules = getExistingInsetRules(el);
    tactics.forEach((tactic) => {
      rules = applyTryTacticToBlock(rules, tactic);
    });
    return rules;
  }
}
export function applyTryTacticsToAtRule(
  block: TryBlock,
  tactics: PositionTryOptionsTryTactics[],
) {
  let rules = block.declarations;
  tactics.forEach((tactic) => {
    rules = applyTryTacticToBlock(rules, tactic);
  });
  return rules;
}

type InsetRules = Partial<Record<AcceptedPositionTryProperty, string>>;

function getExistingInsetRules(el: HTMLElement) {
  const rules: InsetRules = {};
  ACCEPTED_POSITION_TRY_PROPERTIES.forEach((prop) => {
    // Skip inset and margin shorthands. The cascade step expands or shifts
    // their longhands, so the shifted longhands hold their values. The
    // shorthands come after the longhands in the list, so a fallback rule
    // would write them later, and they would override the longhands. See
    // https://github.com/oddbird/css-anchor-positioning/issues/319 and
    // https://github.com/oddbird/css-anchor-positioning/issues/506.
    if (
      INSET_SHORTHAND_PROPS.includes(prop) ||
      MARGIN_SHORTHAND_PROPS.includes(prop)
    ) {
      return;
    }
    let propVal = getCSSPropertyValue(el, `--${prop}-${INSTANCE_UUID}`);
    const marginPosition = MARGIN_LONGHAND_POSITIONS[prop];
    if (propVal && marginPosition) {
      propVal = getMarginLonghandValue(prop, propVal, marginPosition);
    }
    if (propVal) {
      rules[prop] = propVal;
    }
  });
  return rules;
}

/**
 * Get the value of a margin longhand from the computed value of its shifted
 * custom property. A margin shorthand that contains a `var()` gives each of its
 * shifted longhands the whole shorthand value (see `cascade.ts`), and the
 * computed value has the `var()` substituted. A margin longhand takes a single
 * value, so a value with more than one component is a shorthand value, and the
 * longhand's own value is picked from it. Returns an empty string if the
 * shorthand value has the wrong number of components.
 *
 * A longhand that the author wrote with a `var()` that holds several values
 * (e.g. `margin-top: var(--m)` with `--m: 10px 20px`) is invalid, and the
 * browser ignores it. The shifted value cannot tell it apart from a shorthand
 * value, so a value is picked from it too. This only differs from native
 * behavior for invalid CSS.
 *
 * If css-tree cannot parse the value, the value is returned unchanged.
 */
function getMarginLonghandValue(
  prop: string,
  value: string,
  position: { count: number; index: number },
) {
  const ast = getValueAST(prop, value);
  if (ast.type !== 'Value') {
    return value;
  }
  const values = ast.children.toArray();
  if (values.length <= 1) {
    return value;
  }
  const longhandValue = expandShorthandValues(values, position.count)[
    position.index
  ];
  return longhandValue ? generateCSS(longhandValue) : '';
}

const tryTacticsPropertyMapping: Record<
  PositionTryOptionsTryTactics,
  Partial<Record<AcceptedPositionTryProperty, AcceptedPositionTryProperty>>
> = {
  'flip-block': {
    top: 'bottom',
    bottom: 'top',
    'inset-block-start': 'inset-block-end',
    'inset-block-end': 'inset-block-start',
    'margin-top': 'margin-bottom',
    'margin-bottom': 'margin-top',
    'margin-block-start': 'margin-block-end',
    'margin-block-end': 'margin-block-start',
  },
  'flip-inline': {
    left: 'right',
    right: 'left',
    'inset-inline-start': 'inset-inline-end',
    'inset-inline-end': 'inset-inline-start',
    'margin-left': 'margin-right',
    'margin-right': 'margin-left',
    'margin-inline-start': 'margin-inline-end',
    'margin-inline-end': 'margin-inline-start',
  },
  'flip-start': {
    left: 'top',
    right: 'bottom',
    top: 'left',
    bottom: 'right',
    'inset-block-start': 'inset-block-end',
    'inset-block-end': 'inset-block-start',
    'inset-inline-start': 'inset-inline-end',
    'inset-inline-end': 'inset-inline-start',
    'inset-block': 'inset-inline',
    'inset-inline': 'inset-block',
  },
};

const anchorSideMapping: Record<
  PositionTryOptionsTryTactics,
  Partial<Record<AnchorSideKeyword, AnchorSideKeyword>>
> = {
  'flip-block': {
    top: 'bottom',
    bottom: 'top',
    start: 'end',
    end: 'start',
    'self-end': 'self-start',
    'self-start': 'self-end',
  },
  'flip-inline': {
    left: 'right',
    right: 'left',
    start: 'end',
    end: 'start',
    'self-end': 'self-start',
    'self-start': 'self-end',
  },
  'flip-start': {
    top: 'left',
    left: 'top',
    right: 'bottom',
    bottom: 'right',
  },
};

const PositionAreaPropertyMapping: Record<
  PositionTryOptionsTryTactics,
  Partial<Record<PositionAreaPropertyChunks, PositionAreaPropertyChunks>>
> = {
  'flip-block': {
    top: 'bottom',
    bottom: 'top',
    start: 'end',
    end: 'start',
  },
  'flip-inline': {
    left: 'right',
    right: 'left',
    start: 'end',
    end: 'start',
  },
  'flip-start': {
    // TODO: Requires fuller logic
  },
};

function mapProperty(
  property: AcceptedPositionTryProperty,
  tactic: PositionTryOptionsTryTactics,
) {
  const mapping = tryTacticsPropertyMapping[tactic];
  return mapping[property] || property;
}

function mapAnchorSide(
  side: AnchorSideKeyword,
  tactic: PositionTryOptionsTryTactics,
) {
  const mapping = anchorSideMapping[tactic];
  return mapping[side] || side;
}

function mapPositionArea(
  prop: PositionAreaProperty,
  tactic: PositionTryOptionsTryTactics,
) {
  if (tactic === 'flip-start') {
    // TODO: Handle flip-start
    return prop;
  } else {
    const mapping = PositionAreaPropertyMapping[tactic];
    return prop
      .split('-')
      .map((value) => mapping[value as PositionAreaPropertyChunks] || value)
      .join('-');
  }
}

function mapMargin(
  key: string,
  valueAst: Value,
  tactic: PositionTryOptionsTryTactics,
) {
  // TODO: Handle flip-start
  if (key === 'margin') {
    const [first, second, third, fourth] = valueAst.children.toArray();
    if (tactic === 'flip-block') {
      if (fourth) {
        valueAst.children.fromArray([third, second, first, fourth]);
      } else if (third) {
        valueAst.children.fromArray([third, second, first]);
      } // No change needed for 1 or 2 values
    } else if (tactic === 'flip-inline') {
      if (fourth) {
        valueAst.children.fromArray([first, fourth, third, second]);
      } // No change needed for 1, 2 or 3 values
    }
  } else if (key === 'margin-block') {
    const [first, second] = valueAst.children.toArray();
    if (tactic === 'flip-block') {
      if (second) {
        valueAst.children.fromArray([second, first]);
      }
    }
  } else if (key === 'margin-inline') {
    const [first, second] = valueAst.children.toArray();
    if (tactic === 'flip-inline') {
      if (second) {
        valueAst.children.fromArray([second, first]);
      }
    }
  }
}

// Parses a value into an AST.
const getValueAST = (property: string, val: string) => {
  const ast = getAST(`#id{${property}: ${val};}`) as Block;
  const astDeclaration = (ast.children.first as Rule)?.block.children
    .first as Declaration;
  return astDeclaration.value as Value;
};

let revertKeyword: 'revert' | 'initial' | undefined;

// `revert` needs Chrome 84 and Firefox 67. In older browsers, use `initial`,
// the closest value that they support.
function getRevertKeyword() {
  revertKeyword ??=
    typeof CSS === 'undefined' ||
    typeof CSS.supports !== 'function' ||
    CSS.supports('top', 'revert')
      ? 'revert'
      : 'initial';
  return revertKeyword;
}

export function applyTryTacticToBlock(
  rules: InsetRules,
  tactic: PositionTryOptionsTryTactics,
) {
  const declarations: TryBlock['declarations'] = {};
  Object.entries(rules).forEach(([_key, value]) => {
    const key = _key as AcceptedPositionTryProperty;
    const valueAst = getValueAST(key, value);

    const newKey = mapProperty(key, tactic);

    // If we're changing the property, revert the original if it hasn't been set.
    if (newKey !== key) {
      // Without `revert` support, the browser would drop this declaration and
      // the flipped element would keep both insets. `initial` differs from
      // `revert` only where default browser styles set an inset or margin,
      // for example the margins of `<p>` or the `auto` margins of `<dialog>`.
      declarations[key] ??= getRevertKeyword();
    }

    // todo: This does not support percentage anchor-side values, nor anchor
    // functions that are passed through custom properties.
    walk(valueAst, {
      visit: 'Function',
      enter(node) {
        if (isAnchorFunction(node)) {
          node.children.forEach((item) => {
            if (isIdentifier(item) && isAnchorSide(item.name)) {
              item.name = mapAnchorSide(item.name, tactic);
            }
          });
        }
      },
    });

    if (key === 'position-area') {
      valueAst.children.forEach((id) => {
        if (isIdentifier(id) && isPositionAreaProp(id.name)) {
          id.name = mapPositionArea(id.name, tactic);
        }
      });
    }
    if (key.startsWith('margin')) {
      mapMargin(key, valueAst, tactic);
    }

    declarations[newKey] = generateCSS(valueAst);
  });
  return declarations;
}

function parsePositionTryFallbacks(list: List<CssNode>) {
  const positionOptions = splitCommaList(list);
  const tryObjects: PositionTryObject[] = [];
  positionOptions.forEach((option) => {
    const identifiers: {
      atRules: PositionTryDefAtRuleWithTactic['atRule'][];
      tactics: PositionTryOptionsTryTactics[];
      positionAreas: PositionAreaProperty[];
    } = {
      atRules: [],
      tactics: [],
      positionAreas: [],
    };
    option.forEach((opt) => {
      if (isPositionTryTactic(opt.name)) identifiers.tactics.push(opt.name);
      else if (opt.name.startsWith('--')) identifiers.atRules.push(opt.name);
      else if (isPositionAreaProp(opt.name))
        identifiers.positionAreas.push(opt.name);
    });
    // Position area can not be combined or have multiple
    if (identifiers.positionAreas.length) {
      tryObjects.push({
        positionArea: identifiers.positionAreas[0],
        type: 'position-area',
      });
      // multiple tactics can modify a single at rule
    } else if (identifiers.atRules.length && identifiers.tactics.length) {
      tryObjects.push({
        tactics: identifiers.tactics,
        atRule: identifiers.atRules[0],
        type: 'at-rule-with-try-tactic',
      });
      // A single at rule
    } else if (identifiers.atRules.length) {
      tryObjects.push({
        atRule: identifiers.atRules[0],
        type: 'at-rule',
      });
      // One or multiple combined try tactics
    } else if (identifiers.tactics.length) {
      tryObjects.push({
        tactics: identifiers.tactics,
        type: 'try-tactic',
      });
    }
  });
  return tryObjects;
}

function getPositionTryFallbacksDeclaration(node: Declaration) {
  if (isPositionTryFallbacksDeclaration(node) && node.value.children.first) {
    return parsePositionTryFallbacks(node.value.children);
  }
  return [];
}

export function getPositionTryDeclaration(node: Declaration): {
  order?: PositionTryOrder;
  options?: PositionTryObject[];
} {
  if (isPositionTryDeclaration(node) && node.value.children.first) {
    const declarationNode = clone(node) as DeclarationWithValue;
    let order: PositionTryOrder | undefined;
    // get potential order
    const firstName = (declarationNode.value.children.first as Identifier).name;
    if (firstName && isPositionTryOrder(firstName)) {
      order = firstName;
      declarationNode.value.children.shift();
    }
    const options = parsePositionTryFallbacks(declarationNode.value.children);

    return { order, options };
  }
  return {};
}

function getPositionTryOrderDeclaration(node: Declaration) {
  if (isPositionTryOrderDeclaration(node) && node.value.children.first) {
    return {
      order: (node.value.children.first as Identifier).name as PositionTryOrder,
    };
  }
  return {};
}

export function getPositionFallbackValues(node: Declaration): {
  order?: PositionTryOrder;
  options?: PositionTryObject[];
} {
  const { order, options } = getPositionTryDeclaration(node);
  if (order || options) {
    return { order, options };
  }
  const { order: orderDeclaration } = getPositionTryOrderDeclaration(node);
  const optionsNames = getPositionTryFallbacksDeclaration(node);
  if (orderDeclaration || optionsNames) {
    return { order: orderDeclaration, options: optionsNames };
  }
  return {};
}

// https://drafts.csswg.org/css-anchor-position-1/#accepted-position-try-properties
export function isAcceptedPositionTryProperty(declaration: Declaration) {
  return (
    isInsetProp(declaration.property) ||
    isMarginProp(declaration.property) ||
    isSizingProp(declaration.property) ||
    isSelfAlignmentProp(declaration.property) ||
    ['position-anchor', 'position-area'].includes(declaration.property)
  );
}

export function getPositionTryRules(node: Atrule) {
  if (
    isPositionTryAtRule(node) &&
    node.prelude?.value &&
    node.block?.children
  ) {
    const name = node.prelude.value;
    const declarations = node.block.children.filter(
      (d): d is DeclarationWithValue =>
        isDeclaration(d) && isAcceptedPositionTryProperty(d),
    );
    // A loop, because `Object.fromEntries()` needs Chrome 73.
    const tryDeclarations: TryBlock['declarations'] = {};
    for (const d of declarations) {
      tryDeclarations[d.property as keyof TryBlock['declarations']] =
        generateCSS(d.value);
    }
    const tryBlock: TryBlock = {
      uuid: getFallbackId(name),
      declarations: tryDeclarations,
    };

    return { name, tryBlock };
  }
  return {};
}

const GENERATED_FALLBACK_SELECTOR =
  /^\[data-anchor-polyfill=".*-try-[\w-]{12}"\]$/;

/**
 * Remove the fallback rules that an earlier run of the polyfill added to the
 * top of a stylesheet, so a repeated run does not add another copy. Each run
 * scopes its rules to a new random `data-anchor-polyfill` value, so the rules
 * from earlier runs never match again. Only a rule whose whole selector is a
 * generated `data-anchor-polyfill` value (ending in `-try-` and a 12-character
 * id) is removed, so author rules that use the attribute are kept. An author
 * rule whose whole selector has that exact form is removed too.
 */
function removeGeneratedFallbackRules(ast: CssNode) {
  let removed = false;
  if (ast.type === 'StyleSheet') {
    ast.children.forEach((node, item, list) => {
      if (
        node.type === 'Rule' &&
        GENERATED_FALLBACK_SELECTOR.test(generateCSS(node.prelude))
      ) {
        list.remove(item);
        removed = true;
      }
    });
  }
  return removed;
}

/**
 * Build the selector that scopes a generated fallback rule to the targets that
 * use it. The id can contain the target's selector, which can contain quotes
 * (e.g. `[data-has-inline-styles="..."]`), so it is written as an escaped CSS
 * string.
 */
export function getFallbackSelector(uuid: string) {
  return generateCSS({
    type: 'AttributeSelector',
    name: { type: 'Identifier', name: 'data-anchor-polyfill' },
    matcher: '=',
    value: { type: 'String', value: uuid },
    flags: null,
  });
}

// Marks the generated `<style>` that holds the fallback rules for inline styles
const INLINE_FALLBACK_STYLE_ATTRIBUTE = 'data-anchor-polyfill-inline-fallbacks';

/**
 * Remove the rules from an earlier run in the generated `<style>` for inline
 * styles whose fallback names are in `names`, because this run adds new rules
 * for them. The name in a fallback id stays the same between runs. Rules for
 * other names stay, because they can belong to inline targets that this run
 * does not read (for example with the `elements` option).
 */
function removeReplacedInlineFallbackRules(css: string, names: Set<string>) {
  const ast = getAST(css);
  if (ast.type === 'StyleSheet') {
    ast.children.forEach((node, item, list) => {
      if (node.type !== 'Rule' || node.prelude.type !== 'SelectorList') return;
      const attr = (node.prelude.children.first as Selector | null)?.children
        .first;
      if (
        attr?.type === 'AttributeSelector' &&
        attr.value?.type === 'String' &&
        names.has(attr.value.value.replace(/-try-[\w-]{12}$/, ''))
      ) {
        list.remove(item);
      }
    });
  }
  return generateCSS(ast);
}

// Whether the style data holds an element's inline styles, rather than a
// stylesheet. See `fetchInlineStyles`. This follows the same order of checks as
// `transformCSS`.
function isInlineStyleData(
  data: StyleData,
): data is StyleData & { el: HTMLElement } {
  const { el, sheet } = data;
  return (
    !sheet &&
    el !== undefined &&
    el.tagName.toLowerCase() !== 'style' &&
    !(el instanceof HTMLLinkElement) &&
    el.hasAttribute('data-has-inline-styles')
  );
}

export function parsePositionFallbacks(styleData: StyleData[]) {
  const fallbacks: Fallbacks = {};
  const fallbackTargets: FallbackTargets = {};
  const validPositions: AnchorPositions = {};

  // First, find all uses of `@position-try`
  for (const styleObj of styleData) {
    const ast = getAST(styleObj.css);
    walk(ast, {
      visit: 'Atrule',
      enter(node) {
        // Parse `@position-try` rules
        const { name, tryBlock } = getPositionTryRules(node);
        if (name && tryBlock) {
          // This will override earlier `@position-try` lists with the same
          // name: (e.g. multiple `@position-try --my-fallback {...}` uses with
          // the same `--my-fallback` name)
          fallbacks[name] = tryBlock;
        }
      },
    });
  }

  // A rule cannot be written into an inline style, so the fallback rules for
  // targets with inline `position-try-fallbacks` go into a generated `<style>`
  // for each tree instead. It is added to `styleData`, so that later steps
  // rewrite its `anchor()` functions. `transformCSS` adds it to the DOM, so
  // nothing is left behind if a later step fails. A repeated run reuses the
  // `<style>` from an earlier run, so a new one is not added each time.
  const inlineFallbackStyles = new Map<
    StyleContainer,
    { data: StyleData; added: Set<string>; previousCSS: string }
  >();
  // With `create` false, this does not create the `<style>` for the tree.
  const getInlineFallbackStyles = (el: HTMLElement, create = true) => {
    const container = getRootStyleContainer(el);
    if (!container) return undefined;
    let styles = inlineFallbackStyles.get(container);
    if (!styles && create) {
      let styleEl = container.querySelector<HTMLStyleElement>(
        `style[${INLINE_FALLBACK_STYLE_ATTRIBUTE}]`,
      );
      const previousCSS = styleEl?.textContent ?? '';
      if (!styleEl) {
        styleEl = document.createElement('style');
        styleEl.setAttribute(POLYFILLED_STYLE_ATTRIBUTE, 'true');
        styleEl.setAttribute(INLINE_FALLBACK_STYLE_ATTRIBUTE, 'true');
      }
      styles = {
        data: { el: styleEl, css: '', changed: true, container },
        added: new Set(),
        previousCSS,
      };
      inlineFallbackStyles.set(container, styles);
    }
    return styles;
  };

  // Then, find all `position-try` and related declarations,
  // and add in block contents (scoped to unique data-attrs)
  for (const styleObj of styleData) {
    // The fallback names that have a generated rule in this stylesheet (inline
    // styles use the set of their tree instead). A name that comes up again,
    // for example in an `@media` rule, keeps its fallback, so that every id
    // has a rule.
    const fallbacksAdded = new Set<string>();
    const ast = getAST(styleObj.css);
    let changed = removeGeneratedFallbackRules(ast);
    walk(ast, {
      visit: 'Declaration',
      enter(node) {
        const rule = this.rule?.prelude as SelectorList | undefined;
        const selectors = getSelectors(rule);
        if (!selectors.length) return;

        // Parse `position-try`, `position-try-order`, and
        // `position-try-fallbacks` declarations
        const { order, options } = getPositionFallbackValues(node);
        selectors.forEach(({ selector }) => {
          // Each selector in a comma-separated list gets its own position, so
          // fallbacks generated for one selector don't leak onto another. This
          // matters for try-tactics, whose fallbacks are keyed per selector
          // (`${selector}-${tactics}`); without per-selector scoping, the
          // second target ends up trying the first target's fallbacks. See
          // https://github.com/oddbird/css-anchor-positioning/issues/279.
          const anchorPosition: AnchorPosition = {};
          if (order) {
            anchorPosition.order = order;
          }
          // Track which fallbacks have been added to *this* selector.
          const selectorFallbacksAdded = new Set<string>();
          options?.forEach((tryObject) => {
            const isInline = isInlineStyleData(styleObj);
            // Whether the generated rule for a fallback name is already in
            // this stylesheet (or in the generated `<style>` of the tree, for
            // inline styles)
            const hasRule = (name: string) =>
              (isInline
                ? getInlineFallbackStyles(styleObj.el, false)?.added
                : fallbacksAdded
              )?.has(name) ?? false;
            let name;
            // Apply try fallback
            if (tryObject.type === 'at-rule') {
              name = tryObject.atRule;
            } else if (tryObject.type === 'try-tactic') {
              // get existing styles and adjust based on the specified tactic
              name = `${selector}-${tryObject.tactics.join('-')}`;
              const tacticAppliedRules =
                !hasRule(name) &&
                applyTryTacticsToSelector(selector, tryObject.tactics);
              if (tacticAppliedRules) {
                // add new item to fallbacks store
                fallbacks[name] = {
                  uuid: getFallbackId(name),
                  declarations: tacticAppliedRules,
                };
              }
            } else if (tryObject.type === 'at-rule-with-try-tactic') {
              // get `@position-try` block styles and adjust based on the tactic
              name = `${selector}-${tryObject.atRule}-${tryObject.tactics.join('-')}`;
              const declarations = fallbacks[tryObject.atRule];
              const tacticAppliedRules =
                !hasRule(name) &&
                applyTryTacticsToAtRule(declarations, tryObject.tactics);
              if (tacticAppliedRules) {
                // add new item to fallbacks store
                fallbacks[name] = {
                  uuid: getFallbackId(name),
                  declarations: tacticAppliedRules,
                };
              }
            }

            if (name && fallbacks[name]) {
              const dataAttr = getFallbackSelector(fallbacks[name].uuid);
              // Store mapping of data-attr to target selectors
              fallbackTargets[dataAttr] ??= [];
              fallbackTargets[dataAttr].push(selector);

              // Add the fallback to this selector's position (deduped per
              // selector).
              if (!selectorFallbacksAdded.has(name)) {
                selectorFallbacksAdded.add(name);
                anchorPosition.fallbacks ??= [];
                anchorPosition.fallbacks.push(fallbacks[name]);
              }

              // Inject the generated `@position-try` block once per stylesheet
              // (or once per tree, for inline styles), scoped to a unique
              // data-attr.
              const inlineStyles = isInline
                ? getInlineFallbackStyles(styleObj.el)
                : undefined;
              // An inline target that is not in a document or shadow root has
              // nowhere to put the rule, so it is skipped.
              const added = inlineStyles?.added ?? fallbacksAdded;
              if (!(isInline && !inlineStyles) && !added.has(name)) {
                added.add(name);

                const fallbackRule: Rule = {
                  type: 'Rule',
                  prelude: {
                    type: 'Raw',
                    value: dataAttr,
                  },
                  block: {
                    type: 'Block',
                    children: new List<CssNode>().fromArray(
                      Object.entries(fallbacks[name].declarations).map(
                        ([prop, val]) => ({
                          type: 'Declaration',
                          important: true,
                          property: prop,
                          value: {
                            type: 'Raw',
                            value: val,
                          },
                        }),
                      ),
                    ),
                  },
                };
                if (inlineStyles) {
                  inlineStyles.data.css += generateCSS(fallbackRule);
                } else {
                  this.stylesheet?.children.prependData(fallbackRule);
                  changed = true;
                }
              }
            }
          });
          if (Object.keys(anchorPosition).length > 0) {
            if (validPositions[selector]) {
              if (anchorPosition.order) {
                validPositions[selector].order = anchorPosition.order;
              }
              if (anchorPosition.fallbacks) {
                validPositions[selector].fallbacks ??= [];
                validPositions[selector].fallbacks.push(
                  ...anchorPosition.fallbacks,
                );
              }
              //  = {order: anchorPosition.order, fallbacks: [...[validPositions[selector].fallbacks], ...[anchorPosition.fallbacks]]};
            } else {
              validPositions[selector] = anchorPosition;
            }
          }
        });
      },
    });
    if (changed) {
      // Update CSS
      styleObj.css = generateCSS(ast);
      styleObj.changed = true;
    }
  }
  for (const { data, added, previousCSS } of inlineFallbackStyles.values()) {
    if (previousCSS) {
      data.css =
        removeReplacedInlineFallbackRules(previousCSS, added) + data.css;
    }
    styleData.push(data);
  }
  return { fallbackTargets, validPositions };
}
