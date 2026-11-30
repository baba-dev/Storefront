/** Server currency scale: Intl data supplies ISO-4217 tender minor units. */
export function currencyMinorDigits(code:string):number{
 if(!/^[A-Z]{3}$/.test(code) || !Intl.supportedValuesOf('currency').includes(code))
  throw new RangeError('Unsupported ISO currency');
 const digits=new Intl.NumberFormat('en',{style:'currency',currency:code}).resolvedOptions().maximumFractionDigits ?? -1;
 // The first release does not support 4+ decimal currency scales.
 if(!Number.isInteger(digits)||digits<0||digits>3)
  throw new RangeError('Currency scale is not supported');
 return digits;
}
export function assertCurrencyMinor(minor:number,currency:string):number {
 currencyMinorDigits(currency);
 if(!Number.isSafeInteger(minor)||minor<0)throw new RangeError('Amount must be safe nonnegative integer minor units');
 return minor;
}
