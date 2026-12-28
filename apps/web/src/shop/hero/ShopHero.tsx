import { useEffect, useRef, useState } from 'react';
import { Pause, Play } from 'lucide-react';
import { Link } from 'react-router';
import { useFeaturedProducts, useShopConfig } from '../shop-context';
import { heroMode } from './hero-mode';
import type { HeroScene } from './hero-scene';

type DeviceNavigator = Navigator & { deviceMemory?: number; connection?: { saveData?: boolean } };
const matches = (query: string) => window.matchMedia?.(query).matches ?? false;
const isDark = () => document.documentElement.dataset.theme === 'dark';

function canAnimate() {
  const device = navigator as DeviceNavigator;
  return 'WebGL2RenderingContext' in window
    && heroMode({ reducedMotion: matches('(prefers-reduced-motion: reduce)'), saveData: device.connection?.saveData ?? false, deviceMemory: device.deviceMemory, cores: device.hardwareConcurrency }) === 'webgl';
}
/** Runs once the page has settled, so the scene never competes with the words, buttons and products for the first paint. */
function whenIdle(run: () => void): () => void {
  if ('requestIdleCallback' in window) { const id = window.requestIdleCallback(run, { timeout: 2000 }); return () => window.cancelIdleCallback(id); }
  const id = setTimeout(run, 300);
  return () => clearTimeout(id);
}

/** Puts the animated scene over the still picture. `mode` is 'webgl' only while a scene is on screen; every failure leaves 'still'. */
function useHeroScene(paused: boolean) {
  const section = useRef<HTMLElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const scene = useRef<HeroScene | null>(null);
  const visible = useRef(true);
  const wantsMotion = useRef(!paused);
  const [mode, setMode] = useState<'still' | 'webgl'>('still');
  const update = useRef(() => scene.current?.setRunning(wantsMotion.current && visible.current && !document.hidden)).current;

  useEffect(() => { wantsMotion.current = !paused; update(); }, [paused, update]);
  useEffect(() => {
    const root = section.current, host = stage.current;
    if (!root || !host || !canAnimate()) return;
    // A fresh canvas each time: one whose context was released cannot be used again.
    const canvas = document.createElement('canvas');
    canvas.className = 'shop-hero-canvas';
    const listeners = new AbortController();
    const { signal } = listeners;
    let stopped = false;
    const stop = () => {
      if (stopped) return;
      stopped = true;
      cancelIdle(); listeners.abort(); themes.disconnect(); screen?.disconnect();
      scene.current?.destroy(); scene.current = null;
      canvas.remove(); setMode('still');
    };
    const themes = new MutationObserver(() => scene.current?.setDark(isDark()));
    const screen = 'IntersectionObserver' in window ? new IntersectionObserver(([entry]) => { visible.current = entry!.isIntersecting; update(); }) : null;

    const cancelIdle = whenIdle(() => {
      void (async () => {
        const { createHeroScene } = await import('./hero-scene');
        if (stopped) return;
        host.append(canvas);
        const made = await createHeroScene(canvas, { dark: isDark(), compact: matches('(max-width: 799px)'), onLost: stop });
        if (!made) return stop();
        if (stopped) return made.destroy();
        scene.current = made;
        made.setDark(isDark());
        themes.observe(document.documentElement, { attributeFilter: ['data-theme'] });
        screen?.observe(root);
        document.addEventListener('visibilitychange', update, { signal });
        root.addEventListener('pointermove', (e) => {
          if (e.pointerType === 'touch') return;
          const box = root.getBoundingClientRect();
          made.setPointer(((e.clientX - box.left) / box.width) * 2 - 1, ((e.clientY - box.top) / box.height) * 2 - 1);
        }, { signal });
        root.addEventListener('pointerleave', () => made.setPointer(0, 0), { signal });
        window.addEventListener('scroll', () => made.setScroll(Math.min(1, window.scrollY / Math.max(1, root.offsetHeight))), { signal, passive: true });
        window.matchMedia?.('(prefers-reduced-motion: reduce)').addEventListener('change', (e) => { if (e.matches) stop(); }, { signal });
        setMode('webgl');
        update();
      })().catch(stop);
    });
    return stop;
  }, [update]);
  return { section, stage, mode };
}

export function ShopHero() {
  const config = useShopConfig();
  const featured = useFeaturedProducts();
  const [paused, setPaused] = useState(false);
  const { section, stage, mode } = useHeroScene(paused);
  return (
    <section ref={section} className="shop-hero" data-hero={mode} aria-labelledby="shop-hero-h">
      <div className="shop-hero-words">
        <p className="shop-eyebrow">{config.heroTitle ? config.name : 'Welcome to'}</p>
        <h1 id="shop-hero-h">{config.heroTitle || config.name}</h1>
        {config.heroTagline && <p className="shop-hero-text">{config.heroTagline}</p>}
        <div className="shop-hero-actions">
          <Link to="/products" className="shop-btn">Shop all products</Link>
          {(featured.data?.products.length ?? 0) > 0 && <Link to="/products?featured=1" className="shop-btn shop-btn-ghost">See featured</Link>}
        </div>
      </div>
      <div ref={stage} className="shop-hero-stage" aria-hidden="true">
        <img className="shop-hero-still" src="/artwork/shopfront-v1.webp" srcSet="/artwork/shopfront-v1-800.webp 800w, /artwork/shopfront-v1.webp 1200w" sizes="(min-width: 800px) 540px, 90vw" alt="" width={1200} height={800} fetchPriority="high" />
      </div>
      {mode === 'webgl' && (
        <button type="button" className="shop-hero-pause" aria-label={paused ? 'Play animation' : 'Pause animation'} onClick={() => setPaused(!paused)}>
          {paused ? <Play size={18} aria-hidden="true" /> : <Pause size={18} aria-hidden="true" />}
        </button>
      )}
    </section>
  );
}
