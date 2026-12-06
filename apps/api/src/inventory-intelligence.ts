import { Hono } from 'hono';
import { z } from 'zod';
import { allocateCogsOutflow } from '@storefront/domain';
import type { AppEnv, ApiContext } from './types';
import { apiId, asData, fail, jsonBody, now, parseBody, principal, requirePermission, sqlError } from './types';

const inventoryIntelligence = new Hono<AppEnv>();
const id = z.string().uuid();

async function countHeader(c: ApiContext, countId: string) {
  const p = principal(c);
  const row = await c.env.DB.prepare(`SELECT id,store_id AS storeId,kind,name,status,note,
    created_by AS createdBy,submitted_by AS submittedBy,approved_by AS approvedBy,rejected_by AS rejectedBy,
    created_at AS createdAt,updated_at AS updatedAt,submitted_at AS submittedAt,approved_at AS approvedAt,rejected_at AS rejectedAt
    FROM inventory_counts WHERE id=? AND organization_id=?`).bind(countId,p.organizationId).first<Record<string,unknown>>();
  if (!row) fail('NOT_FOUND','Inventory count not found.',404);
  return row;
}

async function countDetail(c: ApiContext, countId: string) {
  const p = principal(c);
  const header = await countHeader(c,countId);
  const lines = await c.env.DB.prepare(`SELECT l.variant_id AS variantId,p.name AS productName,v.name AS variantName,v.sku,
    l.expected_quantity AS expectedQuantity,l.expected_version AS expectedVersion,
    l.counted_quantity AS countedQuantity,l.discrepancy_quantity AS discrepancyQuantity,l.updated_at AS updatedAt
    FROM inventory_count_lines l
    JOIN variants v ON v.id=l.variant_id AND v.organization_id=l.organization_id
    JOIN products p ON p.id=v.product_id AND p.organization_id=v.organization_id
    WHERE l.count_id=? AND l.organization_id=? ORDER BY p.name,v.name`)
    .bind(countId,p.organizationId).all<Record<string,unknown>>();
  return {...header,lines:header.status==='draft'?lines.results.map(l=>({...l,expectedQuantity:null,expectedVersion:null,discrepancyQuantity:null})):lines.results};
}

inventoryIntelligence.get('/inventory/counts',async c=>{
  const p=requirePermission(c,'inventory:read'),storeId=c.req.query('storeId')??'';
  if(!id.safeParse(storeId).success)fail('VALIDATION_ERROR','A valid store is required.',422);
  const store=await c.env.DB.prepare('SELECT 1 FROM stores WHERE id=? AND organization_id=?').bind(storeId,p.organizationId).first();
  if(!store)fail('NOT_FOUND','Store not found.',404);
  const rows=await c.env.DB.prepare(`SELECT c.id,c.store_id AS storeId,c.kind,c.name,c.status,c.note,
    c.created_at AS createdAt,c.updated_at AS updatedAt,c.submitted_at AS submittedAt,c.approved_at AS approvedAt,
    COUNT(l.variant_id) AS lineCount,SUM(CASE WHEN l.counted_quantity IS NOT NULL THEN 1 ELSE 0 END) AS countedCount,
    COALESCE(SUM(ABS(COALESCE(l.discrepancy_quantity,0))),0) AS absoluteDiscrepancy
    FROM inventory_counts c LEFT JOIN inventory_count_lines l ON l.count_id=c.id
    WHERE c.organization_id=? AND c.store_id=? GROUP BY c.id ORDER BY c.created_at DESC LIMIT 100`)
    .bind(p.organizationId,storeId).all<Record<string,unknown>>();
  return c.json(asData(rows.results.map(row=>row.status==='draft'?{...row,absoluteDiscrepancy:null}:row)));
});

inventoryIntelligence.get('/inventory/counts/:id',async c=>{
  requirePermission(c,'inventory:read');
  return c.json(asData(await countDetail(c,c.req.param('id'))));
});

