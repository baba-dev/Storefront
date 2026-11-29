/** Service worker registration with a user-controlled update flow. */
type Listener = (reg: ServiceWorkerRegistration) => void;
let onUpdate: Listener | null = null;
export const onUpdateAvailable = (fn: Listener | null) => { onUpdate = fn; };

export function registerServiceWorker(): void {
  if (!('serviceWorker' in navigator) || !import.meta.env.PROD) return;
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js', { scope: '/' }).then((reg) => {
      const notify = () => { if (reg.waiting && navigator.serviceWorker.controller) onUpdate?.(reg); };
      notify();
      reg.addEventListener('updatefound', () => {
        const nw = reg.installing;
        nw?.addEventListener('statechange', () => { if (nw.state === 'installed') notify(); });
      });
    }).catch(() => undefined);
  });
  // Reload only when an EXISTING controller is replaced by a user-approved update — never on the very first install.
  const hadController = !!navigator.serviceWorker.controller;
  let reloading = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (!hadController || reloading) return; reloading = true; window.location.reload(); });
}
/** Ask the waiting worker to take over. Only called after the user clicks "Reload" so open carts are never disrupted. */
export function applyUpdate(reg: ServiceWorkerRegistration) { reg.waiting?.postMessage({ type: 'SKIP_WAITING' }); }
