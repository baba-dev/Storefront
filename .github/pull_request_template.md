## Summary
<!-- Describe user-facing behavior, API/migrations, and scope boundaries. -->

## Ownership
- [ ] PR-A backend/domain/contracts OR PR-B frontend/UI (do not mix without coordination)
- [ ] No unauthenticated tenant access or fabricated commerce data

## Validation
- [ ] pnpm typecheck
- [ ] pnpm test
- [ ] pnpm build
- [ ] Integration/E2E tests for impacted critical flows
- [ ] Manual desktop/tablet/mobile verification (if UI)

## Commerce & operations
- [ ] Price/tax/stock calculations are server-authoritative
- [ ] Idempotency, authorization and tenant isolation covered
- [ ] Migrations and rollback/backup plan documented
- [ ] Offline and external payments are not falsely acknowledged
- [ ] Cloudflare quota and deployment impacts documented

## Remaining work / risks
<!-- Mention incomplete features, secrets, deployment steps, and explicit release blockers. -->
