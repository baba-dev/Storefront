import {apiId} from './types';
// The rows every completed sale writes, shared by the register checkout and the conversion of a paid shop order.
/** Writes the row only when `sql` holds at that point of the batch. */
export type Guard={sql:string;args:readonly unknown[]};
const ALWAYS:Guard={sql:'1',args:[]};
type Sale={id:string;organizationId:string;storeId:string;registerSessionId:string|null;cashierId:string;customerId:string|null;numberPrefix:string;fiscalYearCode:string;
 currency:string;subtotalMinor:number;discountMinor:number;taxMinor:number;roundingMinor:number;totalMinor:number;costTotalMinor:number;overrideActorId:string|null;createdAt:number};
type SaleLine={id:string;variantId:string|null;nameSnapshot:string;skuSnapshot:string|null;quantity:number;unitPriceMinor:number;discountMinor:number;taxMinor:number;totalMinor:number;
 taxMode:'exclusive'|'inclusive';taxableMinor:number;unitCostMinor:number;cogsTotalMinor:number;quantityScale:number;priceBasisQuantity:number;unitSnapshot:string;
 earnedPoints?:number;redeemedPoints?:number;loyaltyDiscountMinor?:number};
type SalePayment={method:string;amountMinor:number;changeMinor:number;reference:string|null};
/** Takes the next number of the store's fiscal year. Must run right before `orderStatement`, which reads it. */
export function orderNumberStatement(db:D1Database,s:Pick<Sale,'organizationId'|'storeId'|'fiscalYearCode'>,guard=ALWAYS):D1PreparedStatement{
 return db.prepare(`INSERT INTO store_counters(organization_id,store_id,fiscal_year_code,next_seq) SELECT ?,?,?,1 WHERE ${guard.sql}
  ON CONFLICT(organization_id,store_id,fiscal_year_code) DO UPDATE SET next_seq=store_counters.next_seq+1`)
  .bind(s.organizationId,s.storeId,s.fiscalYearCode,...guard.args);
}
export function orderStatement(db:D1Database,s:Sale,guard=ALWAYS):D1PreparedStatement{
 return db.prepare(`INSERT INTO orders(id,organization_id,store_id,register_session_id,cashier_id,customer_id,order_number,fiscal_year_code,status,currency,subtotal_minor,discount_minor,tax_minor,rounding_minor,total_minor,cost_total_minor,override_actor_id,created_at)
  SELECT ?,?,?,?,?,?,? || printf('%06d',(SELECT next_seq FROM store_counters WHERE organization_id=? AND store_id=? AND fiscal_year_code=?)),?,'completed',?,?,?,?,?,?,?,?,? WHERE ${guard.sql}`)
  .bind(s.id,s.organizationId,s.storeId,s.registerSessionId,s.cashierId,s.customerId,s.numberPrefix,s.organizationId,s.storeId,s.fiscalYearCode,s.fiscalYearCode,
   s.currency,s.subtotalMinor,s.discountMinor,s.taxMinor,s.roundingMinor,s.totalMinor,s.costTotalMinor,s.overrideActorId,s.createdAt,...guard.args);
}
export function orderItemStatement(db:D1Database,orderId:string,l:SaleLine,guard=ALWAYS):D1PreparedStatement{
 return db.prepare(`INSERT INTO order_items(id,order_id,variant_id,name_snapshot,sku_snapshot,quantity,unit_price_minor,discount_minor,tax_minor,total_minor,tax_mode,taxable_minor,cost_minor_snapshot,cogs_total_minor,quantity_scale_snapshot,price_basis_quantity_snapshot,unit_snapshot,earned_points,redeemed_points,loyalty_discount_minor)
  SELECT ?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,? WHERE ${guard.sql}`)
  .bind(l.id,orderId,l.variantId,l.nameSnapshot,l.skuSnapshot,l.quantity,l.unitPriceMinor,l.discountMinor,l.taxMinor,l.totalMinor,l.taxMode,l.taxableMinor,
   l.unitCostMinor,l.cogsTotalMinor,l.quantityScale,l.priceBasisQuantity,l.unitSnapshot,l.earnedPoints??0,l.redeemedPoints??0,l.loyaltyDiscountMinor??0,...guard.args);
}
/** A payment the signed-in user vouches for. Nothing here has been checked with a payment provider.
 * Store credit is the exception: it is posted against the customer's wallet in the same batch, so it is recorded as `posted`. */
export function orderPaymentStatement(db:D1Database,orderId:string,userId:string,pay:SalePayment,guard=ALWAYS):D1PreparedStatement{
 return db.prepare(`INSERT INTO order_payments(id,order_id,method,amount_minor,change_minor,status,reference,verification,attested_by_user_id)
  SELECT ?,?,?,?,?,?,?,'cashier_attested',? WHERE ${guard.sql}`)
  .bind(apiId(),orderId,pay.method,pay.amountMinor,pay.changeMinor,pay.method==='store_credit'?'posted':'confirmed_manual',pay.reference,userId,...guard.args);
}
export function saleCompletedStatement(db:D1Database,s:Pick<Sale,'id'|'organizationId'|'storeId'|'createdAt'>,guard=ALWAYS):D1PreparedStatement{
 return db.prepare(`INSERT INTO sync_outbox(id,organization_id,event_type,payload_json,created_at) SELECT ?,?,'sale.completed',?,? WHERE ${guard.sql}`)
  .bind(apiId(),s.organizationId,JSON.stringify({orderId:s.id,storeId:s.storeId}),s.createdAt,...guard.args);
}
