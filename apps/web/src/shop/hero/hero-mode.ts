export type HeroEnvironment = { reducedMotion: boolean; saveData: boolean; deviceMemory?: number; cores?: number };

/** Whether to animate the hero. Browsers that hide device details count as capable; the scene itself still refuses software rendering. */
export function heroMode(env: HeroEnvironment): 'still' | 'webgl' {
  if (env.reducedMotion || env.saveData) return 'still';
  if ((env.deviceMemory ?? 8) <= 2 || (env.cores ?? 8) <= 2) return 'still';
  return 'webgl';
}