inventoryIntelligence.post('/inventory/counts',async c=>{
  const p=requirePermission(c,'inventory:write');
  const body=parseBody(await jsonBody(c),z.object({
    storeId:id,kind:z.enum(['cycle','full']),name:z.string().trim().min(1).max(120),
    note:z.string().trim().max(500).optional(),variantIds:z.array(id).max(500).optional()
  }));
  const store=await c.env.DB.prepare('SELECT 1 FROM stores WHERE id=? AND organization_id=?').bind(body.storeId,p.organizationId).first();
  if(!store)fail('NOT_FOUND','Store not found.',404);
  const variantIds=body.kind==='full'?undefined:body.variantIds;
  if(body.kind==='cycle'&&(!variantIds||variantIds.length===0))fail('VALIDATION_ERROR','Choose at least one item for a cycle count.',422);
  if(variantIds&&new Set(variantIds).size!==variantIds.length)fail('VALIDATION_ERROR','Duplicate count item.',422);
  if(variantIds){
    const placeholders='SELECT value FROM json_each(?)';
    const eligible=await c.env.DB.prepare(`SELECT COUNT(*) AS n FROM variants v
      JOIN products pr ON pr.id=v.product_id AND pr.organization_id=v.organization_id
      WHERE v.organization_id=? AND v.id IN (${placeholders}) AND v.track_stock=1 AND pr.status='active'`)
      .bind(p.organizationId,JSON.stringify(variantIds)).first<{n:number}>();
    if(Number(eligible?.n??0)!==variantIds.length)fail('VALIDATION_ERROR','One or more selected items are not active stock-tracked variants.',422);
  }else{
    const eligible=await c.env.DB.prepare(`SELECT COUNT(*) AS n FROM variants v
      JOIN products pr ON pr.id=v.product_id AND pr.organization_id=v.organization_id
      WHERE v.organization_id=? AND v.track_stock=1 AND pr.status='active'`).bind(p.organizationId).first<{n:number}>();
    if(Number(eligible?.n??0)===0)fail('VALIDATION_ERROR','No active stock-tracked items are available to count.',422);
  }
  const countId=apiId(),ts=now();
  const stmts:D1PreparedStatement[]=[c.env.DB.prepare(`INSERT INTO inventory_counts
    (id,organization_id,store_id,kind,name,status,note,created_by,created_at,updated_at)
    VALUES(?,?,?,?,?,'draft',?,?,?,?)`).bind(countId,p.organizationId,body.storeId,body.kind,body.name,body.note??null,p.userId,ts,ts)];
  if(variantIds){
    stmts.push(c.env.DB.prepare(`INSERT INTO inventory_count_lines
      (count_id,organization_id,variant_id,expected_quantity,expected_version,updated_at)
      SELECT ?,?,v.id,COALESCE(sb.quantity,0),COALESCE(sb.version,0),?
      FROM variants v JOIN products pr ON pr.id=v.product_id AND pr.organization_id=v.organization_id
      LEFT JOIN stock_balances sb ON sb.organization_id=v.organization_id AND sb.store_id=? AND sb.variant_id=v.id
      WHERE v.id IN (SELECT value FROM json_each(?)) AND v.organization_id=? AND v.track_stock=1 AND pr.status='active'`)
      .bind(countId,p.organizationId,ts,body.storeId,JSON.stringify(variantIds),p.organizationId));
  }else{
    stmts.push(c.env.DB.prepare(`INSERT INTO inventory_count_lines
      (count_id,organization_id,variant_id,expected_quantity,expected_version,updated_at)
      SELECT ?,?,v.id,COALESCE(sb.quantity,0),COALESCE(sb.version,0),?
      FROM variants v JOIN products pr ON pr.id=v.product_id AND pr.organization_id=v.organization_id
      LEFT JOIN stock_balances sb ON sb.organization_id=v.organization_id AND sb.store_id=? AND sb.variant_id=v.id
      WHERE v.organization_id=? AND v.track_stock=1 AND pr.status='active'`)
      .bind(countId,p.organizationId,ts,body.storeId,p.organizationId));
  }
  stmts.push(c.env.DB.prepare('INSERT INTO audit_log(id,organization_id,actor_id,action,target_id,detail_json,created_at) VALUES(?,?,?,?,?,?,?)')
    .bind(apiId(),p.organizationId,p.userId,'inventory.count.created',countId,JSON.stringify({storeId:body.storeId,kind:body.kind}),ts));
  await c.env.DB.batch(stmts);
  return c.json(asData(await countDetail(c,countId)),201);
});

