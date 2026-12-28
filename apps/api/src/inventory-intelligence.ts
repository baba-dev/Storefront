import { Hono } from 'hono';
import * as z from 'zod';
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
    l.expected_quantity AS expectedQuantity,l.expected_version AS expectedVersion,v.quantity_scale AS quantityScale,v.quantity_step AS quantityStep,v.unit,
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

const serialKey=(value:string)=>value.trim().toUpperCase().replace(/[\s-]+/g,'');
const validImei=(value:string)=>{
  if(!/^\d{15}$/.test(value))return false;
  const digits=[...value].map(Number);let sum=0;
  for(let i=0;i<14;i++){let n=digits[i]!;if(i%2===1){n*=2;if(n>9)n-=9;}sum+=n;}
  return (10-(sum%10))%10===digits[14];
};

inventoryIntelligence.get('/inventory/serials',async c=>{
  const p=requirePermission(c,'inventory:read'),storeId=c.req.query('storeId')??'',variantId=c.req.query('variantId')??'',status=c.req.query('status')??'';
  if(storeId&&!id.safeParse(storeId).success)fail('VALIDATION_ERROR','Invalid store.',422);
  if(storeId){const store=await c.env.DB.prepare('SELECT 1 FROM stores WHERE id=? AND organization_id=?').bind(storeId,p.organizationId).first();if(!store)fail('NOT_FOUND','Store not found.',404);}
  const rows=await c.env.DB.prepare(`SELECT si.id,si.store_id AS storeId,si.variant_id AS variantId,si.kind,si.identifier,si.status,
    si.warranty_months AS warrantyMonths,si.note,si.received_at AS receivedAt,si.sold_order_id AS soldOrderId,
    si.sold_at AS soldAt,si.warranty_expires_at AS warrantyExpiresAt,p.name AS productName,v.name AS variantName,v.sku
    FROM serial_items si JOIN variants v ON v.id=si.variant_id AND v.organization_id=si.organization_id
    JOIN products p ON p.id=v.product_id AND p.organization_id=v.organization_id
    WHERE si.organization_id=? AND (?='' OR si.store_id=?) AND (?='' OR si.variant_id=?) AND (?='' OR si.status=?)
    ORDER BY si.updated_at DESC LIMIT 500`).bind(p.organizationId,storeId,storeId,variantId,variantId,status,status).all<Record<string,unknown>>();
  return c.json(asData(rows.results));
});

inventoryIntelligence.get('/inventory/serials/lookup',async c=>{
  const p=requirePermission(c,'catalog:read'),key=serialKey(c.req.query('code')??''),storeId=c.req.query('storeId')??'';
  if(!key||key.length>120||(storeId&&!id.safeParse(storeId).success))fail('VALIDATION_ERROR','Invalid serial or IMEI.',422);
  const row=await c.env.DB.prepare(`SELECT si.id AS serialItemId,si.identifier,si.kind,si.warranty_months AS warrantyMonths,
    v.id,v.product_id AS productId,v.name,v.sku,v.barcode,v.unit,v.tax_code AS taxCode,v.price_minor AS priceMinor,
    v.cost_minor AS costMinor,v.tax_rate_bps AS taxRateBps,v.tax_mode AS taxMode,v.currency,v.track_stock AS trackStock,v.tracking_mode AS trackingMode
    FROM serial_items si JOIN variants v ON v.id=si.variant_id AND v.organization_id=si.organization_id
    JOIN products p ON p.id=v.product_id AND p.organization_id=v.organization_id
    WHERE si.organization_id=? AND si.identifier_key=? AND si.status='in_stock' AND p.status='active' AND (?='' OR si.store_id=?)`).bind(p.organizationId,key,storeId,storeId).first<Record<string,unknown>>();
  if(!row)return c.json(asData(null));
  const {serialItemId,identifier,kind,warrantyMonths,...variant}=row;
  if(p.role==='cashier')delete variant.costMinor;
  return c.json(asData({...variant,selectedSerialItem:{id:serialItemId,identifier,kind,warrantyMonths}}));
});

