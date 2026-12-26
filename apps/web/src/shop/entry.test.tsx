import { afterEach, describe, expect, it, vi } from 'vitest';

const register = vi.fn();
vi.mock('../pwa/register', () => ({ registerServiceWorker: register }));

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
});
