import type { Block, CssNode, ListItem } from 'css-tree';
import { List } from 'css-tree/utils';
import walk from 'css-tree/walker';

import { type AnchorPositioningRoot } from './polyfill.js';
import { ACCEPTED_POSITION_TRY_PROPERTIES, PADDING_PROPS } from './syntax.js';
import {
  generateCSS,
  getAST,
  getRootStyleContainer,
  INSTANCE_UUID,
  isDeclaration,
  NON_INHERITED_POSITION_AREA_PROPERTIES,
  type StyleData,
} from './utils.js';

/**
 * Map of CSS property to CSS custom property that the property's value is
 * shifted into. This is used to subject properties that are not yet natively
 * supported to the CSS cascade so later stages can read computed values. It is
 * also used by the fallback algorithm to find initial, non-computed values.
 */
export const SHIFTED_PROPERTIES: Record<string, string> = [
  ...ACCEPTED_POSITION_TRY_PROPERTIES,
  // Padding props are shifted for use with position-area
  ...PADDING_PROPS,
  'anchor-scope',
  'anchor-name',
].reduce(
  (acc, prop) => {
    acc[prop] = `--${prop}-${INSTANCE_UUID}`;
    return acc;
  },
  {} as Record<string, string>,
);

/**
 * Attribute marking a `<style>` element the polyfill generates itself -- the
 * non-inheritance reset below, and the position-area mapping styles in
 * `transform.ts`. These are polyfill output, not author input, so `fetchCSS`
 * skips them to avoid re-collecting and re-processing them on subsequent runs.
 */
export const POLYFILLED_STYLE_ATTRIBUTE = 'data-generated-by-polyfill';

/**
 * Make the shifted custom properties non-inherited.
 *
 * Every property we shift (insets, margins, sizing, self-alignment,
 * `position-anchor`, `position-area`, `anchor-name`, `anchor-scope`) is
 * non-inherited in CSS, but custom properties inherit by default. Without
 * making them non-inherited, a value set on an ancestor (e.g. `height: 400px`
 * on a scroll container) would be inherited by descendants through the shifted
 * custom property and incorrectly read back as if it were set directly on them
 * -- leaking, for example, into every generated position fallback. See
 * https://github.com/oddbird/css-anchor-positioning/issues/279.
 *
 * The same treatment is applied to the `position-area` inset custom properties
 * (`NON_INHERITED_POSITION_AREA_PROPERTIES`), which the polyfill sets directly
 * on a target (or wrapper); non-inheritance keeps one `position-area` target's
 * inset from leaking onto a descendant that is itself a `position-area` target.
 *
 * Where `CSS.registerProperty` is supported (Safari 16.4+, Firefox 128+), we
 * register the properties with `inherits: false`. This is global to the
 * document (including shadow trees), so it only needs to run once.
 *
 * On older engines we fall back to injecting a universal rule that resets each
 * shifted property to `initial` on every element (and the `::before`/`::after`
 * pseudo-elements we read). For an unregistered custom property, `initial` is
 * the guaranteed-invalid value, so any element that doesn't explicitly set the
 * property reads back as empty instead of inheriting its ancestor's value --
 * emulating non-inheritance. The reset has the lowest possible specificity, so
 * real declarations still win, and it only touches our private custom
 * properties, never the native properties that drive layout. A `<style>` does
 * not pierce shadow boundaries, so the reset is injected once per polyfilled
 * root (`document` and any shadow roots in `roots`). We dedupe against the live
 * DOM (rather than tracking injected roots separately) so this self-heals if a
 * container's contents are later replaced.
 */
let propertiesRegistered = false;
export function registerShiftedProperties(
  roots: AnchorPositioningRoot[] = [document],
) {
  if (typeof CSS === 'undefined') {
    return;
  }
  const customProperties = [
    ...Object.values(SHIFTED_PROPERTIES),
    ...NON_INHERITED_POSITION_AREA_PROPERTIES,
  ];
  if (typeof CSS.registerProperty === 'function') {
    // Registered properties are global to the document (including shadow
    // trees), so this only needs to run once, regardless of roots.
    if (propertiesRegistered) {
      return;
    }
    for (const customProperty of customProperties) {
      try {
        CSS.registerProperty({
          name: customProperty,
          syntax: '*',
          inherits: false,
        });
      } catch {
        // Ignore properties that are already registered (e.g. by an earlier run
        // of the polyfill).
      }
    }
    propertiesRegistered = true;
  } else if (typeof document !== 'undefined') {
    const [firstProperty] = customProperties;
    const resets = customProperties
      .map((customProperty) => `${customProperty}: initial;`)
      .join('\n  ');
    for (const root of roots) {
      const container = getRootStyleContainer(root);
      // A detached root has no container whose styles would reach it.
      if (!container) {
        continue;
      }
      // Inject the reset once per container (a shadow root, or a document head
      // shared by several light-DOM roots). Dedupe against the live DOM: scope
      // the query to our own generated styles via the marker attribute, then
      // confirm it's the reset (not a position-area mapping style, which shares
      // the attribute) by its first declaration.
      const alreadyReset = [
        ...container.querySelectorAll(`style[${POLYFILLED_STYLE_ATTRIBUTE}]`),
      ].some((el) => el.textContent?.includes(`${firstProperty}: initial`));
      if (alreadyReset) {
        continue;
      }
      const style = document.createElement('style');
      style.setAttribute(POLYFILLED_STYLE_ATTRIBUTE, 'true');
      style.textContent = `*,\n::before,\n::after {\n  ${resets}\n}`;
      container.append(style);
    }
  }
}

