import {describe,expect,it} from 'vitest';
import {chunkCatalogProducts,parseCatalogCsv,parseCsvCells,parseSpreadsheetMatrix,suggestColumnMapping} from './catalog-import';
import {EXCEL_TEMPLATE_HEADERS,buildTemplateSheets} from './excel-template';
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

describe('Excel template, WooCommerce CSV & custom spreadsheet import',()=>{
 it('parses WooCommerce simple, variable + variation exports with HTML strip and sale price',()=>{
  const wooCsv=[
   'ID,Type,SKU,Name,Published,Short description,Tax status,Manage stock?,Stock,Low stock amount,Sale price,Regular price,Categories,Brands,Parent,Attribute 1 values,Attribute 2 values,Meta: _wc_cog_cost,Meta: _hsn_code',
   '100,variable,TEE-PARENT,Classic Cotton Tee,1,<p>Soft <b>cotton</b> shirt</p>,taxable,0,,,,599,"Apparel, Apparel > Tops",StorefrontWear,,,,,6109',
   '101,variation,TEE-S-BLK,,1,,taxable,1,12,3,499,599,,,id:100,Small,Black,250,6109',
   '102,variation,TEE-M-WHT,,1,,taxable,1,8,2,,599,,,TEE-PARENT,Medium,White,260,',
   '103,simple,MUG-WOO,Ceramic Mug,0,Plain white mug,none,1,5,2,,299,Home > Kitchen,CraftCo,,,,,',
   '104,external,EXT-1,Partner Item,1,,taxable,0,,,,999,Home,,,,,,',
  ].join('\n');
  const res=parseSpreadsheetMatrix(parseCsvCells(wooCsv),{currency:'INR',defaultTaxRateBps:1800,taxInclusive:true});
  expect(res.format).toBe('woocommerce');
  expect(res.errorCount).toBe(0);
  expect(res.warningCount).toBe(1); // skipped external item
  expect(res.products).toHaveLength(2);

  const tee=res.products[0]!;
  expect(tee.name).toBe('Classic Cotton Tee');
  expect(tee.category).toBe('Apparel');
  expect(tee.brand).toBe('StorefrontWear');
  expect(tee.description).toBe('Soft cotton shirt');
  expect(tee.variants).toHaveLength(2);
  expect(tee.variants[0]).toMatchObject({
   variantName:'Small / Black',sku:'TEE-S-BLK',priceMinor:49900,costMinor:25000,taxRateBps:1800,initialStock:12,lowStockThreshold:3,taxCode:'6109',
  });
  expect(tee.variants[0]?.taxMode).toBeUndefined(); // preserve existing SKU tax mode when Woo export omits it
  expect(tee.variants[1]).toMatchObject({
   variantName:'Medium / White',sku:'TEE-M-WHT',priceMinor:59900,costMinor:26000,initialStock:8,lowStockThreshold:2,taxCode:'6109',
  });

  const mug=res.products[1]!;
  expect(mug.status).toBe('archived'); // Published=0
  expect(mug.variants[0]?.taxRateBps).toBe(0); // Tax status=none
 });

 it('groups variants, flags below-cost warning without error, and applies custom column maps',()=>{
  const matrix=[
   ['Item Title','Option','Code','Cost','Sell','GST %','On Hand','UOM','HSN','Product Group'],
   ['Hoodie','M','HD-M','800','750','12','4','pcs','6110','HOODIE-ONE'],
   ['Hoodie','L','HD-L','400','999','12','6','pcs','6110','HOODIE-ONE'],
  ];
  const suggested=suggestColumnMapping(matrix[0]!);
  const res=parseSpreadsheetMatrix(matrix,{
   currency:'INR',
   mapping:{...suggested,name:0,variant:1,sku:2,cost:3,price:4,taxRate:5,initialStock:6,unit:7,taxCode:8,group:9},
  });
  expect(res.errorCount).toBe(0);
  expect(res.warningCount).toBe(1);
  expect(res.rowPreviews[0]?.warnings[0]).toMatch(/below cost/i);
  expect(res.products).toHaveLength(1);
  expect(res.products[0]?.variants).toHaveLength(2);
  expect(res.products[0]?.variants[0]?.taxRateBps).toBe(1200);
 });

 it('refuses missing WooCommerce prices instead of silently zeroing live catalog prices',()=>{
  const matrix=[['ID','Type','Name','SKU','Regular price','Parent'],
   ['10','simple','Missing price','WOO-MISSING','',''],
   ['11','simple','Explicit free','WOO-FREE','0',''],
   ['12','variable','Tee Parent','WOO-PARENT','',''],
   ['13','variation','','WOO-CHILD','','id:12']];
  const result=parseSpreadsheetMatrix(matrix,{currency:'INR'});
  expect(result.errorCount).toBe(2);
  expect(result.products).toHaveLength(1);
  expect(result.products[0]?.variants[0]).toMatchObject({sku:'WOO-FREE',priceMinor:0});
  expect(result.rowPreviews.filter(row=>row.error)).toHaveLength(2);
  expect(result.rowPreviews.filter(row=>row.error).every(row=>/price/i.test(row.error!))).toBe(true);
 });
 it('rejects custom positive opening stock when tracking is disabled',()=>{
  const parsed=parseSpreadsheetMatrix([
   ['Name','SKU','Price','Track Stock','Opening Stock'],
   ['Untracked physical stock','NO-TRACK','10','no','4']
  ],{currency:'INR'});
  expect(parsed.errorCount).toBe(1);
  expect(parsed.products).toHaveLength(0);
  expect(parsed.rowPreviews[0]?.error).toMatch(/opening stock/i);
 });
 it('rejects invalid WooCommerce stock instead of rounding negative or decimal quantities',()=>{
  const matrix=[['Type','ID','Name','SKU','Regular price','Manage stock?','Stock'],
    ['simple','10','Bad Stock','ST-NEG','15','yes','-7'],
    ['simple','11','Fraction Stock','ST-FRAC','15','yes','3.5']];
  const res=parseSpreadsheetMatrix(matrix,{currency:'INR'});
  expect(res.errorCount).toBe(2);
  expect(res.products).toHaveLength(0);
  expect(res.rowPreviews.every(r=>r.error?.includes('stock'))).toBe(true);
 });
 it('keeps same-name products separate without an explicit stable group key',()=>{
  const res=parseSpreadsheetMatrix([
   ['Name','SKU','Price','Cost','Stock'],
   ['Generic Item','G-A','0.29','','0'],
   ['Generic Item','G-B','0.57','','0'],
  ],{currency:'INR'});
  expect(res.products).toHaveLength(2);
  expect(res.products[0]?.variants[0]).toMatchObject({priceMinor:29,stockProvided:true});
  expect(res.products[0]?.variants[0]?.costMinor).toBeUndefined();
  expect(res.products[0]?.variants[0]?.taxRateBps).toBeUndefined();
  expect(()=>parseSpreadsheetMatrix([
   ['Name','SKU','Price'],['Bad','BAD','0.299']
  ],{currency:'INR'})).not.toThrow(); // row-localized error rather than crash
  const invalid=parseSpreadsheetMatrix([['Name','SKU','Price'],['Bad','BAD','0.299']],{currency:'INR'});
  expect(invalid.errorCount).toBe(1);
 });
 it('renders JPY template values at correct major currency units',()=>{
  const jp=buildTemplateSheets({currency:'JPY',categories:[],defaultTaxRateBps:0,taxInclusive:false});
  expect((jp[0]?.data[1] as Array<{value?:unknown}>)[6]?.value).toBe(450);
  expect((jp[0]?.data[2] as Array<{value?:unknown}>)[6]?.value).toBe(799);
 });

 it('builds a two-sheet Excel starter template matching parser column aliases and chunks large catalogs',()=>{
  const sheets=buildTemplateSheets({currency:'INR',categories:['Beverages','Apparel'],defaultTaxRateBps:1800,taxInclusive:false});
  expect(sheets).toHaveLength(2);
  expect(sheets[0]?.sheet).toBe('Products');
  expect(sheets[1]?.sheet).toBe('Guide & Categories');
  const map=suggestColumnMapping([...EXCEL_TEMPLATE_HEADERS]);
  expect(map.name).toBeGreaterThanOrEqual(0);
  expect(map.sku).toBeGreaterThanOrEqual(0);
  expect(map.price).toBeGreaterThanOrEqual(0);
  expect(map.unit).toBeGreaterThanOrEqual(0);
  expect(map.taxCode).toBeGreaterThanOrEqual(0);

  const many=Array.from({length:65},(_,i)=>({name:`Prod ${i}`,variants:[{sku:`SKU-${i}`,priceMinor:1000}]}));
  const chunks=chunkCatalogProducts(many,50,150);
  expect(chunks.map((c)=>c.length)).toEqual([50,15]);
 });
});
