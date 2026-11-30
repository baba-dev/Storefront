# PR-G · Offline POS reliability & recovery

Base: merged WooCommerce PR #11 and Claude PR #12.

**Security and money integrity invariants**
- Before checkout sends a network request, its complete immutable request and idempotency key MUST be durably written to IndexedDB. Failed storage means no network checkout.
- Offline provisional cash is **disabled in live mode by default**; an explicitly approved pilot build may opt in with `VITE_PROVISIONAL_QUEUE=true`. Only cash can be accepted provisionally offline, with explicit cashier acknowledgment. Provisional receipts are NOT fiscal receipts and cash/store totals remain unconfirmed. Offline card/UPI attempts are prohibited; manual noncash online payments still require cashier attestation.
- Persist record identity per account, organization, store, register, and shift. No wrong-account, wrong-tenant or wrong-register replay. Cached identity must be reverified by the Worker before any replay.
- Every attempt is guarded by a DB transaction lease so multiple browser tabs do not send in parallel. A crash or timeout leaves the same key available for safe replay after the lease expires.
- The Worker is the only monetary/stock authority. An offline sale never reserves stock. Any stock conflict or closed shift requires explicit human resolution; no silent oversell or recreation of a rejected sale.
- Record the full origin of every attempt, its backoff/retry timeline, server-receipt reference, and final status without duplicating completed orders.
- Do not silently drop uncertain outcomes on logout, cache resets, or user/tenant switching; require explicit review before deleting unsynced sales.
- Never cache access tokens, session cookies, CSRF tokens or unverified gateway payment data in IndexedDB.

**Implementation slices**
1. Versioned IndexedDB journal + write-ahead checkout + scoped lease.
2. Deterministic replay with original key, bounded exponential backoff and authenticated tenant validation.
3. Provisional cash UX, recovery queue, stock/shift conflict review and controlled disposal.
4. Real-Worker and multi-tab IndexedDB regression tests and production rollout notes.

**Acceptance matrix**
- Offline cash saved across refresh/restart; no fake server receipt or stock reservation.
- Lost response after server commit replays original key and yields one order/stock movement.
- Storage quota/write error blocks payment submission, never sends a nonjournaled request.
- Two tabs reconnect simultaneously; only one holds a lease and all retries preserve idempotency.
- Changed account/org/store/register cannot read/replay another session's queued sales.
- Shift closed, exhausted stock or stale catalog yields conflict requiring explicit review; no automatic repricing/oversell.
- Auth/session expiration pauses replay, logout with pending queue does not accidentally discard money-state.
- Recorded final status/receipt persists and is distinguishable from pending/rejected.
- Live cashier card/UPI remains explicitly attested; offline noncash remains disallowed.

**Code merge and production activation are separate decisions.** Merge requires real Worker tests and CI on the integrated head. Offline cash acceptance remains disabled by default; enabling a live merchant pilot requires target-device/storage and cash-policy staging acceptance.
