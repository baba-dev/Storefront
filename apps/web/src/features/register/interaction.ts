/** Register-only input policy. A modal or popover owns keyboard input, never the scanner. */
export const registerOverlayOpen = () => Boolean(document.querySelector('[role="dialog"][aria-modal="true"], [role="menu"], .sf-popover'));
/** A confirmation (or any second modal) is stacked over another dialog: the lower dialog's scan handler must stay quiet. */
export const nestedDialogOpen = () => document.querySelectorAll('[role="dialog"][aria-modal="true"]').length > 1;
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

/** Ordered, device-local preferences; moving an unknown or boundary ID is a no-op. */
export function moveFavorite(ids:readonly string[],id:string,direction:-1|1):string[]{
 const next=normalizeFavorites(ids);const from=next.indexOf(id),to=from+direction;
 if(from<0||to<0||to>=next.length)return next;
 const other=next[to]!;next[to]=id;next[from]=other;return next;
}
export function orderedFavorites<T extends {variantId:string}>(items:readonly T[],ids:readonly string[]):T[]{
 const map=new Map(items.map(item=>[item.variantId,item]));
 return normalizeFavorites(ids).flatMap(id=>{const item=map.get(id);return item?[item]:[];});
}
