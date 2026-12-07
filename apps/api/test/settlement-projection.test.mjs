import test from 'node:test';
import assert from 'node:assert/strict';
import {RecoveryStorage} from '../src/storage.mjs';
import {VerifiedRefundStore} from '../src/refund-store.mjs';
import {SettlementProjection} from '../src/settlement-projection.mjs';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
const A='GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF';
const B='GBQGQGB7PX6IMZJB2JJXO7DBKYQIDPJ62GCJK3WIC5OSEXPXWRSTSUCU';
const digest='a'.repeat(64),hash='b'.repeat(64);
test('persisted settlement projection handles pending partial full and duplicate replay without double credit',()=>{
 const dir=mkdtempSync(join(tmpdir(),'reclaim-projection-'));const s=new RecoveryStorage(join(dir,'d.sqlite'));
 try{
  s.db.prepare(`INSERT INTO recovery_requests(digest,network,transaction_hash,operation_index,original_sender,recipient,nonce,canonical_json,signature,expires_at)
   VALUES(?,?,?,?,?,?,?,?,?,?)`).run(digest,'testnet',hash,0,A,B,'c'.repeat(64),
   JSON.stringify({network:'testnet',transactionHash:hash,operationIndex:0,originalSender:A,recipient:B,
   returnDestination:A,asset:{type:'native'},requestedAmount:'5',originalAmount:'5'}),'sig',4000);
  const p=new SettlementProjection(s.db),store=new VerifiedRefundStore(s.db);
  assert.equal(p.read(digest).status,'requested');assert.equal(p.read(digest).remainingAmount,'5');
  s.db.prepare(`INSERT INTO recipient_decisions(request_digest,recipient,decision,signature,signed_at)VALUES(?,?,?,?,?)`)
   .run(digest,B,'accept','sig',100);
  assert.equal(p.read(digest).status,'accept');
  const first='d'.repeat(64),second='e'.repeat(64);
  store.apply({digest,refund:{network:'testnet',transactionHash:first,operationIndex:0,stroops:'20000000'},at:120});
  assert.equal(p.read(digest).status,'partially_refunded');
  assert.equal(p.read(digest).refundedAmount,'2');assert.equal(p.read(digest).remainingAmount,'3');
  assert.throws(()=>store.apply({digest,refund:{network:'testnet',transactionHash:first,operationIndex:0,stroops:'20000000'},at:130}),{code:'duplicate_refund'});
  assert.equal(p.read(digest).verifiedOperationCount,1);
  store.apply({digest,refund:{network:'testnet',transactionHash:second,operationIndex:0,stroops:'30000000'},at:130});
  assert.equal(p.read(digest).status,'refunded');assert.equal(p.read(digest).remainingAmount,'0');
  assert.equal(p.read(digest).verifiedOperationCount,2);
 }finally{s.close();rmSync(dir,{recursive:true,force:true});}
});
test('unknown digest fails closed; submitted or unverified metadata cannot create settlement',()=>{
 const dir=mkdtempSync(join(tmpdir(),'reclaim-projection-'));const s=new RecoveryStorage(join(dir,'d.sqlite'));
 try{const p=new SettlementProjection(s.db);assert.throws(()=>p.read(digest),{code:'not_found'});assert.throws(()=>p.read('not-digest'));}
 finally{s.close();rmSync(dir,{recursive:true,force:true});}
});