inventoryIntelligence.patch('/inventory/counts/:id/lines/:variantId',async c=>{
  const p=requirePermission(c,'inventory:write'),countId=c.req.param('id'),variantId=c.req.param('variantId');
  const body=parseBody(await jsonBody(c),z.object({countedQuantity:z.number().int().min(0).max(100000000)}));
  const ts=now();
  const result=await c.env.DB.prepare(`UPDATE inventory_count_lines SET counted_quantity=?,
    discrepancy_quantity=?-expected_quantity,updated_at=? WHERE count_id=? AND variant_id=? AND organization_id=?
    AND EXISTS(SELECT 1 FROM inventory_counts c WHERE c.id=count_id AND c.organization_id=? AND c.status='draft')`)
    .bind(body.countedQuantity,body.countedQuantity,ts,countId,variantId,p.organizationId,p.organizationId).run();
  if(result.meta.changes!==1)fail('COUNT_LOCKED','Count line was not found or the count is no longer editable.',409);
  await c.env.DB.prepare('UPDATE inventory_counts SET updated_at=? WHERE id=? AND organization_id=?').bind(ts,countId,p.organizationId).run();
  return c.json(asData({countId,variantId,...body}));
});

inventoryIntelligence.post('/inventory/counts/:id/submit',async c=>{
  const p=requirePermission(c,'inventory:write'),countId=c.req.param('id'),ts=now();
  try{
    const result=await c.env.DB.batch([
      c.env.DB.prepare("UPDATE inventory_counts SET status='submitted',submitted_by=?,submitted_at=?,updated_at=? WHERE id=? AND organization_id=? AND status='draft'")
        .bind(p.userId,ts,ts,countId,p.organizationId),
      c.env.DB.prepare("INSERT INTO audit_log(id,organization_id,actor_id,action,target_id,created_at) SELECT ?,?,?, 'inventory.count.submitted',?,? WHERE changes()=1")
        .bind(apiId(),p.organizationId,p.userId,countId,ts)
    ]);
    if(resultsChanged(result)===0)fail('COUNT_LOCKED','Only a draft count can be submitted.',409);
  }catch(error){
    if(String(error).includes('COUNT_INCOMPLETE'))fail('COUNT_INCOMPLETE','Every item needs a count before submission.',409);
    throw error;
  }
  return c.json(asData(await countDetail(c,countId)));
});

function resultsChanged(results:D1Result<unknown>[]):number{return Number(results[0]?.meta.changes??0);}

