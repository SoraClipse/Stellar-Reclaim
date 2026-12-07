import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {RecoveryStorage} from '../src/storage.mjs';
import {RecoveryLifecycleCommands} from '../src/recovery-lifecycle.mjs';
import {VerifiedRefundStore} from '../src/refund-store.mjs';
const H=n=>n.toString(16).padStart(64,'0');
const A='GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF';
const B='GBQGQGB7PX6IMZJB2JJXO7DBKYQIDPJ62GCJK3WIC5OSEXPXWRSTSUCU';
function fixture(){
 const dir=mkdtempSync(join(tmpdir(),'lifecycle60-')),file=join(dir,'db.sqlite'),store=new RecoveryStorage(file);
 const add=n=>{
  const digest=H(n),request={network:'testnet',transactionHash:H(n+100),operationIndex:0,originalSender:A,recipient:B,requestedAmount:'10',returnDestination:A,asset:{type:'native'},expiresAt:2000};
  store.db.prepare('INSERT INTO recovery_requests(digest,network,transaction_hash,operation_index,original_sender,recipient,nonce,canonical_json,signature,expires_at) VALUES(?,?,?,?,?,?,?,?,?,?)')
   .run(digest,'testnet',H(n+100),0,A,B,H(n),JSON.stringify(request),'signature',2000);
  return digest;
 };
 let clock=1000;
 const service=new RecoveryLifecycleCommands(store.db,{now:()=>clock});
 return {service,add,db:store.db,file,at:x=>{clock=x;},close(){store.close();rmSync(dir,{recursive:true,force:true});}};
}
test('sender/recipient authorized cancellation, immutable terminal states and audit',()=>{
 const f=fixture();try{
  const digest=f.add(1);assert.deepEqual(f.service.init(digest),{status:'requested',version:0});
  const cmd={digest,action:'cancel',eventId:H(991),expectedVersion:0};
  assert.throws(()=>f.service.command({...cmd,actor:'outsider'}),/unauthorized/);
  assert.deepEqual(f.service.command({...cmd,actor:A}),{status:'cancelled',version:1,terminal:true});
  assert.throws(()=>f.service.command({...cmd,actor:A,expectedVersion:1,eventId:H(992)}),/terminal/);
  assert.equal(f.db.prepare('SELECT count(*) AS n FROM recovery_lifecycle_audit WHERE digest=?').get(digest).n,1);
 }finally{f.close();}
});
test('deterministic expiry only after deadline, terminal state cannot revive',()=>{
 const f=fixture();try{
  const digest=f.add(2);f.service.init(digest);
  const cmd={digest,actor:'system',action:'expire',eventId:H(993),expectedVersion:0};
  assert.throws(()=>f.service.command(cmd),/not_expirable/);
  f.at(2000);
  assert.deepEqual(f.service.command(cmd),{status:'expired',version:1,terminal:true});
  assert.throws(()=>f.service.command({...cmd,actor:A,action:'cancel',expectedVersion:1,eventId:H(994)}),/terminal/);
 }finally{f.close();}
});
test('settlement and cancellation races resolve by first committed version',()=>{
 const f=fixture();try{
  const digest=f.add(3);
  f.db.prepare('INSERT INTO recipient_decisions(request_digest,recipient,decision,signature,signed_at) VALUES(?,?,?,?,?)').run(digest,B,'accept','signature',100);
  assert.equal(f.service.init(digest).status,'accepted');
  const settlement={verified:true,network:'testnet',transactionHash:H(555),operationIndex:0};
  const settle={digest,actor:'verified_settlement',action:'settle',eventId:H(996),expectedVersion:0,settlement};
  assert.throws(()=>f.service.command({...settle,settlement:{...settlement,verified:false}}),/unverified_settlement/);
  assert.throws(()=>f.service.command(settle),/unverified_settlement/,'a boolean alone is not ledger evidence');
  new VerifiedRefundStore(f.db).apply({digest,refund:{network:'testnet',transactionHash:H(555),operationIndex:0,stroops:'100000000'},at:1000});
  assert.equal(f.service.command(settle).status,'refunded');
  assert.throws(()=>f.service.command({digest,actor:A,action:'cancel',eventId:H(997),expectedVersion:0}),/version_conflict/);
  const second=f.add(4);f.service.init(second);
  assert.equal(f.service.command({digest:second,actor:B,action:'cancel',eventId:H(998),expectedVersion:0}).status,'cancelled');
  assert.throws(()=>f.service.command({...settle,digest:second,eventId:H(999)}),/version_conflict/);
 }finally{f.close();}
});
test('two concurrent storage connections observe committed state and reject stale writes',()=>{
 const f=fixture();const other=new RecoveryStorage(f.file);
 try{
  const second=new RecoveryLifecycleCommands(other.db,{now:()=>1000}),digest=f.add(5);
  f.service.init(digest);
  assert.equal(second.status(digest).version,0);
  f.service.command({digest,actor:A,action:'cancel',eventId:H(1001),expectedVersion:0});
  assert.throws(()=>second.command({digest,actor:B,action:'cancel',eventId:H(1002),expectedVersion:0}),/version_conflict/);
  assert.equal(second.status(digest).status,'cancelled');
 }finally{other.close();f.close();}
});

test('verified partial credit fences cancellation even before a lifecycle settlement command',()=>{
 const f=fixture();try{
  const digest=f.add(6);
  f.db.prepare('INSERT INTO recipient_decisions(request_digest,recipient,decision,signature,signed_at) VALUES(?,?,?,?,?)')
   .run(digest,B,'accept','signature',100);
  f.service.init(digest);
  new VerifiedRefundStore(f.db).apply({digest,refund:{network:'testnet',transactionHash:H(666),operationIndex:0,stroops:'40000000'},at:1000});
  assert.throws(()=>f.service.command({digest,actor:A,action:'cancel',eventId:H(1010),expectedVersion:0}),/settlement_in_progress/);
  assert.equal(f.service.status(digest).status,'accepted');
 }finally{f.close();}
});
test('lifecycle initialized after a verified full refund remains terminal',()=>{
 const f=fixture();try{
  const digest=f.add(7);
  f.db.prepare('INSERT INTO recipient_decisions(request_digest,recipient,decision,signature,signed_at) VALUES(?,?,?,?,?)')
   .run(digest,B,'accept','signature',100);
  new VerifiedRefundStore(f.db).apply({digest,refund:{network:'testnet',transactionHash:H(777),operationIndex:0,stroops:'100000000'},at:1000});
  assert.equal(f.service.init(digest).status,'refunded');
  assert.throws(()=>f.service.command({digest,actor:A,action:'cancel',eventId:H(1011),expectedVersion:0}),/terminal/);
 }finally{f.close();}
});
