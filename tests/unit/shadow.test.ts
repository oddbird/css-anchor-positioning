import { type AnchorPositioningPolyfillOptions } from '../../src/polyfill.js';

const polyfillMock = vi.hoisted(() =>
  vi.fn<(options?: AnchorPositioningPolyfillOptions) => Promise<void>>(() =>
    Promise.resolve(),
  ),
);

vi.mock('../../src/polyfill.js', () => ({ polyfill: polyfillMock }));

// jsdom's `ShadowRoot.prototype` has no own `adoptedStyleSheets` descriptor, so
// there is nothing for the polyfill to patch. Install a minimal accessor that
// behaves like the real one for the purposes of these tests.
const adoptedSheets = new WeakMap<ShadowRoot, CSSStyleSheet[]>();

function installAdoptedStyleSheets() {
  Object.defineProperty(ShadowRoot.prototype, 'adoptedStyleSheets', {
    configurable: true,
    get(this: ShadowRoot) {
      return adoptedSheets.get(this) ?? [];
    },
    set(this: ShadowRoot, sheets: CSSStyleSheet[]) {
      adoptedSheets.set(this, sheets);
    },
  });
}

// Imports the module fresh, so its patched-once state doesn't leak between
// tests.
async function loadShadowModule() {
  vi.resetModules();
  return await import('../../src/shadow.js');
}

// Attaches a connected shadow root and adopts a stylesheet into it, then waits
// for the polyfill run queued by the patched setter.
async function adoptStylesheet() {
  const host = document.createElement('div');
  document.body.append(host);
  const shadowRoot = host.attachShadow({ mode: 'open' });
  shadowRoot.adoptedStyleSheets = [{} as CSSStyleSheet];
  await new Promise<void>((resolve) => queueMicrotask(resolve));
  return shadowRoot;
}

// Custom element names can only be defined once per registry, and the registry
// outlives `vi.resetModules()`, so each call needs its own tag.
let tagCount = 0;

// Adopts a stylesheet into a shadow root whose host is not in the document
// yet, mirroring a custom element that builds its shadow root in its
// constructor. Returns the host, still disconnected.
function adoptStylesheetWhileDisconnected() {
  const tagName = `adopts-early-${(tagCount += 1)}`;
  customElements.define(tagName, class extends HTMLElement {});
  const host = document.createElement(tagName);
  const shadowRoot = host.attachShadow({ mode: 'open' });
  shadowRoot.adoptedStyleSheets = [{} as CSSStyleSheet];
  return { host, shadowRoot };
}

function optionsOfLastRun() {
  return polyfillMock.mock.lastCall?.[0];
}