inventoryIntelligence.post('/inventory/counts/:id/approve',async c=>{
  const p=requirePermission(c,'inventory:write'),countId=c.req.param('id');
  if(p.role!=='owner'&&p.role!=='manager')fail('FORBIDDEN','A manager or owner must approve stock discrepancies.',403);
  const header=await countHeader(c,countId);
  if(header.status==='approved')return c.json(asData(await countDetail(c,countId)));
  if(header.status!=='submitted')fail('COUNT_LOCKED','Only a submitted count can be approved.',409);
  const lines=await c.env.DB.prepare(`SELECT l.variant_id AS variantId,l.counted_quantity AS countedQuantity,
    COALESCE(sb.quantity,0) AS liveQuantity,COALESCE(sb.total_cost_minor,0) AS totalCostMinor,
    COALESCE(sb.avg_cost_minor,v.cost_minor,0) AS avgCostMinor
    FROM inventory_count_lines l JOIN variants v ON v.id=l.variant_id AND v.organization_id=l.organization_id
    LEFT JOIN stock_balances sb ON sb.organization_id=l.organization_id AND sb.store_id=? AND sb.variant_id=l.variant_id
    WHERE l.count_id=? AND l.organization_id=?`).bind(String(header.storeId),countId,p.organizationId)
    .all<{variantId:string;countedQuantity:number;liveQuantity:number;totalCostMinor:number;avgCostMinor:number}>();
  const ts=now(),stmts:D1PreparedStatement[]=[c.env.DB.prepare("UPDATE inventory_counts SET updated_at=? WHERE id=? AND organization_id=? AND status='submitted'").bind(ts,countId,p.organizationId)];
  const movements:{id:string;variantId:string;delta:number;unitCostMinor:number;costDeltaMinor:number}[]=[];
  for(const line of lines.results){
    const delta=Number(line.countedQuantity)-Number(line.liveQuantity);
    if(delta===0)continue;
    let unitCostMinor=Number(line.avgCostMinor??0),costDeltaMinor=0;
    if(delta>0){const cost=BigInt(delta)*BigInt(unitCostMinor);if(cost>BigInt(Number.MAX_SAFE_INTEGER))fail('AMOUNT_OVERFLOW','Count valuation exceeds supported precision.',422);costDeltaMinor=Number(cost);}
    else{
      const out=allocateCogsOutflow(Number(line.liveQuantity),Number(line.totalCostMinor),-delta,unitCostMinor);
      unitCostMinor=out.unitCostMinor;costDeltaMinor=-out.totalCostMinor;
    }
    movements.push({id:apiId(),variantId:line.variantId,delta,unitCostMinor,costDeltaMinor});
  }
  if(movements.length)stmts.push(c.env.DB.prepare(`INSERT INTO stock_movements
   (id,organization_id,store_id,variant_id,delta,reason,reference_id,unit_cost_minor,cost_delta_minor,created_at)
   SELECT json_extract(value,'$.id'),?,?,json_extract(value,'$.variantId'),json_extract(value,'$.delta'),'inventory_count',?,json_extract(value,'$.unitCostMinor'),json_extract(value,'$.costDeltaMinor'),? FROM json_each(?)`)
   .bind(p.organizationId,header.storeId,countId,ts,JSON.stringify(movements)));
  stmts.push(c.env.DB.prepare("UPDATE inventory_counts SET status='approved',approved_by=?,approved_at=?,updated_at=? WHERE id=? AND organization_id=? AND status='submitted'")
    .bind(p.userId,ts,ts,countId,p.organizationId));
  stmts.push(c.env.DB.prepare("INSERT INTO audit_log(id,organization_id,actor_id,action,target_id,detail_json,created_at) SELECT ?,?,?, 'inventory.count.approved',?,?,? WHERE changes()=1")
    .bind(apiId(),p.organizationId,p.userId,countId,JSON.stringify({adjustedLines:movements.length}),ts));
  try{await c.env.DB.batch(stmts);}catch(error){
    if(String(error).includes('COUNT_APPROVAL_STALE')||String(error).includes('WAC_COST_STALE'))
      fail('COUNT_APPROVAL_STALE','Stock changed after the count opened. No adjustments were committed. Reject this count and start a new count of the affected stock.',409);
    sqlError(error);
  }
  const final=await countHeader(c,countId);if(final.status!=='approved')fail('COUNT_LOCKED','Count is no longer submitted.',409);
  return c.json(asData(await countDetail(c,countId)));
});

inventoryIntelligence.post('/inventory/counts/:id/reject',async c=>{
  const p=requirePermission(c,'inventory:write'),countId=c.req.param('id');
  if(p.role!=='owner'&&p.role!=='manager')fail('FORBIDDEN','A manager or owner must reject a submitted count.',403);
  const body=parseBody(await jsonBody(c),z.object({note:z.string().trim().min(3).max(500)})),ts=now();
  const results=await c.env.DB.batch([
    c.env.DB.prepare("UPDATE inventory_counts SET status='rejected',note=?,rejected_by=?,rejected_at=?,updated_at=? WHERE id=? AND organization_id=? AND status='submitted'")
      .bind(body.note,p.userId,ts,ts,countId,p.organizationId),
    c.env.DB.prepare("INSERT INTO audit_log(id,organization_id,actor_id,action,target_id,detail_json,created_at) SELECT ?,?,?, 'inventory.count.rejected',?,?,? WHERE changes()=1")
      .bind(apiId(),p.organizationId,p.userId,countId,JSON.stringify({note:body.note}),ts)
  ]);
  if(resultsChanged(results)===0)fail('COUNT_LOCKED','Only a submitted count can be rejected.',409);
  return c.json(asData(await countDetail(c,countId)));
});

