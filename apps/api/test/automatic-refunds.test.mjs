import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {RecoveryStorage} from '../src/storage.mjs';
import {runAutomaticRefundBatch} from '../src/automatic-refunds.mjs';
import {ReconciliationState} from '../src/reconciliation-state.mjs';
import {ReconciliationEvidence} from '../src/reconciliation-evidence.mjs';
import {VerifiedRefundStore} from '../src/refund-store.mjs';
import {isTrustedPublicHorizonOrigin} from '../../../packages/ledger/src/client.ts';

const A='GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF';
const B='GBQGQGB7PX6IMZJB2JJXO7DBKYQIDPJ62GCJK3WIC5OSEXPXWRSTSUCU';
const H=n=>n.toString(16).padStart(64,'0');
const ORIGINAL=H(100),FIRST=H(101),SECOND=H(102);
const payment=(tx,amount,from,to)=>({
 network:'testnet',transactionHash:tx,operationIndex:0,type:'payment',
 source:from,destination:to,amount,stroops:BigInt(amount)*10000000n+'',asset:{type:'native'}
});
const original=payment(ORIGINAL,'10',A,B);
const first=payment(FIRST,'4',B,A);
const second=payment(SECOND,'6',B,A);
const frame=(sequence,payments=[])=>({sequence,hash:H(sequence),previousHash:H(sequence-1),payments});
function lookup(p,ledger){
 return {network:'testnet',transaction:{hash:p.transactionHash,successful:true,ledger,operation_count:1,source_account:p.source,
  memo_type:'hash',memo:Buffer.from('e'.repeat(64),'hex').toString('base64')},
  operations:[{type:'payment',transaction_hash:p.transactionHash,transaction_successful:true,
   from:p.source,to:p.destination,amount:p.amount,asset_type:'native',paging_token:'123'}]};
}
function fixture({accepted=true,other=false}={}){
 const dir=mkdtempSync(join(tmpdir(),'reclaim-auto-')),path=join(dir,'testnet.sqlite');
 const st=new RecoveryStorage(path),db=st.db;
 const seed=(digest,hash)=>{
  const request={network:'testnet',transactionHash:hash,operationIndex:0,originalSender:A,recipient:B,
   returnDestination:A,originalAmount:'10',requestedAmount:'10',asset:{type:'native'}};
  db.prepare(`INSERT INTO recovery_requests
   (digest,network,transaction_hash,operation_index,original_sender,recipient,nonce,canonical_json,signature,expires_at)
   VALUES(?,?,?,?,?,?,?,?,?,?)`).run(digest,'testnet',hash,0,A,B,H(Number.parseInt(digest.slice(0,2),16)),JSON.stringify(request),'signature',2000);
  if(accepted)db.prepare(`INSERT INTO recipient_decisions(request_digest,recipient,decision,signature,signed_at)
    VALUES(?,?,?,?,?)`).run(digest,B,'accept','signature',100);
 };
 const digest='e'.repeat(64);
 seed(digest,ORIGINAL);
 if(other)seed('f'.repeat(64),H(99));
 st.close();
 const done=()=>rmSync(dir,{recursive:true,force:true});
 const open=()=>new DatabaseSync(path);
 const counts=()=>{
  const db=open();
  try {
   return {refunds:db.prepare('SELECT COUNT(*) AS n FROM verified_refunds').get().n,
    checkpoint:new ReconciliationState(db).read('testnet').cursor,
    observed:db.prepare('SELECT COUNT(*) AS n FROM reconciliation_observations').get().n,
    evidence:new ReconciliationEvidence(db).forRequest(digest)};
  }catch(error){if(String(error).includes('no such table'))return {refunds:0,checkpoint:null,observed:0,evidence:[]};throw error;}
  finally{db.close();}
 };
 return {path,digest,done,open,counts};
}
function providers(ledgers,{disagree=false,unavailable=false,reorder=false}={}){
 const transactions=new Map([[ORIGINAL,lookup(original,5)],[FIRST,lookup(first,10)],[SECOND,lookup(second,11)]]);
 const source=frames=>({readAfter:async after=>{
  const selected=frames.filter(f=>f.sequence>after).slice(0,3);
  return {head:11,ledgers:selected};
 }});
 const client=()=>({network:'testnet',lookup:async hash=>{
  if(unavailable)throw Error('simulated timeout');
  if(!transactions.has(hash))throw Error('unknown transaction');
  return structuredClone(transactions.get(hash));
 }});
 const primary={id:'primary-horizon',source:source(ledgers),client:client()};
 const secondary={id:'secondary-independent-horizon',
  source:source(disagree?[{...ledgers[0],hash:H(999)},...ledgers.slice(1)]:reorder?[frame(11),frame(10)]:ledgers),
  client:client()};
 if(unavailable)secondary.client=client();
 if(unavailable)secondary.client.lookup=async()=>{throw Error('simulated timeout');};
 return {primary,secondary};
}
const run=(f,p,opts={})=>runAutomaticRefundBatch({
 dbPath:f.path,startLedger:10,...p,now:100,clock:()=>100,maxLedgers:3,...opts
});
test('full and partial 4+6 refunds are credited and reported with two-source evidence',async()=>{
 const f=fixture();try{
  const p=providers([frame(10,[first]),frame(11,[second])]);
  const result=await run(f,p);
  assert.equal(result.status,'advanced');assert.equal(result.cursor,'11');
  assert.equal(result.verifiedRefunds,2);
  const db=f.open();
  try{
   const progress=new VerifiedRefundStore(db).progress(f.digest);
   assert.equal(progress.status,'refunded');
   assert.equal(progress.refundedStroops,'100000000');
   assert.equal(progress.refundedOperations.length,2);
   const evidence=new ReconciliationEvidence(db).forRequest(f.digest);
   assert.equal(evidence.length,2);
   assert.equal(evidence[0].verification,'two_provider_agreement');
   assert.deepEqual(evidence[0].providers,['primary-horizon','secondary-independent-horizon']);
  }finally{db.close();}
 }finally{f.done();}
});
test('restart, rewind and replay are idempotent for refund identities',async()=>{
 const f=fixture();try{
  const p=providers([frame(10,[first])]);
  await run(f,p);
  const db=f.open();db.exec("UPDATE reconciliation_progress SET cursor=NULL,last_hash=NULL");db.close();
  assert.equal((await run(f,p)).status,'advanced');
  const s=f.counts();assert.equal(s.refunds,1);assert.equal(s.observed,1);
  assert.equal(s.evidence.length,1);
 }finally{f.done();}
});
test('provider ledger disagreement never advances or credits',async()=>{
 const f=fixture();try{
  await assert.rejects(()=>run(f,providers([frame(10,[first])],{disagree:true})));
  const db=f.open();
  assert.equal(new ReconciliationState(db).read('testnet').cursor,null);
  assert.equal(new VerifiedRefundStore(db).progress(f.digest).refundVerified,false);
  db.close();
 }finally{f.done();}
});
test('secondary provider timeout fails closed without changing durable state',async()=>{
 const f=fixture();try{
  await assert.rejects(()=>run(f,providers([frame(10,[first])],{unavailable:true})),/simulated timeout/);
  const db=f.open();
  assert.equal(new ReconciliationState(db).read('testnet').cursor,null);
  assert.equal(new VerifiedRefundStore(db).progress(f.digest).refundVerified,false);
  db.close();
 }finally{f.done();}
});
test('overpayment of 4+6+6 rolls back all credit and checkpoint together',async()=>{
 const f=fixture();try{
  const extra=payment(H(103),'6',B,A);
  const p=providers([frame(10,[first]),frame(11,[second,extra])]);
  // Model a genuine later extra operation in the same ledger.
  for(const client of [p.primary.client,p.secondary.client]){
   const lookupBefore=client.lookup;
   client.lookup=async hash=>hash===extra.transactionHash?lookup(extra,11):lookupBefore(hash);
  }
  await assert.rejects(()=>run(f,p),{code:'overpayment'});
  const db=f.open();
  assert.equal(new ReconciliationState(db).read('testnet').cursor,null);
  assert.equal(new VerifiedRefundStore(db).progress(f.digest).refundVerified,false);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM reconciliation_observations').get().n,0);
  db.close();
 }finally{f.done();}
});
test('unbound or disputed refund memo fails closed even when accounts and asset match',async()=>{
 const f=fixture();try{
  const p=providers([frame(10,[first])]);
  const originalLookup=p.secondary.client.lookup;
  p.secondary.client.lookup=async hash=>{
   const result=await originalLookup(hash);
   if(hash===FIRST)result.transaction.memo=Buffer.from('f'.repeat(64),'hex').toString('base64');
   return result;
  };
  await assert.rejects(()=>run(f,p),{code:'refund_request_memo_mismatch'});
  const db=f.open();
  assert.equal(new ReconciliationState(db).read('testnet').cursor,null);
  assert.equal(new VerifiedRefundStore(db).progress(f.digest).refundVerified,false);
  db.close();
 }finally{f.done();}
});
test('unaccepted requests cannot be automatically marked paid',async()=>{
 const f=fixture({accepted:false});try{
  const out=await run(f,providers([frame(10,[first])]));
  assert.equal(out.verifiedRefunds,0);
  const db=f.open();
  assert.equal(new VerifiedRefundStore(db).progress(f.digest).refundVerified,false);
  db.close();
 }finally{f.done();}
});
test('ambiguity across accepted requests fails closed rather than selecting a refund owner',async()=>{
 const f=fixture({other:true});try{
  await assert.rejects(()=>run(f,providers([frame(10,[first])])),{code:'ambiguous_refund_request'});
  const db=f.open();assert.equal(new ReconciliationState(db).read('testnet').cursor,null);db.close();
 }finally{f.done();}
});
test('reordered or missing ledger and unsupported payment fail closed',async()=>{
 const f=fixture();try{
  await assert.rejects(()=>run(f,providers([frame(11,[first])])),{code:'ledger_gap'});
  await assert.rejects(()=>run(f,providers([frame(10,[{...first,type:'path_payment_strict_receive'}])])),{code:'invalid_payment'});
  const db=f.open();assert.equal(new ReconciliationState(db).read('testnet').cursor,null);db.close();
 }finally{f.done();}
});
test('a held worker lease fences out an overlapping worker',async()=>{
 const f=fixture();try{
  const db=f.open(),state=new ReconciliationState(db),lease=state.acquire('testnet',100,60);
  const out=await run(f,providers([frame(10,[first])]));
  assert.equal(out.status,'busy');
  assert.equal(state.read('testnet').cursor,null);
  state.release('testnet',lease.token,101);db.close();
 }finally{f.done();}
});
test('same provider instance or origin and unsafe URL configuration are rejected',async()=>{
 const f=fixture();try{
  const p=providers([frame(10,[first])]);
  await assert.rejects(()=>run(f,{primary:p.primary,secondary:{...p.secondary,id:p.primary.id}}),{code:'independent_providers_required'});
  assert.equal(isTrustedPublicHorizonOrigin('https://trusted-provider.example.org'),true);
  for(const url of ['http://trusted.org','https://127.0.0.1','https://provider.internal','https://admin@provider.org','https://provider.org/prefix'])
   assert.equal(isTrustedPublicHorizonOrigin(url),false);
 }finally{f.done();}
});
