import {describe,it,expect,vi} from 'vitest';
import {FlutterwaveNigerianTransfers} from './flutterwave-transfers.js';
import type {FlutterwaveBillsTransport} from './flutterwave-bills/client.js';
const ref='cvbank_'+'a'.repeat(48);
const intent={bankCode:'044',accountNumber:'0123456789',amountKobo:100_000,reference:ref};
const envelope=(data:unknown)=>({status:200,body:{status:'success',data}});
const setup=(...responses:ReturnType<typeof envelope>[])=>{
 const request=vi.fn<FlutterwaveBillsTransport['request']>();
 for(const r of responses)request.mockResolvedValueOnce(r);
 return {request,client:new FlutterwaveNigerianTransfers({secretKey:'server-test-only',transport:{request}})};
};
describe('Nigerian bank transfers provider contract',()=>{
 it('retrieves real provider codes, keeps leading zeroes, caches only the bank list and verifies the exact account',async()=>{
  const {client,request}=setup(envelope([{code:'044',name:'Access Bank'},{code:'999992',name:'Example bank'}]),envelope({account_number:intent.accountNumber,account_name:'Example Recipient'}));
  expect(await client.listBanks()).toHaveLength(2);
  expect(await client.resolve(intent)).toEqual({bankCode:'044',bankName:'Access Bank',accountNumber:intent.accountNumber,accountName:'Example Recipient'});
  expect(request).toHaveBeenCalledTimes(2);
  expect(request.mock.calls[1]?.[0]).toMatchObject({path:'/v3/accounts/resolve',body:{account_bank:'044',account_number:'0123456789'}});
 });
 it('rejects a provider account substitution and unlisted banks',async()=>{
  const {client}=setup(envelope([{code:'044',name:'Access Bank'}]),envelope({account_number:'1123456789',account_name:'Wrong'}));
  await expect(client.resolve(intent)).rejects.toThrow();
  await expect(client.resolve({...intent,bankCode:'999'})).rejects.toThrow();
 });
 it('quotes integer-kobo fees without silent rounding down or unknown currency',async()=>{
  const {client,request}=setup(envelope([{currency:'NGN',fee:26.875}]),envelope([{currency:'USD',fee:1}]));
  expect(await client.quoteFee(intent.amountKobo)).toBe(2688);
  expect(request.mock.calls[0]?.[0]).toMatchObject({path:'/v3/transfers/fee',query:{amount:'1000',currency:'NGN',type:'account'}});
  await expect(client.quoteFee(intent.amountKobo)).rejects.toThrow();
  await expect(client.quoteFee(123)).rejects.toThrow();
 });
 it('dispatches only once and treats provider acknowledgement as non-settlement evidence',async()=>{
  const {client,request}=setup(envelope({id:123,reference:ref,status:'SUCCESSFUL'}));
  expect(await client.initiate(intent)).toEqual({reference:ref,providerId:'123'});
  expect(request).toHaveBeenCalledTimes(1);
  expect(request.mock.calls[0]?.[0]).toMatchObject({method:'POST',path:'/v3/transfers',body:{reference:ref,account_bank:'044',account_number:'0123456789',amount:1000,currency:'NGN'}});
 });
 it('recovers only independently matched original reference, destination, amount and currency',async()=>{
  const evidence={id:123,reference:ref,account_number:intent.accountNumber,bank_code:intent.bankCode,amount:1000,fee:25,currency:'NGN',debit_currency:'NGN',status:'SUCCESSFUL'};
  const {client,request}=setup(envelope([]),envelope([evidence]),envelope([{...evidence,account_number:'1123456789'}]),envelope([{...evidence,status:'FAILED'}]));
  expect(await client.lookup(intent)).toBeNull();
  expect(await client.lookup(intent)).toEqual({...intent,providerId:'123',feeKobo:2500,state:'successful'});
  await expect(client.lookup(intent)).rejects.toThrow();
  expect((await client.lookup(intent))?.state).toBe('failed');
  expect(request.mock.calls.every(([q])=>q.method==='GET'&&q.query?.reference===ref)).toBe(true);
 });
});
