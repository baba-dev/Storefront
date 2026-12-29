import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const register = vi.fn();
vi.mock('../pwa/register', () => ({ registerServiceWorker: register }));
const demoLoaded = vi.hoisted(() => vi.fn());
vi.mock('./demo-adapter', async (original) => { demoLoaded(); return original(); });
vi.mock('./demo-catalogues', async (original) => { demoLoaded(); return original(); });

beforeEach(() => { vi.resetModules(); demoLoaded.mockClear(); register.mockClear(); localStorage.clear(); window.scrollTo = vi.fn(); });
afterEach(() => vi.unstubAllGlobals());

describe('shop entry', () => {
  it('mounts without registering the service worker (the shop is online-only in v1)', async () => {
    document.body.innerHTML = '<div id="root"></div>';
    window.history.pushState({}, '', '/shop');
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ error: { code: 'SHOP_DISABLED', message: 'x' } }), { status: 404 })));
    await import('./entry');
    expect(register).not.toHaveBeenCalled();
    expect(document.documentElement.dataset.theme).toBeTruthy();
  });

  it('never loads the demo adapter or a demo catalogue for a live /shop path', async () => {
    document.body.innerHTML = '<div id="root"></div>';
    window.history.pushState({}, '', '/shop/products');
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ error: { code: 'SHOP_DISABLED', message: 'x' } }), { status: 404 })));
    await import('./entry');
    await new Promise((r) => setTimeout(r, 50));
    expect(demoLoaded).not.toHaveBeenCalled();
  });

  it.each(['/shop/demo', '/shop/demo/'])('sends %s to the default outlet', async (path) => {
    document.body.innerHTML = '<div id="root"></div>';
    window.history.pushState({}, '', path);
    const replace = vi.fn();
    vi.stubGlobal('location', { ...window.location, pathname: path, replace });
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('network must not be used'); }));
    await import('./entry');
    await vi.waitFor(() => expect(replace).toHaveBeenCalledWith('/shop/demo/toys'));
  });

  it('shows the demo not-found page for an unknown outlet, using no network and no live client', async () => {
    document.body.innerHTML = '<div id="root"></div>';
    window.history.pushState({}, '', '/shop/demo/nope');
    const fetchSpy = vi.fn(async () => { throw new Error('network must not be used'); });
    vi.stubGlobal('fetch', fetchSpy);
    await import('./entry');
    await vi.waitFor(() => expect(document.querySelector('[aria-label="Demo shop notice"]')).not.toBeNull(), { timeout: 4000 });
    expect(document.body.textContent).toMatch(/DEMO SHOP: orders are not real/);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('opens the named outlet for a demo path', async () => {
    document.body.innerHTML = '<div id="root"></div>';
    window.history.pushState({}, '', '/shop/demo/pharmacy');
    const fetchSpy = vi.fn(async () => { throw new Error('network must not be used'); });
    vi.stubGlobal('fetch', fetchSpy);
    await import('./entry');
    await vi.waitFor(() => expect(document.body.textContent).toMatch(/CareWell Pharmacy \(demo\)/), { timeout: 4000 });
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
