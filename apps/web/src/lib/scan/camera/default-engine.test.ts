import { beforeEach, describe, expect, it, vi } from 'vitest';

const warm = vi.fn(async () => undefined);
const native = vi.fn();
vi.mock('./zxing-engine', () => ({ warmZxing: warm, createZxingEngine: vi.fn() }));
vi.mock('./native-engine', () => ({ createNativeEngine: native }));

beforeEach(() => { warm.mockClear(); native.mockReset(); });

describe('warmCameraEngine', () => {
  it('initialises the wasm fallback (not just its chunk) when there is no native detector', async () => {
    native.mockResolvedValue(null);
    const { warmCameraEngine } = await import('./default-engine');
    warmCameraEngine();
    await vi.waitFor(() => expect(warm).toHaveBeenCalledTimes(1));
  });
  it('does nothing when the browser has a native detector', async () => {
    native.mockResolvedValue({ detect: vi.fn(), dispose: vi.fn() });
    const { warmCameraEngine } = await import('./default-engine');
    warmCameraEngine();
    await new Promise((r) => setTimeout(r, 20));
    expect(warm).not.toHaveBeenCalled();
  });
});
