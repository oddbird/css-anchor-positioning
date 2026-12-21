import parse from 'css-tree/parser';
import walk from 'css-tree/walker';
import { nanoid } from 'nanoid/non-secure';

import { POLYFILLED_STYLE_ATTRIBUTE, SHIFTED_PROPERTIES } from './cascade.js';
import { querySelectorAllRoots } from './dom.js';
import {
  type AnchorPositioningRoot,
  type NormalizedAnchorPositioningPolyfillOptions,
} from './polyfill.js';
import {
  generateCSS,
  getAdoptedStylesheetText,
  type StyleData,
} from './utils.js';

const INVALID_MIME_TYPE_ERROR = 'InvalidMimeType';

export function isStyleLink(link: HTMLLinkElement): link is HTMLLinkElement {
  return Boolean(
    (link.type === 'text/css' || link.rel === 'stylesheet') && link.href,
  );
}

function getStylesheetUrl(
  link: HTMLLinkElement,
  allowCrossOriginLinks: NormalizedAnchorPositioningPolyfillOptions['allowCrossOriginLinks'],
): Pick<StyleData, 'url' | 'crossOrigin'> | undefined {
  if (!isStyleLink(link)) {
    return;
  }
  const url = new URL(link.href, document.baseURI);
  if (url.origin === location.origin) {
    return { url };
  }
  // Cross-origin stylesheets are only read if the author opts in, as the fetch
  // needs CORS headers from the other server.
  if (
    allowCrossOriginLinks === true ||
    (typeof allowCrossOriginLinks === 'function' &&
      allowCrossOriginLinks(url, link))
  ) {
    // Without `crossorigin`, the browser loads the `<link>` in `no-cors` mode,
    // where an SRI check always fails, so the browser does not apply it. The
    // polyfill must not apply it either.
    if (link.getAttribute('integrity') && !link.hasAttribute('crossorigin')) {
      // eslint-disable-next-line no-console
      console.warn(
        `Skipping cross-origin stylesheet ${url}: it has an \`integrity\` attribute but no \`crossorigin\` attribute, so the browser does not apply it.`,
      );
      return;
    }
    return { url, crossOrigin: true };
  }
}

const REFERRER_POLICIES = new Set<ReferrerPolicy>([
  'no-referrer',
  'no-referrer-when-downgrade',
  'origin',
  'origin-when-cross-origin',
  'same-origin',
  'strict-origin',
  'strict-origin-when-cross-origin',
  'unsafe-url',
]);

// Build the request for a cross-origin `<link>` so that it matches the request
// the browser made for the `<link>` itself: keep its SRI hash and referrer
// policy, and only send credentials if the `<link>` asks for them.
function getCrossOriginRequestInit(link?: HTMLLinkElement): RequestInit {
  const init: RequestInit = {
    mode: 'cors',
    credentials:
      link?.getAttribute('crossorigin')?.toLowerCase() === 'use-credentials'
        ? 'include'
        : 'same-origin',
  };
  const integrity = link?.getAttribute('integrity');
  if (integrity) {
    init.integrity = integrity;
  }
  const referrerPolicy = link?.getAttribute('referrerpolicy')?.toLowerCase() as
    ReferrerPolicy | undefined;
  if (referrerPolicy && REFERRER_POLICIES.has(referrerPolicy)) {
    init.referrerPolicy = referrerPolicy;
  }
  return init;
}

// The polyfill replaces a `<link>` with a `<style>`, where relative URLs
// resolve against the page and not against the stylesheet. Make the relative
// URLs (in `url()` and `@import`) of a fetched stylesheet absolute.
// Fragment-only URLs (`url(#id)`) refer to the document, so they do not change.
export function resolveRelativeUrls(css: string, baseUrl: URL): string {
  if (!css.includes('url(') && !css.includes('@import')) {
    return css;
  }
  const resolve = (value: string) => {
    if (value.startsWith('#')) {
      return value;
    }
    try {
      return new URL(value, baseUrl).href;
    } catch {
      return value;
    }
  };
  const ast = parse(css, { parseCustomProperty: true });
  walk(ast, (node) => {
    if (node.type === 'Url') {
      node.value = resolve(node.value);
    } else if (
      node.type === 'Atrule' &&
      node.name.toLowerCase() === 'import' &&
      node.prelude?.type === 'AtrulePrelude'
    ) {
      const first = node.prelude.children.first;
      if (first?.type === 'String') {
        first.value = resolve(first.value);
      }
    }
  });
  return generateCSS(ast);
}

