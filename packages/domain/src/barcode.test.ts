import {describe,it,expect} from 'vitest';
import {encodeBarcode,generateInternalEan13,isValidEan13,barcodeQuietZones,scanCodeKey} from './barcode';
describe('identity-preserving barcode encoding',()=>{
 it.each([['4006381333931','ean13',95],['036000291452','upca',95],['96385074','ean8',67],['42','code128',57]] as const)('preserves %s',(value,format,length)=>{
  const enc=encodeBarcode(value);
  expect(enc.value).toBe(value);expect(enc.format).toBe(format);
  if(format!=='code128')expect(enc.modules).toHaveLength(length);
 });
 it('rejects malformed explicit GS1 codes instead of repairing them',()=>{
  expect(()=>encodeBarcode('42','ean13')).toThrow();
  expect(()=>encodeBarcode('4006381333932','ean13')).toThrow();
  expect(()=>encodeBarcode('03600029145','upca')).toThrow();
  expect(()=>encodeBarcode('9638507','ean8')).toThrow();
 });
 it('preserves invalid-checksum legacy numeric identifiers with Code 128',()=>expect(encodeBarcode('4006381333932').value).toBe('4006381333932'));
 it('rejects controls, non-ASCII, whitespace and oversized identifiers',()=>{
  for(const v of ['', ' A','A ', 'A\nB','é','x'.repeat(81)])expect(()=>encodeBarcode(v)).toThrow();
 });
 it('allocates restricted-circulation candidates with a valid check digit',()=>{
  for(let i=0;i<20;i++){const code=generateInternalEan13();expect(code.startsWith('20')).toBe(true);expect(isValidEan13(code)).toBe(true);}
 });
 it('preserves short codes and treats only UPC/EAN equivalence and ASCII case as the same key',()=>{
  expect(scanCodeKey('0036000291452')).toBe(scanCodeKey('036000291452'));
  expect(scanCodeKey('42')).not.toBe(scanCodeKey('0000000000042'));
  expect(scanCodeKey(' ABC ')).toBe('abc');
 });
 it('retains Code 128 quiet zones',()=>expect(barcodeQuietZones('code128')).toEqual([10,10]));
});