inventoryIntelligence.post('/inventory/serials',async c=>{
  const p=requirePermission(c,'inventory:write');
  const body=parseBody(await jsonBody(c),z.object({storeId:id,variantId:id,kind:z.enum(['serial','imei']),
    identifiers:z.array(z.string().trim().min(3).max(120)).min(1).max(200),warrantyMonths:z.number().int().min(0).max(120).default(0),note:z.string().trim().max(500).optional()}));
  const keys=body.identifiers.map(serialKey);
  if(keys.some(k=>!k)||new Set(keys).size!==keys.length)fail('VALIDATION_ERROR','Duplicate serial or IMEI in this registration.',422);
  if(body.kind==='imei'&&body.identifiers.some(v=>!validImei(serialKey(v))))fail('INVALID_IMEI','IMEI values must be valid 15-digit identifiers with a correct check digit.',422);
  const variant=await c.env.DB.prepare(`SELECT v.track_stock AS trackStock,v.batch_tracking AS batchTracking,v.measurement_mode AS measurementMode,
    EXISTS(SELECT 1 FROM bundle_components bc WHERE bc.organization_id=v.organization_id AND bc.component_variant_id=v.id) AS bundleComponent,COALESCE(sb.quantity,0) AS onHand,
    (SELECT COUNT(*) FROM serial_items si WHERE si.organization_id=v.organization_id AND si.store_id=? AND si.variant_id=v.id AND si.status IN ('in_stock','repair','returned')) AS activeSerials
    FROM variants v LEFT JOIN stock_balances sb ON sb.organization_id=v.organization_id AND sb.store_id=? AND sb.variant_id=v.id
    WHERE v.id=? AND v.organization_id=?`).bind(body.storeId,body.storeId,body.variantId,p.organizationId).first<{trackStock:number;batchTracking:number;measurementMode:string;bundleComponent:number;onHand:number;activeSerials:number}>();
  if(!variant)fail('NOT_FOUND','Item or store stock was not found.',404);
  if(!variant.trackStock)fail('UNTRACKED_STOCK_MOVEMENT','Enable stock tracking before registering exact units.',409);
  if(variant.batchTracking||variant.measurementMode==='weighted'||variant.bundleComponent)fail('TRACKING_MODE_CONFLICT','Serial and batch tracking are mutually exclusive.',409);
  if(Number(variant.activeSerials)+body.identifiers.length>Number(variant.onHand))fail('SERIAL_STOCK_MISMATCH','Registered in-stock identifiers cannot exceed stock on hand.',409);
  const ts=now(),created=body.identifiers.map((identifier,index)=>({id:apiId(),identifier,key:keys[index]!}));
  const stmts:D1PreparedStatement[]=[c.env.DB.prepare("UPDATE variants SET tracking_mode='serial' WHERE id=? AND organization_id=?").bind(body.variantId,p.organizationId)];
  for(const item of created)stmts.push(c.env.DB.prepare(`INSERT INTO serial_items
    (id,organization_id,store_id,variant_id,kind,identifier,identifier_key,status,warranty_months,note,received_at,created_by,updated_at)
    VALUES(?,?,?,?,?,?,?,'in_stock',?,?,?,?,?)`).bind(item.id,p.organizationId,body.storeId,body.variantId,body.kind,item.identifier,item.key,body.warrantyMonths,body.note??null,ts,p.userId,ts));
  stmts.push(c.env.DB.prepare('INSERT INTO audit_log(id,organization_id,actor_id,action,target_id,detail_json,created_at) VALUES(?,?,?,?,?,?,?)')
    .bind(apiId(),p.organizationId,p.userId,'inventory.serials.registered',body.variantId,JSON.stringify({storeId:body.storeId,count:created.length,kind:body.kind}),ts));
  try{await c.env.DB.batch(stmts);}catch(error){sqlError(error);}
  return c.json(asData({created:created.map(i=>({id:i.id,identifier:i.identifier})),trackingMode:'serial'}),201);
});