describe('patchAndPolyfillConstructedStylesheets', () => {
  // Each `loadShadowModule()` re-evaluates the module's patched-once state, so
  // without restoring these, every test would leave another wrapper stacked on
  // the shared globals.
  let originalReplaceSync: typeof CSSStyleSheet.prototype.replaceSync;
  let originalDefine: typeof CustomElementRegistry.prototype.define;

  beforeEach(() => {
    originalReplaceSync = CSSStyleSheet.prototype.replaceSync;
    originalDefine = CustomElementRegistry.prototype.define;
    installAdoptedStyleSheets();
    polyfillMock.mockClear();
  });

  afterEach(() => {
    CSSStyleSheet.prototype.replaceSync = originalReplaceSync;
    CustomElementRegistry.prototype.define = originalDefine;
    delete (ShadowRoot.prototype as Partial<ShadowRoot>).adoptedStyleSheets;
    delete window.ANCHOR_POSITIONING_POLYFILL_OPTIONS;
    document.body.replaceChildren();
  });

  it('runs the polyfill scoped to the shadow root', async () => {
    const { patchAndPolyfillConstructedStylesheets } = await loadShadowModule();
    patchAndPolyfillConstructedStylesheets();

    const shadowRoot = await adoptStylesheet();

    expect(polyfillMock).toHaveBeenCalledTimes(1);
    expect(optionsOfLastRun()).toMatchObject({ roots: [shadowRoot] });
  });

  it('applies global options set before the patch call', async () => {
    window.ANCHOR_POSITIONING_POLYFILL_OPTIONS = {
      positionAreaContainingBlock: false,
    };
    const { patchAndPolyfillConstructedStylesheets } = await loadShadowModule();
    patchAndPolyfillConstructedStylesheets();

    await adoptStylesheet();

    expect(optionsOfLastRun()).toMatchObject({
      positionAreaContainingBlock: false,
    });
  });

  it('applies global options set after the patch call', async () => {
    const { patchAndPolyfillConstructedStylesheets } = await loadShadowModule();
    patchAndPolyfillConstructedStylesheets();
    window.ANCHOR_POSITIONING_POLYFILL_OPTIONS = {
      positionAreaContainingBlock: false,
    };

    await adoptStylesheet();

    expect(optionsOfLastRun()).toMatchObject({
      positionAreaContainingBlock: false,
    });
  });

  it('prefers explicit options over global options', async () => {
    window.ANCHOR_POSITIONING_POLYFILL_OPTIONS = {
      positionAreaContainingBlock: true,
    };
    const { patchAndPolyfillConstructedStylesheets } = await loadShadowModule();
    patchAndPolyfillConstructedStylesheets({
      positionAreaContainingBlock: false,
    });

    await adoptStylesheet();

    expect(optionsOfLastRun()).toMatchObject({
      positionAreaContainingBlock: false,
    });
  });

  it('uses the options from the most recent call', async () => {
    const { patchAndPolyfillConstructedStylesheets } = await loadShadowModule();
    patchAndPolyfillConstructedStylesheets({
      positionAreaContainingBlock: true,
    });
    patchAndPolyfillConstructedStylesheets({
      positionAreaContainingBlock: false,
    });

    await adoptStylesheet();

    // A second call must neither nest another setter wrapper (which would run
    // the polyfill twice) nor keep the first call's options.
    expect(polyfillMock).toHaveBeenCalledTimes(1);
    expect(optionsOfLastRun()).toMatchObject({
      positionAreaContainingBlock: false,
    });
  });

  it('overrides `roots` and `elements` from the given options', async () => {
    // An explicit `elements` list opts out of fetching adopted stylesheets, so
    // it must not carry over into these runs.
    window.ANCHOR_POSITIONING_POLYFILL_OPTIONS = {
      elements: [document.createElement('div')],
      roots: [document],
    };
    const { patchAndPolyfillConstructedStylesheets } = await loadShadowModule();
    patchAndPolyfillConstructedStylesheets();

    const shadowRoot = await adoptStylesheet();

    expect(optionsOfLastRun()).toMatchObject({
      elements: undefined,
      roots: [shadowRoot],
    });
  });

  it('runs the polyfill for a host connected after adopting', async () => {
    const { patchAndPolyfillConstructedStylesheets } = await loadShadowModule();
    patchAndPolyfillConstructedStylesheets();

    const { host, shadowRoot } = adoptStylesheetWhileDisconnected();

    // Nothing to position until the host is in the document.
    expect(polyfillMock).not.toHaveBeenCalled();

    document.body.append(host);
    await vi.waitFor(() => expect(polyfillMock).toHaveBeenCalledTimes(1));

    expect(optionsOfLastRun()).toMatchObject({ roots: [shadowRoot] });
  });

  it('applies options to a host connected after adopting', async () => {
    const { patchAndPolyfillConstructedStylesheets } = await loadShadowModule();
    patchAndPolyfillConstructedStylesheets({
      positionAreaContainingBlock: false,
    });

    const { host } = adoptStylesheetWhileDisconnected();
    document.body.append(host);
    await vi.waitFor(() => expect(polyfillMock).toHaveBeenCalledTimes(1));

    expect(optionsOfLastRun()).toMatchObject({
      positionAreaContainingBlock: false,
    });
  });

  // Connecting a host inside another shadow root is covered by the e2e suite
  // instead: jsdom delivers mutation records across shadow boundaries, so a
  // unit test here passes with or without the fix.

  it('patches `define` on the registry prototype', async () => {
    const { patchAndPolyfillConstructedStylesheets } = await loadShadowModule();
    patchAndPolyfillConstructedStylesheets();

    // Scoped registries inherit `define` from the prototype, so patching there
    // rather than on `customElements` is what makes them work too. jsdom can't
    // construct one (`new CustomElementRegistry()` throws), so assert the
    // mechanism instead of the behavior.
    expect(CustomElementRegistry.prototype.define).not.toBe(originalDefine);
    expect(Object.prototype.hasOwnProperty.call(customElements, 'define')).toBe(
      false,
    );
  });

  it('logs a failed run instead of leaving an unhandled rejection', async () => {
    const error = new Error('polyfill failed');
    polyfillMock.mockRejectedValueOnce(error);
    const consoleError = vi
      .spyOn(console, 'error')
      .mockImplementation(() => null);
    try {
      const { patchAndPolyfillConstructedStylesheets } =
        await loadShadowModule();
      patchAndPolyfillConstructedStylesheets();

      await adoptStylesheet();

      await vi.waitFor(() => expect(consoleError).toHaveBeenCalledWith(error));
    } finally {
      consoleError.mockRestore();
    }
  });

  it.each(['ShadowRoot', 'CSSStyleSheet'])(
    'does not throw when there is no global `%s`',
    async (name) => {
      const { patchAndPolyfillConstructedStylesheets } =
        await loadShadowModule();
      const descriptor = Object.getOwnPropertyDescriptor(globalThis, name)!;
      try {
        Reflect.deleteProperty(globalThis, name);

        expect(() => patchAndPolyfillConstructedStylesheets()).not.toThrow();
      } finally {
        Object.defineProperty(globalThis, name, descriptor);
      }
    },
  );

  it('does not run the polyfill when no stylesheets are adopted', async () => {
    const { patchAndPolyfillConstructedStylesheets } = await loadShadowModule();
    patchAndPolyfillConstructedStylesheets();

    const host = document.createElement('div');
    document.body.append(host);
    host.attachShadow({ mode: 'open' }).adoptedStyleSheets = [];
    await new Promise<void>((resolve) => queueMicrotask(resolve));

    expect(polyfillMock).not.toHaveBeenCalled();
  });
});