inventoryIntelligence.get('/inventory/reorder-suggestions',async c=>{
  const p=requirePermission(c,'inventory:read'),storeId=c.req.query('storeId')??'';
  if(!id.safeParse(storeId).success)fail('VALIDATION_ERROR','A valid store is required.',422);
  const store=await c.env.DB.prepare('SELECT 1 FROM stores WHERE id=? AND organization_id=?').bind(storeId,p.organizationId).first();
  if(!store)fail('NOT_FOUND','Store not found.',404);
  const since=now()-30*86400;
  const rows=await c.env.DB.prepare(`WITH sold AS (
      SELECT oi.variant_id AS variantId,SUM(oi.quantity) AS sold30
      FROM order_items oi JOIN orders o ON o.id=oi.order_id
      WHERE o.organization_id=? AND o.store_id=? AND o.created_at>=?
        AND o.status IN ('completed','partially_returned','returned') GROUP BY oi.variant_id
    ), inbound AS (
      SELECT poi.variant_id AS variantId,SUM(MAX(0,poi.quantity-poi.received_quantity)) AS onOrder
      FROM purchase_order_items poi JOIN purchase_orders po ON po.id=poi.purchase_order_id
      WHERE po.organization_id=? AND po.store_id=? AND po.status IN ('ordered','partial') GROUP BY poi.variant_id
    )
    SELECT v.id AS variantId,pr.name AS productName,v.name AS variantName,v.sku,
      COALESCE(sb.quantity,0) AS onHand,
      COALESCE(rp.reorder_point,sb.low_stock_threshold,5) AS reorderPoint,
      COALESCE(rp.target_stock,MAX(COALESCE(sb.low_stock_threshold,5)*2,10)) AS targetStock,
      COALESCE(rp.lead_time_days,7) AS leadTimeDays,COALESCE(rp.safety_stock,0) AS safetyStock,
      COALESCE(rp.enabled,1) AS enabled,rp.preferred_supplier_id AS preferredSupplierId,
      COALESCE(s.sold30,0) AS sold30,COALESCE(i.onOrder,0) AS onOrder,
      ast.acknowledged_at AS acknowledgedAt,ast.snoozed_until AS snoozedUntil
    FROM variants v JOIN products pr ON pr.id=v.product_id AND pr.organization_id=v.organization_id
    LEFT JOIN stock_balances sb ON sb.organization_id=v.organization_id AND sb.store_id=? AND sb.variant_id=v.id
    LEFT JOIN inventory_reorder_policies rp ON rp.organization_id=v.organization_id AND rp.store_id=? AND rp.variant_id=v.id
    LEFT JOIN sold s ON s.variantId=v.id LEFT JOIN inbound i ON i.variantId=v.id
    LEFT JOIN inventory_alert_state ast ON ast.organization_id=v.organization_id AND ast.store_id=? AND ast.variant_id=v.id
    WHERE v.organization_id=? AND v.track_stock=1 AND pr.status='active' ORDER BY pr.name,v.name`)
    .bind(p.organizationId,storeId,since,p.organizationId,storeId,storeId,storeId,storeId,p.organizationId).all<Record<string,unknown>>();
  const timestamp=now();
  return c.json(asData(rows.results.map(row=>{
    const onHand=Number(row.onHand),onOrder=Number(row.onOrder),reorderPoint=Number(row.reorderPoint),targetStock=Number(row.targetStock),sold30=Number(row.sold30);
    const dailyVelocity=sold30/30;
    const demandDuringLead=Math.ceil(dailyVelocity*Number(row.leadTimeDays)+Number(row.safetyStock));
    const effectiveTarget=Math.max(targetStock,reorderPoint+demandDuringLead);
    const suggestedQuantity=Math.max(0,effectiveTarget-onHand-onOrder);
    const snoozed=Number(row.snoozedUntil??0)>timestamp;
    return {...row,dailyVelocity,suggestedQuantity,effectiveTarget,daysCover:dailyVelocity>0?onHand/dailyVelocity:null,
      alert:!snoozed&&Boolean(row.enabled)&&onHand+onOrder<=reorderPoint&&suggestedQuantity>0};
  })));
});