inventoryIntelligence.patch('/inventory/serials/:id',async c=>{
  const p=requirePermission(c,'inventory:write'),serialId=c.req.param('id');
  const body=parseBody(await jsonBody(c),z.object({status:z.enum(['in_stock','repair','retired']).optional(),note:z.string().trim().max(500).nullish()}));
  const row=await c.env.DB.prepare('SELECT status,note FROM serial_items WHERE id=? AND organization_id=?').bind(serialId,p.organizationId).first<{status:string;note:string|null}>();
  if(!row)fail('NOT_FOUND','Serial item not found.',404);
  const nextStatus=body.status??row.status;
  if((row.status==='sold'||row.status==='returned')&&nextStatus!==row.status)fail('SERIAL_RETURN_REQUIRED','A sold serial must be returned through the order return workflow before it can re-enter stock.',409);
  const ts=now();
  await c.env.DB.batch([
    c.env.DB.prepare('UPDATE serial_items SET status=?,note=?,updated_at=? WHERE id=? AND organization_id=?').bind(nextStatus,body.note===undefined?row.note:body.note,ts,serialId,p.organizationId),
    c.env.DB.prepare('INSERT INTO audit_log(id,organization_id,actor_id,action,target_id,detail_json,created_at) VALUES(?,?,?,?,?,?,?)').bind(apiId(),p.organizationId,p.userId,'inventory.serial.updated',serialId,JSON.stringify({from:row.status,to:nextStatus}),ts)
  ]);
  return c.json(asData({id:serialId,status:nextStatus,note:body.note===undefined?row.note:body.note}));
});

inventoryIntelligence.put('/catalog/variants/:id/tracking-mode',async c=>{
  const p=requirePermission(c,'inventory:write'),variantId=c.req.param('id');
  const body=parseBody(await jsonBody(c),z.object({mode:z.enum(['none','serial'])}));
  const variant=await c.env.DB.prepare(`SELECT track_stock AS trackStock,tracking_mode AS trackingMode,batch_tracking AS batchTracking,measurement_mode AS measurementMode,
    EXISTS(SELECT 1 FROM bundle_components bc WHERE bc.organization_id=variants.organization_id AND bc.component_variant_id=variants.id) AS bundleComponent
    FROM variants WHERE id=? AND organization_id=?`).bind(variantId,p.organizationId).first<{trackStock:number;trackingMode:string;batchTracking:number;measurementMode:string;bundleComponent:number}>();
  if(!variant)fail('NOT_FOUND','Variant not found.',404);
  if(body.mode==='serial'&&(!variant.trackStock||variant.batchTracking||variant.measurementMode==='weighted'||variant.bundleComponent))fail('TRACKING_MODE_CONFLICT','Serial tracking cannot be combined with batch, weighted or bundle-component tracking.',409);
  if(body.mode==='none'){
    const active=await c.env.DB.prepare("SELECT 1 FROM serial_items WHERE organization_id=? AND variant_id=? AND status<>'retired' LIMIT 1").bind(p.organizationId,variantId).first();
    if(active)fail('SERIAL_TRACKING_IN_USE','Retire all serial records before disabling serial tracking.',409);
  }
  await c.env.DB.prepare('UPDATE variants SET tracking_mode=? WHERE id=? AND organization_id=?').bind(body.mode,variantId,p.organizationId).run();
  return c.json(asData({variantId,trackingMode:body.mode}));
});

