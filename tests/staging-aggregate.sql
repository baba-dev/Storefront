-- Staging only, READ-ONLY. No tenant rows are returned.
-- 50 most recent closed shifts: bounded sample, not a comprehensive audit.
WITH recent AS (
  SELECT id,organization_id,opening_cash_minor,expected_cash_at_close_minor
  FROM register_sessions
  WHERE closed_at IS NOT NULL
    AND closed_by IS NOT NULL -- older PR-H shift closes lack audit triggers
  ORDER BY closed_at DESC LIMIT 50
)
SELECT
  (SELECT COUNT(*) FROM recent) AS reviewedSessions,
  (SELECT COUNT(*) FROM recent r WHERE
    (SELECT COUNT(*) FROM audit_log a WHERE a.organization_id=r.organization_id
      AND a.target_id=r.id AND a.action='register.closed')<>1
  ) AS closeAuditAnomalies,
  (SELECT COUNT(*) FROM recent r WHERE
    r.expected_cash_at_close_minor IS NOT NULL AND
    r.expected_cash_at_close_minor <> (
      r.opening_cash_minor
      + COALESCE((SELECT SUM(p.amount_minor) FROM order_payments p
         JOIN orders o ON o.id=p.order_id
         WHERE o.organization_id=r.organization_id AND o.register_session_id=r.id
           AND o.status IN ('completed','partially_returned','returned') AND p.method='cash'),0)
      + COALESCE((SELECT SUM(c.amount_minor) FROM cash_movements c
         WHERE c.organization_id=r.organization_id AND c.register_session_id=r.id),0)
      - COALESCE((SELECT SUM(rp.amount_minor) FROM refund_payouts rp JOIN refunds f ON f.id=rp.refund_id
         JOIN orders o ON o.id=f.order_id
         WHERE f.organization_id=r.organization_id AND rp.method='cash'
           AND (f.cash_session_id=r.id OR
             (f.cash_session_id IS NULL AND o.register_session_id=r.id))),0)
    )
  ) AS cashSnapshotDrift,
  (SELECT COUNT(*) FROM woo_jobs WHERE state='dead') AS deadWooJobs,
  (SELECT COUNT(*) FROM woo_outbox WHERE state='dead') AS deadWooOutbox,
  (SELECT COUNT(*) FROM sync_inbox WHERE state='dead') AS deadWooInbox;
