import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {RecoveryStorage} from '../src/storage.mjs';
import {remainingBalance,PartialRefundCommands} from '../src/partial-refunds.mjs';
const H=x=>x.toString(16).padStart(64,'0');
const A='GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF';
const B='GBQGQGB7PX6IMZJB2JJXO7DBKYQIDPJ62GCJK3WIC5OSEXPXWRSTSUCU';
function fixture(){
 const dir=mkdtempSync(join(tmpdir(),'reclaim-partial-')),st=new RecoveryStorage(join(dir,'db.sqlite')),digest=H(77),original=H(900);
 const request={network:'testnet',transactionHash:original,operationIndex:0,originalSender:A,recipient:B,
  returnDestination:A,asset:{type:'native'},originalAmount:'10',requestedAmount:'10',nonce:H(77),expiresAt:4000};
 st.db.prepare('INSERT INTO recovery_requests(digest,network,transaction_hash,operation_index,original_sender,recipient,nonce,canonical_json,signature,expires_at) VALUES(?,?,?,?,?,?,?,?,?,?)')
  .run(digest,'testnet',original,0,A,B,H(77),JSON.stringify(request),'signature',4000);
 st.db.prepare('INSERT INTO recipient_decisions(request_digest,recipient,decision,signature,signed_at) VALUES(?,?,?,?,?)')
  .run(digest,B,'accept','signature',1000);
 return {st,digest,dir,clean(){st.close();rmSync(dir,{recursive:true,force:true});}};
}
const credit=(commands,digest,index,stroops)=>commands.applyVerified({digest,refund:{network:'testnet',transactionHash:H(index),operationIndex:0,stroops},at:1500,
 verification:{corroborated:true,network:'testnet',transactionHash:H(index),operationIndex:0,amountStroops:stroops}});
test('remaining balance uses exact bigint stroops, no rounding',()=>{
 assert.deepEqual(remainingBalance({requestedStroops:'100000001',refundedStroops:'99999999'}),
  {requestedStroops:'100000001',refundedStroops:'99999999',remainingStroops:'2',settled:false});
 assert.throws(()=>remainingBalance({requestedStroops:'10',refundedStroops:'11'}),/overpayment/);
 assert.throws(()=>remainingBalance({requestedStroops:'1.1',refundedStroops:'0'}),/invalid_amount/);
});
test('4 + 6 XLM partial refunds exhaust the cap and reject overpayment, replay and unverified updates',()=>{
 const f=fixture();try{
  const c=new PartialRefundCommands(f.st.db);
  assert.equal(c.status(f.digest).remainingStroops,'100000000');
  assert.equal(credit(c,f.digest,901,'40000000').remainingStroops,'60000000');
  assert.throws(()=>credit(c,f.digest,901,'40000000'),/duplicate_refund/);
  assert.throws(()=>credit(c,f.digest,902,'60000001'),/overpayment/);
  assert.equal(credit(c,f.digest,903,'60000000').status,'refunded');
  assert.throws(()=>credit(c,f.digest,901,'40000000'),/overpayment|duplicate_refund/);
  assert.throws(()=>c.applyVerified({digest:f.digest,refund:{network:'testnet',transactionHash:H(905),operationIndex:0,stroops:'1'},at:1500}),/unverified_refund/);
  assert.equal(c.status(f.digest).remainingStroops,'0');
  assert.equal(f.st.db.prepare('SELECT COUNT(*) AS n FROM verified_refunds').get().n,2);
 }finally{f.clean();}
});
test('distinct concurrent DB connections cannot credit more than the remaining cap',()=>{
 const f=fixture();const second=new RecoveryStorage(join(f.dir,'db.sqlite'));try{
  const first=new PartialRefundCommands(f.st.db),other=new PartialRefundCommands(second.db);
  assert.equal(credit(first,f.digest,910,'60000000').remainingStroops,'40000000');
  assert.throws(()=>credit(other,f.digest,911,'50000000'),/overpayment/);
  assert.equal(credit(other,f.digest,912,'40000000').remainingStroops,'0');
  assert.equal(first.status(f.digest).refundedOperations.length,2);
  assert.throws(()=>credit(first,f.digest,912,'40000000'),/overpayment|duplicate_refund/);
 }finally{second.close();f.clean();}
});

test('a held SQLite writer lock prevents concurrent credit and leaves balances intact',()=>{
 const f=fixture();const second=new RecoveryStorage(join(f.dir,'db.sqlite'));
 try{
  const other=new PartialRefundCommands(second.db);
  f.st.db.exec('BEGIN IMMEDIATE');
  try{assert.throws(()=>credit(other,f.digest,950,'10000000'),/database is locked/);}
  finally{f.st.db.exec('ROLLBACK');}
  assert.equal(other.status(f.digest).remainingStroops,'100000000');
  assert.equal(credit(other,f.digest,950,'10000000').remainingStroops,'90000000');
 }finally{second.close();f.clean();}
});