const batchKey=(value:string)=>value.trim().toUpperCase().replace(/\s+/g,' ');
inventoryIntelligence.get('/inventory/batches',async c=>{
  const p=requirePermission(c,'inventory:read'),storeId=c.req.query('storeId')??'',variantId=c.req.query('variantId')??'';
  if(!id.safeParse(storeId).success)fail('VALIDATION_ERROR','A valid store is required.',422);
  const rows=await c.env.DB.prepare(`SELECT b.id,b.store_id AS storeId,b.variant_id AS variantId,b.batch_number AS batchNumber,
    b.expiry_at AS expiryAt,b.quantity,b.status,b.note,b.received_at AS receivedAt,p.name AS productName,v.name AS variantName,v.sku
    FROM inventory_batches b JOIN variants v ON v.id=b.variant_id AND v.organization_id=b.organization_id
    JOIN products p ON p.id=v.product_id AND p.organization_id=v.organization_id
    WHERE b.organization_id=? AND b.store_id=? AND (?='' OR b.variant_id=?)
    ORDER BY CASE WHEN b.expiry_at IS NULL THEN 1 ELSE 0 END,b.expiry_at,b.received_at`)
    .bind(p.organizationId,storeId,variantId,variantId).all<Record<string,unknown>>();
  return c.json(asData(rows.results));
});

inventoryIntelligence.post('/inventory/batches',async c=>{
  const p=requirePermission(c,'inventory:write');
  const body=parseBody(await jsonBody(c),z.object({storeId:id,variantId:id,batchNumber:z.string().trim().min(1).max(80),
    quantity:z.number().int().positive().max(100000000),expiryAt:z.number().int().positive().nullish(),note:z.string().trim().max(500).optional()}));
  const variant=await c.env.DB.prepare(`SELECT v.track_stock AS trackStock,v.tracking_mode AS trackingMode,v.measurement_mode AS measurementMode,
    EXISTS(SELECT 1 FROM bundle_components bc WHERE bc.organization_id=v.organization_id AND bc.component_variant_id=v.id) AS bundleComponent,COALESCE(sb.quantity,0) AS onHand,
    COALESCE((SELECT SUM(b.quantity) FROM inventory_batches b WHERE b.organization_id=v.organization_id AND b.store_id=? AND b.variant_id=v.id),0) AS assigned
    FROM variants v JOIN stores s ON s.id=? AND s.organization_id=v.organization_id
    LEFT JOIN stock_balances sb ON sb.organization_id=v.organization_id AND sb.store_id=s.id AND sb.variant_id=v.id
    WHERE v.id=? AND v.organization_id=?`).bind(body.storeId,body.storeId,body.variantId,p.organizationId)
    .first<{trackStock:number;trackingMode:string;measurementMode:string;bundleComponent:number;onHand:number;assigned:number}>();
  if(!variant)fail('NOT_FOUND','Item or store not found.',404);
  if(!variant.trackStock)fail('UNTRACKED_STOCK_MOVEMENT','Enable stock tracking before assigning batches.',409);
  if(variant.trackingMode==='serial'||variant.measurementMode==='weighted'||variant.bundleComponent)fail('TRACKING_MODE_CONFLICT','Batch tracking cannot be combined with serial, weighted or bundle-component tracking.',409);
  if(Number(variant.assigned)+body.quantity>Number(variant.onHand))fail('BATCH_STOCK_MISMATCH','Batch quantities cannot exceed stock on hand.',409);
  const batchId=apiId(),ts=now();
  try{await c.env.DB.batch([
    c.env.DB.prepare(`INSERT INTO inventory_batches(id,organization_id,store_id,variant_id,batch_number,batch_key,expiry_at,quantity,status,note,received_at,created_by,updated_at)
      VALUES(?,?,?,?,?,?,?,?, 'active',?,?,?,?)`).bind(batchId,p.organizationId,body.storeId,body.variantId,body.batchNumber,batchKey(body.batchNumber),body.expiryAt??null,body.quantity,body.note??null,ts,p.userId,ts),
    c.env.DB.prepare('UPDATE variants SET batch_tracking=1 WHERE id=? AND organization_id=?').bind(body.variantId,p.organizationId),
    c.env.DB.prepare('INSERT INTO audit_log(id,organization_id,actor_id,action,target_id,detail_json,created_at) VALUES(?,?,?,?,?,?,?)')
      .bind(apiId(),p.organizationId,p.userId,'inventory.batch.registered',batchId,JSON.stringify({storeId:body.storeId,variantId:body.variantId,quantity:body.quantity,expiryAt:body.expiryAt??null}),ts)
  ]);}catch(error){sqlError(error);}
  return c.json(asData({id:batchId,...body,status:'active',receivedAt:ts}),201);
});

