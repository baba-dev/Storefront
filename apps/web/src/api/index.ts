import { liveApi } from './live';
import type { Api } from './types';

export * from './types';
export { liveApi, setUnauthorizedHandler } from './live';

/** The demo service is code-split: it is only downloaded after an explicit "Explore demo" action. */
export async function loadDemoApi(): Promise<Api> {
  const mod = await import('./demo/service');
  return mod.demoApi;
}
export async function loadDemoControls() {
  const mod = await import('./demo/service');
  return mod.demoControls;
}
export { DEMO_FLAG_KEY } from './demo/flag';
