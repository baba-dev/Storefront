/**
 * Explicit source-of-truth audit inventory for HTTP authorization review.
 * Enforcement is in Hono requirePermission/can(); this manifest is used to fail
 * CI when a new route has not been reviewed and classified.
 * 'session' = authenticated org context, 'public' = explicit endpoint-specific gates.
 * GET /orders and GET /orders/:id/receipt additionally allow cashier-only own sales.
 */
export const routePolicy=Object.fromEntries(Object.entries({
 public:[
  'POST /auth/register','POST /auth/login','POST /auth/verification/resend',
  'POST /auth/verify-email','POST /auth/forgot-password','POST /auth/reset-password',
  'POST /auth/invitations/accept','POST /webhooks/woocommerce/:connectionId','POST /receipt-shares/redeem','POST /display-pairs/view',
  'GET /shop/config','GET /shop/categories','GET /shop/products','GET /shop/products/:id','GET /shop/facets','GET /shop/best-sellers','GET /shop/media/:id','POST /shop/orders','GET /shop/orders/:code'
 ],
 session:[
  'GET /auth/me','POST /auth/logout','POST /auth/select-organization',
  'POST /auth/pin-switch','POST /auth/manager-override',
  'GET /team/operators','POST /team/me/pin',
  'GET /organization','GET /stores','GET /registers',
  'GET /saved-views','POST /saved-views','DELETE /saved-views/:id'
 ],
 'members:manage':[
  'PATCH /organization','POST /stores','PATCH /stores/:id','POST /registers','PATCH /registers/:id',
  'GET /team','POST /team/invitations','GET /team/invitations',
  'PATCH /team/:id','DELETE /team/:id','GET /audit-log',
  'GET /report-schedules','POST /report-schedules','PATCH /report-schedules/:id','DELETE /report-schedules/:id'
 ],
 'credit:read':['GET /customers/:id/wallet'],
 'credit:adjust':['POST /customers/:id/wallet/adjustments'],
 'loyalty:manage':['GET /loyalty','PUT /loyalty'],
 'catalog:read':['GET /catalog/scan-lookup','GET /catalog/bundles','GET /inventory/serials/lookup','GET /inventory/scale-lookup','GET /categories','GET /products','GET /products/:id','GET /variants','GET /media/:id','GET /pos/bootstrap'],
 'catalog:write':['PUT /catalog/variants/:id/bundle','DELETE /catalog/variants/:id/bundle','PUT /catalog/variants/:id/measurement','POST /categories','PATCH /products/:id','PATCH /variants/:id','POST /variants/:id/barcode/make-main','POST /variants/:id/barcode/generate','POST /variants/:id/barcode-aliases','POST /variants/:id/barcode-aliases/remove','POST /media'],
 'catalog:price':['POST /catalog/bulk-updates/preview','POST /catalog/bulk-updates','POST /products','POST /variants','POST /catalog/imports','POST /catalog/import-jobs','POST /catalog/import-jobs/:id/new-delivery','GET /catalog/import-jobs','GET /catalog/import-jobs/:id'],
 'inventory:read':[
  'GET /inventory','GET /inventory/movements','GET /inventory/transfers','GET /inventory/counts','GET /inventory/counts/:id','GET /inventory/reorder-suggestions','GET /inventory/serials','GET /inventory/batches',
 ],
 'purchasing:read':['GET /suppliers','GET /purchase-orders','GET /purchase-orders/:id'],
 'inventory:write':[
  'PUT /inventory/reorder-policies/:variantId','POST /inventory/alerts/:variantId/snooze','POST /inventory/batches','PATCH /inventory/batches/:id','PUT /catalog/variants/:id/batch-tracking','POST /inventory/serials','PATCH /inventory/serials/:id','PUT /catalog/variants/:id/tracking-mode','POST /inventory/counts','PATCH /inventory/counts/:id/lines/:variantId','POST /inventory/counts/:id/submit','POST /inventory/counts/:id/approve','POST /inventory/counts/:id/reject','POST /inventory/adjustments','POST /inventory/revalue','PATCH /inventory/threshold','POST /inventory/transfers','POST /inventory/transfers/:id/receive',
  'POST /suppliers','PATCH /suppliers/:id','POST /purchase-orders','POST /purchase-orders/:id/receive'
 ],
 'sales:create':['POST /variants/:id/barcode/link','POST /checkout','POST /checkout/quote','POST /orders/:id/receipt-shares','POST /orders/:id/receipt-shares/revoke','POST /orders/:id/receipt-shares/email','GET /customers','POST /customers','GET /customers/:id'],
 'sales:read':['PATCH /customers/:id','GET /orders','GET /orders/:id','GET /orders/:id/receipt','GET /orders/:id/exchanges'],
 'sales:refund':['POST /orders/:id/returns','POST /orders/:id/return-quote','POST /orders/:id/return-reviews','POST /orders/:id/exchanges','POST /orders/:id/exchange-reviews','POST /offline-recovery/reviews'],
 'register:open':['GET /register-sessions','POST /register-sessions/open','GET /register-sessions/active','POST /register-sessions/:id/drawer-open','POST /display-pairs','POST /display-pairs/:id/publish','POST /display-pairs/:id/revoke'],
 'register:close':[
  'GET /register-sessions/:id/summary','GET /register-sessions/:id/cash-movements','POST /register-sessions/:id/cash-movements',
  'POST /register-sessions/:id/close'
 ],
 'reports:read':['GET /reports/credit-liability','GET /reports/summary','GET /reports/products','GET /reports/cashiers','GET /reports/valuation','GET /reports/categories','GET /reports/customers','GET /reports/taxes','GET /reports/registers','GET /reports/stock-health'],
 'billing:manage':['GET /billing/plan'],
 'shop:manage':[
  'GET /shop-orders','GET /shop-orders/:id','POST /shop-orders/:id/status','POST /shop-orders/:id/confirm-payment','POST /shop-orders/:id/cancel',
  'GET /shop-settings','PUT /shop-settings'
 ],
 'integrations:manage':[
  'POST /integrations/woocommerce/connect','GET /integrations/woocommerce/status',
  'POST /integrations/woocommerce/sync','GET /integrations/woocommerce/events',
  'POST /integrations/woocommerce/sync-orders','GET /integrations/woocommerce/orders',
  'POST /integrations/woocommerce/push-stock',
  'PATCH /integrations/woocommerce/settings','POST /integrations/woocommerce/pause',
  'POST /integrations/woocommerce/resume','POST /integrations/woocommerce/reconciliation/run',
  'GET /integrations/woocommerce/mappings','POST /integrations/woocommerce/mappings/:id/approve',
  'GET /integrations/woocommerce/conflicts','POST /integrations/woocommerce/conflicts/:id/resolve',
  'GET /integrations/woocommerce/orders/:id',
  'POST /integrations/woocommerce/orders/:id/lines/:lineId/restock',
  'GET /integrations/woocommerce/diagnostics','GET /integrations/woocommerce/dead-letters',
  'POST /integrations/woocommerce/dead-letters/:id/redrive',
  'POST /integrations/woocommerce/process','POST /integrations/woocommerce/__fixture',
  'POST /integrations/woocommerce/mappings/:id/remap',
  'POST /integrations/woocommerce/rotate-webhook-secret',
  'GET /integrations/woocommerce/jobs','POST /integrations/woocommerce/jobs/:id/retry',
  'GET /integrations/woocommerce/inbox','GET /integrations/woocommerce/outbox',
  'GET /integrations/woocommerce/sync-runs'
 ],
}).flatMap(([permission, routes])=>routes.map(route=>[route,permission])));
