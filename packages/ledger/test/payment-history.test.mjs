import test from 'node:test';
import assert from 'node:assert/strict';
import {Networks} from '@stellar/stellar-sdk';
import {WalletPaymentHistory,historyCursor} from '../src/wallet-payment-history.ts';
const A='GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF';
const B='GBQGQGB7PX6IMZJB2JJXO7DBKYQIDPJ62GCJK3WIC5OSEXPXWRSTSUCU';
const tx='a'.repeat(64);
const payment=(token,overrides={})=>({type:'payment',transaction_hash:tx,transaction_successful:true,
 from:A,to:B,amount:'2.1234567',asset_type:'native',paging_token:token,id:token,ledger:900,transaction_operation_index:0,...overrides});
function transport(rows,options={}){
 const urls=[];
 const fn=async(url,init)=>{urls.push(url);
  if(options.timeout)return new Promise((resolve,reject)=>init.signal.addEventListener('abort',()=>reject(Error('aborted')),{once:true}));
  const path=new URL(url).pathname;
  if(path==='/')return Response.json({network_passphrase:options.public?'Public Global Stellar Network ; September 2015':Networks.TESTNET});
  return Response.json({_embedded:{records:rows}});
 };
 return {fn,urls};
}
test('account-scoped cursor payment history has exact identity and never accepts user-selected hosts',async()=>{
 const t=transport([payment('200'),payment('199',{transaction_hash:'b'.repeat(64),transaction_operation_index:2})]);
 const service=new WalletPaymentHistory(t.fn);
 const page=await service.list(A,null,2);
 assert.equal(page.network,'testnet');assert.equal(page.payments.length,2);
 assert.equal(page.payments[1].operationIndex,2);assert.equal(page.nextCursor,'199');
 assert.match(t.urls[1],new RegExp('/accounts/'+A+'/payments'));
 assert.ok(t.urls.every(u=>u.startsWith('https://horizon-testnet.stellar.org')));
 const nextTransport=transport([payment('198',{transaction_hash:'c'.repeat(64)}),payment('197',{transaction_hash:'d'.repeat(64)})]);
 const next=await new WalletPaymentHistory(nextTransport.fn).list(A,page.nextCursor,2);
 assert.equal(next.payments.length,2);assert.equal(next.nextCursor,'197');
 assert.throws(()=>historyCursor('1&limit=999'));
 await assert.rejects(service.list('invalid'));
 await assert.rejects(service.list(A,null,51));
});
test('wrong account, network, cursor ordering and mixed operation identity are rejected',async()=>{
 const t=transport([payment('200',{from:B,to:B})]);
 await assert.rejects(new WalletPaymentHistory(t.fn).list(A),/Cross-account/);
 await assert.rejects(new WalletPaymentHistory(transport([], {public:true}).fn).list(A),/network mismatch/);
 await assert.rejects(new WalletPaymentHistory(transport([payment('200'),payment('201')]).fn).list(A),/cursor/);
 await assert.rejects(new WalletPaymentHistory(transport([payment('200'),payment('199',{transaction_hash:tx})]).fn).list(A),/Duplicate/);
});
test('bounded request timeout and oversized responses fail closed',async()=>{
 const t=transport([], {timeout:true});
 await assert.rejects(new WalletPaymentHistory(t.fn,100).list(A),/timeout|unavailable/i);
 const giant=async()=>new Response('x'.repeat(262145),{headers:{'content-type':'application/json'}});
 await assert.rejects(new WalletPaymentHistory(giant).list(A),/too large/);
});
