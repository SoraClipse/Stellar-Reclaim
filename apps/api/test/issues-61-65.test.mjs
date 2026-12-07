import test from 'node:test';
import assert from 'node:assert/strict';
import {RecoveryStorage} from '../src/storage.mjs';
import {VerifiedRefundStore} from '../src/refund-store.mjs';
import {serializeReceiptFromStorage,verifyReceiptIntegrity} from '../src/verifiable-receipts.mjs';
import {RecoveryAnalytics} from '../src/recovery-analytics.mjs';
import {matchPaymentReference} from '../src/payment-reference-matcher.mjs';
import {corroborateLedgerPage,validateIndependentProviders} from '../src/provider-quorum.mjs';
import {runReconciliationWithRetry} from '../src/reconciliation-retry.mjs';
import {ReconciliationState} from '../src/reconciliation-state.mjs';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
const A='GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF';
const B='GBQGQGB7PX6IMZJB2JJXO7DBKYQIDPJ62GCJK3WIC5OSEXPXWRSTSUCU';
const X='GDQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAB4Q';
const h=c=>c.repeat(64);
function fixture(){
 const dir=mkdtempSync(join(tmpdir(),'reclaim-issues-61-65-')),path=join(dir,'state.sqlite');
 const store=new RecoveryStorage(path),db=store.db;
 const add=({digest,hash,from=A,to=B,asset={type:'native'},amount='10',note='SECRET NEVER EXPOSE'}={})=>{
  const request={network:'testnet',transactionHash:hash,operationIndex:0,originalSender:from,recipient:to,
   returnDestination:from,asset,requestedAmount:amount,originalAmount:amount,notes:note};
  db.prepare(`INSERT INTO recovery_requests(digest,network,transaction_hash,operation_index,original_sender,recipient,nonce,canonical_json,signature,expires_at)
    VALUES(?,?,?,?,?,?,?,?,?,?)`).run(digest,'testnet',hash,0,from,to,h('e'),JSON.stringify(request),'sig',5000);
 };
 const close=()=>{store.close();rmSync(dir,{recursive:true,force:true});};
 return {db,add,close,path};
}
test('verifiable receipt redacts private notes and detects tampering without conflating acceptance and settlement',()=>{
 const f=fixture();try{
  f.add({digest:h('a'),hash:h('b')});
  let receipt=serializeReceiptFromStorage(f.db,h('a'));
  assert.equal(verifyReceiptIntegrity(receipt),true);
  assert.equal(receipt.settlementVerified,false);
  assert.equal(JSON.stringify(receipt).includes('SECRET'),false);
  f.db.prepare('INSERT INTO recipient_decisions(request_digest,recipient,decision,signature,signed_at) VALUES(?,?,?,?,?)').run(h('a'),B,'accept','sig',100);
  receipt=serializeReceiptFromStorage(f.db,h('a'));
  assert.equal(receipt.status,'accept');assert.equal(receipt.settlementVerified,false);
  const changed={...receipt,status:'refunded'};
  assert.equal(verifyReceiptIntegrity(changed),false);
  const credit=new VerifiedRefundStore(f.db);
  credit.apply({digest:h('a'),refund:{network:'testnet',transactionHash:h('c'),operationIndex:1,stroops:'40000000'},at:200});
  receipt=serializeReceiptFromStorage(f.db,h('a'));
  assert.equal(receipt.settlementVerified,true);
  assert.equal(receipt.refunds[0].transactionHash,h('c'));assert.equal(receipt.refunds[0].operationIndex,1);
  assert.equal(verifyReceiptIntegrity(receipt),true);
 }finally{f.close();}
});
test('analytics aggregate in integer stroops by issuer-qualified asset and never leak unrelated requests',()=>{
 const f=fixture();try{
  const usd={type:'credit',code:'USD',issuer:A};
  f.add({digest:h('a'),hash:h('1'),asset:usd,amount:'2.0000001'});
  f.add({digest:h('b'),hash:h('2'),asset:usd,amount:'3'});
  f.add({digest:h('c'),hash:h('3'),from:B,to:X,amount:'19',note:'private-notes'});
  const analytics=new RecoveryAnalytics(f.db).forAccount(A);
  assert.equal(analytics.requestCount,2);assert.equal(analytics.byAsset.length,1);
  assert.equal(analytics.byAsset[0].requestedAmount,'5.0000001');
  assert.equal(JSON.stringify(analytics).includes(h('c')),false);
  assert.equal(JSON.stringify(analytics).includes('private-notes'),false);
  assert.throws(()=>new RecoveryAnalytics(f.db).forAccount('INVALID'));
 }finally{f.close();}
});
test('memo match never substitutes for exact operation identity and ambiguity needs confirmation',()=>{
 const digest=h('d'),tx=h('b');
 const candidate={digest,network:'testnet',status:'accept',transactionHash:tx,operationIndex:2};
 const input={memoType:'hash',memo:Buffer.from(digest,'hex').toString('base64'),network:'testnet',
  transactionHash:tx,operationIndex:2,candidates:[candidate]};
 assert.equal(matchPaymentReference(input).status,'matched');
 assert.equal(matchPaymentReference({...input,operationIndex:1}).status,'unmatched');
 assert.equal(matchPaymentReference({...input,candidates:[candidate,candidate]}).status,'ambiguous');
 assert.throws(()=>matchPaymentReference({...input,memoType:'text'}));
 assert.throws(()=>matchPaymentReference({...input,transactionHash:'invalid'}));
});
test('independent provider quorum records provenance and fails closed on divergence or reused operator',async()=>{
 const page={head:10,ledgers:[{sequence:9,hash:h('a'),previousHash:h('b'),payments:[]}]};
 const provider=(id,origin,operator)=>({id,origin,operator,attestedIndependent:true,source:{readAfter:async()=>structuredClone(page)}});
 const a=provider('a','https://horizon-one.example.org','operator-a');
 const b=provider('b','https://horizon-two.example.net','operator-b');
 const out=await corroborateLedgerPage(a,b,8,3);
 assert.equal(out.provenance.firstLedger,9);assert.equal(out.provenance.agreement,'exact_page');
 assert.throws(()=>validateIndependentProviders(a,{...b,operator:'operator-a'}),/not_independent/);
 b.source.readAfter=async()=>({...page,ledgers:[{...page.ledgers[0],hash:h('c')}]});
 await assert.rejects(corroborateLedgerPage(a,b,8,3),/provider_disagreement/);
});
test('reconciliation retries only bounded transient upstream errors; never retries persistence faults',async()=>{
 let n=0;
 const value=await runReconciliationWithRetry(async()=>{if(++n<3)throw Object.assign(Error('upstream'),{code:'provider_unavailable'});return 7;});
 assert.equal(value,7);assert.equal(n,3);
 n=0;await assert.rejects(runReconciliationWithRetry(async()=>{n++;throw Object.assign(Error('write failed'),{code:'database_error'});}),/write failed/);
 assert.equal(n,1);
});
test('durable cursor rollback on persistence exception; restart and duplicate backfill do not advance twice',()=>{
 const f=fixture();try{
  const state=new ReconciliationState(f.db);
  const lease=state.acquire('testnet',100,30);
  assert.throws(()=>state.commitPage('testnet',lease.token,null,'10',h('a'),101,()=>{
   f.db.exec('CREATE TABLE IF NOT EXISTS replayed(id INTEGER PRIMARY KEY)');
   f.db.prepare('INSERT INTO replayed(id) VALUES(1)').run();
   throw Error('persist failed');
  }),/persist failed/);
  assert.equal(state.read('testnet').cursor,null);
  state.commitPage('testnet',lease.token,null,'10',h('a'),102,()=>{
   f.db.exec('CREATE TABLE IF NOT EXISTS replayed(id INTEGER PRIMARY KEY)');
   f.db.prepare('INSERT OR IGNORE INTO replayed(id) VALUES(1)').run();
  });
  assert.equal(state.read('testnet').cursor,'10');
  assert.throws(()=>state.commitPage('testnet',lease.token,'10','10',h('a'),103,()=>{}),/non_monotonic_cursor/);
  state.release('testnet',lease.token,104);
 }finally{f.close();}
});
