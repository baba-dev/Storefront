import {describe,it,expect} from 'vitest';
import {assertCurrencyMinor,currencyMinorDigits} from './currency';
describe('ISO currency minor-unit scale',()=>{
 it('supports zero-, two- and three-decimal currencies',()=>{
  expect(currencyMinorDigits('JPY')).toBe(0);
  expect(currencyMinorDigits('INR')).toBe(2);
  expect(currencyMinorDigits('OMR')).toBe(3);
 });
 it('rejects unsupported ISO tokens and unsafe fractions',()=>{
  expect(()=>currencyMinorDigits('ZZZ')).toThrow();
  expect(()=>currencyMinorDigits('inr')).toThrow();
  expect(()=>assertCurrencyMinor(1.5,'INR')).toThrow();
  expect(assertCurrencyMinor(1234,'OMR')).toBe(1234);
 });
});