inventoryIntelligence.patch('/inventory/batches/:id',async c=>{
  const p=requirePermission(c,'inventory:write'),batchId=c.req.param('id');
  const body=parseBody(await jsonBody(c),z.object({status:z.enum(['active','quarantined']).optional(),expiryAt:z.number().int().positive().nullish(),note:z.string().trim().max(500).nullish()}));
  const current=await c.env.DB.prepare('SELECT status,expiry_at AS expiryAt,note,quantity FROM inventory_batches WHERE id=? AND organization_id=?').bind(batchId,p.organizationId).first<{status:string;expiryAt:number|null;note:string|null;quantity:number}>();
  if(!current)fail('NOT_FOUND','Batch not found.',404);
  if(current.quantity===0&&body.status==='active')fail('BATCH_EXHAUSTED','An exhausted batch cannot be activated.',409);
  const status=body.status??current.status,expiryAt=body.expiryAt===undefined?current.expiryAt:body.expiryAt,note=body.note===undefined?current.note:body.note,ts=now();
  await c.env.DB.batch([
    c.env.DB.prepare('UPDATE inventory_batches SET status=?,expiry_at=?,note=?,updated_at=? WHERE id=? AND organization_id=?').bind(status,expiryAt,note,ts,batchId,p.organizationId),
    c.env.DB.prepare('INSERT INTO audit_log(id,organization_id,actor_id,action,target_id,detail_json,created_at) VALUES(?,?,?,?,?,?,?)').bind(apiId(),p.organizationId,p.userId,'inventory.batch.updated',batchId,JSON.stringify({status,expiryAt}),ts)
  ]);
  return c.json(asData({id:batchId,status,expiryAt,note}));
});

inventoryIntelligence.put('/catalog/variants/:id/batch-tracking',async c=>{
  const p=requirePermission(c,'inventory:write'),variantId=c.req.param('id');
  const body=parseBody(await jsonBody(c),z.object({enabled:z.boolean()}));
  const variant=await c.env.DB.prepare(`SELECT track_stock AS trackStock,tracking_mode AS trackingMode,measurement_mode AS measurementMode,
    EXISTS(SELECT 1 FROM bundle_components bc WHERE bc.organization_id=variants.organization_id AND bc.component_variant_id=variants.id) AS bundleComponent
    FROM variants WHERE id=? AND organization_id=?`).bind(variantId,p.organizationId).first<{trackStock:number;trackingMode:string;measurementMode:string;bundleComponent:number}>();
  if(!variant)fail('NOT_FOUND','Variant not found.',404);
  if(body.enabled&&(!variant.trackStock||variant.trackingMode==='serial'||variant.measurementMode==='weighted'||variant.bundleComponent))fail('TRACKING_MODE_CONFLICT','Batch tracking cannot be combined with serial, weighted or bundle-component tracking.',409);
  if(!body.enabled){const active=await c.env.DB.prepare("SELECT 1 FROM inventory_batches WHERE organization_id=? AND variant_id=? AND quantity>0 LIMIT 1").bind(p.organizationId,variantId).first();if(active)fail('BATCH_TRACKING_IN_USE','Exhaust or quarantine all remaining batches before disabling tracking.',409);}
  await c.env.DB.prepare('UPDATE variants SET batch_tracking=? WHERE id=? AND organization_id=?').bind(body.enabled?1:0,variantId,p.organizationId).run();
  return c.json(asData({variantId,batchTracking:body.enabled}));
});

