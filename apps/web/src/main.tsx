import { showLoadFailure } from './boot-failure';

/**
 * Entry dispatcher. The shop is a separate lazy entry so shoppers never download register or admin code;
 * everything else keeps the original application entry (app-entry.tsx).
 */
const isShop = window.location.pathname === '/shop' || window.location.pathname.startsWith('/shop/');
// Two separate statements on purpose: when both dynamic imports sit inside one ternary, Vite emits a single preload
// list for the whole expression, so the shop would preload the register bundle (and Dexie) and miss its own CSS.
if (isShop) void import('./shop/entry').catch(() => showLoadFailure());
else void import('./app-entry').catch(() => showLoadFailure());
