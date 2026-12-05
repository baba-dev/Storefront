import {describe,it,expect} from 'vitest';
import {displayChannel,displaySnapshot,parseDisplayMessage} from './display-model';
describe('customer display protocol',()=>{
 it('strips customer identifiers, payment details and arbitrary metadata',()=>{
  const source={name:'Test product',quantity:2,customerName:'Private customer',paymentReference:'SECRET'};
  expect(displaySnapshot(true,[source],'25.00',false)).toEqual({v:1,kind:'snapshot',active:true,demo:false,items:[{name:'Test product',quantity:2}],total:'25.00'});
 });
 it('blanked register does not broadcast previous cart or amount',()=>{expect(displaySnapshot(false,[{name:'Hidden',quantity:1}],'10',false)).toMatchObject({items:[],total:''});});
 it('validates capability and message shape',()=>{expect(displayChannel('bad')).toBeNull();expect(parseDisplayMessage({v:1,kind:'snapshot',active:true,demo:false,total:'10',items:[{name:'x',quantity:-1}]})).toBeNull();expect(parseDisplayMessage({v:1,kind:'end'})).toEqual({v:1,kind:'end'});});
});
