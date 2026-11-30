# Offline POS 2.0 — cash handling, recovery and incident runbook

PR-G / GitHub PR #13. This code must pass full CI and real-Worker tests on the integrated branch before merging. Merging recovery code is **not** authorization to accept unmonitored offline payments in production. Live provisional cash remains disabled by default and needs a deliberately approved `VITE_PROVISIONAL_QUEUE=true` pilot build after device/storage and cash-policy acceptance.

## What changes

The existing offline cache and sale-queue remain, upgraded to IndexedDB schema v3.

1. Checkout validates the available network state, then writes the **entire immutable checkout body and its original idempotency UUID** to IndexedDB *before* sending the first HTTP request. Failed IndexedDB storage returns a blocked payment and **never** submits a server checkout.
2. A single IndexedDB transaction acquires a 90-second per-sale lease. Tabs racing to replay the same journal entry cannot both send it under a live lease. After a crash or expiration, the same request can be retried. The Worker is still the final idempotency enforcement boundary.
3. Recovering the original idempotency UUID returns the same server order when the first HTTP response was lost. Confirmations retain an order reference locally, not a second receipt or server stock movement.
4. Retryable unknown outcomes or 429 responses receive persisted exponential backoff with deterministic jitter. A pending sale under backoff does not stall unrelated queued sales.
5. All records include the original account, organization, store and register. Background replay only runs for an online, **freshly server-verified** matching account/organization and the currently selected store/register. Offline-restored identity expires after 12 hours and cannot authorize network replay.
6. Offline payments are **cash only** and require the cashier to check a clear acknowledgment before saving. Card and UPI cannot be taken offline. A saved cash record is provisional, no receipt is issued, and stock/cash totals are not changed until server checkout succeeds.
7. Server stock and shift checks remain mandatory. Competing cashiers can be rejected for exhausted stock or closed shifts. The rejected sale remains a conflict and cannot silently create a replacement order or be deleted.
8. Manager-reviewed conflict settlement calls `POST /api/v1/offline-recovery/reviews`. The Worker checks `sales:refund`, store and shift ownership, enforces an immutable decision per idempotency key, rejects claims for payments already recorded, and writes an audit log event. It does **not** perform a refund, stock adjustment, or payment settlement.
9. Live session signout does not discard unresolved payment journal entries. Confirmed and manager-resolved entries are locally retained as a short recovery history until explicit data cleanup.

## Field procedures

**Before relying on offline cash**: sign in while connected, open the register/shift online, load the POS and product catalog, check this browser supports reliable IndexedDB and service worker app-shell caching, and record the device's storage policy. Offline-cached prices/tax/stock are provisional and may not match the final Worker quote.

**When internet drops**: when a specifically approved pilot has offline cash enabled, complete only cash transactions, obtain positive acknowledgment from the cashier, explain to the customer that a final receipt will be issued after server synchronization, and record the short reference shown on-screen. Do not use card/UPI while offline. A receipt or tax invoice must not be printed as confirmed before the Worker commits the sale. Do not close an offline shift until reconnection and reconciliation.

**On reconnect**: select the original register. Storefront revalidates the session, replays eligible saved cash receipts sequentially under durable leases, and reports confirmed/unknown/conflict statuses. Retry now uses the original key. Multiple tabs cannot create separate server orders with the same key. Check the recovery queue and Orders; server receipts are the only final receipts.

**When a conflict occurs**: do not take fresh payment just because replay failed. Check actual cash received and the customer's experience first. If server stock ran out or the shift is closed, ask an owner/manager to resolve the cash liability:
- Return physical cash and record **cash_refunded**;
- Verify no money was accepted and record **cash_not_taken**;
- If settled by a separate order, find that order and record **handled_in_another_order**.
The manager writes an explanatory note. The audit endpoint refuses review of a key that already has a completed server sale. The settlement decision is not a substitute for cash-drawer adjustment, financial reconciliation or any required regulatory receipt.

**Shift already closed**: the old offline request may fail `SESSION_CLOSED`; it must not be silently rewritten to a new register session or store. The manager must review it and, where lawful, use a new documented sale with a new key only after settling the prior cash liability.

## Multi-device conflict policy

The client cannot reserve remote stock while offline. If two devices sell the last item and reconnect, the Worker processes one stock debit; the other checkout must be rejected due to stock shortage. The recovery UI retains its original request and cash liability for human reconciliation. Never overwrite or silently allow a negative balance.

## Operational limitations

- **Not an offline payment gateway.** Only provisional cash and catalog read-only caches exist. External card and UPI remain explicitly attested when online.
- **Only on this device:** storage may be lost due to browser storage eviction, private-mode storage restrictions, disk failure or user clearing site data. Do not claim unconditional durable storage across device loss. Manage browser storage retention, backup procedures and physical transaction references.
- **App must run to sync:** Background Sync and closed-browser/unattended processing are not guaranteed. Reopen the PWA to replay.
- **Cold starts require cached assets:** the existing service worker caches the shell and previously fetched build chunks; a device must successfully open the POS online once before expecting offline use.
- **No automatic conflict healing:** changed tax/price, duplicate operator actions, customer refunds and closed shifts require review. Backend fiscal rules remain authoritative.
- **Offline cached identity is short-lived**, does not contain cookies/tokens and cannot authorize server replay until authentication is revalidated.

## Test and release gate

- Unit tests: missing/failed IndexedDB writes, write-ahead before network, lost response, double-tab lease, crashed lease expiry, immutable payload, scope isolation, retry backoff, provisional cash/noncash prohibition.
- Real Worker + D1 tests: CI builds the offline suite with `VITE_PROVISIONAL_QUEUE=true` **only for the isolated test job**; all other builds use `false`. Manager-only settlement, replay of identical review, conflict on changed decision, cashier 403, wrong-tenant 404, already-recorded payment rejection, simultaneous stock competition and exact-once idempotent checkout.
- Browser: offline provisional cash has no receipt, survives page refresh, reconnects and produces exactly one real sale.
- Confirm all existing WooCommerce, tax/refund, auth, PWA and browser gates remain green on the **exact PR head**.
- Test application shell cold-boot, disk pressure and browser storage eviction policies on target Android tablets / desktop devices before live acceptance.
- Code may be merged after integrated CI and real-Worker checks, but live offline cash must remain disabled until explicit staging, physical-device and merchant cash-policy acceptance. No production activation merely because the code was merged.