async function fetchLinkedStylesheets(
  sources: Partial<StyleData>[],
): Promise<StyleData[]> {
  const results = await Promise.all(
    sources.map(async (data) => {
      if (!data.url) {
        return data as StyleData;
      }
      // TODO: Add MutationObserver to watch for disabled links being enabled
      // https://github.com/oddbird/css-anchor-positioning/issues/246
      if ((data.el as HTMLLinkElement | undefined)?.disabled) {
        // Do not fetch or parse disabled stylesheets
        return null;
      }
      // fetch css and add to array
      try {
        const response = await fetch(
          data.url.toString(),
          data.crossOrigin
            ? getCrossOriginRequestInit(data.el as HTMLLinkElement | undefined)
            : undefined,
        );
        const type = response.headers.get('content-type');
        if (!type?.startsWith('text/css')) {
          const error = new Error(
            `Error loading ${data.url}: expected content-type "text/css", got "${type}".`,
          );
          error.name = INVALID_MIME_TYPE_ERROR;
          throw error;
        }
        const text = await response.text();
        const css = data.crossOrigin
          ? resolveRelativeUrls(text, data.url)
          : text;
        return { ...data, css } as StyleData;
      } catch (error) {
        if (error instanceof Error && error.name === INVALID_MIME_TYPE_ERROR) {
          // eslint-disable-next-line no-console
          console.warn(error);
          return null;
        }
        // A cross-origin fetch fails without CORS headers, or if the SRI check
        // fails. Skip that stylesheet, so one CDN file does not stop the run.
        if (data.crossOrigin) {
          // eslint-disable-next-line no-console
          console.warn(
            `Error loading cross-origin stylesheet ${data.url}; skipping it.`,
            error,
          );
          return null;
        }
        throw error;
      }
    }),
  );
  return results.filter((loaded) => loaded !== null);
}

// Inline styles are collected so that `cascadeCSS` can shift their declarations
// into custom properties, like it does for the rest of the CSS. That has to
// cover every property the polyfill later reads back through
// `getCSSPropertyValue` — insets, margins, sizing, padding, self-alignment,
// `position-area` — and not just the anchor-specific ones: a target can take
// its `position-area` from a stylesheet while setting its margin inline.
// `anchor` is matched on its own as well, for `anchor()`/`anchor-size()` values.
//
// Matching tests the `style` attribute against a single regex rather than
// handing `querySelectorAll` one `[style*="..."]` clause per property. Engines
// do not bucket attribute-substring selectors by attribute presence, so a
// ~50-clause query runs every substring test against every element in the
// document; querying `[style]` and filtering here is an order of magnitude
// faster, and scales with the number of styled elements rather than with the
// size of the document.
//
// Built on first use rather than at module evaluation: `cascade.js` and this
// module are part of an import cycle, so `SHIFTED_PROPERTIES` is not
// necessarily initialized yet when this module is evaluated.
let inlineAnchorStylesRegex: RegExp | undefined;
/**
 * Checks if the given element has inline styles used by the polyfill, including
 * margin, inset, sizing, padding, self-alignment, `position-area`, and anchor
 * properties.
 *
 * @param el The element to check.
 * @returns True if the element has inline styles used by the polyfill.
 */
