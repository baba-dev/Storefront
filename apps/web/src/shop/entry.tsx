import React from 'react';
import { createRoot } from 'react-dom/client';
import '@storefront/ui/styles.css';
import './shop.css';
import { ShopApp } from './ShopApp';
import { applyTheme, usePrefs } from '../state/prefs';

// Shoppers get the same theme preference as the merchant app, with no session, register or admin code.
applyTheme(usePrefs.getState().theme);
window.matchMedia?.('(prefers-color-scheme: dark)').addEventListener('change', () => { if (usePrefs.getState().theme === 'system') applyTheme('system'); });

const node = document.getElementById('root');
if (!node) throw new Error('Missing application root');
createRoot(node).render(<React.StrictMode><ShopApp /></React.StrictMode>);