inventoryIntelligence.put('/inventory/reorder-policies/:variantId',async c=>{
  const p=requirePermission(c,'inventory:write'),variantId=c.req.param('variantId');
  const body=parseBody(await jsonBody(c),z.object({storeId:id,reorderPoint:z.number().int().min(0).max(1000000),
    targetStock:z.number().int().min(0).max(1000000),leadTimeDays:z.number().int().min(0).max(365),
    safetyStock:z.number().int().min(0).max(1000000),preferredSupplierId:id.nullish(),enabled:z.boolean()
  }).refine(v=>v.targetStock>=v.reorderPoint,{message:'Target stock must be at least the reorder point.'}));
  const scoped=await c.env.DB.prepare(`SELECT 1 FROM stores s JOIN variants v ON v.organization_id=s.organization_id
    WHERE s.id=? AND s.organization_id=? AND v.id=?`).bind(body.storeId,p.organizationId,variantId).first();
  if(!scoped)fail('NOT_FOUND','Store or item not found.',404);
  if(body.preferredSupplierId){const supplier=await c.env.DB.prepare('SELECT 1 FROM suppliers WHERE id=? AND organization_id=?').bind(body.preferredSupplierId,p.organizationId).first();if(!supplier)fail('NOT_FOUND','Supplier not found.',404);}
  const ts=now();
  await c.env.DB.batch([
    c.env.DB.prepare(`INSERT INTO inventory_reorder_policies
      (organization_id,store_id,variant_id,reorder_point,target_stock,lead_time_days,safety_stock,preferred_supplier_id,enabled,updated_by,updated_at)
      VALUES(?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(organization_id,store_id,variant_id) DO UPDATE SET
      reorder_point=excluded.reorder_point,target_stock=excluded.target_stock,lead_time_days=excluded.lead_time_days,
      safety_stock=excluded.safety_stock,preferred_supplier_id=excluded.preferred_supplier_id,enabled=excluded.enabled,
      updated_by=excluded.updated_by,updated_at=excluded.updated_at`)
      .bind(p.organizationId,body.storeId,variantId,body.reorderPoint,body.targetStock,body.leadTimeDays,body.safetyStock,body.preferredSupplierId??null,body.enabled?1:0,p.userId,ts),
    c.env.DB.prepare(`INSERT INTO stock_balances(organization_id,store_id,variant_id,quantity,version,low_stock_threshold)
      VALUES(?,?,?,0,0,?) ON CONFLICT(organization_id,store_id,variant_id) DO UPDATE SET low_stock_threshold=excluded.low_stock_threshold`)
      .bind(p.organizationId,body.storeId,variantId,body.reorderPoint),
    c.env.DB.prepare('INSERT INTO audit_log(id,organization_id,actor_id,action,target_id,detail_json,created_at) VALUES(?,?,?,?,?,?,?)')
      .bind(apiId(),p.organizationId,p.userId,'inventory.reorder_policy.updated',variantId,JSON.stringify(body),ts)
  ]);
  return c.json(asData({variantId,...body,updatedAt:ts}));
});

inventoryIntelligence.post('/inventory/alerts/:variantId/snooze',async c=>{
  const p=requirePermission(c,'inventory:write'),variantId=c.req.param('variantId');
  const body=parseBody(await jsonBody(c),z.object({storeId:id,hours:z.number().int().min(1).max(24*30)})),until=now()+body.hours*3600;
  const scoped=await c.env.DB.prepare('SELECT 1 FROM variants v JOIN stores s ON s.organization_id=v.organization_id WHERE v.id=? AND s.id=? AND v.organization_id=?').bind(variantId,body.storeId,p.organizationId).first();
  if(!scoped)fail('NOT_FOUND','Store or item not found.',404);
  await c.env.DB.prepare(`INSERT INTO inventory_alert_state(organization_id,store_id,variant_id,snoozed_until,acknowledged_by)
    VALUES(?,?,?,?,?) ON CONFLICT(organization_id,store_id,variant_id) DO UPDATE SET snoozed_until=excluded.snoozed_until,acknowledged_by=excluded.acknowledged_by`)
    .bind(p.organizationId,body.storeId,variantId,until,p.userId).run();
  return c.json(asData({variantId,storeId:body.storeId,snoozedUntil:until}));
});