export function hasInlineAnchorStyles(el: HTMLElement) {
  if (!inlineAnchorStylesRegex) {
    // While there is overlap in the terms (`margin` and `margin-block-start`),
    // reducing the list to only the shortest distinct terms doesn't
    // significantly improve performance.
    const terms = ['anchor', ...Object.keys(SHIFTED_PROPERTIES)];
    // Match at a declaration boundary, so a term appearing in a *value* does
    // not count: `float: left` and `line-height: 1.5` are not styles we read.
    inlineAnchorStylesRegex = new RegExp(
      `(?:^|;)\\s*(?:${terms.join('|')})`,
      'i',
    );
  }
  return inlineAnchorStylesRegex.test(el.getAttribute('style') ?? '');
}
// Searches for all elements with inline style attributes that contain
// declarations used by the polyfill. For each element found, adds a new
// 'data-has-inline-styles' attribute with a random UUID value, and then formats
// the styles in the same manner as CSS from style tags.
function fetchInlineStyles(elements?: HTMLElement[]) {
  const elementsWithInlineAnchorStyles: HTMLElement[] = (
    elements ?? Array.from(document.querySelectorAll<HTMLElement>('[style]'))
  ).filter((el) => el instanceof HTMLElement && hasInlineAnchorStyles(el));
  const inlineStyles: Partial<StyleData>[] = [];

  elementsWithInlineAnchorStyles.forEach((el) => {
    const dataAttribute = 'data-has-inline-styles';
    // Reuse an existing id rather than minting a new one each run: a
    // concurrent run (e.g. another shadow root being polyfilled) may already
    // be relying on this element's id in an anchor selector, and re-stamping
    // it would invalidate that selector.
    const selector = el.getAttribute(dataAttribute) ?? nanoid(12);
    el.setAttribute(dataAttribute, selector);
    const styles = el.getAttribute('style');
    const css = `[${dataAttribute}="${selector}"] { ${styles} }`;
    inlineStyles.push({ el, css });
  });

  return inlineStyles;
}

// Collects constructed stylesheets that have been adopted (via
// `adoptedStyleSheets`) on any of the given roots. The source text captured
// when the stylesheet was constructed (or its serialized rules as a fallback)
// is used so the styles can be re-parsed and transformed by the polyfill.
function fetchAdoptedStyleSheets(roots: AnchorPositioningRoot[]) {
  const adoptedStyles: Partial<StyleData>[] = [];
  const seen = new Set<CSSStyleSheet>();
  for (const root of roots) {
    const sheets = (root as Document | ShadowRoot).adoptedStyleSheets;
    if (!sheets) {
      continue;
    }
    for (const sheet of sheets) {
      if (seen.has(sheet)) {
        continue;
      }
      seen.add(sheet);
      adoptedStyles.push({
        css: getAdoptedStylesheetText(sheet),
        sheet,
      });
    }
  }
  return adoptedStyles;
}

export async function fetchCSS(
  options: NormalizedAnchorPositioningPolyfillOptions,
): Promise<StyleData[]> {
  const targetElements: HTMLElement[] =
    options.elements ?? querySelectorAllRoots(options.roots, 'link, style');
  const sources: Partial<StyleData>[] = [];

  targetElements
    .filter((el) => el instanceof HTMLElement)
    // Skip `<style>` elements the polyfill generated itself (the
    // non-inheritance reset and the position-area mapping styles), so we don't
    // re-collect and re-process our own output on subsequent runs.
    .filter((el) => !el.hasAttribute(POLYFILLED_STYLE_ATTRIBUTE))
    .forEach((el) => {
      if (el.tagName.toLowerCase() === 'link') {
        const stylesheet = getStylesheetUrl(
          el as HTMLLinkElement,
          options.allowCrossOriginLinks,
        );
        if (stylesheet) {
          sources.push({ el, ...stylesheet });
        }
      }
      if (el.tagName.toLowerCase() === 'style') {
        sources.push({ el, css: el.innerHTML });
      }
    });

  const elementsForInlines = options.excludeInlineStyles
    ? (options.elements ?? [])
    : undefined;

  const inlines = fetchInlineStyles(elementsForInlines);

  // Collect constructed stylesheets adopted on the polyfill roots. Skipped when
  // an explicit `elements` list is provided, as that opts into element-only
  // polyfilling.
  const adopted = options.elements
    ? []
    : fetchAdoptedStyleSheets(options.roots);

  return await fetchLinkedStylesheets([...sources, ...inlines, ...adopted]);
}
