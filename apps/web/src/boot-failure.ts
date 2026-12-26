/** Plain-DOM fallback for when an entry chunk fails to load (offline, stale deploy): no framework needed. */
export function showLoadFailure(root: HTMLElement | null = document.getElementById('root')): void {
  const host = root ?? document.body;
  host.replaceChildren();
  const box = document.createElement('div');
  box.setAttribute('role', 'alert');
  box.style.cssText = 'font-family:system-ui,sans-serif;max-width:420px;margin:15vh auto;padding:24px;text-align:center';
  const p = document.createElement('p');
  p.textContent = 'Could not load the app. Check your connection and reload.';
  const b = document.createElement('button');
  b.type = 'button';
  b.textContent = 'Reload';
  b.style.cssText = 'min-height:44px;padding:0 24px;font:inherit;cursor:pointer';
  b.addEventListener('click', () => window.location.reload());
  box.append(p, b);
  host.append(box);
}
