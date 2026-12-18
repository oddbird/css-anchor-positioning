// Inset properties
export const INSET_PROPS = [
  'left',
  'right',
  'top',
  'bottom',
  'inset-block-start',
  'inset-block-end',
  'inset-inline-start',
  'inset-inline-end',
  'inset-block',
  'inset-inline',
  'inset',
] as const;

export type InsetProperty = (typeof INSET_PROPS)[number];

// Inset shorthands. The cascade step expands them into their longhands.
export const INSET_SHORTHAND_PROPS: readonly string[] = [
  'inset-block',
  'inset-inline',
  'inset',
];

export function isInsetProp(
  property: string | AnchorSide,
): property is InsetProperty {
  return INSET_PROPS.includes(property as InsetProperty);
}

// Margin (and its longhands) resolves percentages — and distributes `auto` —
// against the containing block's width.
export const MARGIN_PROPS = [
  'margin-block-start',
  'margin-block-end',
  'margin-block',
  'margin-inline-start',
  'margin-inline-end',
  'margin-inline',
  'margin-bottom',
  'margin-left',
  'margin-right',
  'margin-top',
  'margin',
] as const;

export type MarginProperty = (typeof MARGIN_PROPS)[number];

// Margin shorthands. The cascade step shifts their longhands into custom
// properties, but does not expand them into native longhands.
export const MARGIN_SHORTHAND_PROPS: readonly string[] = [
  'margin-block',
  'margin-inline',
  'margin',
];

/**
 * The longhands of each inset and margin shorthand, in the order that the
 * shorthand's values set them.
 */
export const SHORTHAND_LONGHANDS: Readonly<
  Partial<Record<string, readonly string[]>>
> = {
  // See https://drafts.csswg.org/css-position/#inset-shorthands
  inset: ['top', 'right', 'bottom', 'left'],
  'inset-block': ['inset-block-start', 'inset-block-end'],
  'inset-inline': ['inset-inline-start', 'inset-inline-end'],
  // See https://drafts.csswg.org/css-box/#margin-shorthand
  margin: ['margin-top', 'margin-right', 'margin-bottom', 'margin-left'],
  'margin-block': ['margin-block-start', 'margin-block-end'],
  'margin-inline': ['margin-inline-start', 'margin-inline-end'],
};

// For each margin longhand, the number of longhands of its shorthand, and its
// position among them. A plain loop builds it, because `Object.fromEntries`
// and `Array.prototype.flatMap` need Chrome 73 and 69, and this code runs when
// the module loads.
export const MARGIN_LONGHAND_POSITIONS: Readonly<
  Partial<Record<string, { count: number; index: number }>>
> = (() => {
  const positions: Partial<Record<string, { count: number; index: number }>> =
    {};
  for (const shorthand of MARGIN_SHORTHAND_PROPS) {
    const longhands = SHORTHAND_LONGHANDS[shorthand] ?? [];
    longhands.forEach((longhand, index) => {
      positions[longhand] = { count: longhands.length, index };
    });
  }
  return positions;
})();

/**
 * Get the value of each longhand from the values of a shorthand with
 * `longhandCount` longhands. A shorthand with four longhands takes 1 to 4
 * values (top, right, bottom, left), and one with two longhands takes 1 or 2
 * values (start, end). Returns an empty array for the wrong number of values.
 */
export function expandShorthandValues<T>(
  values: readonly T[],
  longhandCount: number,
): T[] {
  const [a, b, c, d] = values;
  if (longhandCount === 4) {
    switch (values.length) {
      case 1:
        return [a, a, a, a];
      case 2:
        return [a, b, a, b];
      case 3:
        return [a, b, c, b];
      case 4:
        return [a, b, c, d];
    }
  } else if (longhandCount === 2) {
    switch (values.length) {
      case 1:
        return [a, a];
      case 2:
        return [a, b];
    }
  }
  return [];
}

export function isMarginProp(property: string): property is MarginProperty {
  return MARGIN_PROPS.includes(property as MarginProperty);
}

// Sizing properties resolve a percentage, `stretch`, or `-webkit-fill-available`
// against the containing block's size.
export const SIZING_PROPS = [
  'width',
  'height',
  'min-width',
  'min-height',
  'max-width',
  'max-height',
  'block-size',
  'inline-size',
  'min-block-size',
  'min-inline-size',
  'max-block-size',
  'max-inline-size',
] as const;

export type SizingProperty = (typeof SIZING_PROPS)[number];

export function isSizingProp(property: string): property is SizingProperty {
  return SIZING_PROPS.includes(property as SizingProperty);
}

// Padding (and its longhands) resolves percentages against the containing
// block's width.
export const PADDING_PROPS = [
  'padding',
  'padding-top',
  'padding-right',
  'padding-bottom',
  'padding-left',
  'padding-block',
  'padding-inline',
  'padding-block-start',
  'padding-block-end',
  'padding-inline-start',
  'padding-inline-end',
] as const;

// Self Alignment Properties
export const SELF_ALIGNMENT_PROPS = [
  'justify-self',
  'align-self',
  'place-self',
] as const;

export type SelfAlignmentProperty = (typeof SELF_ALIGNMENT_PROPS)[number];

export function isSelfAlignmentProp(
  property: string,
): property is SelfAlignmentProperty {
  return SELF_ALIGNMENT_PROPS.includes(property as SelfAlignmentProperty);
}

// Accepted position try properties
export const ACCEPTED_POSITION_TRY_PROPERTIES = [
  ...INSET_PROPS,
  ...MARGIN_PROPS,
  ...SIZING_PROPS,
  ...SELF_ALIGNMENT_PROPS,
  'position-anchor',
  'position-area',
] as const;

export type AcceptedPositionTryProperty =
  (typeof ACCEPTED_POSITION_TRY_PROPERTIES)[number];

export function isAcceptedPositionTryProp(
  property: string,
): property is AcceptedPositionTryProperty {
  return ACCEPTED_POSITION_TRY_PROPERTIES.includes(
    property as AcceptedPositionTryProperty,
  );
}

// Accepted anchor-size() properties
export const ACCEPTED_ANCHOR_SIZE_PROPERTIES = [
  ...SIZING_PROPS,
  ...INSET_PROPS,
  ...MARGIN_PROPS,
] as const;

export type AcceptedAnchorSizeProperty =
  (typeof ACCEPTED_ANCHOR_SIZE_PROPERTIES)[number];

export function isAcceptedAnchorSizeProp(
  property: string,
): property is AcceptedAnchorSizeProperty {
  return ACCEPTED_ANCHOR_SIZE_PROPERTIES.includes(
    property as AcceptedAnchorSizeProperty,
  );
}

// Anchor Side properties
export const ANCHOR_SIDES = [
  'top',
  'left',
  'right',
  'bottom',
  'start',
  'end',
  'self-start',
  'self-end',
  'center',
  'inside',
  'outside',
];
export type AnchorSideKeyword = (typeof ANCHOR_SIDES)[number];

export type AnchorSide = AnchorSideKeyword | number;

export function isAnchorSide(property: string): property is AnchorSideKeyword {
  return ANCHOR_SIDES.includes(property as AnchorSideKeyword);
}

// Anchor Size
export const ANCHOR_SIZES = [
  'width',
  'height',
  'block',
  'inline',
  'self-block',
  'self-inline',
] as const;

export type AnchorSize = (typeof ANCHOR_SIZES)[number];

export function isAnchorSize(property: string): property is AnchorSize {
  return ANCHOR_SIZES.includes(property as AnchorSize);
}