/**
 * Shift property declarations for properties that are not yet natively
 * supported into custom properties.
 */
function shiftUnsupportedProperties(node: CssNode, block?: Block) {
  if (isDeclaration(node) && SHIFTED_PROPERTIES[node.property] && block) {
    block.children.appendData({
      ...node,
      property: SHIFTED_PROPERTIES[node.property],
    });
    return { updated: true };
  }
  return { updated: false };
}

/**
 * Expand inset-* shorthand properties into their longhand equivalents.
 *
 * The longhands are inserted directly after the shorthand, so that a longhand
 * the author wrote after the shorthand still overrides it. If the longhands
 * already follow the shorthand (e.g. from an earlier run of the polyfill on an
 * inline style it wrote back), nothing is inserted, so repeated runs do not
 * add another copy each time. That check compares only property names and
 * `!important`, not values: the parse step rewrites each `anchor()` to a
 * different `var()` in the shorthand and in each longhand, and the existing
 * longhands override anything inserted before them anyway.
 */
function expandInsetShorthands(
  node: CssNode,
  item: ListItem<CssNode> | undefined,
  list: List<CssNode> | undefined,
) {
  const INSET_SHORTHANDS = ['inset', 'inset-block', 'inset-inline'];
  if (
    !isDeclaration(node) ||
    !item ||
    !list ||
    !INSET_SHORTHANDS.includes(node.property)
  ) {
    return { updated: false };
  }

  const values = node.value.children.toArray();
  let longhands: [string, CssNode | undefined][];
  if (node.property === 'inset') {
    // `inset` shorthand expands to top, right, bottom, left
    // See https://drafts.csswg.org/css-position/#inset-shorthands
    const [top, right, bottom, left] = (() => {
      switch (values.length) {
        case 1:
          return [values[0], values[0], values[0], values[0]];
        case 2:
          return [values[0], values[1], values[0], values[1]];
        case 3:
          return [values[0], values[1], values[2], values[1]];
        case 4:
          return [values[0], values[1], values[2], values[3]];
        default:
          return [];
      }
    })();
    longhands = [
      ['top', top],
      ['right', right],
      ['bottom', bottom],
      ['left', left],
    ];
  } else {
    const [start, end] = (() => {
      switch (values.length) {
        case 1:
          return [values[0], values[0]];
        case 2:
          return [values[0], values[1]];
        default:
          return [];
      }
    })();
    longhands = [
      [`${node.property}-start`, start],
      [`${node.property}-end`, end],
    ];
  }
  const declarations = longhands.flatMap(([property, value]) =>
    value ? [{ property, value }] : [],
  );
  if (!declarations.length) {
    return { updated: false };
  }

  let next = item.next;
  let alreadyExpanded = true;
  for (const { property } of declarations) {
    const existing = next?.data;
    if (
      !next ||
      !existing ||
      !isDeclaration(existing) ||
      existing.property !== property ||
      existing.important !== node.important
    ) {
      alreadyExpanded = false;
      break;
    }
    next = next.next;
  }
  if (alreadyExpanded) {
    return { updated: false };
  }

  // `insertData` needs an item to insert before, so if the shorthand is the
  // last declaration, append the longhands instead.
  const before = item.next;
  for (const { property, value } of declarations) {
    const declaration: CssNode = {
      ...node,
      property,
      value: {
        type: 'Value',
        children: new List<CssNode>().fromArray([value]),
      },
    };
    if (before) {
      list.insertData(declaration, before);
    } else {
      list.appendData(declaration);
    }
  }
  return { updated: true };
}

const SHIFTED_PROPERTY_NAMES = new Set(Object.values(SHIFTED_PROPERTIES));

/**
 * Remove the shifted custom property declarations that an earlier run of the
 * polyfill added, so they can be generated again from the author's
 * declarations without adding another copy each time. This matters for inline
 * styles, which are read back from the `style` attribute that an earlier run
 * wrote. Only the polyfill writes these properties: their names contain
 * `INSTANCE_UUID`. This must be a separate walk before the main one, because
 * the main walk appends new shifted properties that must not be removed.
 */
function removeShiftedProperties(ast: CssNode) {
  let removed = false;
  walk(ast, {
    visit: 'Declaration',
    enter(node, item, list) {
      if (SHIFTED_PROPERTY_NAMES.has(node.property) && item && list) {
        list.remove(item);
        removed = true;
      }
    },
  });
  return removed;
}

/**
 * Update the given style data to enable cascading and inheritance of properties
 * that are not yet natively supported, or are needed in a different format for
 * the polyfill to work as expected.
 */
export function cascadeCSS(
  styleData: StyleData[],
  roots?: AnchorPositioningRoot[],
) {
  registerShiftedProperties(roots);

  for (const styleObj of styleData) {
    const ast = getAST(styleObj.css, true);
    let changed = removeShiftedProperties(ast);
    walk(ast, {
      visit: 'Declaration',
      enter(node, item, list) {
        const block = this.rule?.block;
        const { updated: shorthandUpdated } = block
          ? expandInsetShorthands(node, item, list)
          : { updated: false };
        const { updated } = shiftUnsupportedProperties(node, block);
        if (updated || shorthandUpdated) {
          changed = true;
        }
      },
    });

    if (changed) {
      // Update CSS
      styleObj.css = generateCSS(ast);
      styleObj.changed = true;
    }
  }
  return styleData.some((styleObj) => styleObj.changed === true);
}
