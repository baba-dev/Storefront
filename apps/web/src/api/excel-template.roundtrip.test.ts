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
  const blob=await writeXlsx(sheets).toBlob();
  const decoded=await readXlsx(Buffer.from(await blob.arrayBuffer()));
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
 it('keeps zero-decimal and three-decimal samples priced in major units',()=>{
  for(const currency of ['JPY','KWD']){
   const template=buildTemplateSheets({currency,categories:[],
    defaultTaxRateBps:0,taxInclusive:false});
   expect((template[0]?.data[1] as Array<{value?:number}>)[6]?.value).toBe(450);
   expect((template[0]?.data[2] as Array<{value?:number}>)[6]?.value).toBe(799);
  }
 });
});