const bulkEditSchema=z.object({
  variantIds:z.array(id).min(1).max(500),
  price:z.discriminatedUnion('mode',[
    z.object({mode:z.literal('keep')}),z.object({mode:z.literal('set'),valueMinor:z.number().int().nonnegative().safe()}),
    z.object({mode:z.literal('percent'),basisPoints:z.number().int().min(-10000).max(100000)})
  ]).default({mode:'keep'}),
  cost:z.discriminatedUnion('mode',[
    z.object({mode:z.literal('keep')}),z.object({mode:z.literal('set'),valueMinor:z.number().int().nonnegative().safe()}),
    z.object({mode:z.literal('percent'),basisPoints:z.number().int().min(-10000).max(100000)})
  ]).default({mode:'keep'}),
  categoryId:id.nullish().optional(),status:z.enum(['active','archived']).optional()
});
type BulkEdit=z.infer<typeof bulkEditSchema>;
const adjusted=(current:number,edit:BulkEdit['price'])=>{
  if(edit.mode==='keep')return current;
  if(edit.mode==='set')return edit.valueMinor;
  const numerator=BigInt(current)*BigInt(10000+edit.basisPoints);
  const next=Number((numerator+5000n)/10000n);
  if(!Number.isSafeInteger(next)||next<0)fail('MONEY_OVERFLOW','Bulk price or cost exceeds the supported integer range.',422);
  return next;
};
async function bulkRows(c:ApiContext,body:BulkEdit){
  const p=principal(c);
  if(new Set(body.variantIds).size!==body.variantIds.length)fail('VALIDATION_ERROR','Duplicate bulk-edit item.',422);
  if(body.categoryId){const cat=await c.env.DB.prepare('SELECT 1 FROM categories WHERE id=? AND organization_id=?').bind(body.categoryId,p.organizationId).first();if(!cat)fail('NOT_FOUND','Category not found.',404);}
  const placeholders='SELECT value FROM json_each(?)';
  const found=await c.env.DB.prepare(`SELECT v.id AS variantId,v.catalog_version AS catalogVersion,v.price_minor AS priceMinor,v.cost_minor AS costMinor,
    p.id AS productId,p.name AS productName,v.name AS variantName,v.sku,p.category_id AS categoryId,p.status
    FROM variants v JOIN products p ON p.id=v.product_id AND p.organization_id=v.organization_id
    WHERE v.organization_id=? AND v.id IN (${placeholders}) ORDER BY p.name,v.name`).bind(p.organizationId,JSON.stringify(body.variantIds))
    .all<{variantId:string;catalogVersion:number;priceMinor:number;costMinor:number;productId:string;productName:string;variantName:string;sku:string|null;categoryId:string|null;status:'active'|'archived'}>();
  if(found.results.length!==body.variantIds.length)fail('NOT_FOUND','One or more variants were not found.',404);
  if(body.categoryId!==undefined||body.status!==undefined){const siblings=await c.env.DB.prepare('SELECT COUNT(*) AS n FROM variants WHERE organization_id=? AND product_id IN (SELECT value FROM json_each(?))').bind(p.organizationId,JSON.stringify([...new Set(found.results.map(r=>r.productId))])).first<{n:number}>();if(Number(siblings?.n??0)!==found.results.length)fail('BULK_PRODUCT_SCOPE','Category or status changes require selecting every variant of each affected product.',422);}
  return found.results.map(r=>({...r,newPriceMinor:adjusted(Number(r.priceMinor),body.price),newCostMinor:adjusted(Number(r.costMinor),body.cost),newCategoryId:body.categoryId===undefined?r.categoryId:body.categoryId,newStatus:body.status??r.status}));
}

inventoryIntelligence.post('/catalog/bulk-updates/preview',async c=>{
  requirePermission(c,'catalog:price');
  const body=parseBody(await jsonBody(c),bulkEditSchema),rows=await bulkRows(c,body);
  return c.json(asData({rows,changedCount:rows.filter(r=>r.newPriceMinor!==r.priceMinor||r.newCostMinor!==r.costMinor||r.newCategoryId!==r.categoryId||r.newStatus!==r.status).length}));
});

