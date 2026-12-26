import type { DemoProfile, DemoSlug } from './types';

/** One dynamic import per outlet: a visitor only downloads the shop they open. */
const loaders: Partial<Record<DemoSlug, () => Promise<DemoProfile>>> = {
  classic: async () => (await import('./classic')).classicProfile,
  toys: async () => (await import('./toys')).toysProfile,
  grocers: async () => (await import('./grocers')).grocersProfile,
  mall: async () => (await import('./mall')).mallProfile,
  pharmacy: async () => (await import('./pharmacy')).pharmacyProfile,
};

const SLUGS: readonly string[] = ['toys', 'grocers', 'mall', 'pharmacy', 'electronics', 'classic'];
export const isDemoSlug = (s: string): s is DemoSlug => SLUGS.includes(s);

export async function loadDemoProfile(slug: DemoSlug): Promise<DemoProfile> {
  const load = loaders[slug];
  if (!load) throw new Error(`Unknown demo profile: ${slug}`);
  return load();
}
