export const roles = ['owner', 'manager', 'cashier', 'inventory'] as const;
export type StorefrontRole = (typeof roles)[number];
export const permissions = [
  'catalog:read', 'catalog:write', 'catalog:price',
  'inventory:read', 'inventory:write', 'purchasing:read',
  'sales:read', 'sales:create', 'sales:refund',
  'register:open', 'register:close',
  'reports:read', 'members:manage', 'billing:manage',
  'integrations:manage','shop:manage','credit:read','credit:adjust','loyalty:manage',
] as const;
export type Permission = (typeof permissions)[number];
export const rolePermissions: Record<StorefrontRole, readonly Permission[]> = {
  owner: permissions,
  manager: permissions.filter((p) => p !== 'billing:manage'),
  cashier: ['credit:read','catalog:read', 'inventory:read', 'sales:create', 'register:open', 'register:close'],
  inventory: ['catalog:read', 'catalog:write', 'inventory:read', 'inventory:write', 'purchasing:read'],
};
export const can = (role: StorefrontRole, permission: Permission): boolean => rolePermissions[role].includes(permission);
