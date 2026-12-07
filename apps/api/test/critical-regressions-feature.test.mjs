import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {RecoveryStorage} from '../src/storage.mjs';
import {VerifiedRefundStore} from '../src/refund-store.mjs';
import {SessionLifecycle} from '../src/session-lifecycle.mjs';
function fixture(){
 const dir=mkdtempSync(join(tmpdir(),'critical80-')),storage=new RecoveryStorage(join(dir,'db.sqlite'));
 return {storage,close(){storage.close();rmSync(dir,{recursive:true,force:true});}};
}
const request=(hash,amount)=>({network:'testnet',transactionHash:hash,operationIndex:0,requestedAmount:amount,
  originalAmount:amount,asset:{type:'native'},originalSender:'sender',recipient:'recipient',returnDestination:'sender'});
function seed(db,digest,hash,amount){
 db.prepare('INSERT INTO recovery_requests(digest,network,transaction_hash,operation_index,original_sender,recipient,nonce,canonical_json,signature,expires_at) VALUES(?,?,?,?,?,?,?,?,?,?)')
 .run(digest,'testnet',hash,0,'sender','recipient',digest,JSON.stringify(request(hash,amount)),'sig',9999999);
}
test('critical session protection: origin, network, account binding, revocation and expiry',()=>{
 const f=fixture();try{
  let time=1000;
  const lifecycle=new SessionLifecycle(f.storage.db,{now:()=>time});
  const token='a'.repeat(64);
  lifecycle.issue({token,account:'user-a',network:'testnet',origin:'https://reclaim.org',ttlSeconds:30});
  assert.equal(lifecycle.authenticate(token,'testnet','https://reclaim.org').account,'user-a');
  assert.equal(lifecycle.authenticate(token,'testnet','https://evil.org'),null);
  assert.equal(lifecycle.authenticate(token,'public','https://reclaim.org'),null);
  assert.equal(lifecycle.revoke({token,account:'user-b',network:'testnet',origin:'https://reclaim.org'}),false);
  time=1030;assert.equal(lifecycle.authenticate(token,'testnet','https://reclaim.org'),null);
  assert.equal(lifecycle.revoke({token,account:'user-a',network:'testnet',origin:'https://reclaim.org'}),false);
  assert.equal(lifecycle.prune(),1);
 }finally{f.close();}
});
test('critical settlement protection: consent gates, amount cap, durable unique transfer and rollback',()=>{
 const f=fixture();try{
  const db=f.storage.db;
  seed(db,'a'.repeat(64),'b'.repeat(64),'5');
  seed(db,'c'.repeat(64),'d'.repeat(64),'5');
  const refunds=new VerifiedRefundStore(db);
  const make=(digest,hash,stroops)=>({digest,refund:{network:'testnet',
   transactionHash:hash,operationIndex:0,stroops},at:100});
  const first=make('a'.repeat(64),'e'.repeat(64),'30000000');
  assert.throws(()=>refunds.apply(first),{code:'not_accepted'});
  assert.equal(refunds.progress('a'.repeat(64)).refundedStroops,'0');
  db.prepare('INSERT INTO recipient_decisions(request_digest,recipient,decision,signature,signed_at) VALUES(?,?,?,?,?)')
    .run('a'.repeat(64),'recipient','accept','sig',100);
  db.prepare('INSERT INTO recipient_decisions(request_digest,recipient,decision,signature,signed_at) VALUES(?,?,?,?,?)')
    .run('c'.repeat(64),'recipient','accept','sig',100);
  assert.equal(refunds.apply(first).refundedStroops,'30000000');
  assert.throws(()=>refunds.apply(make('a'.repeat(64),'e'.repeat(64),'20000000')),{code:'duplicate_refund'});
  assert.throws(()=>refunds.apply(make('a'.repeat(64),'f'.repeat(64),'30000000')),{code:'overpayment'});
  assert.throws(()=>refunds.apply(make('c'.repeat(64),'e'.repeat(64),'30000000')),{code:'duplicate_refund'},
    'same finalized operation cannot be credited to a different request');
  assert.equal(refunds.progress('a'.repeat(64)).refundedStroops,'30000000');
  assert.equal(refunds.progress('c'.repeat(64)).refundedStroops,'0');
  assert.equal(refunds.apply(make('a'.repeat(64),'1'.repeat(64),'20000000')).status,'refunded');
  assert.equal(refunds.progress('a'.repeat(64)).refundedStroops,'50000000');
 }finally{f.close();}
});
