# Cloudflare setup

1. Install Node 24 and pnpm via Corepack.
2. Run pnpm install.
3. Run pnpm dev:api (wrangler dev --local --port 8787).
4. Run pnpm db:local (first time). Local D1 uses Wrangler's local emulation.
5. Run pnpm dev:web and browse http://localhost:5173. Vite proxies /api to 8787.
6. Run pnpm test, pnpm typecheck and pnpm build.
7. In Cloudflare, create a D1 database named storefront-dev for a preview environment.
8. Replace placeholder database_id in apps/api/wrangler.jsonc with the actual D1 ID.
9. Apply reviewed migrations remotely: pnpm db:remote.
10. Run pnpm deploy. The same Worker serves /api/* and the SPA.

## Production checklist
- Separate production D1 database and R2 bucket, never reuse preview bindings.
- Use production environment configuration, secrets and custom domain only in the Cloudflare dashboard or Wrangler secrets.
- Configure authentication, sessions, user verification, and observability in PR-A before any merchant onboarding.
- Cloudflare Free quotas can interrupt checkout. Use paid Workers/D1 before relying on Storefront for real sales.
- Do not store API keys, OAuth secrets or WooCommerce credentials in source control.
- CI is validation-only. Production deployment is manual until secret management and environment approvals are configured.
