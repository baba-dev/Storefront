import { showLoadFailure } from './boot-failure';

/**
 * Entry dispatcher. The shop is a separate lazy entry so shoppers never download register or admin code;
 * everything else keeps the original application entry (app-entry.tsx).
 */
const isShop = window.location.pathname === '/shop' || window.location.pathname.startsWith('/shop/');
void (isShop ? import('./shop/entry') : import('./app-entry')).catch(() => showLoadFailure());
