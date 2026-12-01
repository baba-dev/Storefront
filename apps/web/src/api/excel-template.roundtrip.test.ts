import {describe,it,expect} from 'vitest';
import {buildTemplateSheets,EXCEL_TEMPLATE_HEADERS} from './excel-template';
import {parseSpreadsheetMatrix} from './catalog-import';

// This exercises real OOXML encoding and decoding (not a hand-authored mock).
// Node counterparts use the same serialization core as browser imports.
describe('real Excel product template round-trip',()=>{
 it('writes and reads multi-sheet workbook preserving header, group and exact currency',async()=>{
  const {default:writeXlsx}=await import('write-excel-file/node');
  const {default:readXlsx}=await import('read-excel-file/node');
  const sheets=buildTemplateSheets({currency:'INR',categories:['Beverages','Apparel'],
   defaultTaxRateBps:1800,taxInclusive:false});
  const bytes=await writeXlsx(sheets).toBuffer();
  const decoded=await readXlsx(bytes);
  const products=decoded.find(x=>x.sheet==='Products');
  expect(products).toBeDefined();
  const matrix=products!.data.map(row=>row.map(c=>c===null||c===undefined?'':String(c)));
  expect(matrix[0]).toEqual([...EXCEL_TEMPLATE_HEADERS]);
  const parsed=parseSpreadsheetMatrix(matrix,{currency:'INR'});
  expect(parsed.errorCount).toBe(0);
  expect(parsed.products).toHaveLength(2);
  expect(parsed.products[1]?.variants).toHaveLength(2);
  expect(parsed.products[0]?.variants[0]?.initialStock).toBe(25);
  expect(parsed.products[0]?.variants[0]?.priceMinor).toBe(45000);
  expect(parsed.products[0]?.variants[0]?.costMinor).toBe(24000);
 });
 it('round-trips 0-, 2- and 3-decimal sample prices and costs without scaling errors',async()=>{
  const {default:writeXlsx}=await import('write-excel-file/node');
  const {default:readXlsx}=await import('read-excel-file/node');
  for(const [currency,scale] of [['JPY',1],['INR',100],['KWD',1000]] as const){
   const template=buildTemplateSheets({currency,categories:[],
    defaultTaxRateBps:0,taxInclusive:false});
   const bytes=await writeXlsx(template).toBuffer();
   const workbook=await readXlsx(bytes);
   const sheet=workbook.find(s=>s.sheet==='Products');
   expect(sheet).toBeDefined();
   const matrix=sheet!.data.map(row=>row.map(c=>c===null||c===undefined?'':String(c)));
   const parsed=parseSpreadsheetMatrix(matrix,{currency});
   expect(parsed.errorCount).toBe(0);
   expect(parsed.products).toHaveLength(2);
   expect(parsed.products[0]?.variants[0]).toMatchObject({priceMinor:450*scale,costMinor:240*scale});
   expect(parsed.products[1]?.variants).toMatchObject([
    {priceMinor:799*scale,costMinor:360*scale},
    {priceMinor:799*scale,costMinor:360*scale},
   ]);
  }
 });
});