const validEan13=(code:string)=>{if(!/^\d{13}$/.test(code))return false;const sum=[...code.slice(0,12)].reduce((n,ch,i)=>n+Number(ch)*(i%2===0?1:3),0);return (10-sum%10)%10===Number(code[12]);};
inventoryIntelligence.get('/inventory/scale-lookup',async c=>{
  const p=requirePermission(c,'catalog:read'),code=(c.req.query('code')??'').trim();
  if(!validEan13(code)||!/^2\d/.test(code))return c.json(asData(null));
  const plu=code.slice(2,7),quantity=Number(code.slice(7,12));
  if(quantity<=0)return c.json(asData(null));
  const row=await c.env.DB.prepare(`SELECT v.id,v.product_id AS productId,v.name,v.sku,v.barcode,v.unit,v.tax_code AS taxCode,
    v.price_minor AS priceMinor,v.cost_minor AS costMinor,v.tax_rate_bps AS taxRateBps,v.tax_mode AS taxMode,v.currency,
    v.track_stock AS trackStock,v.tracking_mode AS trackingMode,v.batch_tracking AS batchTracking,
    v.measurement_mode AS measurementMode,v.quantity_scale AS quantityScale,v.price_basis_quantity AS priceBasisQuantity,
    v.quantity_step AS quantityStep,v.scale_plu AS scalePlu,v.is_bundle AS isBundle
    FROM variants v JOIN products pr ON pr.id=v.product_id AND pr.organization_id=v.organization_id
    WHERE v.organization_id=? AND v.scale_plu=? AND v.measurement_mode='weighted' AND pr.status='active'
      AND NOT EXISTS(SELECT 1 FROM variant_scan_codes s
       JOIN variants x ON x.id=s.variant_id AND x.organization_id=s.organization_id
       JOIN products xp ON xp.id=x.product_id AND xp.organization_id=x.organization_id
       WHERE s.organization_id=v.organization_id AND s.scan_key=? AND xp.status='active')`)
    .bind(p.organizationId,plu,code).first<Record<string,unknown>>();
  if(row&&p.role==='cashier')delete row.costMinor;
  return c.json(asData(row&&quantity%Number(row.quantityStep??1)===0?{...row,selectedQuantity:quantity}:null));
});

inventoryIntelligence.put('/catalog/variants/:id/measurement',async c=>{
  const p=requirePermission(c,'catalog:write'),variantId=c.req.param('id');
  const body=parseBody(await jsonBody(c),z.discriminatedUnion('mode',[
    z.object({mode:z.literal('unit')}),
    z.object({mode:z.literal('weighted'),unit:z.enum(['kg','l']),scalePlu:z.string().regex(/^\d{5}$/),quantityStep:z.number().int().min(1).max(1000).default(5)})
  ]));
  const variant=await c.env.DB.prepare(`SELECT v.measurement_mode AS mode,v.tracking_mode AS trackingMode,v.batch_tracking AS batchTracking,
    EXISTS(SELECT 1 FROM bundle_components bc WHERE bc.organization_id=v.organization_id AND bc.component_variant_id=v.id) AS bundleComponent,
    COALESCE((SELECT SUM(sb.quantity) FROM stock_balances sb WHERE sb.organization_id=v.organization_id AND sb.variant_id=v.id),0) AS onHand
    FROM variants v WHERE v.id=? AND v.organization_id=?`).bind(variantId,p.organizationId).first<{mode:string;trackingMode:string;batchTracking:number;bundleComponent:number;onHand:number}>();
  if(!variant)fail('NOT_FOUND','Variant not found.',404);
  if(Number(variant.onHand)!==0&&variant.mode!==body.mode)fail('MEASUREMENT_STOCK_EXISTS','Change measurement mode only when stock is zero, so existing quantities are never reinterpreted.',409);
  if(body.mode==='weighted'&&(variant.trackingMode==='serial'||variant.batchTracking||variant.bundleComponent))fail('TRACKING_MODE_CONFLICT','Weighted products cannot also use serial, batch or bundle-component tracking.',409);
  const ts=now(),weighted=body.mode==='weighted';
  try{await c.env.DB.batch([
    c.env.DB.prepare(`UPDATE variants SET measurement_mode=?,unit=?,quantity_scale=?,price_basis_quantity=?,quantity_step=?,scale_plu=?
      WHERE id=? AND organization_id=?`).bind(body.mode,weighted?body.unit:'pcs',weighted?1000:1,weighted?1000:1,weighted?body.quantityStep:1,weighted?body.scalePlu:null,variantId,p.organizationId),
    c.env.DB.prepare('INSERT INTO audit_log(id,organization_id,actor_id,action,target_id,detail_json,created_at) VALUES(?,?,?,?,?,?,?)')
      .bind(apiId(),p.organizationId,p.userId,'catalog.measurement.updated',variantId,JSON.stringify(body),ts)
  ]);}catch(error){sqlError(error);}
  return c.json(asData({variantId,...body,quantityScale:weighted?1000:1,priceBasisQuantity:weighted?1000:1}));
});

