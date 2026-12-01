import {describe,expect,it} from 'vitest';
import {parseCatalogCsv} from './catalog-import';
import {normalizeMe,normalizeProduct,normalizeOrder,normalizeReceipt,normalizeSummary,normalizeWoo} from './compat';

describe('CSV to Worker catalog rows',()=>{
 it('preserves quoted names and converts decimal money to integer minor units',()=>{
  const rows=parseCatalogCsv('name,sku,barcode,price\n"Coffee, large",COF-1,123456,12.99\n','INR');
  expect(rows).toEqual([{name:'Coffee, large',sku:'COF-1',barcode:'123456',priceMinor:1299,taxRateBps:0,initialStock:0}]);
 });
 it('supports three-decimal currencies without rounding away value',()=>{
  expect(parseCatalogCsv('name,sku,price\nTea,T-1,1.234','OMR')[0]?.priceMinor).toBe(1234);
 });
 it('supports optional cost column alongside price and stock',()=>{
  const rows=parseCatalogCsv('name,sku,price,cost,stock\nLatte,LAT-1,250,115.50,10','INR');
  expect(rows).toEqual([{name:'Latte',sku:'LAT-1',priceMinor:25000,costMinor:11550,taxRateBps:0,initialStock:10}]);
 });
 it('rejects duplicate SKU in a single batch, including case variants',()=>{
  expect(()=>parseCatalogCsv('name,sku,price\nTea,T-1,1\nTea 2,t-1,1','INR')).toThrow(/Duplicate SKU/);
 });
 it('rejects more than 50 products and invalid values before mutation',()=>{
  const rows=Array.from({length:51},(_,i)=>'P'+i+',S-'+i+',1').join('\n');
  expect(()=>parseCatalogCsv('name,sku,price\n'+rows,'INR')).toThrow(/1–50/);
  expect(()=>parseCatalogCsv('name,sku,price\nBroken,B-1,1.999','INR')).toThrow(/precision/);
 });
});

describe('Backend v1 normalization',()=>{
 it('adapts the actual flat authenticated session without storing credentials',()=>{
  const m=normalizeMe({id:'user-a',email:'retailer@example.com',role:'owner',organizationId:'org-a',
    csrfToken:'csrf',emailVerified:true},{id:'org-a',name:'Shop',currency:'INR',locale:'en-IN'},[]);
  expect(m.user.id).toBe('user-a');
  expect(m.user.email).toBe('retailer@example.com');
  expect(m.organization?.id).toBe('org-a');
  expect(m.csrfToken).toBe('csrf');
 });
 it('maps the flat Worker product list to a variant-bearing view',()=>{
  const p=normalizeProduct({id:'prod-a',name:'Mug',status:'active',categoryId:null,imageAssetId:null,createdAt:1700000000,
    variantId:'var-a',variantName:'Default',sku:'M-1',barcode:null,priceMinor:1299,taxRateBps:500,currency:'INR',stock:2});
  expect(p.active).toBe(true);expect(p.variants[0]?.priceMinor).toBe(1299);
 });
 it('converts authoritative order timestamps and receipts',()=>{
  const base={id:'order-a',storeId:'store-a',registerSessionId:'register-a',status:'completed',
    currency:'INR',subtotalMinor:1000,discountMinor:0,taxMinor:0,totalMinor:1000,createdAt:1700000000};
  const order=normalizeOrder(base);
  expect(order.createdAt).toMatch(/^2023-/);expect(order.totalMinor).toBe(1000);
  const receipt=normalizeReceipt({order:base,store:{name:'Main'},organization:{name:'Shop'}});
  expect(receipt.order.id).toBe('order-a');
 });
 it('does not invent payment breakdown or daily report totals',()=>{
  const report=normalizeSummary({orderCount:1,grossSalesMinor:1299,netSalesMinor:1299,refundedMinor:0,taxMinor:0},'INR');
  expect(report.byDay).toEqual([]);expect(report.byTender).toEqual([]);expect(report.averageOrderMinor).toBe(1299);
 });
 it('treats no WooCommerce connection as disconnected',()=>{
  expect(normalizeWoo(null).connected).toBe(false);
 });
});