inventoryIntelligence.post('/catalog/bulk-updates',async c=>{
  const p=requirePermission(c,'catalog:price');
  if(!c.req.header('Idempotency-Key'))fail('IDEMPOTENCY_REQUIRED','Bulk catalog updates require an Idempotency-Key header.',422);
  const body=parseBody(await jsonBody(c),bulkEditSchema.extend({idempotencyKey:id,expectedVersions:z.record(id,z.number().int().nonnegative())}));
  if(c.req.header('Idempotency-Key')!==body.idempotencyKey)fail('IDEMPOTENCY_REQUIRED','Idempotency-Key header and body must match.',422);
  const normalized={variantIds:[...body.variantIds].sort(),price:body.price,cost:body.cost,categoryId:body.categoryId,status:body.status,expectedVersions:Object.fromEntries(Object.entries(body.expectedVersions).sort(([a],[b])=>a.localeCompare(b)))};
  const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(normalized)));
  const hash=Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,'0')).join('');
  const prior=await c.env.DB.prepare('SELECT request_hash AS hash,response_json AS response FROM catalog_bulk_operations WHERE organization_id=? AND idempotency_key=?').bind(p.organizationId,body.idempotencyKey).first<{hash:string;response:string}>();
  if(prior){if(prior.hash!==hash)fail('DUPLICATE_IDEMPOTENCY_CONFLICT','This bulk-edit reference was already used for another payload.',409);return c.json(JSON.parse(prior.response));}
  const rows=await bulkRows(c,body),operationId=apiId(),ts=now();
  for(const row of rows)if(body.expectedVersions[String(row.variantId)]!==Number(row.catalogVersion))fail('CATALOG_BULK_STALE','Catalog changed after preview. Refresh and review the bulk update again.',409);
  const response=asData({operationId,updatedCount:rows.length,updatedAt:ts});
  const stmts:D1PreparedStatement[]=[c.env.DB.prepare(`INSERT INTO catalog_bulk_operations
    (id,organization_id,idempotency_key,request_hash,response_json,actor_id,created_at) VALUES(?,?,?,?,?,?,?)`)
    .bind(operationId,p.organizationId,body.idempotencyKey,hash,JSON.stringify(response),p.userId,ts)];
  const data=JSON.stringify(rows);
  stmts.push(c.env.DB.prepare(`INSERT INTO catalog_bulk_operation_lines
   (operation_id,organization_id,variant_id,expected_version,old_price_minor,new_price_minor,old_cost_minor,new_cost_minor)
   SELECT ?,?,json_extract(value,'$.variantId'),json_extract(value,'$.catalogVersion'),json_extract(value,'$.priceMinor'),json_extract(value,'$.newPriceMinor'),json_extract(value,'$.costMinor'),json_extract(value,'$.newCostMinor') FROM json_each(?)`).bind(operationId,p.organizationId,data));
  stmts.push(c.env.DB.prepare(`UPDATE variants SET price_minor=(SELECT new_price_minor FROM catalog_bulk_operation_lines l WHERE l.operation_id=? AND l.variant_id=variants.id),
    cost_minor=(SELECT new_cost_minor FROM catalog_bulk_operation_lines l WHERE l.operation_id=? AND l.variant_id=variants.id),catalog_version=catalog_version+1
    WHERE organization_id=? AND id IN(SELECT variant_id FROM catalog_bulk_operation_lines WHERE operation_id=?)`).bind(operationId,operationId,p.organizationId,operationId));
  if(body.categoryId!==undefined||body.status!==undefined)stmts.push(c.env.DB.prepare(`UPDATE products SET category_id=CASE WHEN ?=1 THEN ? ELSE category_id END,
    status=CASE WHEN ?=1 THEN ? ELSE status END WHERE organization_id=? AND id IN(SELECT DISTINCT product_id FROM variants WHERE organization_id=? AND id IN(SELECT variant_id FROM catalog_bulk_operation_lines WHERE operation_id=?))`)
    .bind(body.categoryId===undefined?0:1,body.categoryId??null,body.status===undefined?0:1,body.status??null,p.organizationId,p.organizationId,operationId));
  stmts.push(c.env.DB.prepare('INSERT INTO audit_log(id,organization_id,actor_id,action,target_id,detail_json,created_at) VALUES(?,?,?,?,?,?,?)')
    .bind(apiId(),p.organizationId,p.userId,'catalog.bulk_updated',operationId,JSON.stringify({variantCount:rows.length}),ts));
  try{await c.env.DB.batch(stmts);}catch(error){const concurrent=await c.env.DB.prepare('SELECT request_hash AS hash,response_json AS response FROM catalog_bulk_operations WHERE organization_id=? AND idempotency_key=?').bind(p.organizationId,body.idempotencyKey).first<{hash:string;response:string}>();if(concurrent){if(concurrent.hash!==hash)fail('DUPLICATE_IDEMPOTENCY_CONFLICT','This bulk-edit reference was already used for another payload.',409);return c.json(JSON.parse(concurrent.response));}if(String(error).includes('CATALOG_BULK_STALE'))fail('CATALOG_BULK_STALE','Catalog changed during commit. No bulk updates were applied.',409);sqlError(error);}
  return c.json(response,201);
});

export default inventoryIntelligence;
