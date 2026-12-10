const polyfillMock = vi.hoisted(() => vi.fn<() => Promise<void>>());

vi.mock('../../src/polyfill.js', () => ({ polyfill: polyfillMock }));

describe('automatic polyfill run', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('logs a failed run instead of leaving an unhandled rejection', async () => {
    const error = new Error('polyfill failed');
    polyfillMock.mockRejectedValueOnce(error);
    const consoleError = vi
      .spyOn(console, 'error')
      .mockImplementation(() => null);
    // jsdom has finished loading by now, so importing runs the polyfill at once.
    expect(document.readyState).toBe('complete');

    vi.resetModules();
    await import('../../src/index.js');
    await vi.waitFor(() => expect(consoleError).toHaveBeenCalledWith(error));
  });
});
