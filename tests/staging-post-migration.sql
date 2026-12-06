-- Fixed read-only check after schema 0037. Only one binary result, no merchant data.
WITH totals AS (
 SELECT organization_id,store_id,variant_id,SUM(delta) AS qty
 FROM stock_movements GROUP BY organization_id,store_id,variant_id
)
SELECT CASE WHEN EXISTS (
 SELECT 1 FROM stock_balances b LEFT JOIN totals t USING(organization_id,store_id,variant_id)
 WHERE b.quantity<>COALESCE(t.qty,0) OR b.total_cost_minor<0 OR (b.quantity<=0 AND b.total_cost_minor<>0)
) OR EXISTS (
 SELECT 1 FROM totals t LEFT JOIN stock_balances b USING(organization_id,store_id,variant_id)
 WHERE b.variant_id IS NULL AND t.qty<>0
) OR EXISTS (
 SELECT 1 FROM variant_scan_codes s LEFT JOIN variants v ON v.id=s.variant_id AND v.organization_id=s.organization_id
 WHERE v.id IS NULL OR (s.kind='sku' AND s.code IS NOT v.sku) OR (s.kind='primary' AND s.code IS NOT v.barcode)
) OR EXISTS (
 SELECT 1 FROM variants v WHERE
 (v.sku IS NOT NULL AND trim(v.sku)<>'' AND NOT EXISTS(SELECT 1 FROM variant_scan_codes s WHERE s.organization_id=v.organization_id AND s.variant_id=v.id AND s.kind='sku' AND s.code=v.sku))
 OR (v.barcode IS NOT NULL AND trim(v.barcode)<>'' AND NOT EXISTS(SELECT 1 FROM variant_scan_codes s WHERE s.organization_id=v.organization_id AND s.variant_id=v.id AND s.kind='primary' AND s.code=v.barcode))
) OR EXISTS (
 SELECT 1 FROM variant_scan_codes GROUP BY organization_id,scan_key HAVING COUNT(DISTINCT variant_id)>1
) OR EXISTS (
 SELECT 1 FROM stock_balances b JOIN variants v ON v.id=b.variant_id AND v.organization_id=b.organization_id WHERE v.track_stock=0 AND b.quantity<>0
) OR EXISTS (
 SELECT 1 FROM refunds r LEFT JOIN refund_payouts rp ON rp.refund_id=r.id GROUP BY r.id HAVING COALESCE(SUM(rp.amount_minor),0)<>r.amount_minor
) THEN 1 ELSE 0 END AS violations;
