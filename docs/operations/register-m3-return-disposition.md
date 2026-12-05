# M3 first slice — return dispositions

Individual selected return lines can be marked restock or not restock. The global checkbox sets defaults and resets individual overrides. The existing Worker already accepts per-line restock flags; no schema or ledger changes. Live client translates the per-line flag, demo mirrors it. A successful refund with a failed detail reload is now an uncertain result requiring same-reference retry, not a fresh refund. While an unknown refund remains in the open dialog the user cannot dismiss it or edit its payload; a browser reload/navigation is still possible, so durable return journal and exact immutable retry body remain required before full M3 acceptance. Existing external payments remain cashier-attested, not provider refunds. Test existing order flow and line disposition; full mixed restock/COGS, original tender allocation, exchange atomicity and durable return recovery remain mandatory. No L3 bypass or ERP expansion.


## Durable recovery addition

Live return requests now persist their original body before dispatch, restore it after reload, and replay only after identity verification. The existing backend idempotency key remains the authority. The journal survives ordinary cache purges, blocks ordinary logout, and links to the original order even after full return. A rejected saved refund is retained for investigation; a server-audited manager resolution path and cross-device pending-refund coordination remain outstanding. No automatic payout or rekeying. Demo does not write live journals.
