import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {RecoveryStorage} from '../src/storage.mjs';
import {DurableJobQueue} from '../src/durable-job-queue.mjs';
function fixture(){const dir=mkdtempSync(join(tmpdir(),'queue69-')),file=join(dir,'db.sqlite'),storage=new RecoveryStorage(file);let now=100;
 return {dir,file,storage,now:v=>{now=v;},queue:new DurableJobQueue(storage.db,{now:()=>now,maxAttempts:3,leaseSeconds:10,retrySeconds:5}),close(){storage.close();rmSync(dir,{recursive:true,force:true});}};}
test('durable jobs are idempotently enqueued and completion fences stale tokens',()=>{
 const f=fixture();try{
  const q=f.queue,a=q.enqueue({kind:'reconcile',key:'tx-1',payload:{batch:1}});
  assert.equal(a.created,true);
  assert.deepEqual(q.enqueue({kind:'reconcile',key:'tx-1',payload:{batch:1}}),{jobId:a.jobId,created:false});
  assert.throws(()=>q.enqueue({kind:'reconcile',key:'tx-1',payload:{batch:2}}),/idempotency_conflict/);
  const leased=q.lease();
  assert.equal(leased.attempt,1);
  assert.equal(q.lease(),null);
  assert.throws(()=>q.complete({jobId:leased.jobId,leaseToken:'f'.repeat(64),success:true}),/invalid_lease/);
  assert.equal(q.complete({jobId:leased.jobId,leaseToken:leased.leaseToken,success:true}).status,'succeeded');
  assert.throws(()=>q.complete({jobId:leased.jobId,leaseToken:leased.leaseToken,success:true}),/invalid_lease/);
  assert.equal(q.lease(),null);
 }finally{f.close();}
});
test('failed jobs use bounded exponential retry and eventually dead-letter',()=>{
 const f=fixture();try{
  const q=f.queue,job=q.enqueue({kind:'notify',key:'mail-1',payload:{kind:'demo'}}).jobId;
  const one=q.lease();assert.equal(q.complete({jobId:job,leaseToken:one.leaseToken,success:false}).status,'queued');
  assert.equal(q.lease(),null);
  f.now(105);
  const two=q.lease();assert.equal(two.attempt,2);
  assert.equal(q.complete({jobId:job,leaseToken:two.leaseToken,success:false}).status,'queued');
  f.now(115);const three=q.lease();assert.equal(three.attempt,3);
  assert.equal(q.complete({jobId:job,leaseToken:three.leaseToken,success:false}).status,'dead');
  assert.equal(q.lease(),null);
  assert.equal(q.deadLetters()[0].id,job);
 }finally{f.close();}
});
test('restart recovers expired lease without competing workers receiving duplicate jobs',()=>{
 const f=fixture();let other;try{
  const job=f.queue.enqueue({kind:'reconcile',key:'checkpoint-7',payload:{limit:2}}).jobId;
  const first=f.queue.lease();assert.equal(first.attempt,1);
  other=new RecoveryStorage(f.file);
  const reopened=new DurableJobQueue(other.db,{now:()=>111,maxAttempts:3,leaseSeconds:10});
  assert.throws(()=>reopened.complete({jobId:job,leaseToken:first.leaseToken,success:true}),/invalid_lease/);
  const recovered=reopened.lease();
  assert.equal(recovered.jobId,job);assert.equal(recovered.attempt,2);
  assert.notEqual(recovered.leaseToken,first.leaseToken);
  assert.equal(f.queue.lease(),null,'unexpired second lease must not be double-claimed');
  assert.equal(reopened.complete({jobId:job,leaseToken:recovered.leaseToken,success:true}).status,'succeeded');
 }finally{other?.close();f.close();}
});
test('lease exhaustion after crash becomes a durable dead letter',()=>{
 const f=fixture();try{
  const q=f.queue,job=q.enqueue({kind:'reconcile',key:'crash-1',payload:{}}).jobId;
  for(const at of [100,111,122]){
   f.now(at);
   assert.ok(q.lease());
  }
  f.now(133);assert.equal(q.lease(),null);
  assert.equal(q.state(job).status,'dead');
 }finally{f.close();}
});