async function bundleDefinitions(c:ApiContext,bundleId=''){
  const p=principal(c);
  const bundles=await c.env.DB.prepare(`SELECT v.id AS variantId,v.sku,v.price_minor AS priceMinor,p.name AS productName,v.name AS variantName
    FROM variants v JOIN products p ON p.id=v.product_id AND p.organization_id=v.organization_id
    WHERE v.organization_id=? AND v.is_bundle=1 AND (?='' OR v.id=?) ORDER BY p.name,v.name`).bind(p.organizationId,bundleId,bundleId)
    .all<Record<string,unknown>>();
  const components=await c.env.DB.prepare(`SELECT bc.bundle_variant_id AS bundleVariantId,bc.component_variant_id AS variantId,bc.quantity,
    p.name AS productName,v.name AS variantName,v.sku FROM bundle_components bc
    JOIN variants v ON v.id=bc.component_variant_id AND v.organization_id=bc.organization_id
    JOIN products p ON p.id=v.product_id AND p.organization_id=v.organization_id
    WHERE bc.organization_id=? AND (?='' OR bc.bundle_variant_id=?) ORDER BY p.name,v.name`).bind(p.organizationId,bundleId,bundleId)
    .all<Record<string,unknown>>();
  return bundles.results.map(bundle=>({...bundle,components:components.results.filter(row=>row.bundleVariantId===bundle.variantId)}));
}
inventoryIntelligence.get('/catalog/bundles',async c=>{requirePermission(c,'catalog:read');return c.json(asData(await bundleDefinitions(c)));});

