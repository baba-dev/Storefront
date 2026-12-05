/** Register-only input policy. A modal or popover owns keyboard input, never the scanner. */
export const registerOverlayOpen = () => Boolean(document.querySelector('[role="dialog"][aria-modal="true"], [role="menu"], .sf-popover'));
export function isRegisterEditable(t: EventTarget | null): boolean {
 return t instanceof HTMLElement && (t.isContentEditable || Boolean(t.closest('input,textarea,select,[contenteditable="true"]')));
}
export function canAcceptRegisterInput(scope: string|null, active: string|null, overlay = registerOverlayOpen()): boolean {
 return !!scope && scope===active && !overlay;
}
/** Device-local favorite IDs only, never price/stock or customer data. */
export function normalizeFavorites(value: unknown): string[] {
 if(!Array.isArray(value))return [];
 return [...new Set(value.filter((x):x is string=>typeof x==='string'&&x.length>0&&x.length<=128))].slice(0,50);
}
export function toggleFavorite(ids: readonly string[], id: string): string[] {
 return normalizeFavorites(ids.includes(id)?ids.filter(x=>x!==id):[id,...ids]);
}
