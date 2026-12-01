/** RFC4180-style CSV reader for explicit product import. No browser-side financial authority. */
export type CatalogRow={
  name:string;sku:string;barcode?:string;priceMinor:number;costMinor?:number;taxRateBps:number;initialStock:number;
};
function parseCells(source:string):string[][]{
  const result:string[][]=[];let row:string[]=[],cell='',quoted=false;
  const text=source.replace(/^\uFEFF/,'');
  for(let i=0;i<text.length;i++){
    const c=text[i]!;
    if(c==='"'){
      if(quoted&&text[i+1]==='"'){cell+='"';i++;}else if(!quoted&&cell.trim()===''){quoted=true;}else if(quoted){quoted=false;}else throw new Error('Invalid CSV quoting at character '+(i+1));
    }else if(c===','&&!quoted){row.push(cell);cell='';}
    else if((c==='\r'||c==='\n')&&!quoted){if(c==='\r'&&text[i+1]==='\n')i++;row.push(cell);if(row.some(v=>v.trim()))result.push(row);row=[];cell='';}
    else cell+=c;
  }
  if(quoted)throw new Error('CSV has an unclosed quoted field.');
  row.push(cell);if(row.some(v=>v.trim()))result.push(row);
  return result;
}
export function parseCatalogCsv(csv:string,currency:string):CatalogRow[]{
  const table=parseCells(csv);const headers=table.shift()?.map(s=>s.trim().toLowerCase());
  if(!headers)throw new Error('CSV file is empty.');
  const column=(names:string[])=>names.map(n=>headers.indexOf(n)).find(i=>i>=0)??-1;
  const nameCol=column(['name','product','product name']);
  const skuCol=column(['sku','item code']);
  const priceCol=column(['price','price minor','priceminor']);
  const costCol=column(['cost','cost minor','costminor','unit cost']);
  const barcodeCol=column(['barcode','ean','upc']);
  const taxCol=column(['tax rate','taxratebps','tax bps']);
  const stockCol=column(['stock','initialstock','initial stock']);
  if(nameCol<0||skuCol<0||priceCol<0)throw new Error('CSV requires name, SKU and price columns.');
  if(table.length<1||table.length>50)throw new Error('Import 1–50 products per batch.');
  const precision=new Intl.NumberFormat('en',{style:'currency',currency}).resolvedOptions().maximumFractionDigits ?? 2;
  const factor=10**precision;
  const rows=table.map((r,index)=>{
    const name=(r[nameCol]??'').trim(),sku=(r[skuCol]??'').trim();
    const raw=(r[priceCol]??'').trim();
    const pattern=priceCol>=0 && /minor/i.test(headers[priceCol]??'');
    if(!name||!sku)throw new Error('Row '+(index+2)+': product name and SKU are required.');
    if(!/^\d+(?:\.\d+)?$/.test(raw))throw new Error('Row '+(index+2)+': invalid price.');
    if(!pattern&&((raw.split('.')[1]??'').length>precision))throw new Error('Row '+(index+2)+': price exceeds currency precision.');
    const priceMinor=pattern?Number(raw):Math.round(Number(raw)*factor);
    let costMinor:number|undefined;
    if(costCol>=0&&(r[costCol]??'').trim()!==''){
      const rawCost=(r[costCol]??'0').trim();
      const costPattern=/minor/i.test(headers[costCol]??'');
      if(!/^\d+(?:\.\d+)?$/.test(rawCost))throw new Error('Row '+(index+2)+': invalid cost.');
      if(!costPattern&&((rawCost.split('.')[1]??'').length>precision))throw new Error('Row '+(index+2)+': cost exceeds currency precision.');
      costMinor=costPattern?Number(rawCost):Math.round(Number(rawCost)*factor);
    }
    const taxValue=taxCol>=0?(r[taxCol]??'0').trim():'0';
    const stockValue=stockCol>=0?(r[stockCol]??'0').trim():'0';
    const taxRateBps=Number(taxValue),initialStock=Number(stockValue);
    if(!Number.isSafeInteger(priceMinor)||priceMinor<0||(costMinor!==undefined&&(!Number.isSafeInteger(costMinor)||costMinor<0))||!Number.isInteger(taxRateBps)||taxRateBps<0||taxRateBps>10000||!Number.isInteger(initialStock)||initialStock<0)throw new Error('Row '+(index+2)+': invalid price, cost, tax basis points or opening stock.');
    const barcode=barcodeCol>=0?(r[barcodeCol]??'').trim():'';return {name,sku,priceMinor,...(costMinor!==undefined?{costMinor}:{}),taxRateBps,initialStock,...(barcode?{barcode}:{})};
  });
  const seen=new Set<string>();for(const r of rows){const key=r.sku.toLowerCase();if(seen.has(key))throw new Error('Duplicate SKU in CSV: '+r.sku);seen.add(key);}
  return rows;
}
