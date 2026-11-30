# Storefront release-gate security review

PR-A is a large implementation PR and should remain **draft** until independent review.

## Strengths implemented
- Per-merchant server session context with membership and role enforcement.
- HttpOnly SameSite cookie, origin policy, explicit CSRF token on authenticated mutations.
- PBKDF2 password hashing and hashed server-side session identifiers; production email confirmation gating.
- Tenant-scoped D1 queries; CSRF and cross-tenant smoke assertions.
- D1 atomic checkout and inventory ledger guards; strict idempotency keys.
- Audit events for sensitive cash, stock, team and purchasing actions.
- WooCommerce AES-GCM encrypted credentials and HMAC webhook verification, event deduplication.
- Scoped R2 media retrieval by organization; upload type/magic/size validation.
- Plan quota triggers at D1 insertion time.

## Required manual security review
1. **Release blockers**: payment gateway verification/refund reconciliation, offline conflict resolution, SaaS billing settlement, variable products, automatic webhook inbox processing and retry. Do not describe manual tender as a verified card payment.
2. **Cloudflare viability**: Workers CPU budget for PBKDF2, daily D1 reads/writes, R2 billing, long WooCommerce sync timeouts and quota exhaustion. Paid capacity and alerting required.
3. **WooCommerce outbound requests**: ensure hostname resolves to public IP ranges (defense against SSRF/rebinding), disallow redirects and local-only domains, avoid key exfiltration.
4. **Email**: test provider error handling, expire/reset invitation tokens, anti-enumeration behavior, sender domain verification, abuse/rate limiting.
5. **Money**: verify each jurisdiction's inclusive/exclusive tax, currency scale, weighted goods, rounding, discounts and refunds. Current integer-only quantities cannot represent weighed items.
6. **RBAC and tenant isolation**: negative tests for every endpoint, including role changes, reports and media; exhaustively verify foreign keys cross-tenant constraints.
7. **Data safety**: D1 backup/restore drills, immutable record retention, migration rollback strategy, reconciliation of orphan R2 media objects.
8. **Client/Server integration**: all PR-B routes should use real auth and server claims, not demo fixtures; PWA cache must be isolated per user/store and purged on logout.
9. **Transactions**: load-test high concurrency including session close racing checkout, receipt replay after network drop, double refund, stock transfer and purchase receipt.
10. **Monitoring**: error budgets, request-ID tracing, alert thresholds, audit log access, per-merchant quotas and business continuity if API temporarily unavailable.

The CI smoke is helpful evidence of a happy-path vertical slice, not a full penetration test or product-launch approval.
