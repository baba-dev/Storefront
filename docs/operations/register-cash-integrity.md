# PR-H — register cash integrity and recovery

Code branch: `feat/pr-h-register-cash-integrity`. **Important: merging to `main` automatically starts the `Deploy staging (pos.bababuilds.com)` workflow, which applies pending remote staging D1 migrations.** Do not merge until the staging backup, tested restore, migration-0028 review and rollout authorization are complete. Production migration and merchant activation remain separate decisions.

## Invariants

1. Cash in/out is a server-authoritative, signed integer-minor-unit ledger operation. A new movement requires a UUID `idempotencyKey` in the JSON body and an identical `Idempotency-Key` HTTP header. The Worker hashes the normalized session, amount and reason; a replay returns the original receipt. Reusing a key for changed arguments returns 409.
2. The movement row, request-key receipt and audit event are recorded in a **single D1 transaction**. The unique key is scoped by organization; a second browser or delayed network retry cannot duplicate the recorded movement.
3. DB triggers enforce that the shift is still open *at INSERT time*, including when a close request races a cash movement. **Both cash withdrawals and cash refunds are forbidden from overdrawing the recorded drawer cash** (opening cash + cash sales + movements − cash refunds). The two triggers serialize at the database writer, preventing simultaneous cash drops and refunds from bypassing this policy.
4. Shift-close expected cash and variance are calculated inside the closing `UPDATE`, not from a stale client preview. The `register.closed` audit event is created by an AFTER UPDATE trigger **only on the first open→closed transition**, eliminating phantom audit rows from losing close attempts.
5. Updated clients send a shift-close key. Retrying a committed close with its original body/key returns the original close timestamp and counted cash, while changed counts or notes return 409. Legacy close clients may omit a key but cannot replay closed sessions.
6. Register summary exposes server-calculated cash sales, cash in, cash out, cash refunds and movement count. It also reports **exactly-once close audit count** and **post-close snapshot drift**. A count other than one or nonzero reconstructed-versus-immutable cash drift is an audit anomaly that must be investigated, even if the counted-cash variance was zero. The read-only `GET /register-sessions/:id/cash-movements?limit=30&cursor=...` exposes manager-authorized, tenant-filtered, cursor-stable rows (signed amount, reason, actor, original request key), including historical legacy rows without keys. The closed shift report displays the itemized ledger, with older pages available on demand. Old closed snapshots remain immutable even if later refunds belong to a new shift.
7. Live card and UPI remain **cashier-attested external tenders**, not provider-verified payments. PR-H does not introduce gateway settlement or allow them offline.

## Cashier recovery

If a cash adjustment or shift-close response is lost, **do not create a fresh adjustment**. The same device refuses shift closure while a cash adjustment remains unconfirmed. The client writes the original key, shift ID and immutable request to scoped browser storage before POST. On a normal refresh it offers the same-key retry. Browser storage is not a substitute for a remote ledger: eviction, clearing site data, device loss, or another device can remove this local pointer. In that case a manager must reconcile against the shift summary and audit records before entering further adjustments.

If local storage refuses the pre-send write, Storefront fails closed and sends **no** cash movement or close request. If a server response is uncertain, use the existing saved reference to retry; do not increase cash by reusing a new reference. A definitive rejection may clear the saved attempt so that an independently authorized new action can be entered.

A manager should investigate any variance using opening float, recorded cash sales, drawer movements, returns and the physical count. The new summary exposes individual categories but is not a substitute for required external financial reconciliation.

## Deployment and rollback

- Migration `0028_register_cash_integrity.sql` is additive: a request-key table, close actor/key/hash/notes columns, unique close reference, and two triggers. It does **not** rewrite historical movements or closed shift snapshots.
- Back up the complete D1 database and validate restore **before** applying remotely.
- Since `deploy-staging.yml` runs on `main` and applies migrations before deploying the Worker, complete this backup/restore and approval **before merging PR-H**. PR review and green tests alone do not protect the remote database. Rehearse the migration on a populated copy and verify the close audit is triggered only for newly closed shifts.
- Deploy matching Worker and frontend code together. Old clients can no longer create unkeyed cash movements; update the register application before enabling staff access.
- Verify that signed-in managers can update their own shifts, cashiers/inventory roles are denied, and a foreign tenant cannot access another shift.
- A rollback must use a reviewed forward repair or a validated pre-migration backup; D1 `ALTER TABLE` and trigger changes are not reversibly rolled back by restoring earlier JavaScript alone.
- No live merchant onboarding or offline cash activation is authorized by this PR. Existing PR-G provisional cash remains disabled by default.

## Acceptance matrix

- Missing/mismatched key: 422, zero ledger writes
- First movement 201, same key/body retry 200 with identical movement ID; changed body 409
- Two concurrent identical movement requests: one row only; distinct movements each require a distinct UUID
- Cash refund exceeding available drawer cash: 409, zero refund/stock/audit writes; cash refund racing a bank drop: at most one succeeds when combined outflow would overdraw the drawer
- Itemized cash movement pages remain stable for equal-second timestamps; malicious/invalid cursors rejected, other tenants receive 404
- Drawer cash-out cannot take recorded expected cash below zero; failed attempts produce no audit entries
- Cash movement racing a close: either movement precedes close and is included once in immutable snapshot, or shift already closed and the movement is rejected
- Retry of a successfully closed shift: same timestamp, one close audit; changed body or new key rejected
- Cash movement reply lost before browser confirmation: UI retains original key, including across refresh, and shows exactly one server movement on retry
- Real Worker + local D1, main browser/visual tests, TypeScript/build and populated migration rehearsals pass on exact PR head

## Outstanding release controls

This change is **not** a certified cash-management system. Before live merchant activation, prove daily close totals against independent order/payment/refund reports and a physical till count, run an audit-log retention/restoration drill, and test on at least one actual supported tablet and desktop browser under Wi-Fi drops, exhausted storage, closed register races, and device loss. No assumption that a locally stored pending key survives storage eviction is valid.

**Cash policy:** a cash refund requires enough *recorded* drawer liquidity. If physical cash exists but was not entered in Storefront, managers must reconcile and explicitly add authorized cash float before refunding. Never misrepresent card/UPI attestation as provider settlement. Ledger entries have immutable IDs in D1 and may be paginated for manual investigation, but permissions and amounts should be checked again at release acceptance.