inventoryIntelligence.put('/catalog/variants/:id/bundle',async c=>{
  const p=requirePermission(c,'catalog:write'),bundleId=c.req.param('id');
  const body=parseBody(await jsonBody(c),z.object({components:z.array(z.object({variantId:id,quantity:z.number().int().positive().max(100000)})).min(1).max(50)}));
  if(new Set(body.components.map(item=>item.variantId)).size!==body.components.length)fail('DUPLICATE_BUNDLE_COMPONENT','A component can appear only once.',422);
  if(body.components.some(item=>item.variantId===bundleId))fail('INVALID_BUNDLE_COMPONENT','A bundle cannot contain itself.',422);
  const bundle=await c.env.DB.prepare(`SELECT v.tracking_mode AS trackingMode,v.batch_tracking AS batchTracking,v.measurement_mode AS measurementMode,
    COALESCE((SELECT SUM(sb.quantity) FROM stock_balances sb WHERE sb.organization_id=v.organization_id AND sb.variant_id=v.id),0) AS onHand,
    EXISTS(SELECT 1 FROM bundle_components bc WHERE bc.organization_id=v.organization_id AND bc.component_variant_id=v.id) AS usedAsComponent
    FROM variants v WHERE v.id=? AND v.organization_id=?`).bind(bundleId,p.organizationId)
    .first<{trackingMode:string;batchTracking:number;measurementMode:string;onHand:number;usedAsComponent:number}>();
  if(!bundle)fail('NOT_FOUND','Bundle item not found.',404);
  if(Number(bundle.onHand)!==0)fail('BUNDLE_STOCK_EXISTS','A bundle cannot hold stock. Adjust its existing quantity to zero first.',409);
  if(bundle.trackingMode==='serial'||bundle.batchTracking||bundle.measurementMode==='weighted'||bundle.usedAsComponent)fail('TRACKING_MODE_CONFLICT','A bundle cannot be serialized, batched, weighted or nested inside another bundle.',409);
  const placeholders=body.components.map(()=>'?').join(',');
  const valid=await c.env.DB.prepare(`SELECT COUNT(*) AS n FROM variants v JOIN products p ON p.id=v.product_id AND p.organization_id=v.organization_id
    WHERE v.organization_id=? AND v.id IN (${placeholders}) AND v.track_stock=1 AND v.is_bundle=0
      AND v.tracking_mode='none' AND v.batch_tracking=0 AND v.measurement_mode='unit' AND p.status='active'`)
    .bind(p.organizationId,...body.components.map(item=>item.variantId)).first<{n:number}>();
  if(Number(valid?.n??0)!==body.components.length)fail('INVALID_BUNDLE_COMPONENT','Components must be active, whole-unit, stock-tracked items without serial or batch tracking.',422);
  const ts=now(),stmts:D1PreparedStatement[]=[
    c.env.DB.prepare('UPDATE variants SET is_bundle=1,track_stock=0 WHERE id=? AND organization_id=?').bind(bundleId,p.organizationId),
    c.env.DB.prepare('DELETE FROM bundle_components WHERE organization_id=? AND bundle_variant_id=?').bind(p.organizationId,bundleId)
  ];
  for(const component of body.components)stmts.push(c.env.DB.prepare('INSERT INTO bundle_components(organization_id,bundle_variant_id,component_variant_id,quantity,created_at) VALUES(?,?,?,?,?)').bind(p.organizationId,bundleId,component.variantId,component.quantity,ts));
  stmts.push(c.env.DB.prepare('INSERT INTO audit_log(id,organization_id,actor_id,action,target_id,detail_json,created_at) VALUES(?,?,?,?,?,?,?)').bind(apiId(),p.organizationId,p.userId,'catalog.bundle.updated',bundleId,JSON.stringify(body),ts));
  try{await c.env.DB.batch(stmts);}catch(error){if(String(error).includes('INVALID_BUNDLE_COMPONENT'))fail('INVALID_BUNDLE_COMPONENT','A component became ineligible before the bundle was saved.',409);sqlError(error);}
  return c.json(asData((await bundleDefinitions(c,bundleId))[0]),200);
});

inventoryIntelligence.delete('/catalog/variants/:id/bundle',async c=>{
  const p=requirePermission(c,'catalog:write'),bundleId=c.req.param('id'),ts=now();
  const result=await c.env.DB.batch([
    c.env.DB.prepare('DELETE FROM bundle_components WHERE organization_id=? AND bundle_variant_id=?').bind(p.organizationId,bundleId),
    c.env.DB.prepare('UPDATE variants SET is_bundle=0,track_stock=1 WHERE id=? AND organization_id=? AND is_bundle=1').bind(bundleId,p.organizationId),
    c.env.DB.prepare('INSERT INTO audit_log(id,organization_id,actor_id,action,target_id,created_at) SELECT ?,?,?,\'catalog.bundle.disabled\',?,? WHERE changes()=1').bind(apiId(),p.organizationId,p.userId,bundleId,ts)
  ]);
  if(Number(result[1]?.meta.changes??0)!==1)fail('NOT_FOUND','Bundle not found.',404);
  return c.json(asData({variantId:bundleId,isBundle:false}));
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
