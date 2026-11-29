-- Transfers contain exactly one variant; at most one stock movement per stage.
CREATE UNIQUE INDEX IF NOT EXISTS transfer_movement_once
ON stock_movements(reason,reference_id)
WHERE reason IN ('transfer_sent','transfer_received');
