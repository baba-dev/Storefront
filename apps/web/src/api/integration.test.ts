import {describe,expect,it} from 'vitest';
import {isValidEan13} from '@storefront/domain';
import {chunkCatalogProducts,parseBarcodeAssociationMatrix,parseCatalogCsv,parseCsvCells,parseSpreadsheetMatrix,suggestColumnMapping} from './catalog-import';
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
   variantName:'Small / Black',sku:'TEE-S-BLK',priceMinor:49900,costMinor:25000,taxRateBps:1800,taxMode:'inclusive',initialStock:12,lowStockThreshold:3,taxCode:'6109',
  });
  expect(tee.variants[1]).toMatchObject({
   variantName:'Medium / White',sku:'TEE-M-WHT',priceMinor:59900,costMinor:26000,initialStock:8,lowStockThreshold:2,taxCode:'6109',
  });

  const mug=res.products[1]!;
  expect(mug.status).toBe('archived'); // Published=0
  expect(mug.variants[0]?.taxRateBps).toBe(0); // Tax status=none
 });

 it('groups variants, flags below-cost warning without error, and applies custom column maps',()=>{
  const matrix=[
   ['Item Title','Option','Code','Cost','Sell','GST %','On Hand','UOM','HSN'],
   ['Hoodie','M','HD-M','800','750','12','4','pcs','6110'],
   ['Hoodie','L','HD-L','400','999','12','6','pcs','6110'],
  ];
  const suggested=suggestColumnMapping(matrix[0]!);
  const res=parseSpreadsheetMatrix(matrix,{
   currency:'INR',
   mapping:{...suggested,name:0,variant:1,sku:2,cost:3,price:4,taxRate:5,initialStock:6,unit:7,taxCode:8},
  });
  expect(res.errorCount).toBe(0);
  expect(res.warningCount).toBe(1);
  expect(res.rowPreviews[0]?.warnings[0]).toMatch(/below cost/i);
  expect(res.products).toHaveLength(1);
  expect(res.products[0]?.variants).toHaveLength(2);
  expect(res.products[0]?.variants[0]?.taxRateBps).toBe(1200);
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

 it('normalizes barcodes with EAN-13 0-padding, rejects scientific notation & duplicates, and auto-generates missing EAN-13s',()=>{
  const padRes=parseSpreadsheetMatrix(
   parseCsvCells('Name,SKU,Price,Barcode\nCoffee,COF-1,100,42\nTea,TEA-1,50,\n'),
   {currency:'INR',autoGenerateMissingBarcodes:true,padNumericBarcodesToEan13:true},
  );
  expect(padRes.errorCount).toBe(0);
  expect(padRes.products[0]?.variants[0]?.barcode).toHaveLength(13);
  expect(padRes.products[0]?.variants[0]?.barcode?.startsWith('000000000042')).toBe(true);
  expect(isValidEan13(padRes.products[0]!.variants[0]!.barcode!)).toBe(true);

  const genBarcode=padRes.products[1]?.variants[0]?.barcode;
  expect(genBarcode).toHaveLength(13);
  expect(genBarcode?.startsWith('20')).toBe(true);
  expect(isValidEan13(genBarcode!)).toBe(true);
  expect(padRes.rowPreviews[1]?.barcodeGenerated).toBe(true);

  const badRes=parseSpreadsheetMatrix(
   parseCsvCells('Name,SKU,Price,Barcode\nBadSci,BS-1,10,8.90123E+12\nDup1,D1,10,8901234567890\nDup2,D2,10,8901234567890\n'),
   {currency:'INR'},
  );
  expect(badRes.errorCount).toBe(2);
  expect(badRes.rowPreviews[0]?.error).toMatch(/scientific notation/i);
  expect(badRes.rowPreviews[2]?.error).toMatch(/Duplicate barcode/i);
 });

 it('associates lightweight SKU->Barcode sheets and auto-generates missing EAN-13s without requiring prices',()=>{
  const assoc=parseBarcodeAssociationMatrix(
   parseCsvCells('SKU,Barcode\nESP-250,36000291452\nESP-1KG,\n'),
   {autoGenerateMissingBarcodes:true,padNumericBarcodesToEan13:true},
  );
  expect(assoc.errorCount).toBe(0);
  expect(assoc.associationItems).toHaveLength(2);
  expect(assoc.associationItems?.[0]?.barcode).toBe('0036000291452');
  expect(assoc.associationItems?.[1]?.barcode?.startsWith('20')).toBe(true);
  expect(isValidEan13(assoc.associationItems![1]!.barcode!)).toBe(true);
 });

 it('auto-detects semicolon and tab CSV delimiters and rejects files > 5,000 rows',()=>{
  const semi=parseSpreadsheetMatrix(
   parseCsvCells('Name;SKU;Price;Barcode\nEspresso;ESP-9;150;8901234567890\n'),
   {currency:'INR'},
  );
  expect(semi.errorCount).toBe(0);
  expect(semi.products[0]?.name).toBe('Espresso');

  const tsv=parseBarcodeAssociationMatrix(parseCsvCells('SKU\tBarcode\nESP-9\t42\n'));
  expect(tsv.errorCount).toBe(0);
  expect(tsv.associationItems?.[0]?.barcode).toBe('0000000000420');

  const huge:string[][]=[['Name','SKU','Price'],...Array.from({length:5001},(_,i)=>[`P${i}`,`S${i}`,'10'])];
  expect(()=>parseSpreadsheetMatrix(huge,{currency:'INR'})).toThrow(/5,000/);
 });
});
