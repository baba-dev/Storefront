import { can, type Permission, type StorefrontRole } from '@storefront/domain';

/**
 * UI-only gating. The server is the authority and re-checks every request;
 * hiding a route is a convenience and never a security boundary.
 */
export type RouteKey = 'overview' | 'pos' | 'orders' | 'products' | 'barcodes' | 'labels' | 'inventory' | 'purchasing' | 'customers' | 'reports' | 'integrations' | 'settings' | 'online-orders';
export const routePermission: Record<RouteKey, Permission> = {
  overview: 'sales:read', pos: 'sales:create', orders: 'sales:read', products: 'catalog:read', barcodes: 'catalog:read', labels: 'catalog:read', inventory: 'inventory:read', purchasing: 'purchasing:read',
  customers: 'sales:create', reports: 'reports:read', integrations: 'integrations:manage', settings: 'members:manage', 'online-orders': 'shop:manage',
};
export const canAccess = (role: StorefrontRole | null, key: RouteKey): boolean => !!role && can(role, routePermission[key]);
export const hasPermission = (role: StorefrontRole | null, p: Permission): boolean => !!role && can(role, p);
