import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// registerServiceWorker only runs in production builds.
describe('registerServiceWorker', () => {
  const register = vi.fn(() => Promise.resolve({ addEventListener: vi.fn() }));
  beforeEach(() => {
    vi.resetModules();
    vi.stubEnv('PROD', true);
    register.mockClear();
    Object.defineProperty(navigator, 'serviceWorker', {
      configurable: true,
      value: { register, controller: null, addEventListener: vi.fn() },
    });
  });
  afterEach(() => { vi.unstubAllEnvs(); });

  it('registers immediately when the page has already finished loading', async () => {
    // The entry is loaded through a dynamic import, so the window "load" event may have fired already.
    vi.spyOn(document, 'readyState', 'get').mockReturnValue('complete');
    const { registerServiceWorker } = await import('./register');
    registerServiceWorker();
    expect(register).toHaveBeenCalledWith('/sw.js', { scope: '/' });
  });

  it('waits for the load event while the page is still loading', async () => {
    vi.spyOn(document, 'readyState', 'get').mockReturnValue('loading');
    const add = vi.spyOn(window, 'addEventListener');
    const { registerServiceWorker } = await import('./register');
    registerServiceWorker();
    expect(register).not.toHaveBeenCalled();
    const onLoad = add.mock.calls.find(([type]) => type === 'load')?.[1] as () => void;
    expect(onLoad).toBeTypeOf('function');
    onLoad();
    expect(register).toHaveBeenCalledTimes(1);
  });
});
