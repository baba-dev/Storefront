import { Hono } from 'hono';
import { drizzle } from 'drizzle-orm/d1';
import * as schema from '@storefront/db';

type Bindings = { DB: D1Database; APP_ENV: string };
const app = new Hono<{ Bindings: Bindings }>();

app.use('/api/*', async (c, next) => {
  await next();
  c.header('Cache-Control', 'no-store');
  c.header('X-Content-Type-Options', 'nosniff');
});

app.get('/api/health', async (c) => {
  try {
    const row = await c.env.DB.prepare('SELECT 1 AS ok').first<{ ok: number }>();
    if (row?.ok !== 1) throw new Error('Unexpected database response');
    return c.json({ status: 'ok', service: 'storefront-api', database: 'connected' });
  } catch {
    return c.json({ status: 'degraded', service: 'storefront-api', database: 'unavailable' }, 503);
  }
});

app.get('/api/v1/meta', (c) => c.json({
  service: 'storefront', version: '0.1.0', stage: 'bootstrap',
  productionReady: false, commerceEnabled: false,
}));

// Until PR-A supplies verified identity, scoped permissions and atomic checkout,
// deny all business requests. Do NOT introduce unauthenticated demo mutations.
app.all('/api/v1/*', (c) => c.json({
  error: 'NOT_IMPLEMENTED', message: 'Authenticated commerce API is not enabled in the bootstrap release.',
}, 501));

app.onError((_error, c) => c.json({ error: 'INTERNAL_ERROR', message: 'Unexpected server error' }, 500));
app.notFound((c) => c.json({ error: 'NOT_FOUND' }, 404));

export { schema, drizzle };
export default app;
